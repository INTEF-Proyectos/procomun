import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import type { DrizzleDB } from "@procomun/db/repository";
import * as schema from "@procomun/db/schema";
import { createTables } from "@procomun/db/setup";
import { drizzle } from "drizzle-orm/pglite";
import {
	createMaintenanceScheduler,
	decideMaintenanceAction,
	getMaintenanceSchedulerConfig,
	type MaintenanceSchedulerConfig,
	maintenanceSlot,
	msUntilNextSlot,
} from "./scheduler.ts";

const NOW = new Date("2026-12-14T09:00:00.000Z");

const CONFIG: MaintenanceSchedulerConfig = {
	enabled: true,
	hourUtc: 2,
	retryMinutes: 30,
	maxRetries: 3,
	tickMs: 60_000,
	dryRun: false,
};

describe("programador del mantenimiento (#664)", () => {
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

	async function addRun(
		status: string,
		startedAt: Date,
		finishedAt: Date | null = null,
	) {
		await db.insert(schema.maintenanceRuns).values({
			id: crypto.randomUUID(),
			status,
			startedAt,
			finishedAt,
			dryRun: false,
			counts: {},
		});
	}

	test("configuración: apagado por defecto y solo «true» lo enciende", () => {
		expect(getMaintenanceSchedulerConfig({}).enabled).toBe(false);
		expect(
			getMaintenanceSchedulerConfig({ MAINTENANCE_SCHEDULER_ENABLED: "1" })
				.enabled,
		).toBe(false);
		const enabled = getMaintenanceSchedulerConfig({
			MAINTENANCE_SCHEDULER_ENABLED: "true",
			MAINTENANCE_SCHEDULER_HOUR_UTC: "4",
			MAINTENANCE_SCHEDULER_RETRY_MINUTES: "15",
			MAINTENANCE_SCHEDULER_MAX_RETRIES: "2",
			MAINTENANCE_SCHEDULER_DRY_RUN: "true",
		});
		expect(enabled).toMatchObject({
			enabled: true,
			hourUtc: 4,
			retryMinutes: 15,
			maxRetries: 2,
			dryRun: true,
		});
		// Una hora fuera de rango cae al valor seguro.
		expect(
			getMaintenanceSchedulerConfig({
				MAINTENANCE_SCHEDULER_HOUR_UTC: "99",
			}).hourUtc,
		).toBe(2);
	});

	test("franja más reciente y próxima franja", () => {
		expect(maintenanceSlot(new Date("2026-12-14T01:00:00Z"), 2)).toEqual(
			new Date("2026-12-13T02:00:00Z"),
		);
		expect(maintenanceSlot(new Date("2026-12-14T03:00:00Z"), 2)).toEqual(
			new Date("2026-12-14T02:00:00Z"),
		);
		expect(msUntilNextSlot(new Date("2026-12-14T03:00:00Z"), 2)).toBe(
			23 * 60 * 60 * 1000,
		);
	});

	test("decisión: lanzar, esperar, no repetir y reintentar con límite", () => {
		const base = {
			now: NOW,
			hourUtc: 2,
			retryMinutes: 30,
			maxRetries: 3,
		};
		expect(decideMaintenanceAction({ ...base, runs: [] })).toBe("run");
		expect(
			decideMaintenanceAction({
				...base,
				runs: [
					{
						id: "1",
						status: "running",
						startedAt: new Date("2026-12-14T02:00:00Z"),
						finishedAt: null,
					},
				],
			}),
		).toBe("wait");
		expect(
			decideMaintenanceAction({
				...base,
				runs: [
					{
						id: "1",
						status: "completed",
						startedAt: new Date("2026-12-14T02:00:00Z"),
						finishedAt: new Date("2026-12-14T02:30:00Z"),
					},
				],
			}),
		).toBe("done");
		const failed = (startedAt: string, finishedAt: string) => ({
			id: startedAt,
			status: "failed",
			startedAt: new Date(startedAt),
			finishedAt: new Date(finishedAt),
		});
		expect(
			decideMaintenanceAction({
				...base,
				runs: [failed("2026-12-14T08:40:00Z", "2026-12-14T08:50:00Z")],
			}),
		).toBe("wait");
		expect(
			decideMaintenanceAction({
				...base,
				runs: [failed("2026-12-14T07:30:00Z", "2026-12-14T08:00:00Z")],
			}),
		).toBe("run");
		// Cuatro intentos fallidos: se deja hasta la franja siguiente.
		expect(
			decideMaintenanceAction({
				...base,
				runs: [
					failed("2026-12-14T02:00:00Z", "2026-12-14T02:10:00Z"),
					failed("2026-12-14T03:00:00Z", "2026-12-14T03:10:00Z"),
					failed("2026-12-14T04:00:00Z", "2026-12-14T04:10:00Z"),
					failed("2026-12-14T05:00:00Z", "2026-12-14T05:10:00Z"),
				],
			}),
		).toBe("done");
	});

	test("arranca, ejecuta una vez y programa la franja siguiente", async () => {
		const scheduled: Array<{ fn: () => void; ms: number }> = [];
		let runs = 0;
		const scheduler = createMaintenanceScheduler({
			config: CONFIG,
			db,
			run: async () => {
				runs += 1;
				await addRun("completed", NOW, NOW);
				return { alreadyRunning: false };
			},
			now: () => NOW,
			log: { info() {}, warn() {}, error() {} },
			schedule: (fn, ms) => {
				scheduled.push({ fn, ms });
				return scheduled.length;
			},
			clear: () => {},
		});
		scheduler.start();
		await scheduler.tick(NOW);
		expect(runs).toBe(1);
		expect(scheduled.at(-1)?.ms).toBe(msUntilNextSlot(NOW, 2));

		// Otra comprobación en la misma franja no repite la pasada.
		await scheduler.tick(NOW);
		expect(runs).toBe(1);
		scheduler.stop();
	});

	test("un fallo se reintenta pasado el plazo y no antes", async () => {
		const scheduled: Array<{ fn: () => void; ms: number }> = [];
		let runs = 0;
		const scheduler = createMaintenanceScheduler({
			config: CONFIG,
			db,
			run: async () => {
				runs += 1;
				return { alreadyRunning: false };
			},
			now: () => NOW,
			log: { info() {}, warn() {}, error() {} },
			schedule: (fn, ms) => {
				scheduled.push({ fn, ms });
				return scheduled.length;
			},
			clear: () => {},
		});
		await addRun(
			"failed",
			new Date("2026-12-14T08:40:00Z"),
			new Date("2026-12-14T08:50:00Z"),
		);
		scheduler.start();
		await scheduler.tick(NOW);
		expect(runs).toBe(0);

		await client.exec(
			`UPDATE maintenance_runs SET finished_at = '2026-12-14T08:00:00Z'`,
		);
		await scheduler.tick(NOW);
		expect(runs).toBe(1);
		scheduler.stop();
	});

	test("si otra réplica ejecuta, espera; apagado no vuelve a ejecutar", async () => {
		const scheduled: Array<{ fn: () => void; ms: number }> = [];
		let runs = 0;
		const scheduler = createMaintenanceScheduler({
			config: CONFIG,
			db,
			run: async () => {
				runs += 1;
				return { alreadyRunning: true };
			},
			now: () => NOW,
			log: { info() {}, warn() {}, error() {} },
			schedule: (fn, ms) => {
				scheduled.push({ fn, ms });
				return scheduled.length;
			},
			clear: () => {},
		});
		scheduler.start();
		await scheduler.tick(NOW);
		expect(runs).toBe(1);
		expect(scheduled.at(-1)?.ms).toBe(CONFIG.tickMs);

		scheduler.stop();
		await scheduler.tick(NOW);
		expect(runs).toBe(1);
	});
});
