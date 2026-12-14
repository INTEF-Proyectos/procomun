/**
 * Mantenimiento automático de recursos y cuentas (#664).
 *
 * Las reglas y los límites de fecha viven en `maintenance-policy.ts`; aquí
 * están las consultas y las mutaciones, siempre con una nueva comprobación de
 * elegibilidad justo antes de cambiar o borrar algo. Los registros de la
 * ejecución no guardan nombres ni correos (ADR-0051).
 */
import {
	and,
	asc,
	desc,
	eq,
	gt,
	gte,
	isNotNull,
	isNull,
	lt,
	lte,
	ne,
	notExists,
	sql,
} from "drizzle-orm";
import { LEGACY_IMPORT_SYSTEM_USER_ID } from "../legacy-import/system-user.ts";
import {
	isAccountInactive,
	isResourceInactive,
	MAINTENANCE_POLICY,
	shiftMonths,
} from "../maintenance-policy.ts";
import { accountRemovals } from "../schema/analytics.ts";
import { user } from "../schema/auth.ts";
import {
	maintenanceAccountNotices,
	maintenanceRuns,
} from "../schema/maintenance.ts";
import { resources } from "../schema/resources.ts";
import { resourceViewCounts } from "../schema/social.ts";
import { markAccountRemovalPurged } from "./analytics.ts";
import { lockCommunityAdminGuard } from "./community-members.ts";
import { assertMaintenanceRunOwned } from "./resource-purge.ts";
import type { DrizzleDB } from "./shared.ts";
import {
	purgeUserPersonalData,
	SYSTEM_ACCOUNT_USER_ID,
	softDeleteUserInTransaction,
} from "./users.ts";

/** Recuentos que se guardan en cada ejecución. Nunca datos personales. */
export type MaintenanceRunCounts = Record<string, number>;

export type MaintenanceRunStatus = "completed" | "failed";

/**
 * Abre una ejecución y toma el bloqueo. Devuelve null si ya hay otra pasada en
 * curso; una que lleva demasiado tiempo sin latido (proceso caído) se marca
 * abandonada y no bloquea. El latido, no el arranque, es lo que mide la vida:
 * una pasada larga pero viva lo renueva con `touchMaintenanceRun`.
 */
export async function startMaintenanceRun(
	db: DrizzleDB,
	input: { now: Date; dryRun: boolean; staleAfterMs?: number },
): Promise<string | null> {
	const staleAfterMs = input.staleAfterMs ?? 6 * 60 * 60 * 1000;
	await db
		.update(maintenanceRuns)
		.set({ status: "abandoned", finishedAt: input.now })
		.where(
			and(
				eq(maintenanceRuns.status, "running"),
				lt(
					sql`coalesce(${maintenanceRuns.heartbeatAt}, ${maintenanceRuns.startedAt})`,
					sql`${new Date(input.now.getTime() - staleAfterMs).toISOString()}::timestamp`,
				),
			),
		);
	const id = crypto.randomUUID();
	const inserted = await db
		.insert(maintenanceRuns)
		.values({
			id,
			startedAt: input.now,
			heartbeatAt: input.now,
			dryRun: input.dryRun,
			status: "running",
			counts: {},
		})
		.onConflictDoNothing()
		.returning({ id: maintenanceRuns.id });
	return inserted[0]?.id ?? null;
}

/**
 * Renueva el latido de la pasada. Devuelve false si otra ejecución ya la marcó
 * abandonada: a partir de ahí no debe seguir tocando datos.
 */
export async function touchMaintenanceRun(
	db: DrizzleDB,
	runId: string,
	now: Date,
): Promise<boolean> {
	const rows = await db
		.update(maintenanceRuns)
		.set({ heartbeatAt: now })
		.where(
			and(eq(maintenanceRuns.id, runId), eq(maintenanceRuns.status, "running")),
		)
		.returning({ id: maintenanceRuns.id });
	return rows.length > 0;
}

