/**
 * Cierre concurrente de una revisión de curación de áreas (#755). PGlite
 * serializa las transacciones en una sola conexión y no puede reproducir la
 * espera del bloqueo: hace falta PostgreSQL real.
 *
 *   docker run -d --rm -p 55432:5432 -e POSTGRES_PASSWORD=pg postgres:17-alpine
 *   TEST_DATABASE_URL=postgres://postgres:pg@localhost:55432/postgres \
 *     bun test packages/db/src/repository/legacy-area-review-race.integration.test.ts
 *
 * Sin TEST_DATABASE_URL se salta. Crea una base propia con datos sintéticos y
 * la borra al acabar.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "../schema/index.ts";
import { createTables } from "../setup.ts";
import {
	listResourceKnowledgeAreas,
	pendingLegacyAreas,
	reviewLegacyAreas,
	setResourceKnowledgeAreas,
} from "./knowledge-areas.ts";
import { createResource } from "./resources.ts";
import type { DrizzleDB } from "./shared.ts";

const baseUrl = process.env.TEST_DATABASE_URL;

type Sql = ReturnType<typeof postgres>;

async function waitForLock(db: DrizzleDB) {
	for (let i = 0; i < 300; i++) {
		const rows = (await db.execute(
			sql.raw(
				"SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
			),
		)) as Array<{ n: number }>;
		if (Number(rows[0]?.n ?? 0) > 0) return;
		await Bun.sleep(10);
	}
	throw new Error("La segunda sesión no llegó a esperar el bloqueo");
}

describe.skipIf(!baseUrl)("cierre concurrente de la curación (#755)", () => {
	const dbName = `legacy_area_review_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
	let admin: Sql;
	let client: Sql;
	let db: DrizzleDB;

	beforeAll(async () => {
		admin = postgres(baseUrl as string, { max: 1 });
		await admin.unsafe(`CREATE DATABASE ${dbName}`);
		const url = new URL(baseUrl as string);
		url.pathname = `/${dbName}`;
		client = postgres(url.toString(), { max: 4, onnotice: () => {} });
		await createTables({ exec: (s) => client.unsafe(s) });
		db = drizzle(client, { schema }) as unknown as DrizzleDB;
		for (const id of ["curador-a", "curador-b"]) {
			await db
				.insert(schema.user)
				.values({ id, email: `${id}@example.test`, name: id, role: "curator" });
		}
	}, 60_000);

	afterAll(async () => {
		await client.end();
		await admin.unsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
		await admin.end();
	});

	test("el cierre que espera al guardado de otra sesión da 409 y no lo pisa", async () => {
		const { id } = await createResource(db, {
			title: "Recurso sintético de curación",
			description: "desc",
			language: "es",
			license: "cc-by",
			resourceType: "documento",
			createdBy: "curador-a",
		});
		await db
			.update(schema.resources)
			.set({ importSource: "legacy-procomun", editorialStatus: "published" })
			.where(eq(schema.resources.id, id));
		await setResourceKnowledgeAreas(db, id, ["quimica"]);
		await db.insert(schema.legacyAreaReviews).values({
			resourceId: id,
			source: ["Química histórica"],
			areaIds: ["quimica"],
			reason: "Revisar: Química histórica",
		});
		const opened = (await pendingLegacyAreas(db, "", 0)).find(
			(row) => row.resourceId === id,
		);
		const base = {
			expectedAreas: opened?.areaIds,
			expectedReviewedAt: opened?.reviewedAt?.toISOString() ?? null,
		};

		let closing: Promise<unknown> | undefined;
		await db.transaction(async (tx: DrizzleDB) => {
			// B guarda Inglés con su motivo y retiene el bloqueo del recurso...
			await reviewLegacyAreas(tx, id, {
				reviewer: "curador-b",
				areas: ["ingles"],
				reason: "Pendiente de B",
				...base,
			});
			// ...mientras A intenta cerrar la revisión con la base que abrió.
			closing = reviewLegacyAreas(db, id, {
				reviewer: "curador-a",
				reason: null,
				...base,
			}).catch((error: unknown) => error);
			await waitForLock(db);
		});

		expect(await closing).toMatchObject({
			status: 409,
			areas: ["ingles"],
			reason: "Pendiente de B",
		});
		const [review] = await db
			.select()
			.from(schema.legacyAreaReviews)
			.where(eq(schema.legacyAreaReviews.resourceId, id));
		expect(review).toMatchObject({
			areaIds: ["ingles"],
			reason: "Pendiente de B",
			reviewer: "curador-b",
		});
		expect((await listResourceKnowledgeAreas(db, id)).map((a) => a.id)).toEqual(
			["ingles"],
		);
	}, 30_000);
});
