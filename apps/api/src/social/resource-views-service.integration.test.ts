/**
 * `last_viewed_at` no puede retroceder cuando dos visitas se confirman en
 * orden inverso al cronológico (#717, revisión de la PR #727). PGlite
 * serializa las transacciones en una sola conexión y no puede reproducir la
 * carrera: hace falta PostgreSQL real.
 *
 *   docker run -d --rm -p 55432:5432 -e POSTGRES_PASSWORD=pg postgres:17-alpine
 *   TEST_DATABASE_URL=postgres://postgres:pg@localhost:55432/postgres \
 *     bun test apps/api/src/social/resource-views-service.integration.test.ts
 *
 * Sin TEST_DATABASE_URL se salta. Crea una base propia y la borra al acabar.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createResource, type DrizzleDB } from "@procomun/db/repository";
import * as schema from "@procomun/db/schema";
import { createTables } from "@procomun/db/setup";
import { SQL } from "bun";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sql";
import { recordResourceView } from "./resource-views-service.ts";

const baseUrl = process.env.TEST_DATABASE_URL;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe.skipIf(!baseUrl)(
	"last_viewed_at no retrocede con visitas confirmadas en orden inverso (#717)",
	() => {
		const dbName = `views_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
		let admin: SQL;
		let firstConnection: SQL;
		let secondConnection: SQL;
		let holderConnection: SQL;
		let firstDb: DrizzleDB;
		let secondDb: DrizzleDB;

		beforeAll(async () => {
			admin = new SQL(baseUrl as string, { max: 1 });
			await admin.unsafe(`CREATE DATABASE ${dbName}`);
			const url = new URL(baseUrl as string);
			url.pathname = `/${dbName}`;
			firstConnection = new SQL(url.toString(), { max: 2 });
			secondConnection = new SQL(url.toString(), { max: 2 });
			holderConnection = new SQL(url.toString(), { max: 1 });
			await createTables({
				exec: (statement) => firstConnection.unsafe(statement),
			});
			firstDb = drizzle(firstConnection, {
				schema,
			}) as unknown as DrizzleDB;
			secondDb = drizzle(secondConnection, {
				schema,
			}) as unknown as DrizzleDB;
		}, 60_000);

		afterAll(async () => {
			await Promise.all([
				firstConnection?.close(),
				secondConnection?.close(),
				holderConnection?.close(),
			]);
			await admin?.unsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
			await admin?.close();
		});

		/** Consultas esperando un bloqueo sobre el contador de visitas. */
		async function waitingOnCounts() {
			const rows = await admin.unsafe(
				`SELECT count(*)::int AS n FROM pg_stat_activity
				 WHERE wait_event_type = 'Lock'
				   AND query ILIKE '%resource_view_counts%'`,
			);
			return Number(rows[0]?.n ?? 0);
		}

		test("la visita del día anterior no pisa la del día siguiente", async () => {
			const resource = await createResource(firstDb, {
				title: `Visitas carrera ${crypto.randomUUID()}`,
				description: "desc",
				language: "es",
				license: "cc-by",
				resourceType: "documento",
			});
			// Contador a cero antes de las dos visitas, sin inventar una visita.
			await firstConnection`INSERT INTO resource_view_counts (resource_id, view_count)
			                     VALUES (${resource.id}, 0)`;

			const beforeDay = new Date("2026-12-15T23:59:59.900Z");
			const afterDay = new Date("2026-12-16T00:00:00.100Z");

			let release: () => void = () => {};
			let locked: () => void = () => {};
			const gate = new Promise<void>((resolve) => {
				release = resolve;
			});
			const held = new Promise<void>((resolve) => {
				locked = resolve;
			});
			// Sostiene el bloqueo de la fila del contador para que las dos
			// visitas se queden esperando en el orden en que las lanzamos.
			const holding = holderConnection.begin(async (tx) => {
				await tx`SELECT resource_id FROM resource_view_counts
				         WHERE resource_id = ${resource.id} FOR UPDATE`;
				locked();
				await gate;
			});
			await held;

			// Primero la visita del día siguiente; después la del día anterior,
			// que al liberar el bloqueo se confirma la última.
			const nextDayVisit = recordResourceView(
				resource.id,
				crypto.randomUUID(),
				{ now: afterDay, db: firstDb },
			);
			for (let i = 0; i < 200 && (await waitingOnCounts()) < 1; i++) {
				await sleep(25);
			}
			expect(await waitingOnCounts()).toBe(1);

			const previousDayVisit = recordResourceView(
				resource.id,
				crypto.randomUUID(),
				{ now: beforeDay, db: secondDb },
			);
			for (let i = 0; i < 200 && (await waitingOnCounts()) < 2; i++) {
				await sleep(25);
			}
			expect(await waitingOnCounts()).toBe(2);

			release();
			await holding;
			await Promise.all([nextDayVisit, previousDayVisit]);

			const [counter] = await firstDb
				.select()
				.from(schema.resourceViewCounts)
				.where(eq(schema.resourceViewCounts.resourceId, resource.id));
			expect(counter?.viewCount).toBe(2);
			expect(counter?.lastViewedAt).toEqual(afterDay);

			const daily = await firstDb
				.select()
				.from(schema.resourceViewDaily)
				.where(eq(schema.resourceViewDaily.resourceId, resource.id));
			expect(daily).toContainEqual({
				resourceId: resource.id,
				day: "2026-12-15",
				viewCount: 1,
			});
			expect(daily).toContainEqual({
				resourceId: resource.id,
				day: "2026-12-16",
				viewCount: 1,
			});
		}, 30_000);
	},
);
