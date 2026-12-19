import { describe, expect, test } from "bun:test";
import {
	ANNOUNCEMENT_SETTING_KEYS,
	announcementAfterSave,
	announcementChanges,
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

describe("announcementChanges (#757)", () => {
	const loaded = {
		enabled: true,
		title: "Aviso",
		message: "Mensaje",
		variant: "info" as const,
	};

	test("si solo cambia el mensaje, no reenvía el estado ni el resto de campos", () => {
		expect(
			announcementChanges(loaded, { ...loaded, message: "Mensaje nuevo" }),
		).toEqual({ [ANNOUNCEMENT_SETTING_KEYS.message]: "Mensaje nuevo" });
	});

	test("un cambio explícito del estado se envía", () => {
		expect(announcementChanges(loaded, { ...loaded, enabled: false })).toEqual({
			[ANNOUNCEMENT_SETTING_KEYS.enabled]: "false",
		});
	});

	test("sin cambios devuelve un objeto vacío", () => {
		expect(announcementChanges(loaded, { ...loaded })).toEqual({});
	});

	test("los espacios de los extremos no cuentan como cambio", () => {
		expect(
			announcementChanges(loaded, { ...loaded, title: "  Aviso  " }),
		).toEqual({});
	});

	test("volver al valor cargado deja de contar como cambio", () => {
		const edited = { ...loaded, enabled: false };
		expect(announcementChanges(loaded, { ...edited, enabled: true })).toEqual(
			{},
		);
	});
});

describe("announcementAfterSave (#757)", () => {
	const submitted = {
		enabled: true,
		title: "Aviso",
		message: "Mensaje nuevo",
		variant: "info" as const,
	};

	test("muestra lo que quedó guardado, incluido lo que cambió otra sesión", () => {
		const saved = { ...submitted, enabled: false };
		expect(announcementAfterSave(saved, submitted, submitted)).toEqual(saved);
	});

	test("conserva lo que se editó mientras se guardaba", () => {
		const saved = { ...submitted, enabled: false };
		const current = { ...submitted, title: "Título tecleado después" };
		expect(announcementAfterSave(saved, submitted, current)).toEqual({
			...saved,
			title: "Título tecleado después",
		});
	});
});