export async function finishMaintenanceRun(
	db: DrizzleDB,
	runId: string,
	input: {
		now: Date;
		status: MaintenanceRunStatus;
		counts: MaintenanceRunCounts;
	},
): Promise<void> {
	await db
		.update(maintenanceRuns)
		.set({
			finishedAt: input.now,
			status: input.status,
			counts: input.counts,
		})
		.where(
			and(
				eq(maintenanceRuns.id, runId),
				// Una pasada marcada abandonada por otra no se resucita.
				eq(maintenanceRuns.status, "running"),
			),
		);
}

export async function getMaintenanceRun(db: DrizzleDB, runId: string) {
	const rows = await db
		.select()
		.from(maintenanceRuns)
		.where(eq(maintenanceRuns.id, runId));
	return rows[0] ?? null;
}

export type MaintenanceRunSummary = {
	id: string;
	status: string;
	startedAt: Date;
	finishedAt: Date | null;
};

/** Ejecuciones arrancadas desde una fecha, de la más reciente a la más antigua. */
export async function listMaintenanceRunsSince(
	db: DrizzleDB,
	since: Date,
): Promise<MaintenanceRunSummary[]> {
	return db
		.select({
			id: maintenanceRuns.id,
			status: maintenanceRuns.status,
			startedAt: maintenanceRuns.startedAt,
			finishedAt: maintenanceRuns.finishedAt,
		})
		.from(maintenanceRuns)
		.where(gte(maintenanceRuns.startedAt, since))
		.orderBy(desc(maintenanceRuns.startedAt));
}

/**
 * Referencia de actividad para la consulta SQL: la visita válida más reciente
 * o la publicación, y la puesta en producción si no hay ninguna. `greatest`
 * ignora los nulos en PostgreSQL.
 */
function activityReferenceSql(launchDate: Date | null) {
	return sql`greatest(${resourceViewCounts.lastViewedAt}, ${resources.publishedAt}, ${launchDate ? launchDate.toISOString() : null}::timestamp)`;
}

export type MaintenanceResourceRow = {
	id: string;
	slug: string;
	title: string;
	createdBy: string | null;
	publishedAt: Date | null;
	autoWithdrawnAt: Date | null;
	lastViewedAt: Date | null;
};

/** Regla 1: recursos publicados cuya última actividad supera los 12 meses. */
export async function listInactivePublishedResources(
	db: DrizzleDB,
	input: {
		now: Date;
		launchDate: Date | null;
		limit: number;
		/** Solo en simulación: avanza la página sin mutar nada. */
		offset?: number;
		inactivityMonths?: number;
	},
): Promise<MaintenanceResourceRow[]> {
	const cutoff = shiftMonths(
		input.now,
		-(input.inactivityMonths ?? MAINTENANCE_POLICY.resourceInactivityMonths),
	);
	return db
		.select({
			id: resources.id,
			slug: resources.slug,
			title: resources.title,
			createdBy: resources.createdBy,
			publishedAt: resources.publishedAt,
			autoWithdrawnAt: resources.autoWithdrawnAt,
			lastViewedAt: resourceViewCounts.lastViewedAt,
		})
		.from(resources)
		.leftJoin(
			resourceViewCounts,
			eq(resourceViewCounts.resourceId, resources.id),
		)
		.where(
			and(
				isNull(resources.deletedAt),
				eq(resources.editorialStatus, "published"),
				sql`${activityReferenceSql(input.launchDate)} <= ${cutoff.toISOString()}::timestamp`,
			),
		)
		.orderBy(asc(resources.id))
		.limit(input.limit)
		.offset(input.offset ?? 0);
}

export type WithdrawalResult = {
	id: string;
	slug: string;
	title: string;
	createdBy: string | null;
} | null;

/**
 * Retira un recurso publicado por inactividad. Bloquea la fila y vuelve a
 * comprobar el plazo: una visita registrada entre la selección y este momento
 * lo deja publicado. La retirada quita el sello «Validado» como cualquier
 * vuelta a borrador.
 */
