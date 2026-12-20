import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import {
	addResourceToCollection,
	createCollection,
	createResource,
	ensureTag,
	ensureUser,
} from "../repository.ts";
import * as schema from "../schema/index.ts";
import { createTables } from "../setup.ts";
import { VALID_STATUSES } from "../validation.ts";
import {
	getResourceTypeCountReport,
	listCollectionResourceCountReport,
	listTagResourceCountReport,
	type ResourceCounts,
	type StatusCounts,
} from "./resource-count-reports.ts";
import type { DrizzleDB } from "./shared.ts";

const IN_RANGE = new Date("2026-03-10T12:00:00Z");

function zeros(): StatusCounts {
	return Object.fromEntries(
		VALID_STATUSES.map((status) => [status, 0]),
	) as StatusCounts;
}

function expectReconciled(row: ResourceCounts) {
	const sum = Object.values(row.byStatus).reduce((a, b) => a + b, 0);
	expect(sum).toBe(row.total);
}

describe("recuentos de recursos por etiqueta, colección y tipo (#774)", () => {
	let client: PGlite;
	let db: DrizzleDB;
	let adminId: string;

	beforeEach(async () => {
		client = new PGlite();
		await createTables(client);
		db = drizzle(client, { schema }) as unknown as DrizzleDB;
		// Start without the seeded keyword catalogue: each test lists its own tags.
		await db.delete(schema.tags);
		adminId = crypto.randomUUID();
		await ensureUser(db, {
			id: adminId,
			email: `${adminId}@admin.test`,
			name: "Admin",
			role: "admin",
		});
	});

	afterEach(async () => {
		await client.close();
	});

	async function resource(
		editorialStatus: string,
		data: { resourceType?: string; createdAt?: Date; deleted?: boolean } = {},
	) {
		const created = await createResource(db, {
			title: `Recurso ${crypto.randomUUID()}`,
			description: "d",
			language: "es",
			license: "cc-by",
			resourceType: data.resourceType ?? "documento",
			editorialStatus,
		});
		await db
			.update(schema.resources)
			.set({
				createdAt: data.createdAt ?? IN_RANGE,
				deletedAt: data.deleted ? new Date() : null,
			})
			.where(eq(schema.resources.id, created.id));
		return created.id;
	}

	async function tag(resourceId: string, tagId: string) {
		await db.insert(schema.resourceTags).values({ resourceId, tagId });
	}

	test("por etiqueta: todos los estados, sinónimos sin duplicar, borrados fuera y etiquetas vacías", async () => {
		const fracciones = await ensureTag(db, "Fracciones");
		const synonym = await ensureTag(db, "Quebrados");
		await db
			.update(schema.tags)
			.set({ canonicalTagId: fracciones.id })
			.where(eq(schema.tags.id, synonym.id));
		const geometria = await ensureTag(db, "Geometría");
		await ensureTag(db, "Sin uso");

		for (const status of VALID_STATUSES) {
			const id = await resource(status);
			await tag(id, fracciones.id);
		}
		// Tagged with the canonical tag and its synonym: counted once.
		const both = await resource("published");
		await tag(both, fracciones.id);
		await tag(both, synonym.id);
		await tag(both, geometria.id);
		const deleted = await resource("published", { deleted: true });
		await tag(deleted, fracciones.id);

		const result = await listTagResourceCountReport(db);

		expect(result.total).toBe(3);
		expect(result.data.map((row) => row.label)).toEqual([
			"Fracciones",
			"Geometría",
			"Sin uso",
		]);
		const [first, second, third] = result.data;
		expect(first).toMatchObject({
			slug: fracciones.slug,
			total: VALID_STATUSES.length + 1,
			byStatus: {
				...zeros(),
				...Object.fromEntries(VALID_STATUSES.map((s) => [s, 1])),
				published: 2,
			},
		});
		expect(second).toMatchObject({
			total: 1,
			byStatus: { ...zeros(), published: 1 },
		});
		expect(third).toMatchObject({ total: 0, byStatus: zeros() });
		for (const row of result.data) expectReconciled(row);
	});

	test("por etiqueta: el rango de fechas es inclusivo y se puede ordenar por publicados o por nombre", async () => {
		const a = await ensureTag(db, "Álgebra");
		const b = await ensureTag(db, "Biología");
		const from = new Date("2026-03-01T00:00:00Z");
		const to = new Date("2026-03-31T23:59:59.999Z");
		await tag(await resource("published", { createdAt: from }), a.id);
		await tag(await resource("draft", { createdAt: to }), b.id);
		await tag(await resource("draft", { createdAt: to }), b.id);
		await tag(
			await resource("published", {
				createdAt: new Date("2026-02-28T23:59:59.999Z"),
			}),
			a.id,
		);
		await tag(
			await resource("published", {
				createdAt: new Date("2026-04-01T00:00:00Z"),
			}),
			a.id,
		);

		const byTotal = await listTagResourceCountReport(db, { from, to });
		expect(byTotal.data.map((row) => [row.label, row.total])).toEqual([
			["Biología", 2],
			["Álgebra", 1],
		]);

		const byPublished = await listTagResourceCountReport(db, {
			from,
			to,
			sort: "published",
		});
		expect(byPublished.data.map((row) => row.label)).toEqual([
			"Álgebra",
			"Biología",
		]);

		const byName = await listTagResourceCountReport(db, { sort: "name" });
		expect(byName.data.map((row) => [row.label, row.total])).toEqual([
			["Álgebra", 3],
			["Biología", 2],
		]);

		const page = await listTagResourceCountReport(db, {
			sort: "name",
			limit: 1,
			offset: 1,
		});
		expect(page.data.map((row) => row.label)).toEqual(["Biología"]);
		expect(page.total).toBe(2);
	});

	test("por colección: todos los estados, enlaces repetidos una vez, borrados fuera y colecciones vacías", async () => {
		const full = await createCollection(db, {
			title: "Colección llena",
			description: "d",
			curatorId: adminId,
		});
		const empty = await createCollection(db, {
			title: "Colección vacía",
			description: "d",
			curatorId: adminId,
		});
		for (const status of VALID_STATUSES) {
			await addResourceToCollection(db, full.id, await resource(status));
		}
		const twice = await resource("published");
		await addResourceToCollection(db, full.id, twice);
		await db
			.insert(schema.collectionResources)
			.values({ collectionId: full.id, resourceId: twice, position: 99 });
		await addResourceToCollection(
			db,
			full.id,
			await resource("published", { deleted: true }),
		);
		await addResourceToCollection(
			db,
			empty.id,
			await resource("review", {
				createdAt: new Date("2025-01-01T00:00:00Z"),
			}),
		);

		const result = await listCollectionResourceCountReport(db, {
			from: new Date("2026-01-01T00:00:00Z"),
		});

		expect(result.total).toBe(2);
		expect(result.data[0]).toMatchObject({
			id: full.id,
			title: "Colección llena",
			visibility: "private",
			editorialStatus: "draft",
			total: VALID_STATUSES.length + 1,
		});
		expect(result.data[0]?.byStatus.published).toBe(2);
		expect(result.data[1]).toMatchObject({
			id: empty.id,
			total: 0,
			byStatus: zeros(),
		});
		for (const row of result.data) expectReconciled(row);
	});

	test("global por tipo: total distinto, desglose por estado y tipo vacío como sin tipo", async () => {
		await resource("published", { resourceType: "video" });
		await resource("draft", { resourceType: "video" });
		await resource("review", { resourceType: "articulo" });
		await resource("archived", { resourceType: " " });
		await resource("published", { resourceType: "tipo-retirado" });
		await resource("published", { resourceType: "video", deleted: true });
		await resource("published", {
			resourceType: "audio",
			createdAt: new Date("2027-01-01T00:00:00Z"),
		});

		const result = await getResourceTypeCountReport(db, {
			to: new Date("2026-12-31T23:59:59.999Z"),
		});

		expect(result.data.map((row) => [row.resourceType, row.total])).toEqual([
			["video", 2],
			["articulo", 1],
			["tipo-retirado", 1],
			[null, 1],
		]);
		expect(result.data[0]?.byStatus).toEqual({
			...zeros(),
			published: 1,
			draft: 1,
		});
		expect(result.totals).toEqual({
			total: 5,
			byStatus: {
				...zeros(),
				published: 2,
				draft: 1,
				review: 1,
				archived: 1,
			},
		});
		for (const row of [...result.data, result.totals]) expectReconciled(row);

		const all = await getResourceTypeCountReport(db);
		expect(all.totals.total).toBe(6);
	});

	test("sin recursos, el informe por tipo está vacío y los totales a cero", async () => {
		const result = await getResourceTypeCountReport(db);
		expect(result).toEqual({
			data: [],
			totals: { total: 0, byStatus: zeros() },
		});
	});
});
