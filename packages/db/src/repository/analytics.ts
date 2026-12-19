/**
 * Consultas de los informes de administración (#717).
 *
 * Todas filtran, agregan y paginan en la base de datos. Los datos personales se
 * limitan a lo necesario: las bajas de cuentas no guardan nombre ni correo
 * (ADR-0051) y los informes de usuarios solo los ve la administración.
 */
import {
	and,
	desc,
	eq,
	gte,
	isNotNull,
	isNull,
	lt,
	lte,
	sql,
} from "drizzle-orm";
import { accountRemovals, resourceViewDaily } from "../schema/analytics.ts";
import { user } from "../schema/auth.ts";
import { collectionResources } from "../schema/collections.ts";
import { resources } from "../schema/resources.ts";
import {
	activityEvents,
	resourceViewCounts,
	resourceViewSessions,
} from "../schema/social.ts";
import { resourceTags, tags } from "../schema/tags.ts";
import { andWhere, type DrizzleDB, normalizePagination } from "./shared.ts";

export type DateRange = { from?: Date; to?: Date };

export type ResourceReportFilters = DateRange & {
	license?: string;
	/** Slug de la etiqueta, con sinónimos y canónica. */
	tagSlug?: string;
	collectionId?: string;
	resourceType?: string;
	limit?: number;
	offset?: number;
};

export type ResourceReportRow = {
	id: string;
	slug: string;
	title: string;
	license: string;
	resourceType: string;
	editorialStatus: string;
	createdAt: Date;
	/** Acumulado de la plataforma más el histórico importado (ADR-0044). */
	viewCount: number;
	lastViewedAt: Date | null;
	/** Suma diaria dentro del rango pedido; `null` si no se pidió rango. */
	visitsInRange: number | null;
};

function dayOf(date: Date): string {
	return date.toISOString().slice(0, 10);
}

function rangeConditions(column: Parameters<typeof gte>[0], range: DateRange) {
	const conditions = [];
	if (range.from) conditions.push(gte(column, range.from));
	if (range.to) conditions.push(lte(column, range.to));
	return conditions;
}

async function paginated<T>(
	rows: T[],
	totalRows: Array<{ count: string | number }>,
	limit: number,
	offset: number,
) {
	return {
		data: rows,
		total: Number(totalRows[0]?.count ?? 0),
		limit,
		offset,
	};
}

export async function listResourceReport(
	db: DrizzleDB,
	opts: ResourceReportFilters = {},
) {
	const { limit, offset } = normalizePagination(opts.limit, opts.offset);
	const conditions = [
		isNull(resources.deletedAt),
		...rangeConditions(resources.createdAt, opts),
	];
	if (opts.license) conditions.push(eq(resources.license, opts.license));
	if (opts.resourceType) {
		conditions.push(eq(resources.resourceType, opts.resourceType));
	}
	if (opts.tagSlug) {
		const slug = opts.tagSlug;
		conditions.push(
			sql`exists (
				select 1
				from ${resourceTags} rt
				inner join ${tags} t on t.id = rt.tag_id
				where rt.resource_id = ${resources.id}
					and coalesce(t.canonical_tag_id, t.id) = (
						select coalesce(c.canonical_tag_id, c.id)
						from ${tags} c
						where c.slug = ${slug}
						limit 1
					)
			)`,
		);
	}
	if (opts.collectionId) {
		const collectionId = opts.collectionId;
		conditions.push(
			sql`exists (
				select 1
				from ${collectionResources} cr
				where cr.resource_id = ${resources.id}
					and cr.collection_id = ${collectionId}
			)`,
		);
	}
	const where = andWhere(conditions);
	const hasRange = !!(opts.from || opts.to);

	const visitsInRange = hasRange
		? sql<number>`coalesce((
				select sum(d.view_count)
				from ${resourceViewDaily} d
				where d.resource_id = ${resources.id}
					${opts.from ? sql`and d.day >= ${dayOf(opts.from)}` : sql``}
					${opts.to ? sql`and d.day <= ${dayOf(opts.to)}` : sql``}
			), 0)::int`
		: sql<number | null>`null`;

	const rows = await db
		.select({
			id: resources.id,
			slug: resources.slug,
			title: resources.title,
			license: resources.license,
			resourceType: resources.resourceType,
			editorialStatus: resources.editorialStatus,
			createdAt: resources.createdAt,
			viewCount: sql<string>`(
				coalesce(${resourceViewCounts.viewCount}, 0)::bigint
				+ coalesce(${resourceViewCounts.legacyViewCount}, 0)
			)`,
			lastViewedAt: resourceViewCounts.lastViewedAt,
			visitsInRange,
		})
		.from(resources)
		.leftJoin(
			resourceViewCounts,
			eq(resourceViewCounts.resourceId, resources.id),
		)
		.where(where)
		.orderBy(desc(resources.createdAt), desc(resources.id))
		.limit(limit)
		.offset(offset);

	const totalRows = await db
		.select({ count: sql<string>`count(*)` })
		.from(resources)
		.where(where);

	return paginated(
		rows.map((row) => ({ ...row, viewCount: Number(row.viewCount) })),
		totalRows,
		limit,
		offset,
	);
}