export async function withdrawResourceForInactivity(
	db: DrizzleDB,
	input: {
		id: string;
		now: Date;
		launchDate: Date | null;
		inactivityMonths?: number;
	},
): Promise<WithdrawalResult> {
	return db.transaction(async (tx) => {
		const [resource] = await tx
			.select({
				id: resources.id,
				slug: resources.slug,
				title: resources.title,
				createdBy: resources.createdBy,
				editorialStatus: resources.editorialStatus,
				deletedAt: resources.deletedAt,
				publishedAt: resources.publishedAt,
			})
			.from(resources)
			.where(eq(resources.id, input.id))
			.for("update");
		if (
			!resource ||
			resource.deletedAt ||
			resource.editorialStatus !== "published"
		) {
			return null;
		}
		// Bloquea el contador de visitas: una visita a medio confirmar (que ya
		// tiene la fila) termina antes de decidir y su fecha nueva cancela la
		// retirada. Una primera visita que aún no tiene fila no la ve este
		// bloqueo; cerrar ese hueco exige bloquear el recurso también al visitar.
		const [views] = await tx
			.select({ lastViewedAt: resourceViewCounts.lastViewedAt })
			.from(resourceViewCounts)
			.where(eq(resourceViewCounts.resourceId, resource.id))
			.for("update");
		if (
			!isResourceInactive({
				lastViewedAt: views?.lastViewedAt ?? null,
				publishedAt: resource.publishedAt,
				launchDate: input.launchDate,
				now: input.now,
				inactivityMonths: input.inactivityMonths,
			})
		) {
			return null;
		}
		const updated = await tx
			.update(resources)
			.set({
				editorialStatus: "draft",
				autoWithdrawnAt: input.now,
				autoWithdrawalReason: "inactivity",
				autoWithdrawalNotifiedAt: null,
				contentChangedAt: input.now,
				updatedAt: input.now,
				validatedAt: null,
				validatedBy: null,
				validationSource: null,
			})
			.where(
				and(
					eq(resources.id, resource.id),
					eq(resources.editorialStatus, "published"),
					isNull(resources.deletedAt),
				),
			)
			.returning({ id: resources.id });
		if (!updated[0]) return null;
		return {
			id: resource.id,
			slug: resource.slug,
			title: resource.title,
			createdBy: resource.createdBy,
		};
	});
}

export type MaintenanceNoticeRow = {
	id: string;
	slug: string;
	title: string;
	createdBy: string;
	email: string;
	language: string | null;
	autoWithdrawnAt: Date;
};

/** Avisos de retirada pendientes de enviar (notificación idempotente). */
export async function listPendingWithdrawalNotices(
	db: DrizzleDB,
	input: {
		limit: number;
		/** Cursor: continúa después de este par sin repetir filas. */
		after?: { autoWithdrawnAt: Date; id: string };
	},
): Promise<MaintenanceNoticeRow[]> {
	const rows = await db
		.select({
			id: resources.id,
			slug: resources.slug,
			title: resources.title,
			createdBy: user.id,
			email: user.email,
			language: user.language,
			autoWithdrawnAt: resources.autoWithdrawnAt,
		})
		.from(resources)
		.innerJoin(user, eq(user.id, resources.createdBy))
		.where(
			and(
				isNull(resources.deletedAt),
				eq(resources.editorialStatus, "draft"),
				isNotNull(resources.autoWithdrawnAt),
				isNull(resources.autoWithdrawalNotifiedAt),
				input.after
					? sql`(${resources.autoWithdrawnAt}, ${resources.id}) > (${input.after.autoWithdrawnAt.toISOString()}::timestamp, ${input.after.id})`
					: undefined,
			),
		)
		.orderBy(asc(resources.autoWithdrawnAt), asc(resources.id))
		.limit(input.limit);
	return rows.map((row) => ({
		...row,
		autoWithdrawnAt: row.autoWithdrawnAt as Date,
	}));
}

/**
 * Bloquea un aviso pendiente y vuelve a comprobar, dentro de la transacción,
 * que el recurso sigue retirado automáticamente y sin aviso. Una
 * republicación concurrente espera al bloqueo: si llega antes, este select
 * ya no lo encuentra y no se envía el correo.
 */
