import { describe, expect, test } from "bun:test";
import {
	BADGE_SETTING_KEYS,
	badgeSettingsFromSettings,
	badgeSettingsToSettings,
	DEFAULT_BADGE_SETTINGS,
} from "./badge-settings.ts";

describe("ajustes de badges (#750)", () => {
	test("la carga solo toma las cuatro claves de badges", () => {
		const loaded = badgeSettingsFromSettings({
			badge_novedad_days: "45",
			badge_destacado_min_ratings: "7",
			badge_destacado_min_avg: "4.7",
			badge_destacado_min_favorites: "9",
			announcement_enabled: "true",
			announcement_title: "Aviso de portada",
		});

		expect(loaded).toEqual({
			badge_novedad_days: "45",
			badge_destacado_min_ratings: "7",
			badge_destacado_min_avg: "4.7",
			badge_destacado_min_favorites: "9",
		});
		expect(Object.keys(loaded).sort()).toEqual([...BADGE_SETTING_KEYS].sort());
	});

	test("guardar un umbral no revierte un aviso cambiado desde otra pestaña", () => {
		// Estado del servidor: umbrales y aviso de portada.
		const server: Record<string, string> = {
			...DEFAULT_BADGE_SETTINGS,
			announcement_title: "Aviso antiguo",
		};
		// El formulario carga lo que había...
		const form = badgeSettingsFromSettings(server);
		// ...otra pestaña cambia el aviso...
		server.announcement_title = "Aviso nuevo";
		// ...y se guarda un umbral. La API hace upsert de lo recibido.
		Object.assign(
			server,
			badgeSettingsToSettings({ ...form, badge_novedad_days: "60" }),
		);

		expect(server.announcement_title).toBe("Aviso nuevo");
		expect(server.badge_novedad_days).toBe("60");
	});

	test("un umbral ausente en la respuesta cae al valor por defecto", () => {
		expect(badgeSettingsFromSettings({ badge_novedad_days: "45" })).toEqual({
			...DEFAULT_BADGE_SETTINGS,
			badge_novedad_days: "45",
		});
	});
});
