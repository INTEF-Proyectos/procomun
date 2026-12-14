import { describe, expect, test } from "bun:test";
import {
	accountActivityReference,
	accountRemovalDeadline,
	addDays,
	isAccountInactive,
	isAutoWithdrawnDraftExpired,
	isNeverPublishedDraftExpired,
	isResourceInactive,
	parseLaunchDate,
	resourceActivityReference,
	shiftMonths,
	withdrawalDeletionDeadline,
} from "./maintenance-policy.ts";

/*
 * Política de mantenimiento (#664). El reloj siempre se pasa como dato para
 * probar los límites exactos: 12 meses sin visitas, 90 días de borrador y
 * 6 meses de cuenta inactiva.
 */

const NOW = new Date("2026-12-14T09:00:00.000Z");
const LAUNCH = new Date("2026-01-10T00:00:00.000Z");

describe("aritmética de fechas", () => {
	test("resta meses de calendario", () => {
		expect(shiftMonths(new Date("2026-12-14T09:00:00Z"), -12)).toEqual(
			new Date("2025-12-14T09:00:00Z"),
		);
		expect(shiftMonths(new Date("2026-03-31T00:00:00Z"), -1)).toEqual(
			new Date("2026-03-03T00:00:00Z"),
		);
	});

	test("resta días", () => {
		expect(addDays(new Date("2026-12-14T09:00:00Z"), -90)).toEqual(
			new Date("2026-09-15T09:00:00Z"),
		);
	});

	test("lee la fecha de puesta en producción en ISO corto o completo", () => {
		expect(parseLaunchDate("2026-01-10")).toEqual(LAUNCH);
		expect(parseLaunchDate("2026-01-10T00:00:00Z")).toEqual(LAUNCH);
		expect(parseLaunchDate("")).toBeNull();
		expect(parseLaunchDate("no es una fecha")).toBeNull();
	});
});

describe("recursos publicados sin visitas", () => {
	test("la última visita manda sobre la publicación", () => {
		expect(
			resourceActivityReference({
				lastViewedAt: new Date("2026-11-01T00:00:00Z"),
				publishedAt: new Date("2024-01-01T00:00:00Z"),
				launchDate: LAUNCH,
			}),
		).toEqual(new Date("2026-11-01T00:00:00Z"));
	});

	test("una republicación reciente reinicia el plazo", () => {
		expect(
			resourceActivityReference({
				lastViewedAt: new Date("2024-01-01T00:00:00Z"),
				publishedAt: new Date("2026-12-01T00:00:00Z"),
				launchDate: LAUNCH,
			}),
		).toEqual(new Date("2026-12-01T00:00:00Z"));
	});

	test("sin fechas históricas se usa la puesta en producción", () => {
		expect(
			resourceActivityReference({
				lastViewedAt: null,
				publishedAt: null,
				launchDate: LAUNCH,
			}),
		).toEqual(LAUNCH);
		expect(
			resourceActivityReference({
				lastViewedAt: null,
				publishedAt: null,
				launchDate: null,
			}),
		).toBeNull();
	});

	test("12 meses justos ya retiran; un milisegundo menos, no", () => {
		const reference = shiftMonths(NOW, -12);
		expect(
			isResourceInactive({
				lastViewedAt: reference,
				publishedAt: null,
				launchDate: null,
				now: NOW,
			}),
		).toBe(true);
		expect(
			isResourceInactive({
				lastViewedAt: new Date(reference.getTime() + 1),
				publishedAt: null,
				launchDate: null,
				now: NOW,
			}),
		).toBe(false);
	});

	test("sin referencia no se retira nada", () => {
		expect(
			isResourceInactive({
				lastViewedAt: null,
				publishedAt: null,
				launchDate: null,
				now: NOW,
			}),
		).toBe(false);
	});
});

