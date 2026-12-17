import { and, asc, eq, isNull, sql } from "drizzle-orm";
import type { CommunityMembershipRole } from "../community-access.ts";
import { user } from "../schema/auth.ts";
import { communities, communityMembers } from "../schema/communities.ts";
import { activityEvents } from "../schema/social.ts";
import type { DrizzleDB } from "./shared.ts";

/**
 * Error de dominio de las comunidades. `status` es el código HTTP con el que
 * la API lo devuelve (400, 403, 404 o 409).
 */
export class CommunityError extends Error {
	constructor(
		message: string,
		readonly status: 400 | 403 | 404 | 409,
	) {
		super(message);
		this.name = "CommunityError";
	}
}

/**
 * Una cuenta cuenta como administradora mientras no esté dada de baja, ni
 * desactivada, ni bloqueada en Better Auth (`banned`). El bloqueo y la
 * desactivación son el mismo estado visto por dos capas: se comprueban los
 * dos porque una cuenta antigua o creada por el alta administrativa de
 * Better Auth puede tenerlos en desacuerdo (#715; `design.md` R-2 y Q-8,
 * opción B confirmada en #493).
 */
export const activeAccountSql = sql`${user.deletedAt} IS NULL AND ${user.isActive} = true AND coalesce(${user.banned}, false) = false`;

/** Evento de comunidad en `activity_events`, dentro de la misma transacción. */
export async function recordCommunityEvent(
	db: DrizzleDB,
	event: {
		userId: string;
		type: string;
		communityId: string;
		description: string;
		metadata?: Record<string, unknown>;
	},
) {
	await db.insert(activityEvents).values({
		id: crypto.randomUUID(),
		userId: event.userId,
		type: event.type,
		description: event.description,
		metadata: { communityId: event.communityId, ...event.metadata },
		createdAt: new Date(),
	});
}

/**
 * Serializa «dejar publicada una comunidad» (aprobar, publicar un borrador)
 * con «bloquear o dar de baja una cuenta». Sin esto, el bloqueo puede
 * confirmarse entre la comprobación del administrador y la publicación: no
 * ve aún la comunidad como publicada y esta queda sin administrador activo.
 * Va siempre el primero de la transacción, antes de cualquier otro bloqueo,
 * para no formar ciclos con el de la fila de la comunidad.
 * ponytail: un bloqueo global; ambas operaciones son raras. Si estorba,
 * uno por cuenta (ordenando los ids).
 */
export async function lockCommunityAdminGuard(tx: DrizzleDB) {
	await tx.execute(
		sql`SELECT pg_advisory_xact_lock(hashtext('procomun:community-admin-guard'))`,
	);
}

/** Bloquea la fila de la comunidad hasta el final de la transacción. */
export async function lockCommunity(db: DrizzleDB, communityId: string) {
	const [row] = await db
		.select({
			id: communities.id,
			title: communities.title,
			status: communities.status,
			visibility: communities.visibility,
			createdBy: communities.createdBy,
			publishedAt: communities.publishedAt,
		})
		.from(communities)
		.where(eq(communities.id, communityId))
		.for("update");
	if (!row) throw new CommunityError("Comunidad no encontrada", 404);
	return row;
}

export async function countActiveCommunityAdmins(
	db: DrizzleDB,
	communityId: string,
	excludeUserId?: string,
) {
	const conditions = [
		eq(communityMembers.communityId, communityId),
		eq(communityMembers.role, "admin"),
		activeAccountSql,
	];
	if (excludeUserId) {
		conditions.push(sql`${communityMembers.userId} <> ${excludeUserId}`);
	}
	const [row] = await db
		.select({ count: sql<number>`count(*)` })
		.from(communityMembers)
		.innerJoin(user, eq(user.id, communityMembers.userId))
		.where(and(...conditions));
	return Number(row?.count ?? 0);
}

