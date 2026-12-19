/**
 * Programador diario del mantenimiento (#664) dentro del proceso de la API.
 *
 * Es el mecanismo más simple que ya usa la aplicación para trabajos de fondo
 * (el bucle de miniaturas): un temporizador en el propio servidor, sin colas ni
 * servicios nuevos. Varias réplicas pueden tenerlo activo a la vez: el índice
 * único parcial de `maintenance_runs` garantiza que solo una pasada destructiva
 * se ejecute; las demás ven que ya hay una en marcha y no hacen nada.
 *
 * Configuración (todo por entorno, apagado por defecto):
 * - `MAINTENANCE_SCHEDULER_ENABLED=true`
 * - `MAINTENANCE_SCHEDULER_HOUR_UTC` (por defecto 2)
 * - `MAINTENANCE_SCHEDULER_RETRY_MINUTES` (30)
 * - `MAINTENANCE_SCHEDULER_MAX_RETRIES` (3)
 * - `MAINTENANCE_SCHEDULER_DRY_RUN=true`
 *
 * La baja de cuentas sigue dependiendo de `maintenance_account_removal_enabled`
 * (desactivada por defecto, se activa desde el panel).
 */
import type { DrizzleDB } from "@procomun/db/repository";
import * as repo from "@procomun/db/repository";
import { getDb, waitForDb } from "../db.ts";

type Env = Record<string, string | undefined>;
type Logger = Pick<typeof console, "info" | "warn" | "error">;

export type MaintenanceSchedulerConfig = {
	enabled: boolean;
	hourUtc: number;
	retryMinutes: number;
	maxRetries: number;
	tickMs: number;
	dryRun: boolean;
};