export async function lockWithdrawalNotice(
	db: DrizzleDB,
	id: string,
): Promise<MaintenanceNoticeRow | null> {
	const rows = await db
		.select({
			id: resources.id,
			slug: resources.slug,
			title: resources.title,
			createdBy: user.id,
			email: user.email,
			language: user.language,
			autoWithdrawnAt: resources.autoWithdrawnAt,
		})
		.from(resources)
		.innerJoin(user, eq(user.id, resources.createdBy))
		.where(
			and(
				eq(resources.id, id),
				isNull(resources.deletedAt),
				eq(resources.editorialStatus, "draft"),
				isNotNull(resources.autoWithdrawnAt),
				isNull(resources.autoWithdrawalNotifiedAt),
			),
		)
		.for("update", { of: resources });
	const row = rows[0];
	if (!row) return null;
	return { ...row, autoWithdrawnAt: row.autoWithdrawnAt as Date };
}

/** Marca el aviso como enviado; falso si otra pasada ya lo hizo. */
export async function markWithdrawalNotified(
	db: DrizzleDB,
	resourceId: string,
	now: Date,
): Promise<boolean> {
	const rows = await db
		.update(resources)
		.set({ autoWithdrawalNotifiedAt: now })
		.where(
			and(
				eq(resources.id, resourceId),
				isNotNull(resources.autoWithdrawnAt),
				isNull(resources.autoWithdrawalNotifiedAt),
			),
		)
		.returning({ id: resources.id });
	return rows.length > 0;
}

export type AccountNoticeCandidate = {
	id: string;
	email: string;
	language: string | null;
};

/** Regla 4: cuentas inactivas más de 6 meses, sin recursos y sin aviso previo. */
export async function listAccountRemovalNoticeCandidates(
	db: DrizzleDB,
	input: {
		now: Date;
		launchDate: Date | null;
		limit: number;
		/** Cursor por identificador: continúa sin repetir cuentas. */
		afterId?: string;
		inactivityMonths?: number;
	},
): Promise<AccountNoticeCandidate[]> {
	const cutoff = shiftMonths(
		input.now,
		-(input.inactivityMonths ?? MAINTENANCE_POLICY.accountInactivityMonths),
	);
	const reference = sql`greatest(${user.createdAt}, coalesce(${user.lastLoginAt}, ${input.launchDate ? input.launchDate.toISOString() : null}::timestamp))`;
	return db
		.select({ id: user.id, email: user.email, language: user.language })
		.from(user)
		.where(
			and(
				isNull(user.deletedAt),
				eq(user.isActive, true),
				ne(user.role, "admin"),
				ne(user.id, SYSTEM_ACCOUNT_USER_ID),
				ne(user.id, LEGACY_IMPORT_SYSTEM_USER_ID),
				input.afterId ? gt(user.id, input.afterId) : undefined,
				sql`${reference} < ${cutoff.toISOString()}::timestamp`,
				notExists(
					db
						.select({ one: sql`1` })
						.from(resources)
						.where(
							and(
								eq(resources.createdBy, user.id),
								isNull(resources.deletedAt),
							),
						),
				),
				notExists(
					db
						.select({ one: sql`1` })
						.from(maintenanceAccountNotices)
						.where(eq(maintenanceAccountNotices.userId, user.id)),
				),
			),
		)
		.orderBy(asc(user.id))
		.limit(input.limit);
}

/**
 * Bloquea la cuenta y revalida, dentro de la transacción, que sigue siendo
 * elegible para el aviso de baja (inactiva, activa, sin recursos y sin aviso).
 * Un acceso concurrente espera al bloqueo: si llega antes, la revalidación lo
 * ve y no se envía el aviso.
 */