describe("borradores", () => {
	test("la fecha límite de republicación es la retirada más 90 días", () => {
		expect(
			withdrawalDeletionDeadline({
				autoWithdrawnAt: new Date("2026-09-15T09:00:00Z"),
				notifiedAt: new Date("2026-09-15T09:00:00Z"),
			}),
		).toEqual(new Date("2026-12-14T09:00:00Z"));
	});

	test("un borrador retirado y avisado se elimina a los 90 días justos", () => {
		const withdrawnAt = addDays(NOW, -90);
		expect(
			isAutoWithdrawnDraftExpired({
				autoWithdrawnAt: withdrawnAt,
				notifiedAt: withdrawnAt,
				now: NOW,
			}),
		).toBe(true);
		expect(
			isAutoWithdrawnDraftExpired({
				autoWithdrawnAt: new Date(withdrawnAt.getTime() + 1),
				notifiedAt: new Date(withdrawnAt.getTime() + 1),
				now: NOW,
			}),
		).toBe(false);
	});

	test("sin aviso enviado no se elimina aunque hayan pasado 90 días", () => {
		expect(
			isAutoWithdrawnDraftExpired({
				autoWithdrawnAt: addDays(NOW, -200),
				notifiedAt: null,
				now: NOW,
			}),
		).toBe(false);
		expect(
			withdrawalDeletionDeadline({
				autoWithdrawnAt: addDays(NOW, -200),
				notifiedAt: null,
			}),
		).toBeNull();
	});

	test("un aviso tardío da 90 días desde el aviso, no desde la retirada", () => {
		expect(
			isAutoWithdrawnDraftExpired({
				autoWithdrawnAt: addDays(NOW, -200),
				notifiedAt: addDays(NOW, -30),
				now: NOW,
			}),
		).toBe(false);
		expect(
			isAutoWithdrawnDraftExpired({
				autoWithdrawnAt: addDays(NOW, -200),
				notifiedAt: addDays(NOW, -90),
				now: NOW,
			}),
		).toBe(true);
	});

	test("una republicación posterior saca el borrador de la eliminación", () => {
		expect(
			isAutoWithdrawnDraftExpired({
				autoWithdrawnAt: addDays(NOW, -120),
				notifiedAt: addDays(NOW, -120),
				publishedAt: addDays(NOW, -100),
				now: NOW,
			}),
		).toBe(false);
	});

	test("un borrador que nunca se publicó se elimina a los 90 días de su creación", () => {
		expect(
			isNeverPublishedDraftExpired({
				createdAt: addDays(NOW, -90),
				publishedAt: null,
				autoWithdrawnAt: null,
				now: NOW,
			}),
		).toBe(true);
		expect(
			isNeverPublishedDraftExpired({
				createdAt: addDays(NOW, -89),
				publishedAt: null,
				autoWithdrawnAt: null,
				now: NOW,
			}),
		).toBe(false);
	});

	test("un borrador que alguna vez se publicó o se retiró no entra como «nunca publicado»", () => {
		const createdAt = addDays(NOW, -200);
		expect(
			isNeverPublishedDraftExpired({
				createdAt,
				publishedAt: new Date("2026-06-01T00:00:00Z"),
				autoWithdrawnAt: null,
				now: NOW,
			}),
		).toBe(false);
		expect(
			isNeverPublishedDraftExpired({
				createdAt,
				publishedAt: null,
				autoWithdrawnAt: new Date("2026-09-15T00:00:00Z"),
				now: NOW,
			}),
		).toBe(false);
	});
});

describe("cuentas inactivas", () => {
	test("el último acceso manda; sin él, la puesta en producción o el alta", () => {
		expect(
			accountActivityReference({
				lastLoginAt: new Date("2026-11-01T00:00:00Z"),
				createdAt: new Date("2025-01-01T00:00:00Z"),
				launchDate: LAUNCH,
			}),
		).toEqual(new Date("2026-11-01T00:00:00Z"));
		expect(
			accountActivityReference({
				lastLoginAt: null,
				createdAt: new Date("2025-01-01T00:00:00Z"),
				launchDate: LAUNCH,
			}),
		).toEqual(LAUNCH);
		expect(
			accountActivityReference({
				lastLoginAt: null,
				createdAt: new Date("2026-10-01T00:00:00Z"),
				launchDate: LAUNCH,
			}),
		).toEqual(new Date("2026-10-01T00:00:00Z"));
	});

	test("más de 6 meses sin acceso; a los 6 meses justos todavía no", () => {
		const cutoff = shiftMonths(NOW, -6);
		expect(
			isAccountInactive({
				lastLoginAt: cutoff,
				createdAt: new Date("2025-01-01T00:00:00Z"),
				launchDate: LAUNCH,
				now: NOW,
			}),
		).toBe(false);
		expect(
			isAccountInactive({
				lastLoginAt: new Date(cutoff.getTime() - 1),
				createdAt: new Date("2025-01-01T00:00:00Z"),
				launchDate: LAUNCH,
				now: NOW,
			}),
		).toBe(true);
	});

	test("el aviso se manda 30 días antes de la baja", () => {
		expect(accountRemovalDeadline(new Date("2026-11-14T09:00:00Z"))).toEqual(
			NOW,
		);
	});
});
