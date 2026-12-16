/**
 * Solicitudes de ingreso e invitaciones de las comunidades (#493, F3), en
 * `/api/v1/communities`, junto a las rutas de `communities.ts`.
 *
 * - Cualquier comunidad publicada se pide (Q-13); la decide quien la
 *   administra o un `admin` (`canDecideJoinRequest`).
 * - Invitan por correo y como `member` (Q-4) quienes administran la comunidad
 *   y los `admin`; en una comunidad pública y publicada, también sus miembros
 *   (decisión de #493 del 2026-12-14). La respuesta es la misma exista o no
 *   una cuenta con ese correo, y el token solo va en el correo.
 * - Una invitación solo se ve y se responde desde una cuenta activa con el
 *   correo coincidente y verificado (R-6): la regla está en el repositorio,
 *   compartida por el enlace (`/invitations/by-token…`) y por «Mis
 *   comunidades» (`/mine/invitations`, `/invitations/:id/…`). Lo demás es el
 *   mismo 404 que una invitación que no existe.
 * - El token llega en el cuerpo de un POST, nunca en la URL, para que no
 *   quede en los registros de ningún proxy (#551).
 */
import {
	canDecideJoinRequest,
	canInviteToCommunity,
	canRevokeCommunityInvitation,
	canViewCommunity,
	canViewCommunityInvitations,
	normalizeInvitationEmail,
	validateJoinRequestMessage,
} from "@procomun/db/community-access";
import * as repo from "@procomun/db/repository";
import { type Context, Hono } from "hono";
import { type AuthEnv, requireAuth, requireUser } from "../auth/middleware.ts";
import { getDb } from "../db.ts";
import { sendCommunityInvitationEmail } from "../email/community-invitation.ts";
import {
	communityErrorResponse,
	jsonBody,
	loadCommunity,
	NOT_FOUND,
} from "./communities.ts";

const communityMembershipRoutes = new Hono<AuthEnv>();

const INVITATION_NOT_FOUND = "Invitación no encontrada";
const FORBIDDEN = "Permisos insuficientes";

/** Comunidad visible para quien la pide, o null (la ruta responde 404). */
async function loadVisibleCommunity(c: Context<AuthEnv>) {
	const loaded = await loadCommunity(c);
	if (
		!loaded ||
		!canViewCommunity(loaded.viewer, loaded.community, loaded.role)
	) {
		return null;
	}
	return loaded;
}

async function tokenFromBody(c: Context) {
	const body = await jsonBody(c);
	return typeof body?.token === "string" && body.token.length > 0
		? body.token
		: null;
}

// ---------------------------------------------------------------------------
// Invitaciones de la cuenta (R-6). Van antes de las rutas con :slug.
// ---------------------------------------------------------------------------

// «Mis comunidades»: invitaciones que esta cuenta puede responder.
communityMembershipRoutes.get("/mine/invitations", requireAuth, async (c) => {
	const user = requireUser(c);
	return c.json({
		data: await repo.listAccountCommunityInvitations(getDb().db, user.id),
	});
});

// Página del enlace: qué comunidad invita, si esta cuenta puede verla.
communityMembershipRoutes.post(
	"/invitations/by-token",
	requireAuth,
	async (c) => {
		const token = await tokenFromBody(c);
		if (!token) return c.json({ error: "token es obligatorio" }, 400);
		const invitation = await repo.getCommunityInvitationForAccount(
			getDb().db,
			requireUser(c).id,
			{ token },
		);
		if (!invitation) return c.json({ error: INVITATION_NOT_FOUND }, 404);
		return c.json(invitation);
	},
);

for (const action of ["accept", "decline"] as const) {
	communityMembershipRoutes.post(
		`/invitations/by-token/${action}`,
		requireAuth,
		async (c) => {
			const token = await tokenFromBody(c);
			if (!token) return c.json({ error: "token es obligatorio" }, 400);
			try {
				return c.json(
					await repo.respondToCommunityInvitation(
						getDb().db,
						requireUser(c).id,
						{ token },
						action,
					),
				);
			} catch (error) {
				return communityErrorResponse(c, error);
			}
		},
	);

	communityMembershipRoutes.post(
		`/invitations/:invitationId/${action}`,
		requireAuth,
		async (c) => {
			try {
				return c.json(
					await repo.respondToCommunityInvitation(
						getDb().db,
						requireUser(c).id,
						{ id: c.req.param("invitationId") ?? "" },
						action,
					),
				);
			} catch (error) {
				return communityErrorResponse(c, error);
			}
		},
	);
}

// ---------------------------------------------------------------------------
// Solicitudes de ingreso (RF-014, RF-015, Q-13)
// ---------------------------------------------------------------------------

// Pedir el ingreso, con un mensaje corto opcional.
communityMembershipRoutes.post("/:slug/membership", requireAuth, async (c) => {
	const loaded = await loadVisibleCommunity(c);
	if (!loaded) return c.json({ error: NOT_FOUND }, 404);
	const body = (await jsonBody(c)) ?? {};
	const message = validateJoinRequestMessage(body.message);
	if (!message.ok) return c.json({ error: message.error }, 400);
	try {
		const created = await repo.createCommunityJoinRequest(
			getDb().db,
			loaded.community.id,
			requireUser(c).id,
			message.message,
		);
		return c.json({ requestId: created.id, status: "pending" }, 201);
	} catch (error) {
		return communityErrorResponse(c, error);
	}
});

