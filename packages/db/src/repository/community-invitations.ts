import { createHash, randomBytes } from "node:crypto";
import { and, asc, eq, gt, lte, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
	COMMUNITY_INVITATION_TTL_DAYS,
	canInviteToCommunity,
	normalizeInvitationEmail,
} from "../community-access.ts";
import { user } from "../schema/auth.ts";
import {
	communities,
	communityInvitations,
	communityJoinRequests,
	communityMembers,
} from "../schema/communities.ts";
import {
	activeAccountSql,
	CommunityError,
	getCommunityMembership,
	lockCommunity,
	lockCommunityAdminGuard,
	recordCommunityEvent,
} from "./community-members.ts";
import type { DrizzleDB } from "./shared.ts";

/**
 * Invitaciones por correo (#493, F3, Q-4, RF-016, RF-039).
 *
 * - Invitan quienes administran la comunidad y los `admin`; en una pública
 *   publicada, también sus miembros. Siempre como `member` y con caducidad de
 *   14 días.
 * - El token es aleatorio y solo se guarda su SHA-256; el token en claro va
 *   únicamente en el enlace del correo.
 * - Solo se ve y se responde desde una cuenta activa cuyo correo coincide y
 *   está verificado (R-6), en el enlace y en «Mis comunidades», con la misma
 *   función ({@link eligibleInvitations}). Lo demás es el mismo 404 que una
 *   invitación que no existe.
 * - Al cerrarse (aceptada, rechazada, revocada o caducada) la fila conserva
 *   estado y fechas, pero pierde el correo y el hash (R-3); dos `CHECK` de la
 *   migración 0040 lo obligan.
 */

const INVITATION_NOT_FOUND = "Invitación no encontrada";
const DAY_MS = 86_400_000;

export type CommunityInvitationSelector = { id: string } | { token: string };

/** SHA-256 en hexadecimal: lo único que se guarda del token. */
export function hashInvitationToken(token: string) {
	return createHash("sha256").update(token).digest("hex");
}

function notFound() {
	return new CommunityError(INVITATION_NOT_FOUND, 404);
}

/** Cierre de R-3: estado y fecha, sin correo ni hash. */
function closedFields(status: "accepted" | "declined" | "revoked" | "expired") {
	return { status, email: null, tokenHash: null, decidedAt: new Date() };
}

function selectorCondition(selector: CommunityInvitationSelector) {
	return "id" in selector
		? eq(communityInvitations.id, selector.id)
		: eq(communityInvitations.tokenHash, hashInvitationToken(selector.token));
}

/**
 * Caduca las pendientes vencidas: todas, o solo las del ámbito indicado
 * (perezosamente, al leerlas o usarlas). Devuelve cuántas ha cerrado. La usa
 * también `communities:expire-invitations`.
 */
export async function expireCommunityInvitations(
	db: DrizzleDB,
	scope: {
		communityId?: string;
		email?: string;
		accountId?: string;
		selector?: CommunityInvitationSelector;
	} = {},
	now: Date = new Date(),
) {
	const conditions: SQL[] = [
		eq(communityInvitations.status, "pending"),
		// Con el tipo de la columna, igual que se escribió `expires_at`.
		lte(communityInvitations.expiresAt, now),
	];
	if (scope.communityId) {
		conditions.push(eq(communityInvitations.communityId, scope.communityId));
	}
	if (scope.email) conditions.push(eq(communityInvitations.email, scope.email));
	if (scope.accountId) {
		conditions.push(
			sql`${communityInvitations.email} = (select lower(trim(${user.email})) from ${user} where ${user.id} = ${scope.accountId})`,
		);
	}
	if (scope.selector) conditions.push(selectorCondition(scope.selector));
	const expired = await db
		.update(communityInvitations)
		.set(closedFields("expired"))
		.where(and(...conditions))
		.returning({ id: communityInvitations.id });
	return expired.length;
}