export async function getCommunityMembership(
	db: DrizzleDB,
	communityId: string,
	userId: string,
): Promise<{ role: CommunityMembershipRole; addedBy: string | null } | null> {
	const [row] = await db
		.select({ role: communityMembers.role, addedBy: communityMembers.addedBy })
		.from(communityMembers)
		.where(
			and(
				eq(communityMembers.communityId, communityId),
				eq(communityMembers.userId, userId),
			),
		)
		.limit(1);
	return row
		? { role: row.role as CommunityMembershipRole, addedBy: row.addedBy }
		: null;
}

/** Lista nominal: nombre y rol, nunca el correo (#504). */
export async function listCommunityMembers(
	db: DrizzleDB,
	communityId: string,
	opts: { limit?: number; offset?: number } = {},
) {
	return db
		.select({
			id: user.id,
			name: user.name,
			image: user.image,
			role: communityMembers.role,
			joinedAt: communityMembers.joinedAt,
		})
		.from(communityMembers)
		.innerJoin(user, eq(user.id, communityMembers.userId))
		.where(
			and(
				eq(communityMembers.communityId, communityId),
				isNull(user.deletedAt),
			),
		)
		.orderBy(
			sql`case when ${communityMembers.role} = 'admin' then 0 else 1 end`,
			asc(user.name),
			asc(user.id),
		)
		.limit(Math.min(opts.limit ?? 50, 100))
		.offset(opts.offset ?? 0);
}

async function assertActiveAccount(db: DrizzleDB, userId: string) {
	const [row] = await db
		.select({ id: user.id })
		.from(user)
		.where(and(eq(user.id, userId), activeAccountSql))
		.limit(1);
	if (!row) {
		throw new CommunityError("La cuenta no existe o no está activa", 409);
	}
}

/**
 * Alta de un miembro, o ascenso a administrador si ya lo era. Nunca degrada:
 * para eso está {@link setCommunityMemberRole}.
 */
export async function addCommunityMember(
	db: DrizzleDB,
	communityId: string,
	userId: string,
	role: CommunityMembershipRole,
	addedBy: string | null,
) {
	await db.transaction(async (tx: DrizzleDB) => {
		// Mismo orden que la baja y el bloqueo de cuentas (#716): el asesor
		// siempre el primero, para que la comprobación de cuenta activa no
		// quede obsoleta si el bloqueo se confirma a la vez.
		await lockCommunityAdminGuard(tx);
		const community = await lockCommunity(tx, communityId);
		await assertActiveAccount(tx, userId);
		const current = await getCommunityMembership(tx, communityId, userId);
		if (current?.role === "admin" || current?.role === role) return;
		if (current) {
			await tx
				.update(communityMembers)
				.set({ role })
				.where(
					and(
						eq(communityMembers.communityId, communityId),
						eq(communityMembers.userId, userId),
					),
				);
		} else {
			await tx.insert(communityMembers).values({
				communityId,
				userId,
				role,
				addedBy,
				joinedAt: new Date(),
			});
		}
		if (role === "admin" && addedBy) {
			await recordCommunityEvent(tx, {
				userId: addedBy,
				type: "community_admin_added",
				communityId,
				description: `Nuevo administrador en la comunidad «${community.title}»`,
				metadata: { targetUserId: userId },
			});
		}
	});
}

function lastAdminError() {
	return new CommunityError(
		"Una comunidad publicada necesita al menos un administrador: nombra antes a otro",
		409,
	);
}

/** Cambia el rol. No deja una comunidad publicada sin administrador activo. */
export async function setCommunityMemberRole(
	db: DrizzleDB,
	communityId: string,
	userId: string,
	role: CommunityMembershipRole,
	actorId: string,
) {
	await db.transaction(async (tx: DrizzleDB) => {
		// El asesor primero, igual que en el alta y en el bloqueo de cuentas.
		await lockCommunityAdminGuard(tx);
		const community = await lockCommunity(tx, communityId);
		const current = await getCommunityMembership(tx, communityId, userId);
		if (!current) throw new CommunityError("Miembro no encontrado", 404);
		if (current.role === role) return;
		if (role === "admin") await assertActiveAccount(tx, userId);
		if (
			role === "member" &&
			community.status === "published" &&
			(await countActiveCommunityAdmins(tx, communityId, userId)) === 0
		) {
			throw lastAdminError();
		}
		await tx
			.update(communityMembers)
			.set({ role })
			.where(
				and(
					eq(communityMembers.communityId, communityId),
					eq(communityMembers.userId, userId),
				),
			);
		await recordCommunityEvent(tx, {
			userId: actorId,
			type: "community_member_role_changed",
			communityId,
			description: `Cambio de rol en la comunidad «${community.title}»`,
			metadata: { targetUserId: userId, from: current.role, to: role },
		});
	});
}