export type UserRegistrationRow = {
	id: string;
	name: string | null;
	role: string;
	createdAt: Date;
	lastLoginAt: Date | null;
};

export async function listUserRegistrationsReport(
	db: DrizzleDB,
	opts: DateRange & { limit?: number; offset?: number } = {},
) {
	const { limit, offset } = normalizePagination(opts.limit, opts.offset);
	const where = andWhere([
		isNull(user.deletedAt),
		...rangeConditions(user.createdAt, opts),
	]);
	const rows = await db
		.select({
			id: user.id,
			name: user.name,
			role: user.role,
			createdAt: user.createdAt,
			lastLoginAt: user.lastLoginAt,
		})
		.from(user)
		.where(where)
		.orderBy(desc(user.createdAt), desc(user.id))
		.limit(limit)
		.offset(offset);
	const totalRows = await db
		.select({ count: sql<string>`count(*)` })
		.from(user)
		.where(where);
	return paginated(rows, totalRows, limit, offset);
}

export type UserLastAccessRow = {
	id: string;
	name: string | null;
	role: string;
	lastLoginAt: Date;
};

export async function listUserLastAccessReport(
	db: DrizzleDB,
	opts: DateRange & { limit?: number; offset?: number } = {},
) {
	const { limit, offset } = normalizePagination(opts.limit, opts.offset);
	const where = andWhere([
		isNull(user.deletedAt),
		isNotNull(user.lastLoginAt),
		...rangeConditions(user.lastLoginAt, opts),
	]);
	const rows = await db
		.select({
			id: user.id,
			name: user.name,
			role: user.role,
			lastLoginAt: user.lastLoginAt,
		})
		.from(user)
		.where(where)
		.orderBy(desc(user.lastLoginAt), desc(user.id))
		.limit(limit)
		.offset(offset);
	const totalRows = await db
		.select({ count: sql<string>`count(*)` })
		.from(user)
		.where(where);
	return paginated(
		rows.map((row) => ({ ...row, lastLoginAt: row.lastLoginAt as Date })),
		totalRows,
		limit,
		offset,
	);
}

export type MostActiveUserRow = {
	id: string;
	name: string | null;
	role: string;
	activityCount: number;
	lastActivityAt: Date;
};

export async function listMostActiveUsersReport(
	db: DrizzleDB,
	opts: DateRange & { limit?: number; offset?: number } = {},
) {
	const { limit, offset } = normalizePagination(opts.limit, opts.offset);
	const conditions = [
		isNull(user.deletedAt),
		...rangeConditions(activityEvents.createdAt, opts),
	];
	const where = andWhere(conditions);
	const activityCount = sql<number>`count(*)::int`;
	const lastActivityAt = sql<Date>`max(${activityEvents.createdAt})`;

	const rows = await db
		.select({
			id: user.id,
			name: user.name,
			role: user.role,
			activityCount,
			lastActivityAt,
		})
		.from(activityEvents)
		.innerJoin(user, eq(activityEvents.userId, user.id))
		.where(where)
		.groupBy(user.id, user.name, user.role)
		.orderBy(desc(activityCount), desc(lastActivityAt), user.id)
		.limit(limit)
		.offset(offset);

	const totalRows = await db
		.select({ count: sql<string>`count(distinct ${activityEvents.userId})` })
		.from(activityEvents)
		.innerJoin(user, eq(activityEvents.userId, user.id))
		.where(where);
	return paginated(
		rows.map((row) => ({
			...row,
			lastActivityAt: new Date(row.lastActivityAt),
		})),
		totalRows,
		limit,
		offset,
	);
}

