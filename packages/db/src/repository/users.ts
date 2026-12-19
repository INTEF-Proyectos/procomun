import {
	and,
	asc,
	eq,
	gt,
	inArray,
	isNotNull,
	isNull,
	ne,
	or,
	sql,
} from "drizzle-orm";
import { apiTokens } from "../schema/api-tokens.ts";
import {
	account,
	lowerEmail,
	session,
	user,
	verification,
} from "../schema/auth.ts";
import { collections } from "../schema/collections.ts";
import {
	communities,
	communityInvitations,
	communityJoinRequests,
	communityMembers,
} from "../schema/communities.ts";
import { knowledgeAreas } from "../schema/knowledge-areas.ts";
import { maintenanceAccountNotices } from "../schema/maintenance.ts";
import { reports } from "../schema/reports.ts";
import { resources } from "../schema/resources.ts";
import {
	activityEvents,
	collectionRatings,
	downloads,
	favorites,
	ratings,
} from "../schema/social.ts";
import { tags } from "../schema/tags.ts";
import { userProfile } from "../schema/user-profile.ts";
import { resourceVersions } from "../schema/versions.ts";
import type { ProfileUpdate } from "../user-profile.ts";
import { type AccountRemovalInput, recordAccountRemoval } from "./analytics.ts";
import {
	draftCommunitiesWithoutActiveAdmin,
	lockCommunityAdminGuard,
} from "./community-members.ts";
import {
	andWhere,
	buildSearchTerm,
	type DrizzleDB,
	normalizePagination,
	normalizeSearch,
} from "./shared.ts";
import { saveUserAbout, saveUserProfileDetails } from "./user-profile.ts";

/**
 * `bio` es el «Sobre mí», que vive en `user_profile.about` desde #533. Solo
 * sale el escrito en la plataforma nueva, como cuando era `user.bio`: el
 * importado sin editar queda para su dueño (`getUserAbout`) hasta que #504
 * decida si lo ve la administración (revisión de #586).
 */
const USER_COLUMNS = {
	id: user.id,
	email: user.email,
	name: user.name,
	bio: sql<
		string | null
	>`CASE WHEN ${userProfile.aboutEditedAt} IS NOT NULL THEN ${userProfile.about} END`,
	role: user.role,
	isActive: user.isActive,
	lastLoginAt: user.lastLoginAt,
	createdAt: user.createdAt,
	updatedAt: user.updatedAt,
} as const;

export async function listUsers(
	db: DrizzleDB,
	opts: {
		limit?: number;
		offset?: number;
		search?: string;
		role?: string;
		id?: string;
		isActive?: boolean;
	} = {},
) {
	const { limit, offset } = normalizePagination(opts.limit, opts.offset);
	// Excluir usuarios dados de baja lógica (DEF-020).
	const conditions = [isNull(user.deletedAt)];

	if (opts.search) {
		const term = buildSearchTerm(opts.search);
		conditions.push(
			sql`(${normalizeSearch(user.name)} LIKE ${term} OR ${normalizeSearch(user.email)} LIKE ${term})`,
		);
	}
	if (opts.role) conditions.push(eq(user.role, opts.role));
	if (opts.id) conditions.push(eq(user.id, opts.id));
	if (opts.isActive !== undefined)
		conditions.push(eq(user.isActive, opts.isActive));

	const where = andWhere(conditions);

	const query = db
		.select(USER_COLUMNS)
		.from(user)
		.leftJoin(userProfile, eq(userProfile.userId, user.id))
		.limit(limit)
		.offset(offset)
		.orderBy(asc(user.name), asc(user.email));
	const rows = where ? await query.where(where) : await query;

	const countQuery = db.select({ count: sql<number>`count(*)` }).from(user);
	const countRows = where ? await countQuery.where(where) : await countQuery;

	return { data: rows, total: Number(countRows[0]?.count ?? 0), limit, offset };
}

