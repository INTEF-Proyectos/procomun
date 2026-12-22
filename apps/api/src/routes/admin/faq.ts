import * as repo from "@procomun/db/repository";
import { Hono } from "hono";
import { logActivity } from "../../activity/log.ts";
import { type AuthEnv, requireRole } from "../../auth/middleware.ts";
import { getCurrentUser } from "../../auth/roles.ts";
import { getDb } from "../../db.ts";
import {
	FaqValidationError,
	parseFaqChanges,
	parseNewFaqEntry,
} from "../../faq.ts";
import { parseJsonBodyOrNull } from "./guards.ts";

const NOT_FOUND = "La pregunta ya no existe";

/** Frequently asked questions of the help page (#807). Admin only. */
const faqAdminRoutes = new Hono<AuthEnv>();

faqAdminRoutes.use("*", requireRole("admin"));

faqAdminRoutes.onError((error, c) => {
	if (error instanceof FaqValidationError) {
		return c.json({ error: error.message }, 400);
	}
	throw error;
});

faqAdminRoutes.get("/", async (c) => {
	return c.json({ data: await repo.listFaqEntries(getDb().db) });
});

faqAdminRoutes.post("/", async (c) => {
	const input = parseNewFaqEntry(await parseJsonBodyOrNull(c));
	const entry = await repo.createFaqEntry(getDb().db, input);
	await logActivity({
		userId: getCurrentUser(c).id,
		type: "faq_created",
		description: `Creaste la pregunta frecuente «${entry.question}»`,
		metadata: { faqId: entry.id },
	});
	return c.json(entry, 201);
});

faqAdminRoutes.put("/order", async (c) => {
	const body = await parseJsonBodyOrNull<{ ids?: unknown }>(c);
	const ids = body?.ids;
	if (
		!Array.isArray(ids) ||
		!ids.every((id): id is string => typeof id === "string") ||
		new Set(ids).size !== ids.length
	) {
		return c.json(
			{ error: "Envía la lista completa de preguntas, sin repetir ninguna" },
			400,
		);
	}
	const entries = await repo.reorderFaqEntries(getDb().db, ids);
	if (!entries) {
		return c.json(
			{
				error:
					"La lista de preguntas ha cambiado mientras la ordenabas. Revisa cómo está ahora y vuelve a intentarlo.",
			},
			409,
		);
	}
	await logActivity({
		userId: getCurrentUser(c).id,
		type: "faq_reordered",
		description: "Cambiaste el orden de las preguntas frecuentes",
		metadata: { ids },
	});
	return c.json({ data: entries });
});

faqAdminRoutes.patch("/:id", async (c) => {
	const id = c.req.param("id");
	const changes = parseFaqChanges(await parseJsonBodyOrNull(c));
	if (Object.keys(changes).length === 0) {
		return c.json({ error: "No hay cambios que guardar" }, 400);
	}
	const entry = await repo.updateFaqEntry(getDb().db, id, changes);
	if (!entry) return c.json({ error: NOT_FOUND }, 404);
	await logActivity({
		userId: getCurrentUser(c).id,
		type: "faq_updated",
		description: `Actualizaste la pregunta frecuente «${entry.question}»`,
		metadata: { faqId: id, updates: changes },
	});
	return c.json(entry);
});

faqAdminRoutes.delete("/:id", async (c) => {
	const id = c.req.param("id");
	if (!(await repo.deleteFaqEntry(getDb().db, id))) {
		return c.json({ error: NOT_FOUND }, 404);
	}
	await logActivity({
		userId: getCurrentUser(c).id,
		type: "faq_deleted",
		description: "Borraste una pregunta frecuente",
		metadata: { faqId: id },
	});
	return c.json({ ok: true });
});

export { faqAdminRoutes };
