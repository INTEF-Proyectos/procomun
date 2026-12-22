/**
 * Informes de administración (#717): consultas y exportaciones de actividad.
 *
 * Es distinto de `/reports`, que es la cola de denuncias de contenido. Este
 * router es solo para administradores y no expone correos ni nombres de
 * cuentas dadas de baja: los informes de usuarios llevan el identificador, el
 * nombre visible y el rol, nada más.
 */
import * as repo from "@procomun/db/repository";
import { resourceTypeLabel } from "@procomun/db/resource-types";
import { VALID_STATUSES } from "@procomun/db/validation";
import type { Context } from "hono";
import { Hono } from "hono";
import { logActivity } from "../../activity/log.ts";
import { type AuthEnv, requireRole } from "../../auth/middleware.ts";
import { getCurrentUser } from "../../auth/roles.ts";
import { getDb } from "../../db.ts";
import { csvRows } from "../../http/csv.ts";
import {
	InvalidDateRangeError,
	parseDateRange,
} from "../../http/date-range.ts";
import { parsePagination } from "../../http/pagination.ts";

const analyticsRoutes = new Hono<AuthEnv>();

// Solo administradores: ni curator ni editor consultan ni exportan.
analyticsRoutes.use("*", requireRole("admin"));

// Una página mayor que el tope de `normalizePagination` se recortaría en el
// repositorio y el bucle del CSV creería haber llegado al final (era el
// truncamiento a 100 filas). Se usa el mismo tope y, además, el bucle termina
// solo con una página vacía.
const CSV_PAGE_SIZE = repo.PAGE_LIMIT_MAX;

function dateRange(c: Context<AuthEnv>): repo.DateRange | Response {
	try {
		return parseDateRange(c.req.query("from"), c.req.query("to"));
	} catch (error) {
		if (error instanceof InvalidDateRangeError) {
			return c.json({ error: error.message }, 400);
		}
		throw error;
	}
}

function optional(value: string | undefined) {
	return value?.trim() || undefined;
}

function today(): string {
	return new Date().toISOString().slice(0, 10);
}

/**
 * Streams a CSV page by page so a full export does not hold every row in
 * memory. Formula injection is neutralized by `escapeCsvCell` in `csvRows`.
 */
function csvResponse<T>(
	c: Context<AuthEnv>,
	report: string,
	headers: readonly string[],
	fetchPage: (limit: number, offset: number) => Promise<{ data: T[] }>,
	row: (item: T) => unknown[],
): Response {
	const encoder = new TextEncoder();
	const stream = new ReadableStream<Uint8Array>({
		async start(controller) {
			try {
				controller.enqueue(encoder.encode(csvRows([headers])));
				let offset = 0;
				for (;;) {
					const page = await fetchPage(CSV_PAGE_SIZE, offset);
					if (page.data.length === 0) break;
					controller.enqueue(encoder.encode(csvRows(page.data.map(row))));
					offset += page.data.length;
				}
				controller.close();
			} catch (error) {
				controller.error(error);
			}
		},
	});
	return c.body(stream, 200, {
		"Content-Type": "text/csv; charset=utf-8",
		"Content-Disposition": `attachment; filename="informe-${report}-${today()}.csv"`,
	});
}

/** Auditoría explícita de cada exportación, además de `api_access_logs`. */
async function auditExport(
	c: Context<AuthEnv>,
	report: string,
	filters: Record<string, unknown>,
) {
	await logActivity({
		userId: getCurrentUser(c).id,
		type: "admin_report_exported",
		description: `Exportado informe de ${report}`,
		metadata: { report, filters },
	});
}

// ---------------------------------------------------------------------------
// Recursos
// ---------------------------------------------------------------------------

const RESOURCE_HEADERS = [
	"id",
	"slug",
	"titulo",
	"licencia",
	"tipo",
	"estado_editorial",
	"fecha_alta",
	"visitas_totales",
	"ultima_visita",
	"visitas_periodo",
] as const;

function resourceFilters(c: Context<AuthEnv>) {
	return {
		license: optional(c.req.query("license")),
		tagSlug: optional(c.req.query("tag")),
		collectionId: optional(c.req.query("collectionId")),
		resourceType: optional(c.req.query("resourceType")),
	};
}

function resourceRow(item: repo.ResourceReportRow): unknown[] {
	return [
		item.id,
		item.slug,
		item.title,
		item.license,
		resourceTypeLabel(item.resourceType),
		item.editorialStatus,
		item.createdAt,
		item.viewCount,
		item.lastViewedAt,
		item.visitsInRange,
	];
}

analyticsRoutes.get("/resources", async (c) => {
	const range = dateRange(c);
	if (range instanceof Response) return range;
	const { limit, offset } = parsePagination(c);
	const result = await repo.listResourceReport(getDb().db, {
		...range,
		...resourceFilters(c),
		limit,
		offset,
	});
	return c.json(result);
});