export async function getUserById(db: DrizzleDB, id: string) {
	// Excluye usuarios dados de baja lógica (DEF-020): un usuario eliminado no
	// debe poder consultarse, reactivarse ni re-eliminarse.
	const rows = await db
		.select(USER_COLUMNS)
		.from(user)
		.leftJoin(userProfile, eq(userProfile.userId, user.id))
		.where(and(eq(user.id, id), isNull(user.deletedAt)))
		.limit(1);

	return rows[0] ?? null;
}

export async function getUserByEmail(db: DrizzleDB, email: string) {
	const rows = await db
		.select(USER_COLUMNS)
		.from(user)
		.leftJoin(userProfile, eq(userProfile.userId, user.id))
		.where(eq(lowerEmail(user.email), email.trim().toLowerCase()))
		.limit(1);

	return rows[0] ?? null;
}

/**
 * Idioma de los correos de la cuenta con ese correo (#570), o null si no hay
 * cuenta. Sin traer el perfil: solo se usa para saludar en su idioma.
 */
export async function getUserLanguageByEmail(db: DrizzleDB, email: string) {
	const rows = await db
		.select({ language: user.language })
		.from(user)
		.where(eq(lowerEmail(user.email), email.trim().toLowerCase()))
		.limit(1);
	return rows[0]?.language ?? null;
}

export async function ensureUser(
	db: DrizzleDB,
	data: { id: string; email: string; name?: string | null; role?: string },
) {
	await db
		.insert(user)
		.values({
			id: data.id,
			email: data.email.trim().toLowerCase(),
			name: data.name ?? null,
			role: data.role ?? "author",
			emailVerified: true,
			isActive: true,
			createdAt: new Date(),
			updatedAt: new Date(),
		})
		.onConflictDoNothing();

	return getUserById(db, data.id);
}

export async function updateUser(
	db: DrizzleDB,
	id: string,
	data: Partial<{
		name: string | null;
		bio: string | null;
		role: string;
		isActive: boolean;
	}>,
	actorId?: string,
) {
	const { isActive, bio, ...rest } = data;
	// Una cuenta dada de baja no se modifica (#719): la baja puede confirmarse
	// entre la comprobación de la ruta y esta escritura. El `where` de la
	// actualización repite la condición para la ventana que quede abierta.
	const [current] = await db
		.select({ deletedAt: user.deletedAt })
		.from(user)
		.where(eq(user.id, id))
		.limit(1);
	if (!current || current.deletedAt) return;
	if (bio !== undefined) await saveUserAbout(db, id, bio);
	if (Object.keys(rest).length > 0) {
		await db
			.update(user)
			.set({ ...rest, updatedAt: new Date() })
			.where(and(eq(user.id, id), isNull(user.deletedAt)));
	}
	if (isActive !== undefined)
		await setUserBlocked(db, id, !isActive, undefined, actorId);
}

/**
 * Perfil propio (#533): nombre, «Sobre mí» y datos ampliados en una sola
 * transacción, para no dejar un cambio a medias si falla la última escritura.
 */
export async function updateOwnProfile(
	db: DrizzleDB,
	id: string,
	{ profile, ...data }: ProfileUpdate,
): Promise<void> {
	await db.transaction(async (tx: DrizzleDB) => {
		await updateUser(tx, id, data);
		if (profile) await saveUserProfileDetails(tx, id, profile);
	});
}

/** Motivo que se guarda en `ban_reason` cuando bloquea la administración. */
export const ADMIN_BLOCKED_REASON = "Bloqueada por la administración";

/**
 * Estado «bloqueado» de una cuenta (#456). `is_active = false` es el estado
 * de la plataforma (administración, tokens de API) y `banned` el que aplica
 * better-auth al iniciar sesión; se cambian siempre juntos. Al bloquear se
 * cierran sus sesiones. Una cuenta dada de baja no se desbloquea.
 *
 * #493 (Q-8, opción B): una cuenta bloqueada deja de contar como
 * administradora de sus comunidades. En la misma transacción, las publicadas
 * que se quedan sin administrador activo pasan a borrador. Desbloquear no las
 * vuelve a publicar. `actorId` es quien bloquea, para el registro de actividad.
 */
