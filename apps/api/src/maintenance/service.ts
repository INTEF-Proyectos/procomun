import {
	accountRemovalDeadline,
	addDays,
	MAINTENANCE_POLICY,
	parseLaunchDate,
} from "@procomun/db/maintenance-policy";
import type { DrizzleDB } from "@procomun/db/repository";
import * as repo from "@procomun/db/repository";
import {
	accountMaintenanceLink,
	buildAccountRemovalNoticeEmail,
	buildResourceWithdrawalEmail,
	resourceMaintenanceLink,
} from "../email/maintenance.ts";
import { type EmailPort, summarizeEmailError } from "../email/transport.ts";

type RuntimeEnv = Record<string, string | undefined>;

/** Claves de `platform_settings` que gobiernan el mantenimiento. */
export const MAINTENANCE_SETTINGS = {
	launchDate: "maintenance_launch_date",
	accountRemoval: "maintenance_account_removal_enabled",
} as const;

export type MaintenanceSettings = {
	/** Referencia inicial cuando no hay fechas históricas de visitas o accesos. */
	launchDate: Date | null;
	/** Fase de bajas de cuenta: desactivada salvo que la encienda un administrador. */
	accountRemovalEnabled: boolean;
};

/**
 * Configuración de la ejecución. La baja de cuentas está apagada por defecto:
 * solo el valor exacto «true» la enciende desde el panel de administración.
 */
export function resolveMaintenanceSettings(
	settings: Record<string, string>,
	env: RuntimeEnv = process.env,
): MaintenanceSettings {
	return {
		launchDate: parseLaunchDate(
			settings[MAINTENANCE_SETTINGS.launchDate] ?? env.PRODUCTION_LAUNCH_DATE,
		),
		accountRemovalEnabled:
			settings[MAINTENANCE_SETTINGS.accountRemoval]?.trim() === "true",
	};
}

export type MaintenanceCounts = {
	withdrawn: number;
	withdrawalNoticesSent: number;
	autoDraftsDeleted: number;
	neverPublishedDraftsDeleted: number;
	accountNoticesSent: number;
	accountNoticesDiscarded: number;
	accountsRemoved: number;
	expiredAccountRecordsPurged: number;
	errors: number;
	skipped: number;
};

export function emptyMaintenanceCounts(): MaintenanceCounts {
	return {
		withdrawn: 0,
		withdrawalNoticesSent: 0,
		autoDraftsDeleted: 0,
		neverPublishedDraftsDeleted: 0,
		accountNoticesSent: 0,
		accountNoticesDiscarded: 0,
		accountsRemoved: 0,
		expiredAccountRecordsPurged: 0,
		errors: 0,
		skipped: 0,
	};
}

export type MaintenanceReport = {
	runId: string | null;
	dryRun: boolean;
	alreadyRunning: boolean;
	accountRemovalEnabled: boolean;
	counts: MaintenanceCounts;
};

export type MaintenanceOptions = {
	db: DrizzleDB;
	email: EmailPort;
	now?: Date;
	dryRun?: boolean;
	/** Recursos o cuentas por lote. */
	batchSize?: number;
	/** Se lee de la base si no se pasa. */
	settings?: MaintenanceSettings;
	env?: RuntimeEnv;
};

type Context = {
	db: DrizzleDB;
	runId: string;
	email: EmailPort;
	now: Date;
	dryRun: boolean;
	batchSize: number;
	launchDate: Date | null;
	env: RuntimeEnv;
	counts: MaintenanceCounts;
};

/** En simulación se recorre una sola consulta amplia: no hay mutaciones que avancen. */
const DRY_RUN_LIMIT = 10_000;

function limitFor(context: Context): number {
	return context.dryRun ? DRY_RUN_LIMIT : context.batchSize;
}

/**
 * Regla 1: retira los recursos publicados sin visitas válidas durante 12
 * meses. Cada retirada se vuelve a comprobar bajo bloqueo y se anota en el
 * recurso (motivo, fecha y aviso pendiente).
 */
async function withdrawInactiveResources(context: Context): Promise<void> {
	const { db, now, launchDate, counts } = context;
	let offset = 0;
	while (true) {
		if (!(await leaseAlive(context))) return;
		const rows = await repo.listInactivePublishedResources(db, {
			now,
			launchDate,
			limit: limitFor(context),
			offset,
		});
		if (rows.length === 0) return;
		for (const row of rows) {
			if (context.dryRun) {
				counts.withdrawn += 1;
				continue;
			}
			const withdrawn = await repo.withdrawResourceForInactivity(db, {
				id: row.id,
				now,
				launchDate,
			});
			if (withdrawn) counts.withdrawn += 1;
			else counts.skipped += 1;
		}
		if (context.dryRun) {
			// En simulación nada se muta: se avanza la página para contar todo.
			offset += rows.length;
			if (rows.length < limitFor(context)) return;
			continue;
		}
		if (rows.length < context.batchSize) return;
	}
}