// Retirar la propia solicitud. Para salir de la comunidad está
// `DELETE /:slug/members/:userId`.
communityMembershipRoutes.delete(
	"/:slug/membership",
	requireAuth,
	async (c) => {
		const loaded = await loadCommunity(c);
		if (!loaded) return c.json({ error: NOT_FOUND }, 404);
		try {
			await repo.withdrawCommunityJoinRequest(
				getDb().db,
				loaded.community.id,
				requireUser(c).id,
			);
		} catch (error) {
			if ((error as { status?: unknown })?.status === 404)
				return c.json({ error: NOT_FOUND }, 404);
			return communityErrorResponse(c, error);
		}
		return c.json({ withdrawn: true });
	},
);

// Bandeja de quien gestiona: nombre y mensaje, sin correos.
communityMembershipRoutes.get(
	"/:slug/join-requests",
	requireAuth,
	async (c) => {
		const loaded = await loadVisibleCommunity(c);
		if (!loaded) return c.json({ error: NOT_FOUND }, 404);
		if (!canDecideJoinRequest(loaded.viewer, loaded.community, loaded.role)) {
			return c.json({ error: FORBIDDEN }, 403);
		}
		return c.json({
			data: await repo.listCommunityJoinRequests(
				getDb().db,
				loaded.community.id,
			),
		});
	},
);

for (const decision of ["accept", "reject"] as const) {
	communityMembershipRoutes.post(
		`/:slug/join-requests/:requestId/${decision}`,
		requireAuth,
		async (c) => {
			const loaded = await loadVisibleCommunity(c);
			if (!loaded) return c.json({ error: NOT_FOUND }, 404);
			if (!canDecideJoinRequest(loaded.viewer, loaded.community, loaded.role)) {
				return c.json({ error: FORBIDDEN }, 403);
			}
			const requestId = c.req.param("requestId") ?? "";
			try {
				await repo.decideCommunityJoinRequest(
					getDb().db,
					loaded.community.id,
					requestId,
					decision,
					requireUser(c).id,
				);
			} catch (error) {
				return communityErrorResponse(c, error);
			}
			return c.json({
				requestId,
				status: decision === "accept" ? "accepted" : "rejected",
			});
		},
	);
}

// ---------------------------------------------------------------------------
// Invitaciones de la comunidad (RF-016, Q-4)
// ---------------------------------------------------------------------------

/**
 * Invitar por correo. La respuesta (código y campos) es la misma exista o no
 * una cuenta con ese correo, y el envío no la retrasa (RF-016, R-6).
 */
communityMembershipRoutes.post("/:slug/invitations", requireAuth, async (c) => {
	const loaded = await loadVisibleCommunity(c);
	if (!loaded) return c.json({ error: NOT_FOUND }, 404);
	if (!canInviteToCommunity(loaded.viewer, loaded.community, loaded.role)) {
		return c.json({ error: FORBIDDEN }, 403);
	}
	const body = await jsonBody(c);
	const email = normalizeInvitationEmail(body?.email);
	if (!email) {
		return c.json(
			{
				error: "Datos inválidos",
				details: [{ field: "email", message: "Correo no válido" }],
			},
			400,
		);
	}
	try {
		const created = await repo.createCommunityInvitation(getDb().db, {
			communityId: loaded.community.id,
			email,
			invitedBy: requireUser(c).id,
		});
		sendCommunityInvitationEmail({
			email,
			communityTitle: loaded.community.title,
			token: created.token,
			expiresAt: created.expiresAt,
			// Si el destinatario ya tiene cuenta, la invitación va en su idioma
			// (#570); si no, español.
			language: await repo.getUserLanguageByEmail(getDb().db, email),
		});
		return c.json(
			{ id: created.id, status: "pending", expiresAt: created.expiresAt },
			201,
		);
	} catch (error) {
		return communityErrorResponse(c, error);
	}
});

// Pendientes con su correo: solo quien gestiona.
communityMembershipRoutes.get("/:slug/invitations", requireAuth, async (c) => {
	const loaded = await loadVisibleCommunity(c);
	if (!loaded) return c.json({ error: NOT_FOUND }, 404);
	if (
		!canViewCommunityInvitations(loaded.viewer, loaded.community, loaded.role)
	) {
		return c.json({ error: FORBIDDEN }, 403);
	}
	return c.json({
		data: await repo.listCommunityInvitations(getDb().db, loaded.community.id),
	});
});

// Revocar: quien invitó o quien gestiona.
communityMembershipRoutes.delete(
	"/:slug/invitations/:invitationId",
	requireAuth,
	async (c) => {
		const loaded = await loadVisibleCommunity(c);
		if (!loaded) return c.json({ error: NOT_FOUND }, 404);
		const invitationId = c.req.param("invitationId") ?? "";
		const invitation = await repo.getCommunityInvitation(
			getDb().db,
			loaded.community.id,
			invitationId,
		);
		if (!invitation) return c.json({ error: INVITATION_NOT_FOUND }, 404);
		if (
			!canRevokeCommunityInvitation(
				loaded.viewer,
				loaded.community,
				loaded.role,
				invitation,
			)
		) {
			return c.json({ error: FORBIDDEN }, 403);
		}
		try {
			await repo.revokeCommunityInvitation(
				getDb().db,
				loaded.community.id,
				invitationId,
				requireUser(c).id,
			);
		} catch (error) {
			return communityErrorResponse(c, error);
		}
		return c.json({ id: invitationId, status: "revoked" });
	},
);

export { communityMembershipRoutes };