export type UserActivityRow = {
	id: string;
	type: string;
	description: string;
	resourceId: string | null;
	resourceTitle: string | null;
	resourceSlug: string | null;
	createdAt: Date;
};

/**
 * Actividad disponible de una cuenta para su ficha de administración (#719):
 * los eventos que ya registra `activity_events`, del más reciente al más
 * antiguo y paginados en la base de datos.
 */
export async function listUserActivity(
	db: DrizzleDB,
	userId: string,
	opts: { limit?: number; offset?: number } = {},
) {
	const { limit, offset } = normalizePagination(opts.limit, opts.offset);
	const where = eq(activityEvents.userId, userId);
	const rows = await db
		.select({
			id: activityEvents.id,
			type: activityEvents.type,
			description: activityEvents.description,
			resourceId: activityEvents.resourceId,
			resourceTitle: activityEvents.resourceTitle,
			resourceSlug: activityEvents.resourceSlug,
			createdAt: activityEvents.createdAt,
		})
		.from(activityEvents)
		.where(where)
		.orderBy(desc(activityEvents.createdAt), desc(activityEvents.id))
		.limit(limit)
		.offset(offset);
	const totalRows = await db
		.select({ count: sql<string>`count(*)` })
		.from(activityEvents)
		.where(where);
	return paginated(rows, totalRows, limit, offset);
}

export type AccountRemovalRow = {
	id: string;
	userId: string;
	requestedAt: Date;
	purgedAt: Date | null;
	origin: string;
	caseReference: string | null;
	resourcesChoice: string | null;
	attributionWithdrawalRequested: boolean;
};

export async function listAccountRemovalsReport(
	db: DrizzleDB,
	opts: DateRange & { limit?: number; offset?: number } = {},
) {
	const { limit, offset } = normalizePagination(opts.limit, opts.offset);
	const where = andWhere(rangeConditions(accountRemovals.requestedAt, opts));
	const rows = await db
		.select({
			id: accountRemovals.id,
			userId: accountRemovals.userId,
			requestedAt: accountRemovals.requestedAt,
			purgedAt: accountRemovals.purgedAt,
			origin: accountRemovals.origin,
			caseReference: accountRemovals.caseReference,
			resourcesChoice: accountRemovals.resourcesChoice,
			attributionWithdrawalRequested:
				accountRemovals.attributionWithdrawalRequested,
		})
		.from(accountRemovals)
		.where(where)
		.orderBy(desc(accountRemovals.requestedAt), desc(accountRemovals.id))
		.limit(limit)
		.offset(offset);
	const totalRows = await db
		.select({ count: sql<string>`count(*)` })
		.from(accountRemovals)
		.where(where);
	return paginated(rows, totalRows, limit, offset);
}

/** Retención propuesta en ADR-0051 (§9): 3 años. */
export const ACCOUNT_REMOVAL_RETENTION_YEARS = 3;

export function accountRemovalPurgeAfter(requestedAt: Date): Date {
	const purgeAfter = new Date(requestedAt);
	purgeAfter.setUTCFullYear(
		purgeAfter.getUTCFullYear() + ACCOUNT_REMOVAL_RETENTION_YEARS,
	);
	return purgeAfter;
}

export type AccountRemovalInput = {
	origin?: "self" | "admin" | "sede" | "maintenance";
	caseReference?: string | null;
	resourcesChoice?: "keep" | "delete" | null;
	attributionWithdrawalRequested?: boolean;
	requestedAt?: Date;
};

/**
 * Deja constancia de una baja sin datos que identifiquen a la persona. Se
 * escribe al pedir la baja; el proceso de mantenimiento (#664) completa
 * `purged_at` y borra lo que supera la retención.
 */
export async function recordAccountRemoval(
	db: DrizzleDB,
	userId: string,
	input: AccountRemovalInput = {},
) {
	const requestedAt = input.requestedAt ?? new Date();
	await db.insert(accountRemovals).values({
		id: crypto.randomUUID(),
		userId,
		requestedAt,
		origin: input.origin ?? "admin",
		caseReference: input.caseReference ?? null,
		resourcesChoice: input.resourcesChoice ?? null,
		attributionWithdrawalRequested:
			input.attributionWithdrawalRequested ?? false,
		purgeAfter: accountRemovalPurgeAfter(requestedAt),
	});
}