export async function lockAccountNoticeCandidate(
	db: DrizzleDB,
	input: {
		userId: string;
		now: Date;
		launchDate: Date | null;
		inactivityMonths?: number;
	},
): Promise<AccountNoticeCandidate | null> {
	const [account] = await db
		.select({
			id: user.id,
			email: user.email,
			language: user.language,
			role: user.role,
			isActive: user.isActive,
			createdAt: user.createdAt,
			lastLoginAt: user.lastLoginAt,
			deletedAt: user.deletedAt,
		})
		.from(user)
		.where(eq(user.id, input.userId))
		.for("update");
	if (
		!account ||
		account.deletedAt ||
		!account.isActive ||
		account.role === "admin" ||
		account.id === SYSTEM_ACCOUNT_USER_ID ||
		account.id === LEGACY_IMPORT_SYSTEM_USER_ID ||
		!isAccountInactive({
			lastLoginAt: account.lastLoginAt,
			createdAt: account.createdAt,
			launchDate: input.launchDate,
			now: input.now,
			inactivityMonths: input.inactivityMonths,
		})
	) {
		return null;
	}
	const [resource] = await db
		.select({ id: resources.id })
		.from(resources)
		.where(
			and(eq(resources.createdBy, account.id), isNull(resources.deletedAt)),
		)
		.limit(1);
	if (resource) return null;
	const [notice] = await db
		.select({ userId: maintenanceAccountNotices.userId })
		.from(maintenanceAccountNotices)
		.where(eq(maintenanceAccountNotices.userId, account.id))
		.limit(1);
	if (notice) return null;
	return {
		id: account.id,
		email: account.email,
		language: account.language,
	};
}

/** Guarda el aviso enviado: solo entonces empiezan a contar los 30 días. */
export async function createAccountRemovalNotice(
	db: DrizzleDB,
	input: { userId: string; notifiedAt: Date; removeAfter: Date },
): Promise<boolean> {
	const rows = await db
		.insert(maintenanceAccountNotices)
		.values(input)
		.onConflictDoNothing()
		.returning({ userId: maintenanceAccountNotices.userId });
	return rows.length > 0;
}

export async function getAccountRemovalNotice(db: DrizzleDB, userId: string) {
	const rows = await db
		.select()
		.from(maintenanceAccountNotices)
		.where(eq(maintenanceAccountNotices.userId, userId));
	return rows[0] ?? null;
}

/** Avisos cuyo plazo de 30 días ya venció. */
export async function listDueAccountRemovals(
	db: DrizzleDB,
	input: { now: Date; limit: number; offset?: number },
): Promise<string[]> {
	const rows = await db
		.select({ userId: maintenanceAccountNotices.userId })
		.from(maintenanceAccountNotices)
		.where(
			and(
				isNull(maintenanceAccountNotices.completedAt),
				lte(maintenanceAccountNotices.removeAfter, input.now),
			),
		)
		.orderBy(
			asc(maintenanceAccountNotices.removeAfter),
			asc(maintenanceAccountNotices.userId),
		)
		.limit(input.limit)
		.offset(input.offset ?? 0);
	return rows.map((row) => row.userId);
}

export type AccountRemovalOutcome = "removed" | "not-eligible" | "no-notice";

/**
 * Da de baja una cuenta anunciada: bloquea usuario y aviso, vuelve a comprobar
 * acceso, recursos y rol, y solo entonces ejecuta la baja existente y la
 * supresión de datos personales. Si deja de ser elegible, descarta el aviso
 * para que un aviso nuevo vuelva a empezar el plazo.
 */