analyticsRoutes.get("/resources/export", async (c) => {
	const range = dateRange(c);
	if (range instanceof Response) return range;
	const filters = resourceFilters(c);
	await auditExport(c, "recursos", { ...range, ...filters });
	return csvResponse(
		c,
		"recursos",
		RESOURCE_HEADERS,
		(limit, offset) =>
			repo.listResourceReport(getDb().db, {
				...range,
				...filters,
				limit,
				offset,
			}),
		resourceRow,
	);
});

// ---------------------------------------------------------------------------
// Recuentos de recursos por etiqueta, colección y tipo (#774)
// ---------------------------------------------------------------------------

// Total first, then published, then the other states, as raw codes.
const COUNT_STATUSES = [
	"published",
	...VALID_STATUSES.filter((status) => status !== "published"),
] as const;
const COUNT_HEADERS = ["total", ...COUNT_STATUSES];

function countCells(item: repo.ResourceCounts): unknown[] {
	return [item.total, ...COUNT_STATUSES.map((s) => item.byStatus[s])];
}

function countSort(c: Context<AuthEnv>): repo.ResourceCountSort | undefined {
	const sort = c.req.query("sort");
	return repo.RESOURCE_COUNT_SORTS.find((value) => value === sort);
}

function countReportRoutes<T>(
	kind: string,
	report: {
		label: string;
		file: string;
		headers: readonly string[];
		fetch: (
			db: repo.DrizzleDB,
			opts: repo.ResourceCountReportOptions,
		) => Promise<{ data: T[] }>;
		row: (item: T) => unknown[];
	},
) {
	analyticsRoutes.get(`/resource-counts/${kind}`, async (c) => {
		const range = dateRange(c);
		if (range instanceof Response) return range;
		const { limit, offset } = parsePagination(c);
		const sort = countSort(c);
		return c.json(
			await report.fetch(getDb().db, { ...range, sort, limit, offset }),
		);
	});

	analyticsRoutes.get(`/resource-counts/${kind}/export`, async (c) => {
		const range = dateRange(c);
		if (range instanceof Response) return range;
		const sort = countSort(c);
		await auditExport(c, report.label, { ...range, sort });
		return csvResponse(
			c,
			report.file,
			report.headers,
			(limit, offset) =>
				report.fetch(getDb().db, { ...range, sort, limit, offset }),
			report.row,
		);
	});
}

countReportRoutes<repo.TagResourceCountRow>("tags", {
	label: "recursos por etiqueta",
	file: "recursos-por-etiqueta",
	headers: ["id", "slug", "etiqueta", ...COUNT_HEADERS],
	fetch: repo.listTagResourceCountReport,
	row: (item) => [item.id, item.slug, item.label, ...countCells(item)],
});

countReportRoutes<repo.CollectionResourceCountRow>("collections", {
	label: "recursos por colección",
	file: "recursos-por-coleccion",
	headers: [
		"id",
		"slug",
		"titulo",
		"visibilidad",
		"estado_editorial",
		...COUNT_HEADERS,
	],
	fetch: repo.listCollectionResourceCountReport,
	row: (item) => [
		item.id,
		item.slug,
		item.title,
		item.visibility,
		item.editorialStatus,
		...countCells(item),
	],
});

analyticsRoutes.get("/resource-counts/types", async (c) => {
	const range = dateRange(c);
	if (range instanceof Response) return range;
	return c.json(await repo.getResourceTypeCountReport(getDb().db, range));
});

analyticsRoutes.get("/resource-counts/types/export", async (c) => {
	const range = dateRange(c);
	if (range instanceof Response) return range;
	await auditExport(c, "recursos por tipo", range);
	const report = await repo.getResourceTypeCountReport(getDb().db, range);
	// One page: types are few. The last row is the platform total.
	const rows: unknown[][] = [
		...report.data.map((row) => [
			row.resourceType === null
				? "Sin tipo"
				: resourceTypeLabel(row.resourceType),
			...countCells(row),
		]),
		["total", ...countCells(report.totals)],
	];
	return csvResponse(
		c,
		"recursos-por-tipo",
		["tipo", ...COUNT_HEADERS],
		async (_limit, offset) => ({ data: offset === 0 ? rows : [] }),
		(row) => row,
	);
});

// ---------------------------------------------------------------------------
// Usuarios
// ---------------------------------------------------------------------------

type UserReportKind =
	"registrations" | "last-access" | "most-active" | "removals";

type UserReport<T> = {
	label: string;
	headers: readonly string[];
	fetch: (
		db: repo.DrizzleDB,
		opts: repo.DateRange & { limit: number; offset: number },
	) => Promise<{ data: T[] }>;
	row: (item: T) => unknown[];
};

