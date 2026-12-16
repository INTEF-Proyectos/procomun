import { describe, expect, test } from "bun:test";
import {
	ANNOUNCEMENT_MESSAGE_MAX,
	ANNOUNCEMENT_SETTINGS,
	ANNOUNCEMENT_TITLE_MAX,
	assertAnnouncementConsistency,
	normalizeAnnouncementSetting,
	parseAnnouncement,
} from "./announcements.ts";

describe("parseAnnouncement", () => {
	test("sin configuración el aviso está desactivado", () => {
		expect(parseAnnouncement({})).toEqual({
			enabled: false,
			title: "",
			message: "",
			variant: "info",
		});
	});

	test("devuelve el aviso activo con los textos recortados", () => {
		const announcement = parseAnnouncement({
			[ANNOUNCEMENT_SETTINGS.enabled]: "true",
			[ANNOUNCEMENT_SETTINGS.title]: "  Mantenimiento  ",
			[ANNOUNCEMENT_SETTINGS.message]: "  El servicio no estará disponible.  ",
			[ANNOUNCEMENT_SETTINGS.variant]: "warning",
		});

		expect(announcement).toEqual({
			enabled: true,
			title: "Mantenimiento",
			message: "El servicio no estará disponible.",
			variant: "warning",
		});
	});

	test("una variante desconocida cae en informativo", () => {
		const announcement = parseAnnouncement({
			[ANNOUNCEMENT_SETTINGS.enabled]: "true",
			[ANNOUNCEMENT_SETTINGS.title]: "Aviso",
			[ANNOUNCEMENT_SETTINGS.message]: "Mensaje",
			[ANNOUNCEMENT_SETTINGS.variant]: "peligro",
		});

		expect(announcement.variant).toBe("info");
	});

	test("no se muestra un aviso activado sin título o sin mensaje", () => {
		expect(
			parseAnnouncement({
				[ANNOUNCEMENT_SETTINGS.enabled]: "true",
				[ANNOUNCEMENT_SETTINGS.title]: "Solo título",
			}).enabled,
		).toBe(false);
		expect(
			parseAnnouncement({
				[ANNOUNCEMENT_SETTINGS.enabled]: "true",
				[ANNOUNCEMENT_SETTINGS.message]: "Solo mensaje",
			}).enabled,
		).toBe(false);
	});

	test("cuando está desactivado no expone el contenido guardado", () => {
		const announcement = parseAnnouncement({
			[ANNOUNCEMENT_SETTINGS.enabled]: "false",
			[ANNOUNCEMENT_SETTINGS.title]: "Borrador",
			[ANNOUNCEMENT_SETTINGS.message]: "Sin publicar",
		});

		expect(announcement).toEqual({
			enabled: false,
			title: "",
			message: "",
			variant: "info",
		});
	});
});

describe("normalizeAnnouncementSetting", () => {
	test("deja intactas las claves que no son de avisos", () => {
		expect(normalizeAnnouncementSetting("badge_novedad_days", " 15 ")).toBe(
			" 15 ",
		);
	});

	test("normaliza el interruptor a true/false", () => {
		expect(
			normalizeAnnouncementSetting(ANNOUNCEMENT_SETTINGS.enabled, " TRUE "),
		).toBe("true");
		expect(
			normalizeAnnouncementSetting(ANNOUNCEMENT_SETTINGS.enabled, "false"),
		).toBe("false");
		expect(() =>
			normalizeAnnouncementSetting(ANNOUNCEMENT_SETTINGS.enabled, "sí"),
		).toThrow();
	});

	test("recorta los textos y quita caracteres de control", () => {
		expect(
			normalizeAnnouncementSetting(
				ANNOUNCEMENT_SETTINGS.title,
				"  Aviso\u0000 de prueba  ",
			),
		).toBe("Aviso de prueba");
	});

	test("rechaza textos por encima del límite", () => {
		expect(() =>
			normalizeAnnouncementSetting(
				ANNOUNCEMENT_SETTINGS.title,
				"x".repeat(ANNOUNCEMENT_TITLE_MAX + 1),
			),
		).toThrow();
		expect(() =>
			normalizeAnnouncementSetting(
				ANNOUNCEMENT_SETTINGS.message,
				"x".repeat(ANNOUNCEMENT_MESSAGE_MAX + 1),
			),
		).toThrow();
	});

	test("rechaza variantes fuera del catálogo", () => {
		expect(() =>
			normalizeAnnouncementSetting(ANNOUNCEMENT_SETTINGS.variant, "peligro"),
		).toThrow();
		expect(
			normalizeAnnouncementSetting(
				ANNOUNCEMENT_SETTINGS.variant,
				"maintenance",
			),
		).toBe("maintenance");
	});
});

describe("assertAnnouncementConsistency", () => {
	test("no se puede activar un aviso sin título ni mensaje", () => {
		expect(() =>
			assertAnnouncementConsistency({
				[ANNOUNCEMENT_SETTINGS.enabled]: "true",
				[ANNOUNCEMENT_SETTINGS.title]: "Mantenimiento",
			}),
		).toThrow();
	});

	test("acepta un aviso activo completo y uno desactivado vacío", () => {
		expect(() =>
			assertAnnouncementConsistency({
				[ANNOUNCEMENT_SETTINGS.enabled]: "true",
				[ANNOUNCEMENT_SETTINGS.title]: "Mantenimiento",
				[ANNOUNCEMENT_SETTINGS.message]: "Volvemos en una hora.",
			}),
		).not.toThrow();
		expect(() =>
			assertAnnouncementConsistency({
				[ANNOUNCEMENT_SETTINGS.enabled]: "false",
			}),
		).not.toThrow();
	});
});
