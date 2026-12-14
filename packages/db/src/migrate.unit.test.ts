import { describe, expect, test } from "bun:test";
import { cp, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import {
	type MigrationExecutor,
	prepareMigrationBaseline,
	readMigrationJournal,
} from "./migrate.ts";
import { SCHEMA_STATEMENTS } from "./setup.ts";

const migrationsDir = path.resolve(import.meta.dir, "../migrations");

function executor(db: PGlite): MigrationExecutor {
	return {
		query: async <T extends Record<string, unknown>>(sql: string) =>
			(await db.query<T>(sql)).rows,
		exec: (sql: string) => db.exec(sql),
	};
}

async function journalRows(db: PGlite) {
	const { rows } = await db.query<{ n: number; last: number | null }>(
		"SELECT count(*)::int AS n, max(created_at) AS last FROM drizzle.__drizzle_migrations",
	);
	return rows[0];
}

async function tableExists(db: PGlite, name: string) {
	const { rows } = await db.query<{ t: string | null }>(
		`SELECT to_regclass('public.${name}')::text AS t`,
	);
	return rows[0]?.t ?? null;
}

describe("línea base de migraciones (#751)", () => {
	test("base vacía: crea el esquema actual, línea base en el journal y segunda pasada sin cambios", async () => {
		const db = new PGlite();
		try {
			const journal = await readMigrationJournal(migrationsDir);
			const maxWhen = Math.max(...journal.entries.map((entry) => entry.when));

			expect(await prepareMigrationBaseline(executor(db), migrationsDir)).toBe(
				"baselined-empty",
			);
			expect(await tableExists(db, '"user"')).not.toBeNull();
			expect(await journalRows(db)).toMatchObject({ n: 1, last: maxWhen });

			await migrate(drizzle(db), { migrationsFolder: migrationsDir });
			expect(await journalRows(db)).toMatchObject({ n: 1, last: maxWhen });
			expect(await prepareMigrationBaseline(executor(db), migrationsDir)).toBe(
				"upgrade",
			);
		} finally {
			await db.close();
		}
	});

	test("esquema ya creado por seed y sin journal: solo escribe la línea base", async () => {
		const db = new PGlite();
		try {
			for (const statement of SCHEMA_STATEMENTS) await db.exec(statement);
			expect(await prepareMigrationBaseline(executor(db), migrationsDir)).toBe(
				"baselined-existing",
			);
			expect(await journalRows(db)).toMatchObject({ n: 1 });
		} finally {
			await db.close();
		}
	});

	test("tablas ajenas a la aplicación sin journal: no aplica la línea base a ciegas", async () => {
		const db = new PGlite();
		try {
			await db.exec("CREATE TABLE otra_cosa (id int)");
			await expect(
				prepareMigrationBaseline(executor(db), migrationsDir),
			).rejects.toThrow("no parece un esquema de Procomún");
		} finally {
			await db.close();
		}
	});

	test("base existente en línea base: aplica exactamente las migraciones posteriores una vez", async () => {
		const db = new PGlite();
		const folder = await mkdtemp(path.join(tmpdir(), "migra-"));
		try {
			await cp(migrationsDir, folder, { recursive: true });
			const journal = await readMigrationJournal(migrationsDir);
			const maxWhen = Math.max(...journal.entries.map((entry) => entry.when));
			const marker = "9999_marker";
			const raw = JSON.parse(
				await readFile(path.join(folder, "meta", "_journal.json"), "utf8"),
			) as { entries: Array<Record<string, unknown>> };
			raw.entries.push({
				idx: raw.entries.length,
				version: "7",
				when: maxWhen + 100000000000,
				tag: marker,
				breakpoints: true,
			});
			await writeFile(
				path.join(folder, "meta", "_journal.json"),
				JSON.stringify(raw),
			);
			await writeFile(
				path.join(folder, `${marker}.sql`),
				"CREATE TABLE marker_pendiente (id int);",
			);

			// Base existente en la versión de la línea base actual.
			for (const statement of SCHEMA_STATEMENTS) await db.exec(statement);
			await prepareMigrationBaseline(executor(db), migrationsDir);

			await migrate(drizzle(db), { migrationsFolder: folder });
			expect(await tableExists(db, "marker_pendiente")).not.toBeNull();
			expect(await journalRows(db)).toMatchObject({ n: 2 });

			await migrate(drizzle(db), { migrationsFolder: folder });
			expect(await journalRows(db)).toMatchObject({ n: 2 });
		} finally {
			await db.close();
		}
	});
});