export async function setUserBlocked(
	db: DrizzleDB,
	id: string,
	blocked: boolean,
	reason: string = ADMIN_BLOCKED_REASON,
	actorId: string = id,
) {
	const now = new Date();
	if (blocked) {
		await db.transaction(async (tx: DrizzleDB) => {
			await lockCommunityAdminGuard(tx);
			await tx
				.update(user)
				.set({
					isActive: false,
					banned: true,
					banReason: reason,
					banExpires: null,
					updatedAt: now,
				})
				.where(eq(user.id, id));
			await tx.delete(session).where(eq(session.userId, id));
			await draftCommunitiesWithoutActiveAdmin(tx, id, actorId);
		});
		return;
	}
	await db
		.update(user)
		.set({
			isActive: true,
			banned: false,
			banReason: null,
			banExpires: null,
			updatedAt: now,
		})
		.where(and(eq(user.id, id), isNull(user.deletedAt)));
}

/**
 * Crea un usuario y su cuenta de credenciales (email + contraseña ya hasheada)
 * sin generar ninguna sesión. Pensado para el alta desde administración (DEF-019):
 * el alta no debe iniciar sesión como el usuario recién creado.
 */
export async function createUserWithCredentials(
	db: DrizzleDB,
	data: {
		email: string;
		name?: string | null;
		role?: string;
		passwordHash: string;
	},
) {
	const id = crypto.randomUUID();
	const now = new Date();

	await db.insert(user).values({
		id,
		email: data.email.trim().toLowerCase(),
		name: data.name ?? null,
		role: data.role ?? "author",
		emailVerified: true,
		isActive: true,
		createdAt: now,
		updatedAt: now,
	});

	await db.insert(account).values({
		id: crypto.randomUUID(),
		userId: id,
		accountId: id,
		providerId: "credential",
		password: data.passwordHash,
		createdAt: now,
		updatedAt: now,
	});

	return getUserById(db, id);
}

/**
 * Baja lógica de un usuario (DEF-020): lo marca como eliminado para que deje de
 * aparecer en el listado de administración, lo desactiva y lo banea para impedir
 * el inicio de sesión, conservando la trazabilidad y la integridad referencial.
 *
 * #493 (R-2): todo va en una transacción que también pasa a borrador las
 * comunidades publicadas que se quedan sin administrador activo. Si algo
 * falla, no se aplica ni la baja ni el cambio de estado. La membresía se
 * conserva hasta la purga. `actorId` es quien da de baja.
 */
export async function softDeleteUser(
	db: DrizzleDB,
	id: string,
	actorId: string = id,
	removal: AccountRemovalInput = {},
) {
	const now = removal.requestedAt ?? new Date();
	await db.transaction(async (tx: DrizzleDB) => {
		await softDeleteUserInTransaction(tx, id, actorId, {
			...removal,
			requestedAt: now,
		});
	});
}

/**
 * La baja dentro de una transacción abierta. La usa `softDeleteUser` y el
 * mantenimiento (#664), que vuelve a comprobar la elegibilidad bajo bloqueo
 * antes de dar de baja la cuenta.
 */
export async function softDeleteUserInTransaction(
	tx: DrizzleDB,
	id: string,
	actorId: string,
	removal: AccountRemovalInput = {},
) {
	const now = removal.requestedAt ?? new Date();
	await lockCommunityAdminGuard(tx);
	const updated = await tx
		.update(user)
		.set({ deletedAt: now, isActive: false, banned: true, updatedAt: now })
		.where(and(eq(user.id, id), isNull(user.deletedAt)))
		.returning({ id: user.id });

	// Revoca las sesiones activas para que la baja surta efecto de inmediato.
	// (Better Auth solo aplica `banned` en nuevos inicios de sesión; el
	// middleware de sesión confía en la cookie existente, así que hay que
	// borrar las sesiones, igual que hace el endpoint ban-user de Better Auth
	// con deleteUserSessions.)
	await tx.delete(session).where(eq(session.userId, id));
	await draftCommunitiesWithoutActiveAdmin(tx, id, actorId);

	// #717: registro de bajas de ADR-0051, sin nombre ni correo. Solo la
	// primera baja deja constancia: repetirla no duplica el registro.
	if (updated[0]) {
		await recordAccountRemoval(tx, id, { ...removal, requestedAt: now });
	}
}

