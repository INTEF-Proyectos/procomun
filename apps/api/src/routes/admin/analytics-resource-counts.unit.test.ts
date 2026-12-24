import { describe, expect, test } from "bun:test";
import * as repo from "@procomun/db/repository";
import { resourceTypeDisplayName } from "@procomun/db/resource-types";
import { resources, resourceTags } from "@procomun/db/schema";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import type { AuthEnv } from "../../auth/middleware.ts";
import { getDb } from "../../db.ts";
import { adminRoutes } from "./index.ts";

function createApp(mockUser: Record<string, unknown> | null = null) {
	const app = new Hono<AuthEnv>();
	app.use("*", async (c, next) => {
		c.set("user", mockUser as AuthEnv["Variables"]["user"]);
		c.set(
			"session",
			mockUser ? ({ id: "s" } as AuthEnv["Variables"]["session"]) : null,
		);
		await next();
	});
	app.route("/api/admin", adminRoutes);
	return app;
}

const adminApp = createApp({ id: "1", role: "admin", name: "Admin" });

// The test database is shared between files: resources created in 1987 keep
// these counts apart from the ones other tests create.
const RANGE = "from=1987-01-01&to=1987-12-31";
const IN_RANGE = new Date("1987-06-15T10:00:00Z");

type CountRow = {
	id: string;
	label?: string;
	title?: string;
	total: number;
	byStatus: Record<string, number>;
};

async function seedResource(
	editorialStatus: string,
	resourceType = "documento",
	createdAt = IN_RANGE,
) {
	const created = await repo.createResource(getDb().db, {
		title: `Recuento ${crypto.randomUUID()}`,
		description: "d",
		language: "es",
		license: "cc-by",
		resourceType,
		editorialStatus,
	});
	await getDb()
		.db.update(resources)
		.set({ createdAt })
		.where(eq(resources.id, created.id));
	return created.id;
}

function csvLines(text: string) {
	return text.trimEnd().split("\r\n");
}