export async function removeAccountForMaintenance(
	db: DrizzleDB,
	input: {
		userId: string;
		now: Date;
		launchDate: Date | null;
		inactivityMonths?: number;
		/** Pasada que ejecuta la baja: se verifica que sigue siendo la dueña. */
		runId?: string;
	},
): Promise<AccountRemovalOutcome> {
	return db.transaction(async (tx) => {
		if (input.runId) await assertMaintenanceRunOwned(tx, input.runId);
		// Primero el guardián global de administradores de comunidad, como en
		// `setUserBlocked` y en cualquier otra transacción que lo use: tomarlo
		// después de la fila de la cuenta invierte el orden y forma un ciclo.
		await lockCommunityAdminGuard(tx);
		const [account] = await tx
			.select({
				id: user.id,
				role: user.role,
				isActive: user.isActive,
				createdAt: user.createdAt,
				lastLoginAt: user.lastLoginAt,
				deletedAt: user.deletedAt,
			})
			.from(user)
			.where(eq(user.id, input.userId))
			.for("update");
		const [notice] = await tx
			.select()
			.from(maintenanceAccountNotices)
			.where(
				and(
					eq(maintenanceAccountNotices.userId, input.userId),
					isNull(maintenanceAccountNotices.completedAt),
					lte(maintenanceAccountNotices.removeAfter, input.now),
				),
			)
			.for("update");
		if (
			!account ||
			account.deletedAt ||
			account.role === "admin" ||
			account.id === SYSTEM_ACCOUNT_USER_ID ||
			account.id === LEGACY_IMPORT_SYSTEM_USER_ID
		) {
			await tx
				.delete(maintenanceAccountNotices)
				.where(eq(maintenanceAccountNotices.userId, input.userId));
			return "not-eligible";
		}
		if (!notice) return "no-notice";
		if (
			!account.isActive ||
			!isAccountInactive({
				lastLoginAt: account.lastLoginAt,
				createdAt: account.createdAt,
				launchDate: input.launchDate,
				now: input.now,
				inactivityMonths: input.inactivityMonths,
			})
		) {
			await tx
				.delete(maintenanceAccountNotices)
				.where(eq(maintenanceAccountNotices.userId, input.userId));
			return "not-eligible";
		}
		const [resource] = await tx
			.select({ id: resources.id })
			.from(resources)
			.where(
				and(eq(resources.createdBy, input.userId), isNull(resources.deletedAt)),
			)
			.limit(1);
		if (resource) {
			await tx
				.delete(maintenanceAccountNotices)
				.where(eq(maintenanceAccountNotices.userId, input.userId));
			return "not-eligible";
		}
		await softDeleteUserInTransaction(tx, input.userId, input.userId, {
			origin: "maintenance",
			requestedAt: input.now,
			resourcesChoice: "keep",
		});
		await purgeUserPersonalData(tx, input.userId, input.now);
		await markAccountRemovalPurged(tx, input.userId, input.now);
		await tx
			.delete(maintenanceAccountNotices)
			.where(eq(maintenanceAccountNotices.userId, input.userId));
		return "removed";
	});
}

/** Descarta avisos de cuentas que ya no cumplen el plazo (volvieron a entrar). */
export async function deleteStaleAccountNotices(
	db: DrizzleDB,
	input: { now: Date; launchDate: Date | null; inactivityMonths?: number },
): Promise<number> {
	const rows = await db
		.select({
			userId: maintenanceAccountNotices.userId,
			removeAfter: maintenanceAccountNotices.removeAfter,
			createdAt: user.createdAt,
			lastLoginAt: user.lastLoginAt,
		})
		.from(maintenanceAccountNotices)
		.innerJoin(user, eq(user.id, maintenanceAccountNotices.userId))
		.where(lte(maintenanceAccountNotices.removeAfter, input.now))
		.orderBy(asc(maintenanceAccountNotices.removeAfter))
		.limit(500);
	let removed = 0;
	for (const row of rows) {
		if (
			isAccountInactive({
				lastLoginAt: row.lastLoginAt,
				createdAt: row.createdAt,
				launchDate: input.launchDate,
				now: input.now,
				inactivityMonths: input.inactivityMonths,
			})
		) {
			continue;
		}
		const deleted = await db
			.delete(maintenanceAccountNotices)
			.where(eq(maintenanceAccountNotices.userId, row.userId))
			.returning({ userId: maintenanceAccountNotices.userId });
		removed += deleted.length;
	}
	return removed;
}

/** Registro de bajas fuera de retención (3 años, ADR-0051). */
export async function purgeExpiredAccountRemovalRecords(
	db: DrizzleDB,
	now: Date,
): Promise<number> {
	const rows = await db
		.delete(accountRemovals)
		.where(lte(accountRemovals.purgeAfter, now))
		.returning({ id: accountRemovals.id });
	return rows.length;
}
