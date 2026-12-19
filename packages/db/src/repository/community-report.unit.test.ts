import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "../schema/index.ts";
import { createTables } from "../setup.ts";
import { listCommunityReport } from "./community-report.ts";
import type { DrizzleDB } from "./shared.ts";

describe("informe de comunidades (#773)", () => {
	let pglite: PGlite;
	let db: DrizzleDB;

	beforeAll(async () => {
		pglite = new PGlite();
		await createTables(pglite);
		db = drizzle(pglite, { schema }) as unknown as DrizzleDB;
	}, 60_000);

	afterAll(async () => {
		await pglite.close();
	});

	beforeEach(async () => {
		await pglite.exec("DELETE FROM communities; DELETE FROM resources;");
	});

	async function community(
		title: string,
		status = "published",
		visibility = "public",
	) {
		const id = crypto.randomUUID();
		await db.insert(schema.communities).values({
			id,
			slug: id,
			title,
			description: "d",
			status,
			visibility,
		});
		return id;
	}

	async function resource(
		editorialStatus = "published",
		deletedAt: Date | null = null,
	) {
		const id = crypto.randomUUID();
		await db.insert(schema.resources).values({
			id,
			slug: id,
			title: `Recurso ${id}`,
			description: "d",
			language: "es",
			license: "cc-by",
			resourceType: "documento",
			editorialStatus,
			deletedAt,
		});
		return id;
	}

	async function link(communityId: string, resourceId: string, addedAt: Date) {
		await db
			.insert(schema.communityResources)
			.values({ communityId, resourceId, addedAt });
	}

	const inRange = new Date("2026-03-10T12:00:00Z");
	const range = {
		from: new Date("2026-03-01T00:00:00.000Z"),
		to: new Date("2026-03-31T23:59:59.999Z"),
	};

	test("cuenta solo recursos publicados y no borrados enlazados en el periodo", async () => {
		const c = await community("Ciencias");
		await link(c, await resource("published"), inRange);
		await link(c, await resource("published"), inRange);
		await link(c, await resource("draft"), inRange);
		await link(c, await resource("pending_review"), inRange);
		await link(c, await resource("published", new Date()), inRange);
		// Fuera del periodo.
		await link(
			c,
			await resource("published"),
			new Date("2026-04-01T00:00:00Z"),
		);

		const result = await listCommunityReport(db, range);

		expect(result.data).toEqual([
			{
				id: c,
				slug: c,
				title: "Ciencias",
				visibility: "public",
				status: "published",
				publishedResources: 2,
			},
		]);
		expect(result.total).toBe(1);
	});

	test("los límites del rango son inclusivos, como en el resto de informes", async () => {
		const c = await community("Límites");
		await link(c, await resource(), range.from);
		await link(c, await resource(), range.to);
		await link(c, await resource(), new Date("2026-02-28T23:59:59.999Z"));
		await link(c, await resource(), new Date("2026-04-01T00:00:00.000Z"));

		const [row] = (await listCommunityReport(db, range)).data;
		expect(row?.publishedResources).toBe(2);
	});

	test("incluye borradores y publicadas con cero; deja fuera solicitudes pendientes y rechazadas", async () => {
		const draft = await community("Borrador", "draft", "private");
		const empty = await community("Vacía", "published", "private");
		await community("Pendiente", "pending");
		await community("Rechazada", "rejected");
		await link(draft, await resource(), inRange);

		const result = await listCommunityReport(db, range);

		expect(
			result.data.map((row) => [
				row.title,
				row.status,
				row.visibility,
				row.publishedResources,
			]),
		).toEqual([
			["Borrador", "draft", "private", 1],
			["Vacía", "published", "private", 0],
		]);
		expect(result.total).toBe(2);
		expect(result.data.map((row) => row.id)).toEqual([draft, empty]);
	});

	test("un recurso en varias comunidades cuenta en cada una, una sola vez", async () => {
		const a = await community("A");
		const b = await community("B");
		const shared = await resource();
		await link(a, shared, inRange);
		await link(b, shared, inRange);
		await link(a, await resource(), inRange);

		const result = await listCommunityReport(db, range);
		expect(
			result.data.map((row) => [row.title, row.publishedResources]),
		).toEqual([
			["A", 2],
			["B", 1],
		]);
	});

	test("sin rango cuenta todos los enlaces vigentes y pagina en la base de datos", async () => {
		const a = await community("A");
		await community("B");
		await community("C");
		await link(a, await resource(), new Date("2020-01-01T00:00:00Z"));

		const page = await listCommunityReport(db, { limit: 2, offset: 0 });
		expect(page.data.map((row) => row.title)).toEqual(["A", "B"]);
		expect(page.data[0]?.publishedResources).toBe(1);
		expect(page.total).toBe(3);

		const next = await listCommunityReport(db, { limit: 2, offset: 2 });
		expect(next.data.map((row) => row.title)).toEqual(["C"]);
	});
});