export async function markAccountRemovalPurged(
	db: DrizzleDB,
	userId: string,
	at: Date = new Date(),
): Promise<void> {
	await db
		.update(accountRemovals)
		.set({ purgedAt: at })
		.where(
			and(eq(accountRemovals.userId, userId), isNull(accountRemovals.purgedAt)),
		);
}

/** Lo llama el mantenimiento (#664): borra los registros fuera de retención. */
export async function purgeExpiredAccountRemovals(
	db: DrizzleDB,
	now: Date = new Date(),
): Promise<number> {
	const removed = await db
		.delete(accountRemovals)
		.where(lte(accountRemovals.purgeAfter, now))
		.returning({ id: accountRemovals.id });
	return removed.length;
}

/**
 * Último acceso autenticado, en su propio campo (`user.last_login_at`). No
 * escribe en una cuenta ya dada de baja: la baja purga ese dato y un acceso
 * que llegue a la vez no debe volver a dejarlo (el `deleted_at` lo fija la
 * misma transacción bajo el bloqueo de la fila).
 */
export async function touchUserLastLogin(
	db: DrizzleDB,
	userId: string,
	at: Date = new Date(),
): Promise<void> {
	await db
		.update(user)
		.set({ lastLoginAt: at })
		.where(and(eq(user.id, userId), isNull(user.deletedAt)));
}

/**
 * Cuenta una visita válida (#421, #717) bloqueando antes la fila del recurso.
 *
 * La retirada por inactividad bloquea el recurso y después su contador de
 * visitas. Si la visita hiciera lo contrario (contador y luego recurso), una
 * primera visita sin fila de contador podría confirmarse a la vez que la
 * retirada y esta decidiría con una fecha vieja. Con el bloqueo compartido del
 * recurso, ambas transacciones se serializan en el mismo orden y la retirada
 * siempre relee la última visita confirmada.
 *
 * Devuelve false si el recurso ya no existe o está borrado: no se cuenta una
 * visita a algo que no está.
 */
export async function recordResourceView(
	db: DrizzleDB,
	input: {
		resourceId: string;
		/** SHA-256 del identificador aleatorio de la pestaña, nunca el original. */
		sessionHash: string;
		now: Date;
		windowMs: number;
	},
): Promise<boolean> {
	return db.transaction(async (tx: DrizzleDB) => {
		const [resource] = await tx
			.select({ id: resources.id })
			.from(resources)
			.where(
				and(eq(resources.id, input.resourceId), isNull(resources.deletedAt)),
			)
			.for("share");
		if (!resource) return false;

		await tx
			.delete(resourceViewSessions)
			.where(
				and(
					eq(resourceViewSessions.resourceId, input.resourceId),
					lt(
						resourceViewSessions.createdAt,
						new Date(input.now.getTime() - input.windowMs),
					),
				),
			);
		const inserted = await tx
			.insert(resourceViewSessions)
			.values({
				resourceId: input.resourceId,
				sessionHash: input.sessionHash,
				createdAt: input.now,
			})
			.onConflictDoNothing()
			.returning({ resourceId: resourceViewSessions.resourceId });
		if (!inserted[0]) return true;

		await tx
			.insert(resourceViewCounts)
			.values({
				resourceId: input.resourceId,
				viewCount: 1,
				lastViewedAt: input.now,
				updatedAt: input.now,
			})
			.onConflictDoUpdate({
				target: resourceViewCounts.resourceId,
				set: {
					viewCount: sql`${resourceViewCounts.viewCount} + 1`,
					// #717: atómico en la base de datos; una visita confirmada
					// tarde no puede retrasar la última visita ya guardada.
					lastViewedAt: sql`greatest(${resourceViewCounts.lastViewedAt}, excluded.last_viewed_at)`,
					updatedAt: input.now,
				},
			});

		// #717: agregación diaria (UTC) para los informes y el mantenimiento.
		const day = input.now.toISOString().slice(0, 10);
		await tx
			.insert(resourceViewDaily)
			.values({ resourceId: input.resourceId, day, viewCount: 1 })
			.onConflictDoUpdate({
				target: [resourceViewDaily.resourceId, resourceViewDaily.day],
				set: { viewCount: sql`${resourceViewDaily.viewCount} + 1` },
			});
		return true;
	});
}