/** Fecha de retención de los datos personales tras una baja lógica (ADR-0051). */
export const ACCOUNT_PERSONAL_DATA_RETENTION_DAYS = 30;

/**
 * Cuenta de sistema que recibe la propiedad de los recursos y las colecciones
 * de una cuenta dada de baja (ADR-0051, punto 6). No tiene credenciales ni
 * sesiones: no puede autenticarse.
 */
export const SYSTEM_ACCOUNT_USER_ID = "00000000-0000-0000-0000-00000000e2c2";
export const SYSTEM_ACCOUNT_USER_EMAIL = "cuenta-sistema@system.invalid";

/**
 * Marca de cuenta ya anonimizada: el correo lápida es exactamente
 * `deleted-${id}@invalid.local`. No basta el prefijo `deleted-`: un correo real
 * puede empezar así y la cuenta seguiría teniendo datos personales.
 */
const ANONYMIZED_EMAIL_PREFIX = "deleted-";
const ANONYMIZED_EMAIL_SUFFIX = "@invalid.local";

/** Correo lápida exacto de una cuenta anonimizada. */
function anonymizedAccountEmail(id: string): string {
	return `${ANONYMIZED_EMAIL_PREFIX}${id}${ANONYMIZED_EMAIL_SUFFIX}`;
}

/** Condición SQL: la cuenta lleva ya el correo lápida exacto. */
function anonymizedAccountSql() {
	return sql`${user.email} = (${ANONYMIZED_EMAIL_PREFIX} || ${user.id} || ${ANONYMIZED_EMAIL_SUFFIX})`;
}

/** ¿La fila ya tiene la lápida exacta de esa misma cuenta? */
function isAnonymizedAccount(row: { id: string; email: string }): boolean {
	return row.email === anonymizedAccountEmail(row.id);
}

/** Crea (si falta) la cuenta de sistema. Idempotente. */
export async function ensureSystemAccount(db: DrizzleDB) {
	await ensureUser(db, {
		id: SYSTEM_ACCOUNT_USER_ID,
		email: SYSTEM_ACCOUNT_USER_EMAIL,
		name: "Cuenta del sistema",
		role: "author",
	});
}

/**
 * Suprime los datos personales de una cuenta dada de baja (#664, ADR-0051):
 * correo, nombre, imagen, último acceso, credenciales, sesiones, perfil
 * importado, tokens de API, valoraciones, favoritos, actividad, membresías y
 * solicitudes de comunidad, e invitaciones dirigidas a su correo. La propiedad
 * de recursos y colecciones pasa a la cuenta de sistema; las referencias
 * internas que se conservan por integridad quedan sin vínculo a la persona.
 * El registro de bajas queda sin datos identificativos durante su retención.
 *
 * Debe ejecutarse dentro de una transacción (bloquea el guardián de
 * administradores de comunidad). Es idempotente.
 */