/**
 * Baja de un miembro: abandonar (actor = el propio miembro) o expulsar. El
 * último administrador activo de una publicada no puede irse ni ser expulsado.
 */
export async function removeCommunityMember(
	db: DrizzleDB,
	communityId: string,
	userId: string,
	actorId: string,
) {
	await db.transaction(async (tx: DrizzleDB) => {
		const community = await lockCommunity(tx, communityId);
		const current = await getCommunityMembership(tx, communityId, userId);
		if (!current) throw new CommunityError("Miembro no encontrado", 404);
		if (
			current.role === "admin" &&
			community.status === "published" &&
			(await countActiveCommunityAdmins(tx, communityId, userId)) === 0
		) {
			throw lastAdminError();
		}
		await tx
			.delete(communityMembers)
			.where(
				and(
					eq(communityMembers.communityId, communityId),
					eq(communityMembers.userId, userId),
				),
			);
		const left = actorId === userId;
		await recordCommunityEvent(tx, {
			userId: actorId,
			type: left ? "community_left" : "community_member_removed",
			communityId,
			description: left
				? `Saliste de la comunidad «${community.title}»`
				: `Baja de un miembro de la comunidad «${community.title}»`,
			metadata: { targetUserId: userId, role: current.role },
		});
	});
}

/**
 * Tras dar de baja o bloquear una cuenta, en la MISMA transacción: pasa a
 * `draft` las comunidades publicadas en las que era administradora y que se
 * han quedado sin ningún administrador activo (R-2, Q-8 opción B). La
 * membresía se conserva: si la cuenta vuelve, recupera el rol, pero la
 * comunidad sigue en borrador hasta que alguien la publique.
 */
export async function draftCommunitiesWithoutActiveAdmin(
	tx: DrizzleDB,
	userId: string,
	actorId: string,
): Promise<string[]> {
	const candidates = await tx
		.select({ id: communities.id })
		.from(communityMembers)
		.innerJoin(communities, eq(communities.id, communityMembers.communityId))
		.where(
			and(
				eq(communityMembers.userId, userId),
				eq(communityMembers.role, "admin"),
				eq(communities.status, "published"),
			),
		)
		.orderBy(asc(communities.id));
	const drafted: string[] = [];
	for (const { id } of candidates) {
		const community = await lockCommunity(tx, id);
		if (community.status !== "published") continue;
		if ((await countActiveCommunityAdmins(tx, id)) > 0) continue;
		await tx
			.update(communities)
			.set({ status: "draft", updatedAt: new Date() })
			.where(eq(communities.id, id));
		await recordCommunityEvent(tx, {
			userId: actorId,
			type: "community_unpublished_without_admin",
			communityId: id,
			description: `La comunidad «${community.title}» pasa a borrador por quedarse sin administrador`,
			metadata: { targetUserId: userId },
		});
		drafted.push(id);
	}
	return drafted;
}

/**
 * Diagnóstico (`communities:check`): comunidades publicadas sin ningún
 * administrador activo. Debería devolver siempre una lista vacía.
 */
export async function listPublishedCommunitiesWithoutActiveAdmin(
	db: DrizzleDB,
) {
	const withAdmin = db
		.select({ id: communityMembers.communityId })
		.from(communityMembers)
		.innerJoin(user, eq(user.id, communityMembers.userId))
		.where(and(eq(communityMembers.role, "admin"), activeAccountSql));
	return db
		.select({
			id: communities.id,
			slug: communities.slug,
			title: communities.title,
		})
		.from(communities)
		.where(
			and(
				eq(communities.status, "published"),
				sql`${communities.id} NOT IN (${withAdmin})`,
			),
		)
		.orderBy(asc(communities.slug));
}
