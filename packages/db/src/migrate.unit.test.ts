import { describe, expect, test } from "bun:test";
import { cp, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import {
	compareSchemas,
	type MigrationExecutor,
	prepareMigrationBaseline,
	readMigrationJournal,
	readSchema,
} from "./migrate.ts";
import { createTables, SCHEMA_STATEMENTS } from "./setup.ts";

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

	test("base vacía: carga los catálogos y los ajustes, y al volver a migrar no recupera lo borrado", async () => {
		const db = new PGlite();
		const types = async () => {
			const { rows } = await db.query<{ type: string }>(
				"SELECT DISTINCT type FROM taxonomies ORDER BY type",
			);
			return rows.map((row) => row.type);
		};
		try {
			await prepareMigrationBaseline(executor(db), migrationsDir);
			expect(await types()).toEqual(["language", "license", "resource-type"]);
			const settings = await db.query("SELECT key FROM platform_settings");
			expect(settings.rows.length).toBeGreaterThan(0);

			await db.exec("DELETE FROM taxonomies WHERE type = 'license'");
			await prepareMigrationBaseline(executor(db), migrationsDir);
			await migrate(drizzle(db), { migrationsFolder: migrationsDir });
			expect(await types()).toEqual(["language", "resource-type"]);
		} finally {
			await db.close();
		}
	});

	test("los catálogos no fallan si ya hay una entrada con el mismo slug", async () => {
		const db = new PGlite();
		try {
			await createTables(db);
			await db.exec(
				"UPDATE taxonomies SET id = 'propia', name = 'Mi vídeo' WHERE slug = 'video'",
			);
			await createTables(db);
			const { rows } = await db.query(
				"SELECT id, name FROM taxonomies WHERE slug = 'video'",
			);
			expect(rows).toEqual([{ id: "propia", name: "Mi vídeo" }]);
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

	test("un esquema preexistente con el nombre temporal y sus datos se conservan", async () => {
		const db = new PGlite();
		try {
			for (const statement of SCHEMA_STATEMENTS) await db.exec(statement);
			// Revisión de la PR #752: el esquema temporal no puede borrar algo
			// que no ha creado esta ejecución.
			await db.exec(`CREATE SCHEMA "__baseline_expected"`);
			await db.exec(
				`CREATE TABLE "__baseline_expected".dato (id int, valor text)`,
			);
			await db.exec(
				`INSERT INTO "__baseline_expected".dato VALUES (1, 'se conserva')`,
			);

			expect(await prepareMigrationBaseline(executor(db), migrationsDir)).toBe(
				"baselined-existing",
			);

			const { rows } = await db.query<{ id: number; valor: string }>(
				`SELECT id, valor FROM "__baseline_expected".dato`,
			);
			expect(rows).toEqual([{ id: 1, valor: "se conserva" }]);
			// El esquema temporal de esta ejecución sí se limpia.
			const { rows: schemas } = await db.query<{ n: number }>(
				`SELECT count(*)::int AS n FROM pg_namespace
				 WHERE nspname LIKE '__baseline_expected%'`,
			);
			expect(schemas[0]?.n).toBe(1);
		} finally {
			await db.close();
		}
	});

	test("índice único de expresión distinto: lo rechaza y no registra la línea base", async () => {
		const db = new PGlite();
		try {
			for (const statement of SCHEMA_STATEMENTS) await db.exec(statement);
			// lower(email) → lower(name): mismas columnas, misma unicidad.
			await db.exec(`DROP INDEX user_email_lower_unique`);
			await db.exec(
				`CREATE UNIQUE INDEX user_email_lower_unique ON "user" (lower(name))`,
			);

			await expect(
				prepareMigrationBaseline(executor(db), migrationsDir),
			).rejects.toThrow("índice user");
			expect(await journalTableExists(db)).toBeNull();
		} finally {
			await db.close();
		}
	});

	test("índice parcial con otro predicado: lo rechaza y no registra la línea base", async () => {
		const db = new PGlite();
		try {
			for (const statement of SCHEMA_STATEMENTS) await db.exec(statement);
			// Mismas columnas y unicidad, predicado invertido.
			await db.exec(`DROP INDEX community_legacy_resolutions_current_uidx`);
			await db.exec(
				`CREATE UNIQUE INDEX community_legacy_resolutions_current_uidx
				 ON community_legacy_resolutions (community_id, kind, legacy_id)
				 WHERE revoked_at IS NOT NULL`,
			);

			await expect(
				prepareMigrationBaseline(executor(db), migrationsDir),
			).rejects.toThrow("índice community_legacy_resolutions");
			expect(await journalTableExists(db)).toBeNull();
		} finally {
			await db.close();
		}
	});

	test("CHECK ausente: lo rechaza y no registra la línea base", async () => {
		const db = new PGlite();
		try {
			for (const statement of SCHEMA_STATEMENTS) await db.exec(statement);
			await db.exec(
				`ALTER TABLE community_invitations
				 DROP CONSTRAINT community_invitations_closed_without_email`,
			);

			await expect(
				prepareMigrationBaseline(executor(db), migrationsDir),
			).rejects.toThrow("community_invitations");
			expect(await journalTableExists(db)).toBeNull();
		} finally {
			await db.close();
		}
	});

	test("CHECK alterado por otro más débil: lo rechaza y no registra la línea base", async () => {
		const db = new PGlite();
		try {
			for (const statement of SCHEMA_STATEMENTS) await db.exec(statement);
			// Mismo nombre, misma tabla, pero ya no exige limpiar token_hash.
			await db.exec(
				`ALTER TABLE community_invitations
				 DROP CONSTRAINT community_invitations_closed_without_email`,
			);
			await db.exec(
				`ALTER TABLE community_invitations
				 ADD CONSTRAINT community_invitations_closed_without_email
				 CHECK (status = 'pending' OR email IS NULL)`,
			);

			await expect(
				prepareMigrationBaseline(executor(db), migrationsDir),
			).rejects.toThrow("community_invitations");
			expect(await journalTableExists(db)).toBeNull();
		} finally {
			await db.close();
		}
	});

	test("CHECK equivalente y válido: lo acepta y escribe la línea base", async () => {
		const db = new PGlite();
		try {
			for (const statement of SCHEMA_STATEMENTS) await db.exec(statement);
			await db.exec(
				`ALTER TABLE community_invitations
				 DROP CONSTRAINT community_invitations_closed_without_email`,
			);
			await db.exec(
				`ALTER TABLE community_invitations
				 ADD CONSTRAINT community_invitations_closed_without_email
				 CHECK (status = 'pending' OR (email IS NULL AND token_hash IS NULL))`,
			);

			expect(await prepareMigrationBaseline(executor(db), migrationsDir)).toBe(
				"baselined-existing",
			);
			expect(await journalRows(db)).toMatchObject({ n: 1 });
		} finally {
			await db.close();
		}
	});

	test("CHECK no validado: lo rechaza y no registra la línea base", async () => {
		const db = new PGlite();
		try {
			for (const statement of SCHEMA_STATEMENTS) await db.exec(statement);
			await db.exec(
				`ALTER TABLE community_invitations
				 DROP CONSTRAINT community_invitations_closed_without_email`,
			);
			await db.exec(
				`ALTER TABLE community_invitations
				 ADD CONSTRAINT community_invitations_closed_without_email
				 CHECK (status = 'pending' OR (email IS NULL AND token_hash IS NULL)) NOT VALID`,
			);

			await expect(
				prepareMigrationBaseline(executor(db), migrationsDir),
			).rejects.toThrow("community_invitations");
			expect(await journalTableExists(db)).toBeNull();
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

	test("valor por defecto ausente en user.email_verified: lo rechaza y no registra la línea base", async () => {
		const db = new PGlite();
		try {
			for (const statement of SCHEMA_STATEMENTS) await db.exec(statement);
			await db.exec(
				`ALTER TABLE "user" ALTER COLUMN email_verified DROP DEFAULT`,
			);

			const error = await prepareMigrationBaseline(
				executor(db),
				migrationsDir,
			).catch((e: Error) => e);
			expect(error).toBeInstanceOf(Error);
			expect((error as Error).message).toContain(
				"valor por defecto de user.email_verified ausente (se esperaba false)",
			);
			expect(await journalTableExists(db)).toBeNull();
		} finally {
			await db.close();
		}
	});

	test("valor por defecto incompatible: lo rechaza y no registra la línea base", async () => {
		const db = new PGlite();
		try {
			for (const statement of SCHEMA_STATEMENTS) await db.exec(statement);
			await db.exec(
				`ALTER TABLE "user" ALTER COLUMN email_verified SET DEFAULT true`,
			);

			const error = await prepareMigrationBaseline(
				executor(db),
				migrationsDir,
			).catch((e: Error) => e);
			expect((error as Error).message).toContain(
				"valor por defecto de user.email_verified incompatible (false esperado, true encontrado)",
			);
			expect(await journalTableExists(db)).toBeNull();
		} finally {
			await db.close();
		}
	});

	test("valor por defecto equivalente escrito de otra forma: lo acepta y escribe la línea base", async () => {
		const db = new PGlite();
		try {
			for (const statement of SCHEMA_STATEMENTS) await db.exec(statement);
			await db.exec(
				`ALTER TABLE "user" ALTER COLUMN email_verified SET DEFAULT 'f'::boolean`,
			);

			expect(await prepareMigrationBaseline(executor(db), migrationsDir)).toBe(
				"baselined-existing",
			);
			expect(await journalRows(db)).toMatchObject({ n: 1 });
		} finally {
			await db.close();
		}
	});

	test("valores por defecto de secuencias propias: equivalentes entre esquemas; ajenas o identidad perdida, no", async () => {
		const db = new PGlite();
		try {
			await db.exec(`CREATE SCHEMA esperado`);
			await db.exec(`CREATE TABLE esperado.t (
				id SERIAL PRIMARY KEY,
				n BIGINT GENERATED ALWAYS AS IDENTITY
			)`);
			await db.exec(`CREATE TABLE public.t (
				id SERIAL PRIMARY KEY,
				n BIGINT GENERATED ALWAYS AS IDENTITY
			)`);
			const exec = executor(db);
			const expected = await readSchema(exec, "esperado");
			expect(expected.get("t")?.columns.get("id")?.default).toBe(
				"nextval('<secuencia propia>'::regclass)",
			);
			expect(
				compareSchemas(expected, await readSchema(exec, "public")),
			).toEqual([]);

			// Misma forma textual, pero la secuencia no pertenece a la columna.
			await db.exec(`CREATE SEQUENCE ajena`);
			await db.exec(
				`ALTER TABLE public.t ALTER COLUMN id SET DEFAULT nextval('ajena'::regclass)`,
			);
			await db.exec(`ALTER TABLE public.t ALTER COLUMN n DROP IDENTITY`);
			const diff = compareSchemas(expected, await readSchema(exec, "public"));
			expect(diff).toContain(
				"valor por defecto de t.id incompatible (nextval('<secuencia propia>'::regclass) esperado, nextval('ajena'::regclass) encontrado)",
			);
			expect(diff).toContain(
				"columna t.n (identidad ALWAYS esperada, ninguna encontrada)",
			);
		} finally {
			await db.close();
		}
	});

	test("longitud de varchar distinta: la rechaza y no registra la línea base", async () => {
		const db = new PGlite();
		try {
			for (const statement of SCHEMA_STATEMENTS) await db.exec(statement);
			await db.exec(`ALTER TABLE "user" ALTER COLUMN role TYPE VARCHAR(20)`);

			const error = await prepareMigrationBaseline(
				executor(db),
				migrationsDir,
			).catch((e: Error) => e);
			expect((error as Error).message).toContain(
				"columna user.role (character varying(50) NOT NULL esperado, character varying(20) NOT NULL encontrado)",
			);
			expect(await journalTableExists(db)).toBeNull();
		} finally {
			await db.close();
		}
	});

	test("clave foránea sin ON DELETE CASCADE: la rechaza y no registra la línea base", async () => {
		const db = new PGlite();
		try {
			for (const statement of SCHEMA_STATEMENTS) await db.exec(statement);
			const { rows } = await db.query<{ name: string }>(
				`SELECT conname AS name FROM pg_constraint
				 WHERE conrelid = 'community_legacy_resolutions'::regclass
				   AND contype = 'f' AND confdeltype = 'c'`,
			);
			const name = rows[0]?.name as string;
			await db.exec(
				`ALTER TABLE community_legacy_resolutions DROP CONSTRAINT "${name}"`,
			);
			await db.exec(
				`ALTER TABLE community_legacy_resolutions ADD CONSTRAINT "${name}"
				 FOREIGN KEY (community_id) REFERENCES communities(id)`,
			);

			const error = await prepareMigrationBaseline(
				executor(db),
				migrationsDir,
			).catch((e: Error) => e);
			expect((error as Error).message).toContain(
				"restricción community_legacy_resolutions (f|community_id->communities.id|ON DELETE c ON UPDATE a)",
			);
			expect(await journalTableExists(db)).toBeNull();
		} finally {
			await db.close();
		}
	});
});