export async function purgeUserPersonalData(
	db: DrizzleDB,
	id: string,
	now: Date = new Date(),
): Promise<void> {
	const [identity] = await db
		.select({ email: user.email })
		.from(user)
		.where(eq(user.id, id))
		.limit(1);
	const email = identity?.email ?? null;

	// Tokens de verificación y restablecimiento ligados al correo (Better Auth
	// no los referencia por id de usuario).
	if (email) {
		await db
			.delete(verification)
			.where(
				sql`lower(${verification.identifier}) = ${email.trim().toLowerCase()}`,
			);
	}

	await db.delete(account).where(eq(account.userId, id));
	await db.delete(session).where(eq(session.userId, id));
	await db.delete(apiTokens).where(eq(apiTokens.userId, id));
	await db.delete(userProfile).where(eq(userProfile.userId, id));
	await db.delete(ratings).where(eq(ratings.userId, id));
	await db.delete(favorites).where(eq(favorites.userId, id));
	await db.delete(collectionRatings).where(eq(collectionRatings.userId, id));
	await db.delete(activityEvents).where(eq(activityEvents.userId, id));
	await db.delete(downloads).where(eq(downloads.userId, id));
	await db
		.delete(communityJoinRequests)
		.where(eq(communityJoinRequests.userId, id));
	await db
		.delete(maintenanceAccountNotices)
		.where(eq(maintenanceAccountNotices.userId, id));

	// Membresías e invitaciones: mismo guardián que la baja para no invertir el
	// orden de bloqueos con las operaciones de comunidades.
	await lockCommunityAdminGuard(db);
	await db.delete(communityMembers).where(eq(communityMembers.userId, id));
	await db
		.update(communityInvitations)
		.set({ status: "revoked", email: null, tokenHash: null, decidedAt: now })
		.where(
			and(
				eq(communityInvitations.status, "pending"),
				email ? eq(communityInvitations.email, email) : sql`false`,
			),
		);
	await db
		.update(communityInvitations)
		.set({ invitedBy: null })
		.where(eq(communityInvitations.invitedBy, id));

	// La propiedad conservada pasa a la cuenta de sistema (ADR-0051, punto 6).
	// Lo no publicado no se conserva: sigue ligado a la lápida hasta que el
	// mantenimiento lo purgue, para que una purga fallida se pueda reintentar.
	await ensureSystemAccount(db);
	await db
		.update(resources)
		.set({ createdBy: SYSTEM_ACCOUNT_USER_ID })
		.where(and(eq(resources.createdBy, id), notPendingPurge()));
	await db
		.update(collections)
		.set({ curatorId: SYSTEM_ACCOUNT_USER_ID })
		.where(eq(collections.curatorId, id));

	// Referencias opcionales: sin vínculo a la persona.
	await db
		.update(resources)
		.set({ assignedCuratorId: null })
		.where(eq(resources.assignedCuratorId, id));
	await db
		.update(resources)
		.set({ validatedBy: null })
		.where(eq(resources.validatedBy, id));
	await db
		.update(resourceVersions)
		.set({ createdBy: null })
		.where(eq(resourceVersions.createdBy, id));
	await db
		.update(reports)
		.set({ reporterId: null })
		.where(eq(reports.reporterId, id));
	await db
		.update(reports)
		.set({ moderatorId: null })
		.where(eq(reports.moderatorId, id));
	await db
		.update(communities)
		.set({ createdBy: null })
		.where(eq(communities.createdBy, id));
	await db
		.update(communities)
		.set({ reviewedBy: null })
		.where(eq(communities.reviewedBy, id));
	await db
		.update(communityMembers)
		.set({ addedBy: null })
		.where(eq(communityMembers.addedBy, id));
	await db.update(tags).set({ createdBy: null }).where(eq(tags.createdBy, id));
	await db
		.update(knowledgeAreas)
		.set({ createdBy: null })
		.where(eq(knowledgeAreas.createdBy, id));

	// La fila de la cuenta se conserva como lápida por integridad referencial,
	// sin datos que identifiquen a la persona.
	await db
		.update(user)
		.set({
			// Único por cuenta y sin valor identificativo; el índice exige un correo.
			email: anonymizedAccountEmail(id),
			name: null,
			image: null,
			lastLoginAt: null,
			emailVerified: false,
			banReason: null,
			banExpires: null,
			updatedAt: now,
		})
		.where(eq(user.id, id));
}

/**
 * Cuentas con baja lógica cuya retención de datos personales (30 días,
 * ADR-0051) ya venció y aún no se han purgado. Solo quedan fuera las que ya
 * llevan su correo lápida exacto (`deleted-<id>@invalid.local`): un correo real
 * que empiece por `deleted-` sí entra.
 */
