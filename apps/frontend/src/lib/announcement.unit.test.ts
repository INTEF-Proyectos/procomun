import { describe, expect, test } from "bun:test";
import {
	ANNOUNCEMENT_SETTING_KEYS,
	announcementFromSettings,
	announcementToSettings,
	DEFAULT_ANNOUNCEMENT,
} from "./announcement.ts";

describe("announcementFromSettings (#720)", () => {
	test("sin configuración devuelve el aviso desactivado por defecto", () => {
		expect(announcementFromSettings({})).toEqual(DEFAULT_ANNOUNCEMENT);
	});

	test("lee las claves guardadas y cae en informativo si la variante no existe", () => {
		expect(
			announcementFromSettings({
				[ANNOUNCEMENT_SETTING_KEYS.enabled]: "true",
				[ANNOUNCEMENT_SETTING_KEYS.title]: "Mantenimiento",
				[ANNOUNCEMENT_SETTING_KEYS.message]: "Volvemos en una hora.",
				[ANNOUNCEMENT_SETTING_KEYS.variant]: "peligro",
			}),
		).toEqual({
			enabled: true,
			title: "Mantenimiento",
			message: "Volvemos en una hora.",
			variant: "info",
		});
	});

	test("solo está activo con el interruptor a true", () => {
		expect(
			announcementFromSettings({
				[ANNOUNCEMENT_SETTING_KEYS.enabled]: "false",
				[ANNOUNCEMENT_SETTING_KEYS.title]: "Borrador",
			}).enabled,
		).toBe(false);
	});
});

describe("announcementToSettings (#720)", () => {
	test("serializa el aviso completo con los textos recortados", () => {
		expect(
			announcementToSettings({
				enabled: true,
				title: "  Aviso  ",
				message: "  Mensaje  ",
				variant: "warning",
			}),
		).toEqual({
			[ANNOUNCEMENT_SETTING_KEYS.enabled]: "true",
			[ANNOUNCEMENT_SETTING_KEYS.title]: "Aviso",
			[ANNOUNCEMENT_SETTING_KEYS.message]: "Mensaje",
			[ANNOUNCEMENT_SETTING_KEYS.variant]: "warning",
		});
	});

	test("ida y vuelta conserva el aviso", () => {
		const announcement = {
			enabled: true,
			title: "Aviso",
			message: "Mensaje",
			variant: "maintenance" as const,
		};
		expect(
			announcementFromSettings(announcementToSettings(announcement)),
		).toEqual(announcement);
	});
});