/**
 * Aviso a los titulares de los recursos retirados. Se marca como enviado
 * solo después del envío: un fallo de correo se reintenta en la pasada
 * siguiente sin duplicar los ya enviados.
 */
async function sendWithdrawalNotices(context: Context): Promise<void> {
	const { db, email, now, env, counts } = context;
	let offset = 0;
	while (true) {
		if (!(await leaseAlive(context))) return;
		const rows = await repo.listPendingWithdrawalNotices(
			db,
			limitFor(context),
			offset,
		);
		if (rows.length === 0) return;
		let notified = 0;
		for (const row of rows) {
			if (context.dryRun) {
				counts.withdrawalNoticesSent += 1;
				continue;
			}
			try {
				await email.sendEmail(
					buildResourceWithdrawalEmail({
						email: row.email,
						language: row.language,
						resourceTitle: row.title,
						resourceUrl: resourceMaintenanceLink(row.slug, env, row.language),
						// El plazo anunciado y el de eliminación son el mismo: 90
						// días desde este aviso (nunca menos de 90 desde la retirada).
						deadline: addDays(now, MAINTENANCE_POLICY.withdrawnDraftGraceDays),
					}),
				);
				if (await repo.markWithdrawalNotified(db, row.id, now)) {
					notified += 1;
					counts.withdrawalNoticesSent += 1;
				}
			} catch (error) {
				counts.errors += 1;
				logEmailError("retirada de recurso", error);
			}
		}
		if (context.dryRun) {
			offset += rows.length;
			if (rows.length < limitFor(context)) return;
			continue;
		}
		if (rows.length < context.batchSize || notified === 0) return;
	}
}

/**
 * Reglas 2 y 3: elimina los borradores retirados hace 90 días y los que nunca
 * se publicaron. Los despublicados a mano y los que están en revisión no
 * entran; la eliminación usa el servicio de baja de recursos existente.
 */
async function deleteExpiredDrafts(context: Context): Promise<void> {
	const { db, now, counts } = context;
	const steps = [
		{
			kind: "auto-withdrawn" as const,
			list: repo.listAutoWithdrawnDraftsForDeletion,
			count: () => {
				counts.autoDraftsDeleted += 1;
			},
		},
		{
			kind: "never-published" as const,
			list: repo.listNeverPublishedDraftsForDeletion,
			count: () => {
				counts.neverPublishedDraftsDeleted += 1;
			},
		},
	];
	for (const step of steps) {
		let offset = 0;
		while (true) {
			if (!(await leaseAlive(context))) return;
			const rows = await step.list(db, {
				now,
				limit: limitFor(context),
				offset,
			});
			if (rows.length === 0) break;
			for (const row of rows) {
				if (context.dryRun) {
					step.count();
					continue;
				}
				if (
					await repo.deleteDraftForMaintenance(db, {
						id: row.id,
						kind: step.kind,
						now,
					})
				) {
					step.count();
				} else {
					counts.skipped += 1;
				}
			}
			if (context.dryRun) {
				offset += rows.length;
				if (rows.length < limitFor(context)) break;
				continue;
			}
			if (rows.length < context.batchSize) break;
		}
	}
}

/**
 * Renueva el bloqueo de la pasada. Si otra ejecución la dio por abandonada
 * (latido viejo), deja de procesar: nunca dos pasadas tocando los mismos datos.
 */
async function leaseAlive(context: Context): Promise<boolean> {
	if (await repo.touchMaintenanceRun(context.db, context.runId, new Date())) {
		return true;
	}
	console.warn("[mantenimiento] la pasada perdió el bloqueo y se detiene", {
		runId: context.runId,
	});
	return false;
}

function logEmailError(step: string, error: unknown): void {
	console.error("[mantenimiento] no se pudo enviar un correo", {
		step,
		...summarizeEmailError(error),
	});
}

/**
 * Regla 4: avisa por correo a las cuentas inactivas sin recursos. El aviso
 * guarda el plazo de 30 días; la baja solo ocurre cuando vence y se vuelve a
 * comprobar la elegibilidad.
 */
