import * as repo from "@procomun/db/repository";
import { type Context, Hono } from "hono";
import { logActivity } from "../../activity/log.ts";
import type { AuthEnv } from "../../auth/middleware.ts";
import { getCurrentUser, hasMinRole } from "../../auth/roles.ts";
import { ensureCurrentUser } from "../../auth/user-sync.ts";
import { getDb } from "../../db.ts";
import { parseJsonBodyOrNull } from "./guards.ts";

/**
 * Catálogo de palabras clave (ADR-0042 / #384). La consulta y el alta son
 * curator+; modificar, fusionar, retirar y borrar entradas existentes es
 * admin, según el apartado 8 de #384. El router exige curator (admin/index.ts)
 * y cada mutación lo comprueba otra vez.
 */
const keywordAdminRoutes = new Hono<AuthEnv>();

function requireAdmin(c: Context<AuthEnv>) {
	return hasMinRole(getCurrentUser(c).role, "admin");
}

keywordAdminRoutes.get("/", async (c) => {
	const data = await repo.listAdminCatalogKeywords(getDb().db);
	return c.json({ data });
});

keywordAdminRoutes.post("/", async (c) => {
	const user = getCurrentUser(c);
	const body = await parseJsonBodyOrNull<{
		label?: unknown;
		aliases?: unknown;
		confirm?: unknown;
	}>(c);
	if (typeof body?.label !== "string") {
		return c.json({ error: "La denominación es obligatoria" }, 400);
	}
	if (body.confirm !== true) {
		return c.json({ error: "Confirma el alta de la palabra clave" }, 400);
	}
	await ensureCurrentUser(user);
	const result = await repo.createCatalogKeyword(getDb().db, {
		label: body.label,
		aliases: Array.isArray(body.aliases)
			? body.aliases.filter(
					(alias): alias is string => typeof alias === "string",
				)
			: [],
		createdBy: user.id,
	});
	if (result.status === "invalid") {
		return c.json({ error: "La denominación es obligatoria" }, 400);
	}
	if (result.status === "duplicate") {
		return c.json(
			{
				error: "Ya existe una palabra clave con esa denominación",
				keyword: result.keyword,
			},
			409,
		);
	}
	return c.json(result.keyword, 201);
});

keywordAdminRoutes.patch("/:id", async (c) => {
	if (!requireAdmin(c)) return c.json({ error: "Forbidden" }, 403);
	const id = c.req.param("id");
	const body = await parseJsonBodyOrNull<Record<string, unknown>>(c);
	if (!body) return c.json({ error: "Cuerpo de la petición no válido" }, 400);

	const result = await repo.updateCatalogKeyword(getDb().db, id, {
		label: body.label,
		aliases: body.aliases,
		retired: body.retired,
	});
	if (result.status === "not_found") {
		return c.json({ error: repo.KEYWORD_ADMIN_MESSAGES.notFound }, 404);
	}
	if (result.status === "invalid") {
		return c.json({ error: result.message }, 400);
	}
	if (result.status === "duplicate") {
		return c.json(
			{
				error: repo.KEYWORD_ADMIN_MESSAGES.duplicate,
				keyword: result.keyword,
			},
			409,
		);
	}
	const user = getCurrentUser(c);
	await logActivity({
		userId: user.id,
		type: "keyword_updated",
		description: `Actualizaste la palabra clave «${result.keyword.label}»`,
		metadata: { keywordId: id, updates: body },
	});
	return c.json(result.keyword);
});

keywordAdminRoutes.post("/merge", async (c) => {
	if (!requireAdmin(c)) return c.json({ error: "Forbidden" }, 403);
	const body = await parseJsonBodyOrNull<{
		sourceId?: unknown;
		targetId?: unknown;
	}>(c);
	if (typeof body?.sourceId !== "string" || typeof body.targetId !== "string") {
		return c.json({ error: "sourceId y targetId son obligatorios" }, 400);
	}
	try {
		const result = await repo.mergeCatalogKeywords(
			getDb().db,
			body.sourceId,
			body.targetId,
		);
		await logActivity({
			userId: getCurrentUser(c).id,
			type: "keyword_merged",
			description: `Fusionaste la palabra clave ${body.sourceId} en ${body.targetId}`,
			metadata: {
				sourceId: body.sourceId,
				targetId: body.targetId,
				reassigned: result.reassigned,
			},
		});
		return c.json(result);
	} catch (err) {
		// Otra fusión o borrado cambió alguno de los términos mientras tanto (#756).
		if (err instanceof repo.TagConflictError) {
			return c.json({ error: err.message }, 409);
		}
		if (err instanceof repo.TagNotFoundError) {
			return c.json({ error: repo.KEYWORD_ADMIN_MESSAGES.notFound }, 404);
		}
		if (err instanceof repo.TagMergeError) {
			return c.json({ error: err.message }, 400);
		}
		throw err;
	}
});

keywordAdminRoutes.delete("/:id", async (c) => {
	if (!requireAdmin(c)) return c.json({ error: "Forbidden" }, 403);
	const id = c.req.param("id");
	const result = await repo.deleteCatalogKeyword(getDb().db, id);
	if (result.status === "not_found") {
		return c.json({ error: repo.KEYWORD_ADMIN_MESSAGES.notFound }, 404);
	}
	if (result.status === "in_use") {
		return c.json(
			{
				error: repo.KEYWORD_ADMIN_MESSAGES.inUse,
				resources: result.resources,
				collections: result.collections,
				communities: result.communities,
				synonyms: result.synonyms,
			},
			409,
		);
	}
	await logActivity({
		userId: getCurrentUser(c).id,
		type: "keyword_deleted",
		description: `Borraste la palabra clave ${id}`,
		metadata: { keywordId: id },
	});
	return c.json({ ok: true });
});

export { keywordAdminRoutes };
