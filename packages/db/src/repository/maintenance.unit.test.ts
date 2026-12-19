import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { addDays } from "../maintenance-policy.ts";
import {
	createResource,
	ensureUser,
	getMaintenanceRun,
	updateEditorialStatus,
} from "../repository.ts";
import * as schema from "../schema/index.ts";
import { createTables } from "../setup.ts";
import {
	createAccountRemovalNotice,
	deleteStaleAccountNotices,
	finishMaintenanceRun,
	getAccountRemovalNotice,
	listAccountRemovalNoticeCandidates,
	listDueAccountRemovals,
	listInactivePublishedResources,
	listPendingWithdrawalNotices,
	markWithdrawalNotified,
	purgeExpiredAccountRemovalRecords,
	removeAccountForMaintenance,
	startMaintenanceRun,
	touchMaintenanceRun,
	withdrawResourceForInactivity,
} from "./maintenance.ts";
import {
	listAutoWithdrawnDraftsForDeletion,
	listNeverPublishedDraftsForDeletion,
	purgeExpiredDraft,
} from "./resource-purge.ts";
import type { DrizzleDB } from "./shared.ts";

/*
 * Mantenimiento de recursos y cuentas (#664) contra PGlite. Nunca se ejecuta
 * contra datos reales y todas las fechas se fijan a mano.
 */

const NOW = new Date("2026-12-14T09:00:00.000Z");
const LAUNCH = new Date("2025-01-10T00:00:00.000Z");

