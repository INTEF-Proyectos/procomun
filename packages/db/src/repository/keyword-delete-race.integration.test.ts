/**
 * Carrera entre borrar una palabra clave y guardar una asociación nueva
 * (#721, revisión de #725). PGlite serializa las transacciones en una sola
 * conexión y no puede reproducirla: hace falta PostgreSQL real.
 *
 *   docker run -d --rm -p 55432:5432 -e POSTGRES_PASSWORD=pg postgres:17-alpine
 *   TEST_DATABASE_URL=postgres://postgres:pg@localhost:55432/postgres \
 *     bun test packages/db/src/repository/keyword-delete-race.integration.test.ts
 *
 * Sin TEST_DATABASE_URL se salta. Crea una base propia y la borra al acabar.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "../schema/index.ts";
import { createTables } from "../setup.ts";
import {
	createCatalogKeyword,
	deleteCatalogKeyword,
} from "./keyword-catalog.ts";
import type { DrizzleDB } from "./shared.ts";
import { getTagById } from "./tags.ts";

const baseUrl = process.env.TEST_DATABASE_URL;

type Sql = ReturnType<typeof postgres>;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe.skipIf(!baseUrl)(
	"borrar una palabra clave mientras se guarda una asociación (#721)",
	() => {
		const dbName = `keyword_race_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
		let admin: Sql;
		let client: Sql;
		let db: DrizzleDB;

		beforeAll(async () => {
			admin = postgres(baseUrl as string, { max: 1 });
			await admin.unsafe(`CREATE DATABASE ${dbName}`);
			const url = new URL(baseUrl as string);
			url.pathname = `/${dbName}`;
			client = postgres(url.toString(), { max: 8, onnotice: () => {} });
			await createTables({ exec: (sql) => client.unsafe(sql) });
			db = drizzle(client, { schema }) as unknown as DrizzleDB;
		}, 60_000);

		afterAll(async () => {
			await client.end();
			await admin.unsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
			await admin.end();
		});

		test("un enlace confirmado durante el borrado se conserva y el borrado da 409", async () => {
			const userId = crypto.randomUUID();
			await db.insert(schema.user).values({
				id: userId,
				email: `${userId}@ejemplo.test`,
				name: "Curadora",
				role: "curator",
				emailVerified: true,
			});
			const resourceId = crypto.randomUUID();
			await db.insert(schema.resources).values({
				id: resourceId,
				slug: resourceId,
				title: "Recurso con asociación en curso",
				description: "desc",
				language: "es",
				license: "cc-by",
				resourceType: "documento",
				createdBy: userId,
			});
			const created = await createCatalogKeyword(db, {
				label: `Carrera de borrado ${crypto.randomUUID().slice(0, 8)}`,
				createdBy: userId,
			});
			if (created.status !== "created") throw new Error("Sin palabra clave");
			const tagId = created.keyword.id;

			// La asociación se escribe sin confirmar: el recuento del borrado no
			// la ve, pero su clave foránea ya sostiene un KEY SHARE sobre la fila.
			let inserted: () => void = () => {};
			const insertedPromise = new Promise<void>((resolve) => {
				inserted = resolve;
			});
			let release: () => void = () => {};
			const gate = new Promise<void>((resolve) => {
				release = resolve;
			});
			const holder = client.begin(async (tx) => {
				await tx`INSERT INTO resource_tags (resource_id, tag_id, created_at)
					VALUES (${resourceId}, ${tagId}, now())`;
				inserted();
				await gate;
			});
			await insertedPromise;

			const deleting = deleteCatalogKeyword(db, tagId);
			// Esperar a que el borrado esté bloqueado antes de confirmar el enlace.
			for (let i = 0; i < 100; i++) {
				const rows = await client`
					SELECT count(*)::int AS n FROM pg_stat_activity
					WHERE wait_event_type = 'Lock' AND query ILIKE '%tags%'`;
				if (Number(rows[0]?.n ?? 0) > 0) break;
				await sleep(50);
			}
			release();
			await holder;

			expect(await deleting).toMatchObject({
				status: "in_use",
				resources: 1,
			});
			const links = await db
				.select({ resourceId: schema.resourceTags.resourceId })
				.from(schema.resourceTags)
				.where(eq(schema.resourceTags.tagId, tagId));
			expect(links.map((row) => row.resourceId)).toEqual([resourceId]);
			expect(await getTagById(db, tagId)).not.toBeNull();
		}, 30_000);
	},
);
