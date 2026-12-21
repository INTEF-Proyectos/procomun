/**
 * Comunidades en el panel de administración (#493, F1). Solo el `admin` de
 * la plataforma: revisar solicitudes de creación (RF-012, RF-013), asignar
 * administrador a una comunidad que no lo tiene (RF-025) y borrar.
 * Publicar y despublicar se hace con `PATCH /api/v1/communities/:slug/status`.
 */
import * as repo from "@procomun/db/repository";
import { Hono } from "hono";
import type { AuthEnv } from "../../auth/middleware.ts";
import { getCurrentUser } from "../../auth/roles.ts";
import { getDb } from "../../db.ts";
import { parsePagination } from "../../http/pagination.ts";
import { communityErrorResponse } from "../communities.ts";
import { parseJsonBodyOrNull } from "./guards.ts";

const communityAdminRoutes = new Hono<AuthEnv>();

const REVIEW_STATUSES = new Set(["pending", "rejected", "draft", "published"]);
const VISIBILITIES = new Set(["public", "private"]);

// Cola de solicitudes (?status=pending), lista «Sin administrador»
// (?withoutAdmin=true) y listado completo (#775): ?q= busca en título y
// descripción, ?visibility= y ?status= filtran, ?sort=newest ordena.
communityAdminRoutes.get("/", async (c) => {
	const { limit, offset } = parsePagination(c);
	const status = c.req.query("status");
	const visibility = c.req.query("visibility");
	return c.json(
		await repo.listCommunitiesForReview(getDb().db, {
			status: status && REVIEW_STATUSES.has(status) ? status : undefined,
			visibility:
				visibility && VISIBILITIES.has(visibility)
					? (visibility as "public" | "private")
					: undefined,
			search: c.req.query("q")?.trim().slice(0, 200) || undefined,
			withoutAdmin: c.req.query("withoutAdmin") === "true",
			newestFirst: c.req.query("sort") === "newest",
			limit,
			offset,
		}),
	);
});

communityAdminRoutes.post("/:id/approve", async (c) => {
	try {
		await repo.approveCommunity(
			getDb().db,
			c.req.param("id"),
			getCurrentUser(c).id,
		);
	} catch (error) {
		return communityErrorResponse(c, error);
	}
	return c.json({ id: c.req.param("id"), status: "published" });
});

communityAdminRoutes.post("/:id/reject", async (c) => {
	const body = await parseJsonBodyOrNull<{ reason?: unknown }>(c);
	try {
		await repo.rejectCommunity(
			getDb().db,
			c.req.param("id"),
			getCurrentUser(c).id,
			typeof body?.reason === "string" ? body.reason : "",
		);
	} catch (error) {
		return communityErrorResponse(c, error);
	}
	return c.json({ id: c.req.param("id"), status: "rejected" });
});

// Asignar administrador. No publica la comunidad: un borrador sigue en
// borrador hasta que alguien la publique (Q-7).
communityAdminRoutes.put("/:id/admins", async (c) => {
	const body = await parseJsonBodyOrNull<{ userId?: unknown }>(c);
	if (typeof body?.userId !== "string" || !body.userId) {
		return c.json({ error: "userId es obligatorio" }, 400);
	}
	try {
		await repo.addCommunityMember(
			getDb().db,
			c.req.param("id"),
			body.userId,
			"admin",
			getCurrentUser(c).id,
		);
	} catch (error) {
		return communityErrorResponse(c, error);
	}
	return c.json({ id: c.req.param("id"), userId: body.userId, role: "admin" });
});

communityAdminRoutes.delete("/:id", async (c) => {
	try {
		await repo.deleteCommunity(
			getDb().db,
			c.req.param("id"),
			getCurrentUser(c).id,
		);
	} catch (error) {
		return communityErrorResponse(c, error);
	}
	return c.json({ id: c.req.param("id"), deleted: true });
});

export { communityAdminRoutes };