/**
 * Crea la invitación. La respuesta es la misma exista o no una cuenta con
 * ese correo, y no se mira si ya es miembro: hacerlo revelaría qué correos
 * tienen cuenta (RF-016). Si ya es miembro, aceptar no duplica nada.
 * Los permisos (`canInviteToCommunity`) se comprueban con la comunidad
 * bloqueada: la ruta ya los miró, pero visibilidad y rol pueden cambiar
 * entre la petición y la transacción (#747).
 */
export async function createCommunityInvitation(
	db: DrizzleDB,
	data: { communityId: string; email: string; invitedBy: string },
) {
	const email = normalizeInvitationEmail(data.email);
	if (!email) throw new CommunityError("Correo no válido", 400);
	const id = crypto.randomUUID();
	const token = randomBytes(32).toString("base64url");
	const now = new Date();
	const expiresAt = new Date(
		now.getTime() + COMMUNITY_INVITATION_TTL_DAYS * DAY_MS,
	);
	await db.transaction(async (tx: DrizzleDB) => {
		// La fila de la comunidad serializa esta invitación con los cambios de
		// visibilidad, estado y membresía: todos los escriben con ella
		// bloqueada (y el asesor, cuando lo usan, siempre va primero). Los
		// permisos se repiten dentro de la transacción porque la ruta los
		// comprobó antes de abrirla y pudieron cambiar mientras tanto (#747).
		const community = await lockCommunity(tx, data.communityId);
		const [actor] = await tx
			.select({ id: user.id, role: user.role })
			.from(user)
			.where(eq(user.id, data.invitedBy))
			.limit(1);
		const membership = await getCommunityMembership(
			tx,
			data.communityId,
			data.invitedBy,
		);
		if (
			!canInviteToCommunity(actor ?? null, community, membership?.role ?? null)
		) {
			throw new CommunityError("Permisos insuficientes", 403);
		}
		if (community.status !== "draft" && community.status !== "published") {
			throw new CommunityError("Solo se invita a una comunidad aprobada", 409);
		}
		await expireCommunityInvitations(
			tx,
			{ communityId: data.communityId, email },
			now,
		);
		const [pending] = await tx
			.select({ id: communityInvitations.id })
			.from(communityInvitations)
			.where(
				and(
					eq(communityInvitations.communityId, data.communityId),
					eq(communityInvitations.email, email),
					eq(communityInvitations.status, "pending"),
				),
			)
			.limit(1);
		if (pending) {
			throw new CommunityError(
				"Ya hay una invitación pendiente para ese correo",
				409,
			);
		}
		await tx.insert(communityInvitations).values({
			id,
			communityId: data.communityId,
			email,
			tokenHash: hashInvitationToken(token),
			role: "member",
			status: "pending",
			invitedBy: data.invitedBy,
			expiresAt,
			createdAt: now,
		});
		await recordCommunityEvent(tx, {
			userId: data.invitedBy,
			type: "community_invitation_sent",
			communityId: data.communityId,
			description: `Invitación a la comunidad «${community.title}»`,
			metadata: { invitationId: id },
		});
	});
	return { id, token, expiresAt };
}

const account = alias(user, "invited_account");
const inviter = alias(user, "inviter");

/**
 * LA regla de R-6, compartida por el enlace con token y por «Mis
 * comunidades»: invitaciones pendientes y sin caducar dirigidas al correo de
 * la cuenta, solo si la cuenta está activa (sin baja ni bloqueo) y su correo
 * está verificado. Sin selector, todas las de la cuenta; con él, la indicada.
 * Nunca devuelve el correo.
 */
