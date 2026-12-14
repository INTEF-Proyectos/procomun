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
		query: async <T extends Record<string, unknown>>(
			sql: string,
			params: unknown[] = [],
		) => (await db.query<T>(sql, params)).rows,
		exec: (sql: string) => db.exec(sql),
		transaction: (fn) =>
			db.transaction((tx) =>
				fn({
					query: async <T extends Record<string, unknown>>(
						sql: string,
						params: unknown[] = [],
					) => (await tx.query<T>(sql, params)).rows,
					exec: (sql: string) => tx.exec(sql),
					transaction: () => {
						throw new Error("transacción anidada no soportada en el test");
					},
				}),
			),
	};
}

/** Ejecutor que falla en la enésima sentencia `exec` (para probar atomicidad). */
function failingExecutor(db: PGlite, failAt: number): MigrationExecutor {
	const inner = executor(db);
	let calls = 0;
	return {
		...inner,
		exec: (sql) => {
			calls++;
			if (calls === failAt) throw new Error("fallo inyectado");
			return inner.exec(sql);
		},
		transaction: (fn) =>
			inner.transaction((tx) =>
				fn({
					...tx,
					exec: (sql) => {
						calls++;
						if (calls === failAt) throw new Error("fallo inyectado");
						return tx.exec(sql);
					},
				}),
			),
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

async function journalTableExists(db: PGlite) {
	const { rows } = await db.query<{ t: string | null }>(
		`SELECT to_regclass('drizzle.__drizzle_migrations')::text AS t`,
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

	test("esquema actual completo creado por seed y sin journal: escribe la línea base", async () => {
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

	test("solo la tabla user: no registra la línea base y dice qué falta", async () => {
		const db = new PGlite();
		try {
			await db.exec(`CREATE TABLE "user" (
				id TEXT PRIMARY KEY,
				email VARCHAR(255) NOT NULL UNIQUE,
				name TEXT
			)`);
			await expect(
				prepareMigrationBaseline(executor(db), migrationsDir),
			).rejects.toThrow("no coincide con el actual");
			expect(await journalTableExists(db)).toBeNull();
		} finally {
			await db.close();
		}
	});

	test("esquema parcialmente inicializado: no registra la línea base", async () => {
		const db = new PGlite();
		try {
			await db.exec(SCHEMA_STATEMENTS[1] as string);
			await db.exec(SCHEMA_STATEMENTS[2] as string);
			await expect(
				prepareMigrationBaseline(executor(db), migrationsDir),
			).rejects.toThrow("no coincide con el actual");
			expect(await journalTableExists(db)).toBeNull();
		} finally {
			await db.close();
		}
	});

	test("esquema antiguo al que le falta una columna: lo detecta y no registra nada", async () => {
		const db = new PGlite();
		try {
			for (const statement of SCHEMA_STATEMENTS) await db.exec(statement);
			await db.exec(`ALTER TABLE "user" DROP COLUMN "name"`);
			await expect(
				prepareMigrationBaseline(executor(db), migrationsDir),
			).rejects.toThrow("user.name");
			expect(await journalTableExists(db)).toBeNull();
		} finally {
			await db.close();
		}
	});

	test("esquema antiguo sin un índice: lo detecta y no registra nada", async () => {
		const db = new PGlite();
		try {
			for (const statement of SCHEMA_STATEMENTS) await db.exec(statement);
			await db.exec(`DROP INDEX user_email_lower_unique`);
			await expect(
				prepareMigrationBaseline(executor(db), migrationsDir),
			).rejects.toThrow("índice user");
			expect(await journalTableExists(db)).toBeNull();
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
			).rejects.toThrow("no coincide con el actual");
		} finally {
			await db.close();
		}
	});

	test("un fallo a mitad de la inicialización no deja esquema parcial ni línea base, y se recupera", async () => {
		const db = new PGlite();
		try {
			await expect(
				prepareMigrationBaseline(failingExecutor(db, 5), migrationsDir),
			).rejects.toThrow("fallo inyectado");
			expect(await tableExists(db, '"user"')).toBeNull();
			expect(await journalTableExists(db)).toBeNull();

			expect(await prepareMigrationBaseline(executor(db), migrationsDir)).toBe(
				"baselined-empty",
			);
			expect(await tableExists(db, '"user"')).not.toBeNull();
			expect(await journalRows(db)).toMatchObject({ n: 1 });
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
