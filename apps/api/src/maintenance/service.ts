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
import { getUploadConfig } from "../uploads/config.ts";
import {
	createMaintenanceStorage,
	type MaintenanceStorage,
} from "./storage.ts";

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
	resourcePurgesResumed: number;
	accountNoticesSent: number;
	accountNoticesDiscarded: number;
	accountsRemoved: number;
	accountPersonalDataPurged: number;
	unpublishedResourcesDeleted: number;
	expiredAccountRecordsPurged: number;
	errors: number;
	skipped: number;
	/** Avisos que no se pueden entregar (titular sin correo útil). */
	undeliverable: number;
};

export function emptyMaintenanceCounts(): MaintenanceCounts {
	return {
		withdrawn: 0,
		withdrawalNoticesSent: 0,
		autoDraftsDeleted: 0,
		neverPublishedDraftsDeleted: 0,
		resourcePurgesResumed: 0,
		accountNoticesSent: 0,
		accountNoticesDiscarded: 0,
		accountsRemoved: 0,
		accountPersonalDataPurged: 0,
		unpublishedResourcesDeleted: 0,
		expiredAccountRecordsPurged: 0,
		errors: 0,
		skipped: 0,
		undeliverable: 0,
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
	/** Retirada de ficheros de recursos purgados; por defecto, el almacén local. */
	storage?: MaintenanceStorage;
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
	storage: MaintenanceStorage;
	counts: MaintenanceCounts;
	/** Otra pasada marcó esta como abandonada: no se sigue tocando nada. */
	leaseLost: boolean;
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
			// Latido y propiedad del bloqueo antes de cada cambio destructivo:
			// una pasada abandonada no sigue retirando recursos.
			if (!(await leaseAlive(context))) return;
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
 * siguiente sin duplicar los ya enviados. El envío va dentro de la
 * transacción que bloquea el recurso: una republicación concurrente espera y,
 * si llegó antes, el aviso ya no se envía.
 */
async function sendWithdrawalNotices(context: Context): Promise<void> {
	const { db, email, now, env, counts } = context;
	let after: { autoWithdrawnAt: Date; id: string } | undefined;
	while (true) {
		if (!(await leaseAlive(context))) return;
		const rows = await repo.listPendingWithdrawalNotices(db, {
			limit: limitFor(context),
			after,
		});
		if (rows.length === 0) return;
		for (const row of rows) {
			after = { autoWithdrawnAt: row.autoWithdrawnAt, id: row.id };
			if (context.dryRun) {
				counts.withdrawalNoticesSent += 1;
				continue;
			}
			if (!(await leaseAlive(context))) return;
			try {
				const outcome = await db.transaction(async (tx) => {
					const notice = await repo.lockWithdrawalNotice(tx, row.id);
					if (!notice) return "skipped" as const;
					if (isUndeliverable(notice.email)) return "undeliverable" as const;
					await email.sendEmail(
						buildResourceWithdrawalEmail({
							email: notice.email,
							language: notice.language,
							resourceTitle: notice.title,
							resourceUrl: resourceMaintenanceLink(
								notice.slug,
								env,
								notice.language,
							),
							// El plazo anunciado y el de eliminación son el mismo: 90
							// días desde este aviso (nunca menos de 90 desde la retirada).
							deadline: addDays(
								now,
								MAINTENANCE_POLICY.withdrawnDraftGraceDays,
							),
						}),
					);
					await repo.markWithdrawalNotified(tx, notice.id, now);
					return "sent" as const;
				});
				if (outcome === "sent") counts.withdrawalNoticesSent += 1;
				else if (outcome === "undeliverable") counts.undeliverable += 1;
				else counts.skipped += 1;
			} catch (error) {
				if (isLeaseLost(error)) return;
				counts.errors += 1;
				logEmailError("retirada de recurso", error);
			}
		}
		if (rows.length < limitFor(context)) return;
	}
}

/**
 * Reglas 2 y 3: purga física de los borradores retirados hace 90 días y de los
 * que nunca se publicaron. Los despublicados a mano y los que están en
 * revisión no entran. Primero se reanudan las purgas que quedaron a medias
 * (ficheros pendientes) y luego se procesan los candidatos nuevos.
 */
async function deleteExpiredDrafts(context: Context): Promise<void> {
	const { db, now, counts } = context;
	await resumePendingResourcePurges(context);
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
			let skippedInPage = 0;
			for (const row of rows) {
				if (context.dryRun) {
					step.count();
					continue;
				}
				if (!(await leaseAlive(context))) return;
				let journal: repo.ResourcePurgeJournal | null = null;
				try {
					journal = await repo.purgeExpiredDraft(db, {
						id: row.id,
						kind: step.kind,
						now,
						runId: context.runId,
					});
					if (!journal) {
						counts.skipped += 1;
						skippedInPage += 1;
						continue;
					}
					await context.storage.purge(journal.storage);
					await repo.completeResourcePurge(db, journal.id, now);
					step.count();
				} catch (error) {
					if (isLeaseLost(error)) return;
					counts.errors += 1;
					console.error("[mantenimiento] fallo al purgar un recurso", {
						resourceId: row.id,
						error: error instanceof Error ? error.message : String(error),
					});
					if (journal) {
						// El borrado en base ya ocurrió: el diario queda pendiente
						// para reintentar solo los ficheros en la próxima pasada.
						await repo
							.failResourcePurge(
								db,
								journal.id,
								error instanceof Error ? error.message : String(error),
							)
							.catch(() => {});
					}
				}
			}
			if (context.dryRun) {
				offset += rows.length;
				if (rows.length < limitFor(context)) break;
				continue;
			}
			// Las filas purgadas o republicadas salen de la lista: el offset
			// solo avanza por las que siguen siendo candidatas.
			offset += skippedInPage;
			if (rows.length < context.batchSize) break;
		}
	}
}