async function eligibleInvitations(
	db: DrizzleDB,
	accountId: string,
	selector?: CommunityInvitationSelector,
) {
	const conditions: SQL[] = [
		eq(communityInvitations.status, "pending"),
		gt(communityInvitations.expiresAt, new Date()),
		sql`${communities.status} in ('draft', 'published')`,
	];
	if (selector) conditions.push(selectorCondition(selector));
	return db
		.select({
			id: communityInvitations.id,
			expiresAt: communityInvitations.expiresAt,
			createdAt: communityInvitations.createdAt,
			invitedBy: communityInvitations.invitedBy,
			invitedByName: sql<
				string | null
			>`case when ${inviter.deletedAt} is null then ${inviter.name} end`,
			community: {
				id: communities.id,
				slug: communities.slug,
				title: communities.title,
				visibility: communities.visibility,
			},
		})
		.from(communityInvitations)
		.innerJoin(
			account,
			and(
				eq(account.id, accountId),
				sql`lower(trim(${account.email})) = ${communityInvitations.email}`,
				eq(account.emailVerified, true),
				// Mismo criterio de cuenta activa que `activeAccountSql` (#715):
				// aquí la tabla va con alias, así que se repite con el alias.
				eq(account.isActive, true),
				sql`${account.deletedAt} is null`,
				sql`coalesce(${account.banned}, false) = false`,
			),
		)
		.innerJoin(
			communities,
			eq(communities.id, communityInvitations.communityId),
		)
		.leftJoin(inviter, eq(inviter.id, communityInvitations.invitedBy))
		.where(and(...conditions))
		.orderBy(asc(communityInvitations.createdAt), asc(communityInvitations.id));
}

function withoutInviterId<T extends { invitedBy: string | null }>(row: T) {
	const { invitedBy: _invitedBy, ...rest } = row;
	return rest;
}

/** «Mis comunidades»: invitaciones que esta cuenta puede responder (R-6). */
export async function listAccountCommunityInvitations(
	db: DrizzleDB,
	accountId: string,
) {
	await expireCommunityInvitations(db, { accountId });
	return (await eligibleInvitations(db, accountId)).map(withoutInviterId);
}

/** Página del enlace: la invitación del token o del id, si esta cuenta puede verla. */
export async function getCommunityInvitationForAccount(
	db: DrizzleDB,
	accountId: string,
	selector: CommunityInvitationSelector,
) {
	await expireCommunityInvitations(db, { selector });
	const [row] = await eligibleInvitations(db, accountId, selector);
	return row ? withoutInviterId(row) : null;
}

/**
 * Bloquea la fila de la cuenta invitada hasta el final de la transacción
 * (R-6): un cambio de cuenta (bloqueo, baja, correo o verificación) no puede
 * confirmarse entre la comprobación de elegibilidad y el alta de la membresía.
 * La comparte con `lockCommunityAdminGuard`, que serializa con el bloqueo y la
 * baja de cuentas; el bloqueo de la fila cubre los cambios de correo y de
 * verificación, que no pasan por el bloqueo asesor.
 */
async function lockInvitedAccount(tx: DrizzleDB, accountId: string) {
	await tx
		.select({ id: user.id })
		.from(user)
		.where(and(eq(user.id, accountId), activeAccountSql))
		.for("share");
}

/**
 * Aceptar o rechazar, por el enlace o por «Mis comunidades». Repite la
 * comprobación de R-6 dentro de la transacción, con la comunidad bloqueada:
 * aceptar es una escritura. Al aceptar crea la membresía como `member`.
 */