async function sendAccountRemovalNotices(context: Context): Promise<void> {
	const { db, email, now, launchDate, env, counts } = context;
	let offset = 0;
	while (true) {
		if (!(await leaseAlive(context))) return;
		const rows = await repo.listAccountRemovalNoticeCandidates(db, {
			now,
			launchDate,
			limit: limitFor(context),
			offset,
		});
		if (rows.length === 0) return;
		let noticed = 0;
		for (const row of rows) {
			const removeAfter = accountRemovalDeadline(now);
			if (context.dryRun) {
				counts.accountNoticesSent += 1;
				continue;
			}
			try {
				await email.sendEmail(
					buildAccountRemovalNoticeEmail({
						email: row.email,
						language: row.language,
						accountUrl: accountMaintenanceLink(env, row.language),
						deadline: removeAfter,
					}),
				);
				if (
					await repo.createAccountRemovalNotice(db, {
						userId: row.id,
						notifiedAt: now,
						removeAfter,
					})
				) {
					noticed += 1;
					counts.accountNoticesSent += 1;
				}
			} catch (error) {
				counts.errors += 1;
				logEmailError("aviso de baja de cuenta", error);
			}
		}
		if (context.dryRun) {
			offset += rows.length;
			if (rows.length < limitFor(context)) return;
			continue;
		}
		if (rows.length < context.batchSize || noticed === 0) return;
	}
}

/** Bajas anunciadas cuyo plazo venció: se revalida todo antes de ejecutar. */
async function removeDueAccounts(context: Context): Promise<void> {
	const { db, now, launchDate, counts } = context;
	let offset = 0;
	while (true) {
		if (!(await leaseAlive(context))) return;
		const userIds = await repo.listDueAccountRemovals(db, {
			now,
			limit: limitFor(context),
			offset,
		});
		if (userIds.length === 0) return;
		let resolved = 0;
		for (const userId of userIds) {
			if (context.dryRun) {
				counts.accountsRemoved += 1;
				continue;
			}
			const outcome = await repo.removeAccountForMaintenance(db, {
				userId,
				now,
				launchDate,
			});
			if (outcome === "removed") {
				counts.accountsRemoved += 1;
				resolved += 1;
			} else if (outcome === "not-eligible") {
				counts.accountNoticesDiscarded += 1;
				resolved += 1;
			} else {
				counts.skipped += 1;
			}
		}
		if (context.dryRun) {
			offset += userIds.length;
			if (userIds.length < limitFor(context)) return;
			continue;
		}
		if (userIds.length < context.batchSize || resolved === 0) return;
	}
}

/**
 * Una pasada completa del mantenimiento, en el orden de las reglas:
 *
 * 1. recursos publicados sin visitas → borrador + aviso;
 * 2. borradores retirados hace 90 días → eliminación;
 * 3. borradores que nunca se publicaron y cumplen 90 días → eliminación;
 * 4. registros de baja fuera de retención;
 * 5. si un administrador activó la fase: aviso de 30 días y, al vencer, baja
 *    de cuentas sin recursos.
 *
 * Toma un bloqueo por ejecución (una sola pasada a la vez), admite
 * `dryRun` sin escribir ni enviar nada, y deja un registro con recuentos.
 */
export async function runMaintenancePolicy(
	options: MaintenanceOptions,
): Promise<MaintenanceReport> {
	const now = options.now ?? new Date();
	const dryRun = options.dryRun ?? false;
	const env = options.env ?? process.env;
	const settings =
		options.settings ??
		resolveMaintenanceSettings(await repo.getAllSettings(options.db), env);
	const runId = await repo.startMaintenanceRun(options.db, { now, dryRun });
	const counts = emptyMaintenanceCounts();
	if (!runId) {
		return {
			runId: null,
			dryRun,
			alreadyRunning: true,
			accountRemovalEnabled: settings.accountRemovalEnabled,
			counts,
		};
	}

	const context: Context = {
		db: options.db,
		runId,
		email: options.email,
		now,
		dryRun,
		batchSize: options.batchSize ?? 100,
		launchDate: settings.launchDate,
		env,
		counts,
	};

	try {
		await withdrawInactiveResources(context);
		await sendWithdrawalNotices(context);
		await deleteExpiredDrafts(context);
		if (!dryRun) {
			counts.expiredAccountRecordsPurged +=
				await repo.purgeExpiredAccountRemovalRecords(options.db, now);
		}

		if (settings.accountRemovalEnabled) {
			await sendAccountRemovalNotices(context);
			if (!dryRun) {
				counts.accountNoticesDiscarded += await repo.deleteStaleAccountNotices(
					options.db,
					{
						now,
						launchDate: settings.launchDate,
					},
				);
			}
			await removeDueAccounts(context);
		}

		await repo.finishMaintenanceRun(options.db, runId, {
			now: new Date(),
			status: "completed",
			counts: { ...counts },
		});
	} catch (error) {
		await repo.finishMaintenanceRun(options.db, runId, {
			now: new Date(),
			status: "failed",
			counts: { ...counts },
		});
		throw error;
	}

	return {
		runId,
		dryRun,
		alreadyRunning: false,
		accountRemovalEnabled: settings.accountRemovalEnabled,
		counts,
	};
}
