import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { createTables } from "@procomun/db/setup";
import { pgliteSnapshot } from "./db.ts";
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

	test("solo una base en memoria carga la instantánea (#699)", () => {
		const env = { PGLITE_SNAPSHOT: "/tmp/x.tar.gz" };
		expect(pgliteSnapshot("memory://", env)).toBe("/tmp/x.tar.gz");
		expect(pgliteSnapshot("/srv/local-data", env)).toBeUndefined();
		expect(pgliteSnapshot("memory://", {})).toBeUndefined();
	});

	test("por defecto se guarda en un directorio privado del usuario (#699)", () => {
		const snapshotDir = path.dirname(process.env.PGLITE_SNAPSHOT ?? "");
		expect(statSync(snapshotDir).mode & 0o777).toBe(0o700);
		expect(statSync(snapshotDir).uid).toBe(process.getuid?.() ?? -1);
	});

	test("una instantánea corrupta se vuelve a crear (#699)", async () => {
		const file = await ensureSchemaSnapshot(dir);
		const bytes = await Bun.file(file).bytes();
		writeFileSync(file, bytes.subarray(0, bytes.length >> 1));

		expect(await ensureSchemaSnapshot(dir)).toBe(file);
		const pglite = new PGlite("memory://", { loadDataDir: Bun.file(file) });
		expect((await describeDb(pglite)).tables.length).toBeGreaterThan(30);
		await pglite.close();
	}, 60_000);
});
