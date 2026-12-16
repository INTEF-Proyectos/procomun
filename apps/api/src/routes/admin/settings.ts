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

	let entries: { key: string; value: string }[];
	try {
		// #720: los avisos de portada se normalizan antes de guardarse; el resto
		// de claves (umbrales de badges) pasan tal cual.
		entries = rawEntries.map(([key, value]) => ({
			key,
			value: normalizeAnnouncementSetting(key, String(value)),
		}));
	} catch (error) {
		return c.json(
			{
				error:
					error instanceof Error ? error.message : "Configuración no válida",
			},
			400,
		);
	}

	try {
		// #724: la lectura, la validación del aviso resultante y la escritura van
		// en una transacción serializada por el repositorio. Una lectura pública
		// concurrente ve el aviso anterior entero o el nuevo entero, y dos
		// guardados a la vez se aplican uno tras otro, no sobre el mismo estado.
		const updated = await repo.updateSettings(
			getDb().db,
			entries,
			assertAnnouncementConsistency,
		);
		return c.json(updated);
	} catch (error) {
		if (error instanceof repo.SettingsValidationError) {
			return c.json({ error: error.message }, 400);
		}
		throw error;
	}
});

export { settingsRoutes };
