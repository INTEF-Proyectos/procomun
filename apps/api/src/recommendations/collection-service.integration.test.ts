/**
 * Las áreas educativas de una colección se guardan como lista y no como texto
 * (#843). Solo falla con el cliente de Bun, que es el que usa la API con
 * PostgreSQL: PGlite y postgres.js no convierten el valor dos veces.
 *
 *   docker run -d --rm -p 55432:5432 -e POSTGRES_PASSWORD=pg postgres:18-alpine
 *   TEST_DATABASE_URL=postgres://postgres:pg@localhost:55432/postgres \
 *     bun test apps/api/src/recommendations/collection-service.integration.test.ts
 *
 * Sin TEST_DATABASE_URL se salta. Crea una base propia y la borra al acabar.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
	createCollection,
	type DrizzleDB,
	getCollectionById,
	listCollections,
} from "@procomun/db/repository";
import * as schema from "@procomun/db/schema";
import { createTables } from "@procomun/db/setup";
import { SQL } from "bun";
import { drizzle } from "drizzle-orm/bun-sql";
import { getRelatedCollectionsById } from "./collection-service.ts";

const baseUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!baseUrl)("colecciones con PostgreSQL real (#843)", () => {
	const dbName = `jsonb_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
	const primary = [
		{ categoryId: "educacion-primaria", optionId: "primer-ciclo" },
	];
	let admin: SQL;
	let client: SQL;
	let db: DrizzleDB;

	beforeAll(async () => {
		admin = new SQL(baseUrl as string, { max: 1 });
		await admin.unsafe(`CREATE DATABASE ${dbName}`);
		const url = new URL(baseUrl as string);
		url.pathname = `/${dbName}`;
		client = new SQL(url.toString(), { max: 2 });
		await createTables({ exec: (statement) => client.unsafe(statement) });
		db = drizzle(client, { schema }) as unknown as DrizzleDB;
		await db.insert(schema.user).values({
			id: "curadora",
			email: "curadora@example.com",
			emailVerified: true,
			name: "Curadora",
			role: "editor",
			isActive: true,
			createdAt: new Date(),
			updatedAt: new Date(),
		});
	}, 60_000);

	afterAll(async () => {
		await client?.close();
		await admin?.unsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
		await admin?.close();
	});

	const create = (title: string) =>
		createCollection(db, {
			title,
			description: "Colección de prueba",
			curatorId: "curadora",
			editorialStatus: "published",
			visibility: "public",
			educationalAreas: primary,
		});

	test("las áreas se guardan como lista", async () => {
		const { id } = await create("Guardada");
		const [row] = await client.unsafe(
			"SELECT jsonb_typeof(educational_areas) AS type FROM collections WHERE id = $1",
			[id],
		);
		expect(row?.type).toBe("array");
		expect((await getCollectionById(db, id))?.educationalAreas).toEqual(
			primary,
		);
	});

	test("el filtro por área encuentra la colección", async () => {
		const { id } = await create("Filtrada");
		const { data } = await listCollections(db, {
			educationalCategory: "educacion-primaria",
		});
		expect(data.map((item) => item.id)).toContain(id);
	});

	test("se relaciona con otra de la misma etapa", async () => {
		const first = await create("Primera");
		const second = await create("Segunda");
		const related = await getRelatedCollectionsById(db, first.id);
		const match = related?.data.find((item) => item.id === second.id);
		expect(match?.signals.sharedStages).toBe(1);
	});
});
