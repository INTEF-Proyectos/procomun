import * as repo from "@procomun/db/repository";
import { Hono } from "hono";
import {
	assertAnnouncementConsistency,
	normalizeAnnouncementSetting,
} from "../../announcements.ts";
import { type AuthEnv, requireRole } from "../../auth/middleware.ts";
import { getDb } from "../../db.ts";

const settingsRoutes = new Hono<AuthEnv>();

settingsRoutes.use("*", requireRole("admin"));

settingsRoutes.get("/", async (c) => {
	const settings = await repo.getAllSettings(getDb().db);
	return c.json(settings);
});

settingsRoutes.put("/", async (c) => {
	const body = await c.req.json<Record<string, unknown>>();
	const rawEntries = Object.entries(body);
	if (rawEntries.length === 0) {
		return c.json({ error: "Se requiere al menos una configuración" }, 400);
	}

	const current = await repo.getAllSettings(getDb().db);
	let entries: { key: string; value: string }[];
	try {
		// #720: los avisos de portada se validan antes de guardarse; el resto de
		// claves (umbrales de badges) pasan tal cual.
		entries = rawEntries.map(([key, value]) => ({
			key,
			value: normalizeAnnouncementSetting(key, String(value)),
		}));
		const merged = { ...current };
		for (const entry of entries) merged[entry.key] = entry.value;
		assertAnnouncementConsistency(merged);
	} catch (error) {
		return c.json(
			{
				error:
					error instanceof Error ? error.message : "Configuración no válida",
			},
			400,
		);
	}

	await repo.upsertSettings(getDb().db, entries);
	const updated = await repo.getAllSettings(getDb().db);
	return c.json(updated);
});

export { settingsRoutes };