describe("GET /api/admin/analytics/resource-counts (#774)", () => {
	const paths = [
		"tags",
		"tags/export",
		"collections",
		"collections/export",
		"types",
		"types/export",
	].map((path) => `/api/admin/analytics/resource-counts/${path}`);

	test("solo administradores: sin sesión 401, author, curator y editor 403", async () => {
		for (const path of paths) {
			expect((await createApp(null).request(path)).status).toBe(401);
			for (const role of ["author", "curator", "editor"]) {
				const app = createApp({ id: "1", role, name: role });
				expect((await app.request(path)).status).toBe(403);
			}
			expect((await adminApp.request(path)).status).toBe(200);
		}
	});

	test("un rango de fechas inválido devuelve 400", async () => {
		for (const path of paths) {
			const res = await adminApp.request(`${path}?from=2026-13-40`);
			expect(res.status).toBe(400);
		}
	});

	test("por etiqueta: total y estados en la consulta y las mismas filas en el CSV", async () => {
		const suffix = crypto.randomUUID().slice(0, 8);
		const many = await repo.ensureTag(getDb().db, `Recuento mucho ${suffix}`);
		const few = await repo.ensureTag(getDb().db, `Recuento poco ${suffix}`);
		const ids = [
			await seedResource("published"),
			await seedResource("draft"),
			await seedResource("review"),
		];
		await getDb()
			.db.insert(resourceTags)
			.values([
				...ids.map((resourceId) => ({ resourceId, tagId: many.id })),
				{ resourceId: ids[0] as string, tagId: few.id },
			]);

		const res = await adminApp.request(
			`/api/admin/analytics/resource-counts/tags?${RANGE}&sort=total&limit=2`,
		);
		expect(res.status).toBe(200);
		const body = (await res.json()) as { data: CountRow[] };
		expect(body.data.map((row) => [row.label, row.total])).toEqual([
			[many.label, 3],
			[few.label, 1],
		]);
		expect(body.data[0]?.byStatus).toMatchObject({
			published: 1,
			draft: 1,
			review: 1,
			archived: 0,
		});

		const csv = await adminApp.request(
			`/api/admin/analytics/resource-counts/tags/export?${RANGE}&sort=total`,
		);
		expect(csv.headers.get("content-type")).toContain("text/csv");
		expect(csv.headers.get("content-disposition")).toContain(
			"informe-recursos-por-etiqueta-",
		);
		const lines = csvLines(await csv.text());
		expect(lines[0]).toBe(
			"id,slug,etiqueta,total,published,draft,review,changes_requested,rejected,archived",
		);
		expect(lines.slice(1, 3)).toEqual([
			`${many.id},${many.slug},${many.label},3,1,1,1,0,0,0`,
			`${few.id},${few.slug},${few.label},1,1,0,0,0,0,0`,
		]);
	});

	test("por colección: la consulta y el CSV coinciden y el CSV neutraliza fórmulas en el título", async () => {
		const curatorId = crypto.randomUUID();
		await repo.ensureUser(getDb().db, {
			id: curatorId,
			email: `${crypto.randomUUID()}@example.test`,
			name: "Curadora",
			role: "curator",
		});
		const title = `=HYPERLINK("x") ${crypto.randomUUID()}`;
		const collection = await repo.createCollection(getDb().db, {
			title,
			description: "d",
			curatorId,
		});
		await repo.addResourceToCollection(
			getDb().db,
			collection.id,
			await seedResource("archived"),
		);
		await repo.addResourceToCollection(
			getDb().db,
			collection.id,
			await seedResource("published", "documento", new Date("1988-01-01")),
		);

		const res = await adminApp.request(
			`/api/admin/analytics/resource-counts/collections?${RANGE}&sort=name&limit=100`,
		);
		const body = (await res.json()) as { data: CountRow[] };
		expect(body.data.find((row) => row.id === collection.id)).toMatchObject({
			title,
			total: 1,
			byStatus: { archived: 1, published: 0 },
		});

		const csv = await adminApp.request(
			`/api/admin/analytics/resource-counts/collections/export?${RANGE}`,
		);
		const line = csvLines(await csv.text()).find((row) =>
			row.startsWith(collection.id),
		);
		expect(line).toBe(
			`${collection.id},${collection.slug},"'=HYPERLINK(""x"") ${title.slice(16)}",private,draft,1,0,0,0,0,0,1`,
		);
	});

	test("global por tipo: filas por tipo, total de la plataforma y CSV con la fila total", async () => {
		const type = `tipo-${crypto.randomUUID()}`;
		await seedResource("published", type);
		await seedResource("rejected", type);
		await seedResource("changes_requested", "articulo");

		const res = await adminApp.request(
			`/api/admin/analytics/resource-counts/types?${RANGE}`,
		);
		const body = (await res.json()) as {
			data: Array<CountRow & { resourceType: string | null }>;
			totals: { total: number; byStatus: Record<string, number> };
		};
		const mine = body.data.find((row) => row.resourceType === type);
		expect(mine).toMatchObject({
			total: 2,
			byStatus: { published: 1, rejected: 1 },
		});
		const sum = body.data.reduce((acc, row) => acc + row.total, 0);
		expect(body.totals.total).toBe(sum);
		expect(Object.values(body.totals.byStatus).reduce((a, b) => a + b)).toBe(
			sum,
		);

		const csv = await adminApp.request(
			`/api/admin/analytics/resource-counts/types/export?${RANGE}`,
		);
		const lines = csvLines(await csv.text());
		expect(lines[0]).toBe(
			"tipo,total,published,draft,review,changes_requested,rejected,archived",
		);
		expect(lines).toContain(`${type},2,1,0,0,0,1,0`);
		// #655: catalogue types go by name, as in the table.
		expect(lines.some((line) => line.startsWith("Artículo,"))).toBe(true);
		expect(lines.some((line) => line.startsWith("articulo,"))).toBe(false);
		expect(lines.at(-1)).toBe(
			[
				"total",
				body.totals.total,
				body.totals.byStatus.published,
				body.totals.byStatus.draft,
				body.totals.byStatus.review,
				body.totals.byStatus.changes_requested,
				body.totals.byStatus.rejected,
				body.totals.byStatus.archived,
			].join(","),
		);
		expect(lines).toHaveLength(body.data.length + 2);
	});

	test("los tipos en blanco salen como «Sin tipo» y siguen sumando en el total (#655)", async () => {
		const createdAt = new Date("1986-06-15T10:00:00Z");
		for (const type of ["", "  ", "\t", "articulo", "tipo-antiguo"]) {
			await seedResource("draft", type, createdAt);
		}
		const range = "from=1986-01-01&to=1986-12-31";
		const report = "/api/admin/analytics/resource-counts/types";

		const res = await adminApp.request(`${report}?${range}`);
		const body = (await res.json()) as {
			data: Array<CountRow & { resourceType: string | null }>;
		};
		const csv = await adminApp.request(`${report}/export?${range}`);
		const rows = csvLines(await csv.text())
			.slice(1)
			.map((line) => line.split(",").slice(0, 2).join(","));

		// Same names as the panel table, which uses the same function.
		expect(rows).toEqual([
			...body.data.map(
				(row) => `${resourceTypeDisplayName(row.resourceType)},${row.total}`,
			),
			"total,5",
		]);
		const untyped = rows.filter((row) => row.startsWith("Sin tipo,"));
		expect(
			untyped.reduce((sum, row) => sum + Number(row.split(",")[1]), 0),
		).toBe(3);
	});
});