export async function listAccountsPendingPersonalDataPurge(
	db: DrizzleDB,
	input: { now: Date; limit: number; offset?: number },
): Promise<string[]> {
	const cutoff = new Date(
		input.now.getTime() -
			ACCOUNT_PERSONAL_DATA_RETENTION_DAYS * 24 * 60 * 60 * 1000,
	);
	const rows = await db
		.select({ id: user.id })
		.from(user)
		.where(
			and(
				sql`${user.deletedAt} IS NOT NULL`,
				sql`${user.deletedAt} <= ${cutoff}`,
				sql`not (${anonymizedAccountSql()})`,
				ne(user.id, SYSTEM_ACCOUNT_USER_ID),
			),
		)
		.orderBy(asc(user.deletedAt), asc(user.id))
		.limit(input.limit)
		.offset(input.offset ?? 0);
	return rows.map((row) => row.id);
}

/** Recursos que la baja conserva: publicados o ya dados de baja. */
function notPendingPurge() {
	return or(
		eq(resources.editorialStatus, "published"),
		isNotNull(resources.deletedAt),
	);
}

/**
 * Recursos no publicados que siguen ligados a una cuenta ya anonimizada: su
 * purga falló en una pasada anterior (revisión de #737). Se reintentan en
 * cada pasada hasta que salgan.
 */
export async function listUnpublishedResourcesOfPurgedAccounts(
	db: DrizzleDB,
	input: { limit: number; offset?: number; afterId?: string },
): Promise<Array<{ id: string; userId: string }>> {
	return db
		.select({ id: resources.id, userId: user.id })
		.from(resources)
		.innerJoin(user, eq(user.id, resources.createdBy))
		.where(
			and(
				isNotNull(user.deletedAt),
				anonymizedAccountSql(),
				isNull(resources.deletedAt),
				ne(resources.editorialStatus, "published"),
				input.afterId ? gt(resources.id, input.afterId) : undefined,
			),
		)
		.orderBy(asc(resources.id))
		.limit(input.limit)
		.offset(input.offset ?? 0);
}

/**
 * Un recurso pendiente de purga que se publicó entretanto ya no se borra: pasa
 * a la cuenta de sistema como el resto de lo conservado.
 */
export async function reassignPublishedResourcesOfPurgedAccounts(
	db: DrizzleDB,
): Promise<number> {
	const purged = db
		.select({ id: user.id })
		.from(user)
		.where(and(isNotNull(user.deletedAt), anonymizedAccountSql()));
	const rows = await db
		.update(resources)
		.set({ createdBy: SYSTEM_ACCOUNT_USER_ID })
		.where(and(inArray(resources.createdBy, purged), notPendingPurge()))
		.returning({ id: resources.id });
	return rows.length;
}

/**
 * Purga en transacción los datos personales de una cuenta ya dada de baja,
 * comprobando de nuevo bajo bloqueo que sigue dada de baja y que venció su
 * retención. Devuelve false si ya no procede.
 */
export async function purgeExpiredAccountPersonalData(
	db: DrizzleDB,
	input: { userId: string; now: Date },
): Promise<boolean> {
	return db.transaction(async (tx: DrizzleDB) => {
		// Mismo orden de bloqueos que la baja y las operaciones de comunidad:
		// guardián global antes de la fila de la cuenta.
		await lockCommunityAdminGuard(tx);
		const [row] = await tx
			.select({ id: user.id, deletedAt: user.deletedAt, email: user.email })
			.from(user)
			.where(eq(user.id, input.userId))
			.for("update");
		const cutoff = new Date(
			input.now.getTime() -
				ACCOUNT_PERSONAL_DATA_RETENTION_DAYS * 24 * 60 * 60 * 1000,
		);
		if (!row?.deletedAt) return false;
		if (
			row.deletedAt.getTime() > cutoff.getTime() ||
			isAnonymizedAccount(row)
		) {
			return false;
		}
		await purgeUserPersonalData(tx, input.userId, input.now);
		return true;
	});
}
