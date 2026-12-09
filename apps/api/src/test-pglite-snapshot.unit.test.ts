import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { createTables } from "@procomun/db/setup";
import {
	ensureSchemaSnapshot,
	recordSchemaSql,
	schemaKey,
} from "./test-pglite-snapshot.ts";

const dir = mkdtempSync(path.join(tmpdir(), "pglite-snapshot-test-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

async function describeDb(pglite: PGlite) {
	const tables = await pglite.query<{ name: string }>(
		"select table_name as name from information_schema.tables where table_schema = 'public' order by 1",
	);
	const rows = await pglite.query<{ n: number }>(
		"select (select count(*) from taxonomies)::int + (select count(*) from platform_settings)::int as n",
	);
	return { tables: tables.rows.map((r) => r.name), seedRows: rows.rows[0]?.n };
}

describe("instantánea del esquema de PGlite para los tests (#694)", () => {
	test("la clave depende del SQL del esquema y de la versión de PGlite", () => {
		const base = schemaKey(["create table a (id int)"], "0.6.1");
		expect(schemaKey(["create table a (id int)"], "0.6.1")).toBe(base);
		expect(schemaKey(["create table b (id int)"], "0.6.1")).not.toBe(base);
		expect(schemaKey(["create table a (id int)"], "0.6.2")).not.toBe(base);
	});

	test("el preload de los tests arranca la base desde la instantánea", async () => {
		expect(process.env.PGLITE_SNAPSHOT).toMatch(
			/procomun-pglite-[0-9a-f]{16}\.tar\.gz$/,
		);
		const { getDb } = await import("./db.ts");
		const { sql } = await import("drizzle-orm");
		const rows = await getDb().db.execute(
			sql`select count(*)::int as n from platform_settings`,
		);
		expect((rows as unknown as { rows: { n: number }[] }).rows[0]?.n).toBe(4);
	});

	test("recoge el SQL que ejecuta createTables sin base de datos", async () => {
		const sql = await recordSchemaSql();
		expect(sql.length).toBeGreaterThan(30);
		expect(sql.some((s) => /create table/i.test(s))).toBe(true);
	});

	test("la instantánea tiene el mismo esquema y semillas que createTables, y se reutiliza", async () => {
		const file = await ensureSchemaSnapshot(dir);
		const built = statSync(file).mtimeMs;

		const fromSnapshot = new PGlite("memory://", {
			loadDataDir: Bun.file(file),
		});
		const fresh = new PGlite("memory://");
		await createTables(fresh);
		const expected = await describeDb(fresh);
		expect(expected.tables.length).toBeGreaterThan(30);
		expect(await describeDb(fromSnapshot)).toEqual(expected);
		await Promise.all([fromSnapshot.close(), fresh.close()]);

		expect(await ensureSchemaSnapshot(dir)).toBe(file);
		expect(statSync(file).mtimeMs).toBe(built);
	}, 60_000);
});