export async function respondToCommunityInvitation(
	db: DrizzleDB,
	accountId: string,
	selector: CommunityInvitationSelector,
	action: "accept" | "decline",
) {
	await expireCommunityInvitations(db, { selector });
	const [candidate] = await eligibleInvitations(db, accountId, selector);
	if (!candidate) throw notFound();
	const status = action === "accept" ? "accepted" : "declined";
	await db.transaction(async (tx: DrizzleDB) => {
		await lockCommunityAdminGuard(tx);
		const community = await lockCommunity(tx, candidate.community.id);
		await lockInvitedAccount(tx, accountId);
		const [invitation] = await eligibleInvitations(tx, accountId, {
			id: candidate.id,
		});
		if (!invitation) throw notFound();
		if (
			action === "accept" &&
			!(await getCommunityMembership(tx, community.id, accountId))
		) {
			await tx.insert(communityMembers).values({
				communityId: community.id,
				userId: accountId,
				role: "member",
				addedBy: invitation.invitedBy,
				joinedAt: new Date(),
			});
		}
		if (action === "accept") {
			await tx
				.delete(communityJoinRequests)
				.where(
					and(
						eq(communityJoinRequests.communityId, community.id),
						eq(communityJoinRequests.userId, accountId),
					),
				);
		}
		const closed = await tx
			.update(communityInvitations)
			.set(closedFields(status))
			.where(
				and(
					eq(communityInvitations.id, invitation.id),
					eq(communityInvitations.status, "pending"),
				),
			)
			.returning({ id: communityInvitations.id });
		if (closed.length === 0) throw notFound();
		await recordCommunityEvent(tx, {
			userId: accountId,
			type:
				action === "accept"
					? "community_invitation_accepted"
					: "community_invitation_declined",
			communityId: community.id,
			description:
				action === "accept"
					? `Entraste en la comunidad «${community.title}» por invitación`
					: `Rechazaste la invitación a la comunidad «${community.title}»`,
			metadata: { invitationId: invitation.id },
		});
	});
	return {
		communityId: candidate.community.id,
		slug: candidate.community.slug,
		status,
	};
}

/** Pendiente de una comunidad, para decidir quién puede revocarla. */
export async function getCommunityInvitation(
	db: DrizzleDB,
	communityId: string,
	invitationId: string,
) {
	await expireCommunityInvitations(db, { selector: { id: invitationId } });
	const [row] = await db
		.select({
			id: communityInvitations.id,
			invitedBy: communityInvitations.invitedBy,
		})
		.from(communityInvitations)
		.where(
			and(
				eq(communityInvitations.id, invitationId),
				eq(communityInvitations.communityId, communityId),
				eq(communityInvitations.status, "pending"),
			),
		)
		.limit(1);
	return row ?? null;
}

/** Revoca una pendiente. Los permisos los comprueba la ruta. */
export async function revokeCommunityInvitation(
	db: DrizzleDB,
	communityId: string,
	invitationId: string,
	actorId: string,
) {
	await db.transaction(async (tx: DrizzleDB) => {
		const community = await lockCommunity(tx, communityId);
		await expireCommunityInvitations(tx, {
			selector: { id: invitationId },
		});
		const revoked = await tx
			.update(communityInvitations)
			.set(closedFields("revoked"))
			.where(
				and(
					eq(communityInvitations.id, invitationId),
					eq(communityInvitations.communityId, communityId),
					eq(communityInvitations.status, "pending"),
				),
			)
			.returning({ id: communityInvitations.id });
		if (revoked.length === 0) throw notFound();
		await recordCommunityEvent(tx, {
			userId: actorId,
			type: "community_invitation_revoked",
			communityId,
			description: `Invitación revocada en la comunidad «${community.title}»`,
			metadata: { invitationId },
		});
	});
}

/**
 * Pendientes de una comunidad con su correo: solo para quien la gestiona
 * (`canViewCommunityInvitations`). Las cerradas ya no tienen correo.
 */
export async function listCommunityInvitations(
	db: DrizzleDB,
	communityId: string,
) {
	await expireCommunityInvitations(db, { communityId });
	return db
		.select({
			id: communityInvitations.id,
			email: communityInvitations.email,
			invitedBy: communityInvitations.invitedBy,
			invitedByName: sql<
				string | null
			>`case when ${inviter.deletedAt} is null then ${inviter.name} end`,
			expiresAt: communityInvitations.expiresAt,
			createdAt: communityInvitations.createdAt,
		})
		.from(communityInvitations)
		.leftJoin(inviter, eq(inviter.id, communityInvitations.invitedBy))
		.where(
			and(
				eq(communityInvitations.communityId, communityId),
				eq(communityInvitations.status, "pending"),
			),
		)
		.orderBy(asc(communityInvitations.createdAt), asc(communityInvitations.id));
}