describe("mantenimiento de recursos y cuentas (#664)", () => {
	let client: PGlite;
	let db: DrizzleDB;

	beforeEach(async () => {
		client = new PGlite();
		await createTables(client);
		db = drizzle(client, { schema }) as unknown as DrizzleDB;
	});

	afterEach(async () => {
		await client.close();
	});

	async function makeUser(
		label: string,
		data: {
			role?: string;
			lastLoginAt?: Date | null;
			createdAt?: Date;
			isActive?: boolean;
		} = {},
	) {
		const id = crypto.randomUUID();
		await ensureUser(db, {
			id,
			email: `${label}-${id}@example.test`,
			name: `Cuenta ${label}`,
			role: data.role ?? "author",
		});
		await db
			.update(schema.user)
			.set({
				lastLoginAt: data.lastLoginAt ?? null,
				createdAt: data.createdAt ?? new Date("2024-01-01T00:00:00Z"),
				isActive: data.isActive ?? true,
			})
			.where(eq(schema.user.id, id));
		return id;
	}

	async function makeResource(
		label: string,
		data: {
			status?: string;
			createdBy?: string;
			createdAt?: Date;
			publishedAt?: Date | null;
			autoWithdrawnAt?: Date | null;
			autoWithdrawalNotifiedAt?: Date | null;
			lastViewedAt?: Date | null;
		} = {},
	) {
		const created = await createResource(db, {
			title: `Recurso ${label} ${crypto.randomUUID()}`,
			description: "descripción",
			language: "es",
			license: "cc-by",
			resourceType: "documento",
			createdBy: data.createdBy,
			editorialStatus: data.status ?? "published",
		});
		await db
			.update(schema.resources)
			.set({
				createdAt: data.createdAt ?? new Date("2024-01-01T00:00:00Z"),
				publishedAt: data.publishedAt ?? null,
				autoWithdrawnAt: data.autoWithdrawnAt ?? null,
				autoWithdrawalNotifiedAt: data.autoWithdrawalNotifiedAt ?? null,
			})
			.where(eq(schema.resources.id, created.id));
		if (data.lastViewedAt) {
			await db.insert(schema.resourceViewCounts).values({
				resourceId: created.id,
				viewCount: 1,
				lastViewedAt: data.lastViewedAt,
			});
		}
		return created;
	}

	async function resourceRow(id: string) {
		const [row] = await db
			.select()
			.from(schema.resources)
			.where(eq(schema.resources.id, id));
		return row;
	}

	describe("regla 1: recursos publicados sin visitas", () => {
		test("retira a los 12 meses y registra motivo, fecha y sello retirado", async () => {
			const owner = await makeUser("titular");
			const old = await makeResource("antiguo", {
				createdBy: owner,
				lastViewedAt: addDays(NOW, -400),
			});
			const withdrawn = await withdrawResourceForInactivity(db, {
				id: old.id,
				now: NOW,
				launchDate: LAUNCH,
			});
			expect(withdrawn?.id).toBe(old.id);
			const row = await resourceRow(old.id);
			expect(row?.editorialStatus).toBe("draft");
			expect(row?.autoWithdrawnAt).toEqual(NOW);
			expect(row?.autoWithdrawalReason).toBe("inactivity");
			expect(row?.autoWithdrawalNotifiedAt).toBeNull();
		});

		test("una visita reciente lo mantiene publicado", async () => {
			const recent = await makeResource("reciente", {
				lastViewedAt: addDays(NOW, -300),
			});
			expect(
				await withdrawResourceForInactivity(db, {
					id: recent.id,
					now: NOW,
					launchDate: LAUNCH,
				}),
			).toBeNull();
			expect((await resourceRow(recent.id))?.editorialStatus).toBe("published");
		});

		test("una republicación reciente reinicia el plazo", async () => {
			const republished = await makeResource("republicado", {
				publishedAt: addDays(NOW, -30),
				lastViewedAt: null,
			});
			expect(
				await withdrawResourceForInactivity(db, {
					id: republished.id,
					now: NOW,
					launchDate: LAUNCH,
				}),
			).toBeNull();
		});

		test("sin fechas históricas cuenta desde la puesta en producción", async () => {
			const imported = await makeResource("importado");
			expect(
				(
					await withdrawResourceForInactivity(db, {
						id: imported.id,
						now: NOW,
						launchDate: LAUNCH,
					})
				)?.id,
			).toBe(imported.id);
			const recentLaunch = await makeResource("puesta en marcha reciente");
			expect(
				await withdrawResourceForInactivity(db, {
					id: recentLaunch.id,
					now: NOW,
					launchDate: addDays(NOW, -100),
				}),
			).toBeNull();
		});

		test("una visita durante el lote cancela la retirada al recomprobar", async () => {
			const raced = await makeResource("con visita nueva", {
				lastViewedAt: addDays(NOW, -400),
			});
			const candidates = await listInactivePublishedResources(db, {
				now: NOW,
				launchDate: LAUNCH,
				limit: 10,
			});
			expect(candidates.map((row) => row.id)).toContain(raced.id);

			// Llega una visita entre la selección y la mutación.
			await db
				.update(schema.resourceViewCounts)
				.set({ lastViewedAt: addDays(NOW, -1) })
				.where(eq(schema.resourceViewCounts.resourceId, raced.id));

			expect(
				await withdrawResourceForInactivity(db, {
					id: raced.id,
					now: NOW,
					launchDate: LAUNCH,
				}),
			).toBeNull();
			expect((await resourceRow(raced.id))?.editorialStatus).toBe("published");
		});

		test("no retira los que no están publicados", async () => {
			const review = await makeResource("en revisión", { status: "review" });
			expect(
				await withdrawResourceForInactivity(db, {
					id: review.id,
					now: NOW,
					launchDate: LAUNCH,
				}),
			).toBeNull();
		});

		test("publicar de nuevo reinicia las marcas de mantenimiento", async () => {
			const owner = await makeUser("republica");
			const resource = await makeResource("republicado a mano", {
				status: "draft",
				createdBy: owner,
				autoWithdrawnAt: addDays(NOW, -100),
			});
			await db
				.update(schema.resources)
				.set({
					autoWithdrawalReason: "inactivity",
					autoWithdrawalNotifiedAt: addDays(NOW, -99),
				})
				.where(eq(schema.resources.id, resource.id));

			await updateEditorialStatus(db, resource.id, "published", owner);

			const row = await resourceRow(resource.id);
			expect(row?.publishedAt).not.toBeNull();
			expect(row?.autoWithdrawnAt).toBeNull();
			expect(row?.autoWithdrawalReason).toBeNull();
			expect(row?.autoWithdrawalNotifiedAt).toBeNull();
		});
	});

	describe("aviso de retirada", () => {
		test("se envía una sola vez por recurso", async () => {
			const owner = await makeUser("avisada");
			const resource = await makeResource("avisado", {
				createdBy: owner,
				lastViewedAt: addDays(NOW, -400),
			});
			await withdrawResourceForInactivity(db, {
				id: resource.id,
				now: NOW,
				launchDate: LAUNCH,
			});

			const pending = await listPendingWithdrawalNotices(db, { limit: 10 });
			const row = pending.find((item) => item.id === resource.id);
			expect(row?.language).toBe("es");
			expect(row?.email).toContain("@example.test");

			expect(await markWithdrawalNotified(db, resource.id, NOW)).toBe(true);
			expect(await markWithdrawalNotified(db, resource.id, NOW)).toBe(false);
			expect(
				(await listPendingWithdrawalNotices(db, { limit: 10 })).map(
					(i) => i.id,
				),
			).not.toContain(resource.id);
		});
	});

	describe("reglas 2 y 3: borradores", () => {
		test("elimina el retirado automáticamente a los 90 días", async () => {
			const resource = await makeResource("retirado", {
				status: "draft",
				autoWithdrawnAt: addDays(NOW, -90),
				autoWithdrawalNotifiedAt: addDays(NOW, -90),
			});
			const listed = await listAutoWithdrawnDraftsForDeletion(db, {
				now: NOW,
				limit: 10,
			});
			expect(listed.map((row) => row.id)).toContain(resource.id);
			expect(
				await purgeExpiredDraft(db, {
					id: resource.id,
					kind: "auto-withdrawn",
					now: NOW,
				}),
			).not.toBeNull();
			expect(await resourceRow(resource.id)).toBeUndefined();
		});

		test("no elimina sin aviso, antes del plazo, en revisión o republicado", async () => {
			const notNotified = await makeResource("sin aviso", {
				status: "draft",
				autoWithdrawnAt: addDays(NOW, -200),
			});
			const early = await makeResource("pronto", {
				status: "draft",
				autoWithdrawnAt: addDays(NOW, -89),
				autoWithdrawalNotifiedAt: addDays(NOW, -89),
			});
			const review = await makeResource("revisión", {
				status: "review",
				autoWithdrawnAt: addDays(NOW, -120),
			});
			const republished = await makeResource("republicado", {
				status: "draft",
				autoWithdrawnAt: addDays(NOW, -120),
				publishedAt: addDays(NOW, -100),
			});
			for (const id of [notNotified.id, early.id, review.id, republished.id]) {
				expect(
					await purgeExpiredDraft(db, {
						id,
						kind: "auto-withdrawn",
						now: NOW,
					}),
				).toBeNull();
				expect(await resourceRow(id)).toBeDefined();
			}
		});

		test("elimina el borrador que nunca se publicó a los 90 días de su alta", async () => {
			const never = await makeResource("nunca publicado", {
				status: "draft",
				createdAt: addDays(NOW, -90),
			});
			expect(
				await purgeExpiredDraft(db, {
					id: never.id,
					kind: "never-published",
					now: NOW,
				}),
			).not.toBeNull();
		});

		test("no elimina el borrador manual, el retirado ni el recién creado", async () => {
			const manual = await makeResource("despublicado a mano", {
				status: "draft",
				createdAt: addDays(NOW, -300),
				publishedAt: addDays(NOW, -200),
			});
			const withdrawn = await makeResource("retirado", {
				status: "draft",
				createdAt: addDays(NOW, -300),
				autoWithdrawnAt: addDays(NOW, -100),
			});
			const fresh = await makeResource("nuevo", {
				status: "draft",
				createdAt: addDays(NOW, -89),
			});
			const listed = await listNeverPublishedDraftsForDeletion(db, {
				now: NOW,
				limit: 10,
			});
			expect(listed.map((row) => row.id)).not.toContain(manual.id);
			expect(listed.map((row) => row.id)).not.toContain(withdrawn.id);
			expect(listed.map((row) => row.id)).not.toContain(fresh.id);
			for (const id of [manual.id, withdrawn.id, fresh.id]) {
				expect(
					await purgeExpiredDraft(db, {
						id,
						kind: "never-published",
						now: NOW,
					}),
				).toBeNull();
			}
		});
	});

	describe("bloqueo de concurrencia", () => {
		test("solo una ejecución a la vez y se libera al terminar", async () => {
			const first = await startMaintenanceRun(db, { now: NOW, dryRun: false });
			expect(first).not.toBeNull();
			expect(
				await startMaintenanceRun(db, { now: NOW, dryRun: false }),
			).toBeNull();
			await finishMaintenanceRun(db, first as string, {
				now: NOW,
				status: "completed",
				counts: { withdrawn: 1 },
			});
			expect((await getMaintenanceRun(db, first as string))?.counts).toEqual({
				withdrawn: 1,
			});
			expect(
				await startMaintenanceRun(db, { now: NOW, dryRun: true }),
			).not.toBeNull();
		});

		test("una ejecución caída deja de bloquear pasado el margen", async () => {
			const stale = await startMaintenanceRun(db, {
				now: addDays(NOW, -1),
				dryRun: false,
			});
			const next = await startMaintenanceRun(db, { now: NOW, dryRun: false });
			expect(next).not.toBeNull();
			expect((await getMaintenanceRun(db, stale as string))?.status).toBe(
				"abandoned",
			);
		});

		test("una pasada larga pero viva no se abandona: manda el latido", async () => {
			const running = await startMaintenanceRun(db, {
				now: addDays(NOW, -1),
				dryRun: false,
			});
			// Lleva un día en marcha, pero sigue latiendo.
			await db
				.update(schema.maintenanceRuns)
				.set({ heartbeatAt: addDays(NOW, -0.01) })
				.where(eq(schema.maintenanceRuns.id, running as string));
			expect(
				await startMaintenanceRun(db, { now: NOW, dryRun: false }),
			).toBeNull();
			expect(await getMaintenanceRun(db, running as string)).toMatchObject({
				status: "running",
			});
		});

		test("el latido solo se renueva mientras la pasada sigue en curso", async () => {
			const running = (await startMaintenanceRun(db, {
				now: NOW,
				dryRun: false,
			})) as string;
			expect(await touchMaintenanceRun(db, running, addDays(NOW, 0.01))).toBe(
				true,
			);
			await finishMaintenanceRun(db, running, {
				now: NOW,
				status: "completed",
				counts: {},
			});
			expect(await touchMaintenanceRun(db, running, addDays(NOW, 0.02))).toBe(
				false,
			);
		});
	});

	describe("regla 4: cuentas inactivas", () => {
		test("solo cuentas sin acceso en 6 meses, sin recursos y no administradoras", async () => {
			const inactive = await makeUser("inactiva", {
				lastLoginAt: addDays(NOW, -200),
			});
			const recent = await makeUser("reciente", {
				lastLoginAt: addDays(NOW, -100),
			});
			const withResources = await makeUser("con recursos", {
				lastLoginAt: addDays(NOW, -400),
			});
			await makeResource("suyo", {
				status: "draft",
				createdBy: withResources,
			});
			const admin = await makeUser("admin", {
				role: "admin",
				lastLoginAt: addDays(NOW, -400),
			});
			const justCreated = await makeUser("recién creada", {
				lastLoginAt: null,
				createdAt: addDays(NOW, -2),
			});

			const candidates = await listAccountRemovalNoticeCandidates(db, {
				now: NOW,
				launchDate: LAUNCH,
				limit: 100,
			});
			const ids = candidates.map((row) => row.id);
			expect(ids).toContain(inactive);
			expect(ids).not.toContain(recent);
			expect(ids).not.toContain(withResources);
			expect(ids).not.toContain(admin);
			expect(ids).not.toContain(justCreated);
		});

		test("el aviso guarda 30 días y la baja solo ocurre al vencer", async () => {
			const userId = await makeUser("avisada", {
				lastLoginAt: addDays(NOW, -200),
			});
			expect(
				await createAccountRemovalNotice(db, {
					userId,
					notifiedAt: NOW,
					removeAfter: addDays(NOW, 30),
				}),
			).toBe(true);
			// Repetir el aviso no duplica ni reinicia el plazo.
			expect(
				await createAccountRemovalNotice(db, {
					userId,
					notifiedAt: addDays(NOW, 1),
					removeAfter: addDays(NOW, 31),
				}),
			).toBe(false);
			expect(
				await listDueAccountRemovals(db, {
					now: addDays(NOW, 29),
					limit: 10,
				}),
			).not.toContain(userId);
			expect(
				await listDueAccountRemovals(db, {
					now: addDays(NOW, 30),
					limit: 10,
				}),
			).toContain(userId);
		});

		test("al vencer da de baja, suprime datos personales y deja el registro mínimo", async () => {
			const userId = await makeUser("baja", {
				lastLoginAt: addDays(NOW, -200),
			});
			await createAccountRemovalNotice(db, {
				userId,
				notifiedAt: addDays(NOW, -31),
				removeAfter: addDays(NOW, -1),
			});
			const at = NOW;
			expect(
				await removeAccountForMaintenance(db, {
					userId,
					now: at,
					launchDate: LAUNCH,
				}),
			).toBe("removed");

			const [row] = await db
				.select()
				.from(schema.user)
				.where(eq(schema.user.id, userId));
			expect(row?.name).toBeNull();
			expect(row?.email).toBe(`deleted-${userId}@invalid.local`);
			expect(row?.deletedAt).toEqual(at);
			expect(await getAccountRemovalNotice(db, userId)).toBeNull();

			const [removal] = await db
				.select()
				.from(schema.accountRemovals)
				.where(eq(schema.accountRemovals.userId, userId));
			expect(removal?.origin).toBe("maintenance");
			expect(removal?.purgedAt).toEqual(at);
		});

		test("recomprueba antes de la baja: un acceso reciente la cancela", async () => {
			const userId = await makeUser("vuelve", {
				lastLoginAt: addDays(NOW, -200),
			});
			await createAccountRemovalNotice(db, {
				userId,
				notifiedAt: addDays(NOW, -31),
				removeAfter: addDays(NOW, -1),
			});
			await db
				.update(schema.user)
				.set({ lastLoginAt: addDays(NOW, -1) })
				.where(eq(schema.user.id, userId));

			expect(
				await removeAccountForMaintenance(db, {
					userId,
					now: NOW,
					launchDate: LAUNCH,
				}),
			).toBe("not-eligible");
			expect(await getAccountRemovalNotice(db, userId)).toBeNull();
			const [row] = await db
				.select()
				.from(schema.user)
				.where(eq(schema.user.id, userId));
			expect(row?.deletedAt).toBeNull();
			expect(row?.name).toBe("Cuenta vuelve");
		});

		test("descarta avisos de cuentas que volvieron a entrar", async () => {
			const userId = await makeUser("vuelve antes", {
				lastLoginAt: addDays(NOW, -200),
			});
			await createAccountRemovalNotice(db, {
				userId,
				notifiedAt: addDays(NOW, -31),
				removeAfter: addDays(NOW, -1),
			});
			await db
				.update(schema.user)
				.set({ lastLoginAt: addDays(NOW, -1) })
				.where(eq(schema.user.id, userId));
			expect(
				await deleteStaleAccountNotices(db, { now: NOW, launchDate: LAUNCH }),
			).toBe(1);
		});

		test("purga los registros de baja fuera de retención", async () => {
			const userId = await makeUser("retenida", {
				lastLoginAt: addDays(NOW, -200),
			});
			await db.insert(schema.accountRemovals).values({
				id: crypto.randomUUID(),
				userId,
				requestedAt: addDays(NOW, -1200),
				origin: "admin",
				purgeAfter: addDays(NOW, -1),
			});
			expect(await purgeExpiredAccountRemovalRecords(db, NOW)).toBe(1);
			expect(
				await db
					.select()
					.from(schema.accountRemovals)
					.where(eq(schema.accountRemovals.userId, userId)),
			).toHaveLength(0);
		});
	});
});
