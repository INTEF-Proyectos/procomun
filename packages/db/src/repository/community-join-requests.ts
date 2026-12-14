import { and, asc, eq } from "drizzle-orm";
import { user } from "../schema/auth.ts";
import {
	communityJoinRequests,
	communityMembers,
} from "../schema/communities.ts";
import {
	activeAccountSql,
	CommunityError,
	getCommunityMembership,
	lockCommunity,
	recordCommunityEvent,
} from "./community-members.ts";
import type { DrizzleDB } from "./shared.ts";

/**
 * Solicitudes de ingreso (#493, F3, RF-014, RF-015). Cualquier comunidad
 * publicada, pública o privada, se pide (Q-13); la decide quien la
 * administra o un `admin`. La tabla solo guarda las pendientes: aceptar,
 * rechazar o retirar borra la fila, con su mensaje, en la misma transacción.
 * La decisión queda en `activity_events` sin el mensaje (R-3).
 */

const REQUEST_NOT_FOUND = "Solicitud no encontrada";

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

/** Solicitud pendiente de una cuenta en una comunidad, o null. */
export async function getPendingCommunityJoinRequest(
	db: DrizzleDB,
	communityId: string,
	userId: string,
) {
	const [row] = await db
		.select({
			id: communityJoinRequests.id,
			createdAt: communityJoinRequests.createdAt,
		})
		.from(communityJoinRequests)
		.where(
			and(
				eq(communityJoinRequests.communityId, communityId),
				eq(communityJoinRequests.userId, userId),
			),
		)
		.limit(1);
	return row ?? null;
}

/**
 * Pide el ingreso. 404 si la comunidad no está publicada; 409 si ya es
 * miembro, ya tiene una pendiente o la cuenta no está activa.
 */
export async function createCommunityJoinRequest(
	db: DrizzleDB,
	communityId: string,
	userId: string,
	message: string | null,
) {
	const id = crypto.randomUUID();
	await db.transaction(async (tx: DrizzleDB) => {
		const community = await lockCommunity(tx, communityId);
		if (community.status !== "published") {
			throw new CommunityError("Comunidad no encontrada", 404);
		}
		await assertActiveAccount(tx, userId);
		if (await getCommunityMembership(tx, communityId, userId)) {
			throw new CommunityError("Ya eres miembro de esta comunidad", 409);
		}
		if (await getPendingCommunityJoinRequest(tx, communityId, userId)) {
			throw new CommunityError(
				"Ya tienes una solicitud pendiente en esta comunidad",
				409,
			);
		}
		await tx.insert(communityJoinRequests).values({
			id,
			communityId,
			userId,
			message,
			createdAt: new Date(),
		});
		await recordCommunityEvent(tx, {
			userId,
			type: "community_join_requested",
			communityId,
			description: `Pediste entrar en la comunidad «${community.title}»`,
		});
	});
	return { id };
}

/** Quien la pidió la retira: se borra con su mensaje. */
export async function withdrawCommunityJoinRequest(
	db: DrizzleDB,
	communityId: string,
	userId: string,
) {
	await db.transaction(async (tx: DrizzleDB) => {
		const community = await lockCommunity(tx, communityId);
		const deleted = await tx
			.delete(communityJoinRequests)
			.where(
				and(
					eq(communityJoinRequests.communityId, communityId),
					eq(communityJoinRequests.userId, userId),
				),
			)
			.returning({ id: communityJoinRequests.id });
		if (deleted.length === 0) {
			throw new CommunityError(REQUEST_NOT_FOUND, 404);
		}
		await recordCommunityEvent(tx, {
			userId,
			type: "community_join_request_withdrawn",
			communityId,
			description: `Retiraste tu solicitud para entrar en la comunidad «${community.title}»`,
		});
	});
}

/**
 * Acepta o rechaza. Al aceptar crea la membresía como `member` en la misma
 * transacción, con la fila de la comunidad bloqueada. En los dos casos borra
 * la solicitud con su mensaje. Los permisos los comprueba la ruta
 * (`canDecideJoinRequest`).
 */
export async function decideCommunityJoinRequest(
	db: DrizzleDB,
	communityId: string,
	requestId: string,
	decision: "accept" | "reject",
	actorId: string,
) {
	await db.transaction(async (tx: DrizzleDB) => {
		const community = await lockCommunity(tx, communityId);
		const [request] = await tx
			.select({
				id: communityJoinRequests.id,
				userId: communityJoinRequests.userId,
			})
			.from(communityJoinRequests)
			.where(
				and(
					eq(communityJoinRequests.id, requestId),
					eq(communityJoinRequests.communityId, communityId),
				),
			)
			.for("update");
		if (!request) throw new CommunityError(REQUEST_NOT_FOUND, 404);
		if (decision === "accept") {
			await assertActiveAccount(tx, request.userId);
			if (!(await getCommunityMembership(tx, communityId, request.userId))) {
				await tx.insert(communityMembers).values({
					communityId,
					userId: request.userId,
					role: "member",
					addedBy: actorId,
					joinedAt: new Date(),
				});
			}
		}
		await tx
			.delete(communityJoinRequests)
			.where(eq(communityJoinRequests.id, request.id));
		const accepted = decision === "accept";
		await recordCommunityEvent(tx, {
			userId: actorId,
			type: accepted
				? "community_join_request_accepted"
				: "community_join_request_rejected",
			communityId,
			description: accepted
				? `Nuevo miembro en la comunidad «${community.title}»`
				: `Solicitud de ingreso rechazada en la comunidad «${community.title}»`,
			metadata: { targetUserId: request.userId },
		});
	});
}

/**
 * Pendientes de una comunidad, para quien la gestiona: nombre, imagen y
 * mensaje; nunca el correo. Las cuentas dadas de baja o bloqueadas no salen.
 */
export async function listCommunityJoinRequests(
	db: DrizzleDB,
	communityId: string,
) {
	return db
		.select({
			id: communityJoinRequests.id,
			userId: communityJoinRequests.userId,
			name: user.name,
			image: user.image,
			message: communityJoinRequests.message,
			createdAt: communityJoinRequests.createdAt,
		})
		.from(communityJoinRequests)
		.innerJoin(user, eq(user.id, communityJoinRequests.userId))
		.where(
			and(eq(communityJoinRequests.communityId, communityId), activeAccountSql),
		)
		.orderBy(
			asc(communityJoinRequests.createdAt),
			asc(communityJoinRequests.id),
		);
}