/** Reanuda una purga cuyo borrado en base terminó pero cuyos ficheros no. */
async function resumePendingResourcePurges(context: Context): Promise<void> {
	if (context.dryRun) return;
	const pending = await repo.listPendingResourcePurges(
		context.db,
		context.batchSize,
	);
	for (const journal of pending) {
		if (!(await leaseAlive(context))) return;
		try {
			await context.storage.purge(journal.storage);
			await repo.completeResourcePurge(context.db, journal.id, context.now);
			context.counts.resourcePurgesResumed += 1;
		} catch (error) {
			context.counts.errors += 1;
			await repo
				.failResourcePurge(
					context.db,
					journal.id,
					error instanceof Error ? error.message : String(error),
				)
				.catch(() => {});
		}
	}
}

function isLeaseLost(error: unknown): boolean {
	return error instanceof repo.MaintenanceLeaseLostError;
}

function isUndeliverable(email: string | null | undefined): boolean {
	return !email || email.endsWith("@invalid.local");
}

/**
 * Renueva el bloqueo de la pasada. Si otra ejecución la dio por abandonada
 * (latido viejo), deja de procesar: nunca dos pasadas tocando los mismos datos.
 */
async function leaseAlive(context: Context): Promise<boolean> {
	if (context.leaseLost) return false;
	if (await repo.touchMaintenanceRun(context.db, context.runId, new Date())) {
		return true;
	}
	context.leaseLost = true;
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
 * comprobar la elegibilidad. La cuenta se bloquea durante el envío: un acceso
 * concurrente espera y, si llegó antes, el aviso no se envía.
 */
async function sendAccountRemovalNotices(context: Context): Promise<void> {
	const { db, email, now, launchDate, env, counts } = context;
	let afterId: string | undefined;
	while (true) {
		if (!(await leaseAlive(context))) return;
		const rows = await repo.listAccountRemovalNoticeCandidates(db, {
			now,
			launchDate,
			limit: limitFor(context),
			afterId,
		});
		if (rows.length === 0) return;
		for (const row of rows) {
			afterId = row.id;
			const removeAfter = accountRemovalDeadline(now);
			if (context.dryRun) {
				counts.accountNoticesSent += 1;
				continue;
			}
			if (!(await leaseAlive(context))) return;
			try {
				const outcome = await db.transaction(async (tx) => {
					const candidate = await repo.lockAccountNoticeCandidate(tx, {
						userId: row.id,
						now,
						launchDate,
					});
					if (!candidate) return "skipped" as const;
					if (isUndeliverable(candidate.email)) {
						return "undeliverable" as const;
					}
					await email.sendEmail(
						buildAccountRemovalNoticeEmail({
							email: candidate.email,
							language: candidate.language,
							accountUrl: accountMaintenanceLink(env, candidate.language),
							deadline: removeAfter,
						}),
					);
					await repo.createAccountRemovalNotice(tx, {
						userId: candidate.id,
						notifiedAt: now,
						removeAfter,
					});
					return "sent" as const;
				});
				if (outcome === "sent") counts.accountNoticesSent += 1;
				else if (outcome === "undeliverable") counts.undeliverable += 1;
				else counts.skipped += 1;
			} catch (error) {
				if (isLeaseLost(error)) return;
				counts.errors += 1;
				logEmailError("aviso de baja de cuenta", error);
			}
		}
		if (rows.length < limitFor(context)) return;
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
			if (!(await leaseAlive(context))) return;
			try {
				const outcome = await repo.removeAccountForMaintenance(db, {
					userId,
					now,
					launchDate,
					runId: context.runId,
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
			} catch (error) {
				if (isLeaseLost(error)) return;
				throw error;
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
 * Purga los datos personales de cuentas con baja lógica que ya cumplieron la
 * retención de 30 días de ADR-0051 (también las dadas de baja a mano o por la
 * administración, no solo las del mantenimiento).
 */
async function purgeExpiredAccountPersonalData(
	context: Context,
): Promise<void> {
	const { db, now, counts } = context;
	let offset = 0;
	while (true) {
		if (!(await leaseAlive(context))) return;
		const userIds = await repo.listAccountsPendingPersonalDataPurge(db, {
			now,
			limit: limitFor(context),
			offset,
		});
		if (userIds.length === 0) return;
		let purged = 0;
		for (const userId of userIds) {
			if (context.dryRun) {
				counts.accountPersonalDataPurged += 1;
				await countUnpublishedResources(context, userId);
				continue;
			}
			if (!(await leaseAlive(context))) return;
			await purgeUnpublishedResourcesOfAccount(context, userId);
			if (context.leaseLost) return;
			if (
				await repo.purgeExpiredAccountPersonalData(db, {
					userId,
					now,
				})
			) {
				counts.accountPersonalDataPurged += 1;
				purged += 1;
			}
		}
		if (context.dryRun) {
			offset += userIds.length;
			if (userIds.length < limitFor(context)) return;
			continue;
		}
		// Las cuentas purgadas salen de la lista (su correo pasa a lápida).
		if (userIds.length < context.batchSize || purged === 0) return;
	}
}

/**
 * ADR-0051: al purgar una cuenta se borra siempre todo lo que no está
 * publicado. Los recursos publicados se conservan (reasignados a la cuenta de
 * sistema); los borradores, en revisión o archivados se purgan físicamente,
 * con el mismo diario de ficheros que la purga del mantenimiento.
 */
async function purgeUnpublishedResourcesOfAccount(
	context: Context,
	userId: string,
): Promise<void> {
	const { db } = context;
	let offset = 0;
	while (true) {
		if (!(await leaseAlive(context))) return;
		const ids = await repo.listUnpublishedResourcesOfAccount(db, {
			userId,
			limit: context.batchSize,
			offset,
		});
		if (ids.length === 0) return;
		let purged = 0;
		for (const id of ids) {
			if (!(await leaseAlive(context))) return;
			if (await purgeAccountResource(context, id, userId)) purged += 1;
			if (context.leaseLost) return;
		}
		// Las purgadas salen de la lista; las que no eran elegibles siguen.
		offset += ids.length - purged;
		if (ids.length < context.batchSize || purged === 0) return;
	}
}

/**
 * Purga un recurso no publicado de una cuenta dada de baja. Un fallo antes de
 * confirmar deja el recurso intacto y ligado a la lápida de la cuenta, de modo
 * que `purgeLeftoverResourcesOfPurgedAccounts` lo reintenta en cada pasada.
 */
async function purgeAccountResource(
	context: Context,
	id: string,
	userId: string,
): Promise<boolean> {
	const { db, now, counts } = context;
	let journal: repo.ResourcePurgeJournal | null = null;
	try {
		journal = await repo.purgeUnpublishedResourceOfAccount(db, {
			id,
			userId,
			now,
			runId: context.runId,
		});
		if (!journal) return false;
		await context.storage.purge(journal.storage);
		await repo.completeResourcePurge(db, journal.id, now);
		counts.unpublishedResourcesDeleted += 1;
		return true;
	} catch (error) {
		if (isLeaseLost(error)) {
			context.leaseLost = true;
			return false;
		}
		counts.errors += 1;
		const message = error instanceof Error ? error.message : String(error);
		console.error("[mantenimiento] fallo al purgar un recurso de una baja", {
			resourceId: id,
			error: message,
		});
		if (journal) {
			// El borrado en base ya ocurrió: el diario reintenta los ficheros.
			await repo.failResourcePurge(db, journal.id, message).catch(() => {});
			return true;
		}
		return false;
	}
}

/**
 * Recursos no publicados que quedaron ligados a una cuenta ya anonimizada
 * porque su purga falló en una pasada anterior: se reintentan hasta que
 * salgan. Si alguno se publicó entretanto, pasa a la cuenta de sistema.
 */
async function purgeLeftoverResourcesOfPurgedAccounts(
	context: Context,
): Promise<void> {
	const { db, counts } = context;
	if (!context.dryRun) {
		if (!(await leaseAlive(context))) return;
		await repo.reassignPublishedResourcesOfPurgedAccounts(db);
	}
	let offset = 0;
	while (true) {
		if (!(await leaseAlive(context))) return;
		const rows = await repo.listUnpublishedResourcesOfPurgedAccounts(db, {
			limit: limitFor(context),
			offset,
		});
		if (rows.length === 0) return;
		if (context.dryRun) {
			counts.unpublishedResourcesDeleted += rows.length;
			offset += rows.length;
			if (rows.length < limitFor(context)) return;
			continue;
		}
		let purged = 0;
		for (const row of rows) {
			if (!(await leaseAlive(context))) return;
			if (await purgeAccountResource(context, row.id, row.userId)) {
				purged += 1;
			}
			if (context.leaseLost) return;
		}
		// Las purgadas salen de la lista; las fallidas siguen para la próxima.
		offset += rows.length - purged;
		if (rows.length < context.batchSize || purged === 0) return;
	}
}

/** Recuento de la simulación: recursos no publicados que se purgarían. */
async function countUnpublishedResources(
	context: Context,
	userId: string,
): Promise<void> {
	let offset = 0;
	while (true) {
		const ids = await repo.listUnpublishedResourcesOfAccount(context.db, {
			userId,
			limit: limitFor(context),
			offset,
		});
		if (ids.length === 0) return;
		context.counts.unpublishedResourcesDeleted += ids.length;
		offset += ids.length;
		if (ids.length < limitFor(context)) return;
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
		storage:
			options.storage ??
			createMaintenanceStorage({
				db: options.db,
				storageDir: getUploadConfig(env).storageDir,
			}),
		counts,
		leaseLost: false,
	};

	try {
		await withdrawInactiveResources(context);
		await sendWithdrawalNotices(context);
		await deleteExpiredDrafts(context);
		if (!dryRun) {
			counts.expiredAccountRecordsPurged +=
				await repo.purgeExpiredAccountRemovalRecords(options.db, now);
		}
		// ADR-0051: los datos personales de una cuenta con baja lógica se
		// conservan 30 días, la haya dado de baja quien la haya dado.
		// Primero lo que falló en pasadas anteriores: cada recurso se intenta
		// una sola vez por pasada.
		await purgeLeftoverResourcesOfPurgedAccounts(context);
		await purgeExpiredAccountPersonalData(context);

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