function parseNumber(value: string | undefined, fallback: number): number {
	const parsed = Number(value);
	return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

export function getMaintenanceSchedulerConfig(
	env: Env = process.env,
): MaintenanceSchedulerConfig {
	const hour = parseNumber(env.MAINTENANCE_SCHEDULER_HOUR_UTC, 2);
	return {
		enabled: env.MAINTENANCE_SCHEDULER_ENABLED?.trim() === "true",
		hourUtc: hour >= 0 && hour <= 23 ? Math.floor(hour) : 2,
		retryMinutes: parseNumber(env.MAINTENANCE_SCHEDULER_RETRY_MINUTES, 30),
		maxRetries: parseNumber(env.MAINTENANCE_SCHEDULER_MAX_RETRIES, 3),
		tickMs: Math.max(parseNumber(env.MAINTENANCE_SCHEDULER_TICK_MS, 60_000), 1),
		dryRun: env.MAINTENANCE_SCHEDULER_DRY_RUN?.trim() === "true",
	};
}

/** Franja programada más reciente que ya pasó (hoy o ayer). */
export function maintenanceSlot(now: Date, hourUtc: number): Date {
	const slot = new Date(
		Date.UTC(
			now.getUTCFullYear(),
			now.getUTCMonth(),
			now.getUTCDate(),
			hourUtc,
		),
	);
	if (slot.getTime() > now.getTime()) {
		slot.setUTCDate(slot.getUTCDate() - 1);
	}
	return slot;
}

/** Milisegundos hasta la próxima franja programada. */
export function msUntilNextSlot(now: Date, hourUtc: number): number {
	const next = new Date(maintenanceSlot(now, hourUtc));
	next.setUTCDate(next.getUTCDate() + 1);
	return Math.max(next.getTime() - now.getTime(), 0);
}

export type MaintenanceSchedulerAction = "run" | "wait" | "done";

/**
 * Qué hacer en este momento según las ejecuciones de la franja actual:
 * - sin ejecución: lanzar;
 * - una en marcha: esperar;
 * - completada: no repetir hasta la franja siguiente;
 * - fallida o abandonada: reintentar tras la espera, hasta el máximo.
 */
export function decideMaintenanceAction(input: {
	now: Date;
	hourUtc: number;
	retryMinutes: number;
	maxRetries: number;
	runs: repo.MaintenanceRunSummary[];
}): MaintenanceSchedulerAction {
	const slot = maintenanceSlot(input.now, input.hourUtc);
	const runs = input.runs.filter(
		(run) => run.startedAt.getTime() >= slot.getTime(),
	);
	const latest = runs[0];
	if (!latest) return "run";
	if (latest.status === "running") return "wait";
	if (latest.status === "completed") return "done";
	const attempts = runs.filter((run) => run.status !== "running").length;
	if (attempts > input.maxRetries) return "done";
	const last = latest.finishedAt ?? latest.startedAt;
	const elapsed = input.now.getTime() - last.getTime();
	return elapsed >= input.retryMinutes * 60_000 ? "run" : "wait";
}

export type MaintenanceScheduler = {
	start(): void;
	stop(): void;
	/** Una comprobación; los tests la llaman sin temporizadores. */
	tick(now?: Date): Promise<void>;
};

export function createMaintenanceScheduler(deps: {
	config: MaintenanceSchedulerConfig;
	db: DrizzleDB;
	run: (options: { dryRun: boolean }) => Promise<{ alreadyRunning: boolean }>;
	now?: () => Date;
	log?: Logger;
	schedule?: (fn: () => void, ms: number) => unknown;
	clear?: (handle: unknown) => void;
}): MaintenanceScheduler {
	const log = deps.log ?? console;
	const now = deps.now ?? (() => new Date());
	const schedule =
		deps.schedule ??
		((fn: () => void, ms: number) => setTimeout(fn, ms) as unknown);
	const clear =
		deps.clear ??
		((handle: unknown) =>
			clearTimeout(handle as ReturnType<typeof setTimeout>));
	let timer: unknown = null;
	let stopped = true;
	let ticking = false;

	const scheduler: MaintenanceScheduler = {
		start() {
			if (!deps.config.enabled || !stopped) return;
			stopped = false;
			timer = schedule(() => void scheduler.tick(), 0);
		},
		stop() {
			stopped = true;
			if (timer !== null) {
				clear(timer);
				timer = null;
			}
		},
		async tick(at?: Date) {
			if (stopped || ticking) return;
			ticking = true;
			const instant = at ?? now();
			let delay = deps.config.tickMs;
			try {
				const runs = await repo.listMaintenanceRunsSince(
					deps.db,
					maintenanceSlot(instant, deps.config.hourUtc),
				);
				const action = decideMaintenanceAction({
					now: instant,
					hourUtc: deps.config.hourUtc,
					retryMinutes: deps.config.retryMinutes,
					maxRetries: deps.config.maxRetries,
					runs,
				});
				if (action === "run") {
					const report = await deps.run({ dryRun: deps.config.dryRun });
					if (report.alreadyRunning) {
						log.info("[mantenimiento] otra réplica ejecuta la pasada; espera");
						delay = deps.config.tickMs;
					} else {
						log.info("[mantenimiento] pasada programada terminada");
						delay = msUntilNextSlot(now(), deps.config.hourUtc);
					}
				} else if (action === "done") {
					delay = msUntilNextSlot(instant, deps.config.hourUtc);
				}
			} catch (error) {
				log.error("[mantenimiento] la pasada programada falló", {
					error: error instanceof Error ? error.message : String(error),
				});
				// El fallo queda registrado como ejecución fallida; el siguiente
				// tick decide si toca reintento tras la espera configurada.
				delay = Math.min(deps.config.tickMs, deps.config.retryMinutes * 60_000);
			} finally {
				ticking = false;
				if (!stopped) timer = schedule(() => void scheduler.tick(), delay);
			}
		},
	};
	return scheduler;
}

// Con `bun --hot` el módulo se vuelve a evaluar: se registra en globalThis
// para no arrancar dos programadores en cada recarga (igual que las miniaturas).
const SCHEDULER_KEY = Symbol.for("procomun.maintenanceScheduler");
type GlobalWithScheduler = typeof globalThis & {
	[SCHEDULER_KEY]?: MaintenanceScheduler;
};

export function startMaintenanceSchedulerFromEnv(
	env: Env = process.env,
	options: {
		log?: Logger;
		create?: (
			deps: Parameters<typeof createMaintenanceScheduler>[0],
		) => MaintenanceScheduler;
	} = {},
): MaintenanceScheduler | null {
	const log = options.log ?? console;
	const config = getMaintenanceSchedulerConfig(env);
	if (!config.enabled) {
		log.info(
			"[mantenimiento] programador desactivado (MAINTENANCE_SCHEDULER_ENABLED)",
		);
		return null;
	}
	if (env.NODE_ENV === "test") return null;
	const holder = globalThis as GlobalWithScheduler;
	if (holder[SCHEDULER_KEY]) return holder[SCHEDULER_KEY];
	const scheduler = (options.create ?? createMaintenanceScheduler)({
		config,
		db: getDb().db,
		run: async ({ dryRun }) => {
			const [{ getEmailTransport }, { runMaintenancePolicy }] =
				await Promise.all([
					import("../email/transport.ts"),
					import("./service.ts"),
				]);
			const report = await runMaintenancePolicy({
				db: getDb().db,
				email: getEmailTransport(),
				dryRun,
			});
			return { alreadyRunning: report.alreadyRunning };
		},
		log,
	});
	holder[SCHEDULER_KEY] = scheduler;
	waitForDb()
		.then(() => {
			scheduler.start();
			log.info(
				`[mantenimiento] programador activo a las ${String(config.hourUtc).padStart(2, "0")}:00 UTC`,
			);
		})
		.catch((error) => {
			log.error(`[mantenimiento] no se pudo arrancar: ${String(error)}`);
		});
	return scheduler;
}

/** Para los tests: olvida el programador registrado. */
export function resetMaintenanceSchedulerForTests(): void {
	delete (globalThis as GlobalWithScheduler)[SCHEDULER_KEY];
}