const USER_REPORTS: {
	registrations: UserReport<repo.UserRegistrationRow>;
	"last-access": UserReport<repo.UserLastAccessRow>;
	"most-active": UserReport<repo.MostActiveUserRow>;
	removals: UserReport<repo.AccountRemovalRow>;
} = {
	registrations: {
		label: "altas de usuarios",
		headers: ["id", "nombre", "rol", "fecha_alta", "ultimo_acceso"],
		fetch: repo.listUserRegistrationsReport,
		row: (item) => [
			item.id,
			item.name,
			item.role,
			item.createdAt,
			item.lastLoginAt,
		],
	},
	"last-access": {
		label: "último acceso",
		headers: ["id", "nombre", "rol", "ultimo_acceso"],
		fetch: repo.listUserLastAccessReport,
		row: (item) => [item.id, item.name, item.role, item.lastLoginAt],
	},
	"most-active": {
		label: "usuarios más activos",
		headers: ["id", "nombre", "rol", "eventos", "ultimo_evento"],
		fetch: repo.listMostActiveUsersReport,
		row: (item) => [
			item.id,
			item.name,
			item.role,
			item.activityCount,
			item.lastActivityAt,
		],
	},
	removals: {
		label: "bajas de cuentas",
		headers: [
			"id",
			"usuario_id",
			"fecha_baja",
			"fecha_purga",
			"origen",
			"recursos",
			"expediente",
			"retirada_atribucion",
		],
		fetch: repo.listAccountRemovalsReport,
		row: (item) => [
			item.id,
			item.userId,
			item.requestedAt,
			item.purgedAt,
			item.origin,
			item.resourcesChoice,
			item.caseReference,
			item.attributionWithdrawalRequested,
		],
	},
};

function userReportKind(c: Context<AuthEnv>): UserReportKind | null {
	const kind = c.req.param("kind");
	return kind && Object.hasOwn(USER_REPORTS, kind)
		? (kind as UserReportKind)
		: null;
}

async function serveUserReport<T>(
	c: Context<AuthEnv>,
	kind: UserReportKind,
	report: UserReport<T>,
	asCsv: boolean,
): Promise<Response> {
	const range = dateRange(c);
	if (range instanceof Response) return range;
	if (!asCsv) {
		const { limit, offset } = parsePagination(c);
		return c.json(await report.fetch(getDb().db, { ...range, limit, offset }));
	}
	await auditExport(c, report.label, range);
	return csvResponse(
		c,
		kind,
		report.headers,
		(limit, offset) => report.fetch(getDb().db, { ...range, limit, offset }),
		report.row,
	);
}

function handleUserReport(
	c: Context<AuthEnv>,
	asCsv: boolean,
): Promise<Response> {
	const kind = userReportKind(c);
	if (!kind) {
		return Promise.resolve(c.json({ error: "Informe no encontrado" }, 404));
	}
	switch (kind) {
		case "registrations":
			return serveUserReport(c, kind, USER_REPORTS.registrations, asCsv);
		case "last-access":
			return serveUserReport(c, kind, USER_REPORTS["last-access"], asCsv);
		case "most-active":
			return serveUserReport(c, kind, USER_REPORTS["most-active"], asCsv);
		case "removals":
			return serveUserReport(c, kind, USER_REPORTS.removals, asCsv);
	}
}

analyticsRoutes.get("/users/:kind", (c) => handleUserReport(c, false));

analyticsRoutes.get("/users/:kind/export", (c) => handleUserReport(c, true));

// ---------------------------------------------------------------------------
// Comunidades (#773)
// ---------------------------------------------------------------------------

const COMMUNITY_HEADERS = [
	"id",
	"slug",
	"titulo",
	"modalidad",
	"estado",
	"recursos_publicados_periodo",
] as const;

function communityRow(item: repo.CommunityReportRow): unknown[] {
	return [
		item.id,
		item.slug,
		item.title,
		item.visibility,
		item.status,
		item.publishedResources,
	];
}

analyticsRoutes.get("/communities", async (c) => {
	const range = dateRange(c);
	if (range instanceof Response) return range;
	const { limit, offset } = parsePagination(c);
	return c.json(
		await repo.listCommunityReport(getDb().db, { ...range, limit, offset }),
	);
});

analyticsRoutes.get("/communities/export", async (c) => {
	const range = dateRange(c);
	if (range instanceof Response) return range;
	await auditExport(c, "comunidades", range);
	return csvResponse(
		c,
		"comunidades",
		COMMUNITY_HEADERS,
		(limit, offset) =>
			repo.listCommunityReport(getDb().db, { ...range, limit, offset }),
		communityRow,
	);
});

export { analyticsRoutes };
