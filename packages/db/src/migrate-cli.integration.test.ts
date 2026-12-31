/**
 * Instalación inicial sobre PostgreSQL real (#751). Verifica el camino
 * soportado: base completamente vacía → línea base con el esquema actual →
 * migrador de Drizzle → segunda ejecución sin cambios, y el CLI real
 * `bun run db:migrate`.
 *
 *   docker run -d --rm -p 55432:5432 -e POSTGRES_PASSWORD=pg postgres:18-alpine
 *   TEST_DATABASE_URL=postgres://postgres:pg@localhost:55432/postgres \
 *     bun test packages/db/src/migrate-cli.integration.test.ts
 *
 * Sin TEST_DATABASE_URL se salta. Crea bases propias y las borra al acabar.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import path from "node:path";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import {
	compareSchemas,
	type MigrationExecutor,
	prepareMigrationBaseline,
	readMigrationJournal,
	readSchema,
} from "./migrate.ts";
import { SCHEMA_STATEMENTS } from "./setup.ts";

const baseUrl = process.env.TEST_DATABASE_URL;
const migrationsDir = path.resolve(import.meta.dir, "../migrations");

describe.skipIf(!baseUrl)("instalación sobre PostgreSQL vacío (#751)", () => {
	const dbName = `fresh_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
	const cliDbName = `fresh_cli_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
	let admin: ReturnType<typeof postgres>;
	let client: ReturnType<typeof postgres>;

	beforeAll(async () => {
		admin = postgres(baseUrl as string, { max: 1 });
		await admin.unsafe(`CREATE DATABASE ${dbName}`);
		const url = new URL(baseUrl as string);
		url.pathname = `/${dbName}`;
		client = postgres(url.toString(), { max: 2, onnotice: () => {} });
	}, 30_000);

	afterAll(async () => {
		await client?.end();
		await admin?.unsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
		await admin?.unsafe(`DROP DATABASE IF EXISTS ${cliDbName} WITH (FORCE)`);
		await admin?.end();
	});

	function executor(): MigrationExecutor {
		return {
			...baseExecutor((sql, params) => client.unsafe(sql, params as never[])),
			transaction: (fn) =>
				client.begin((tx) =>
					fn({
						...baseExecutor((sql, params) => tx.unsafe(sql, params as never[])),
						transaction: () => {
							throw new Error("transacción anidada no soportada en el test");
						},
					}),
				),
		};
	}

	function baseExecutor(
		unsafe: (sql: string, params?: unknown[]) => Promise<unknown>,
	): Omit<MigrationExecutor, "transaction"> {
		return {
			query: async <T extends Record<string, unknown>>(
				sql: string,
				params: unknown[] = [],
			) => (await unsafe(sql, params)) as T[],
			exec: (sql) => unsafe(sql),
		};
	}

	test("crea el esquema desde cero, deja la línea base y no repite en la segunda pasada", async () => {
		const journal = await readMigrationJournal(migrationsDir);
		const maxWhen = Math.max(...journal.entries.map((entry) => entry.when));

		expect(await prepareMigrationBaseline(executor(), migrationsDir)).toBe(
			"baselined-empty",
		);
		const [tables] = await client`
			SELECT count(*)::int AS n FROM information_schema.tables
			WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`;
		expect(Number(tables?.n)).toBeGreaterThan(10);

		await migrate(drizzle(client), { migrationsFolder: migrationsDir });
		const [applied] = await client`
			SELECT count(*)::int AS n, max(created_at) AS last
			FROM drizzle.__drizzle_migrations`;
		expect(Number(applied?.n)).toBe(1);
		expect(Number(applied?.last)).toBe(maxWhen);

		await migrate(drizzle(client), { migrationsFolder: migrationsDir });
		const [again] = await client`
			SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations`;
		expect(Number(again?.n)).toBe(1);
		expect(await prepareMigrationBaseline(executor(), migrationsDir)).toBe(
			"upgrade",
		);
	}, 120_000);

	test("el CLI db:migrate instala una base vacía y la segunda ejecución no cambia nada", async () => {
		await admin.unsafe(`CREATE DATABASE ${cliDbName}`);
		const url = new URL(baseUrl as string);
		url.pathname = `/${cliDbName}`;

		const run = () =>
			Bun.spawn(["bun", "src/migrate-cli.ts"], {
				cwd: path.resolve(import.meta.dir, ".."),
				env: { ...process.env, DATABASE_URL: url.toString() },
				stdout: "pipe",
				stderr: "pipe",
			});
		const first = run();
		const firstOut = await new Response(first.stdout).text();
		expect(await first.exited).toBe(0);
		expect(firstOut).toContain("Base vacía");

		const second = run();
		const secondOut = await new Response(second.stdout).text();
		expect(await second.exited).toBe(0);
		expect(secondOut).not.toContain("Base vacía");

		const cliClient = postgres(url.toString(), { max: 1, onnotice: () => {} });
		try {
			const [journal] = await cliClient`
				SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations`;
			expect(Number(journal?.n)).toBe(1);
			const [catalogue] = await cliClient`
				SELECT count(DISTINCT type)::int AS types FROM taxonomies`;
			expect(Number(catalogue?.types)).toBe(3);
		} finally {
			await cliClient.end();
		}
	}, 120_000);

	test("un esquema incompleto sin journal se rechaza sin registrar línea base", async () => {
		const otherName = `incomplete_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
		await admin.unsafe(`CREATE DATABASE ${otherName}`);
		const url = new URL(baseUrl as string);
		url.pathname = `/${otherName}`;
		const incomplete = postgres(url.toString(), { max: 1, onnotice: () => {} });
		try {
			await incomplete.unsafe(
				`CREATE TABLE "user" (id TEXT PRIMARY KEY, email TEXT)`,
			);
			const txExecutor: MigrationExecutor = {
				query: async <T extends Record<string, unknown>>(
					sql: string,
					params: unknown[] = [],
				) => (await incomplete.unsafe(sql, params as never[])) as T[],
				exec: (sql) => incomplete.unsafe(sql),
				transaction: <T>(fn: (tx: MigrationExecutor) => Promise<T>) =>
					incomplete.begin((tx) =>
						fn({
							query: async <U extends Record<string, unknown>>(
								sql: string,
								params: unknown[] = [],
							) => (await tx.unsafe(sql, params as never[])) as U[],
							exec: (sql) => tx.unsafe(sql),
							transaction: () => {
								throw new Error("transacción anidada no soportada en el test");
							},
						}),
					) as Promise<T>,
			};
			await expect(
				prepareMigrationBaseline(txExecutor, migrationsDir),
			).rejects.toThrow("no coincide con el actual");
			const [t] = await incomplete`
				SELECT to_regclass('drizzle.__drizzle_migrations')::text AS t`;
			expect(t?.t).toBeNull();
		} finally {
			await incomplete.end();
			await admin.unsafe(`DROP DATABASE IF EXISTS ${otherName} WITH (FORCE)`);
		}
	}, 120_000);

	test("dos procesos del CLI a la vez inicializan una sola vez", async () => {
		const concurrentName = `fresh_conc_${crypto.randomUUID().replaceAll("-", "").slice(0, 10)}`;
		await admin.unsafe(`CREATE DATABASE ${concurrentName}`);
		const url = new URL(baseUrl as string);
		url.pathname = `/${concurrentName}`;
		try {
			const run = () =>
				Bun.spawn(["bun", "src/migrate-cli.ts"], {
					cwd: path.resolve(import.meta.dir, ".."),
					env: { ...process.env, DATABASE_URL: url.toString() },
					stdout: "pipe",
					stderr: "pipe",
				});
			const [a, b] = [run(), run()];
			const [outA, outB] = await Promise.all([
				new Response(a.stdout).text(),
				new Response(b.stdout).text(),
			]);
			expect(await a.exited).toBe(0);
			expect(await b.exited).toBe(0);
			const baselines = `${outA}${outB}`.split("Base vacía").length - 1;
			expect(baselines).toBe(1);

			const check = postgres(url.toString(), { max: 1, onnotice: () => {} });
			try {
				const [journal] = await check`
					SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations`;
				expect(Number(journal?.n)).toBe(1);
			} finally {
				await check.end();
			}
		} finally {
			await admin.unsafe(
				`DROP DATABASE IF EXISTS ${concurrentName} WITH (FORCE)`,
			);
		}
	}, 120_000);

	/** Base aislada para las regresiones que mutan el esquema a propósito. */
	async function createDatabase(prefix: string) {
		const name = `${prefix}_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
		await admin.unsafe(`CREATE DATABASE ${name}`);
		const url = new URL(baseUrl as string);
		url.pathname = `/${name}`;
		const client = postgres(url.toString(), { max: 1, onnotice: () => {} });
		return {
			url: url.toString(),
			client,
			drop: async () => {
				await client.end();
				await admin.unsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
			},
		};
	}

	async function seedSchema(client: ReturnType<typeof postgres>) {
		for (const statement of SCHEMA_STATEMENTS) await client.unsafe(statement);
	}

	async function runCli(url: string) {
		const run = Bun.spawn(["bun", "src/migrate-cli.ts"], {
			cwd: path.resolve(import.meta.dir, ".."),
			env: { ...process.env, DATABASE_URL: url },
			stdout: "pipe",
			stderr: "pipe",
		});
		const [out, err] = await Promise.all([
			new Response(run.stdout).text(),
			new Response(run.stderr).text(),
		]);
		return { code: await run.exited, out, err };
	}

	test("un esquema preexistente con el nombre temporal y sus datos sobreviven al CLI", async () => {
		const db = await createDatabase("preserve");
		try {
			await seedSchema(db.client);
			// Revisión de la PR #752: el esquema que usa el migrador para
			// comparar no puede borrar datos que no ha creado él.
			await db.client.unsafe(`CREATE SCHEMA "__baseline_expected"`);
			await db.client.unsafe(
				`CREATE TABLE "__baseline_expected".dato (id int, valor text)`,
			);
			await db.client.unsafe(
				`INSERT INTO "__baseline_expected".dato VALUES (1, 'se conserva')`,
			);

			const result = await runCli(db.url);
			expect(result.code, result.out + result.err).toBe(0);
			expect(result.out).toContain("Esquema existente verificado");

			const [dato] = await db.client`
				SELECT valor FROM "__baseline_expected".dato`;
			expect(dato?.valor).toBe("se conserva");
			const [journal] = await db.client`
				SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations`;
			expect(Number(journal?.n)).toBe(1);
		} finally {
			await db.drop();
		}
	}, 120_000);

	test("un índice único de expresión incompatible se rechaza sin línea base", async () => {
		const db = await createDatabase("expr");
		try {
			await seedSchema(db.client);
			// lower(email) → lower(name): mismas columnas, misma unicidad.
			await db.client.unsafe(`DROP INDEX user_email_lower_unique`);
			await db.client.unsafe(
				`CREATE UNIQUE INDEX user_email_lower_unique ON "user" (lower(name))`,
			);

			const result = await runCli(db.url);
			expect(result.code).not.toBe(0);
			expect(result.err).toContain("no coincide con el actual");
			const [t] = await db.client`
				SELECT to_regclass('drizzle.__drizzle_migrations')::text AS t`;
			expect(t?.t).toBeNull();
		} finally {
			await db.drop();
		}
	}, 120_000);

	test("un índice parcial con otro predicado se rechaza sin línea base", async () => {
		const db = await createDatabase("pred");
		try {
			await seedSchema(db.client);
			// Mismas columnas y unicidad, predicado invertido.
			await db.client.unsafe(
				`DROP INDEX community_legacy_resolutions_current_uidx`,
			);
			await db.client.unsafe(
				`CREATE UNIQUE INDEX community_legacy_resolutions_current_uidx
				 ON community_legacy_resolutions (community_id, kind, legacy_id)
				 WHERE revoked_at IS NOT NULL`,
			);

			const result = await runCli(db.url);
			expect(result.code).not.toBe(0);
			expect(result.err).toContain("no coincide con el actual");
			const [t] = await db.client`
				SELECT to_regclass('drizzle.__drizzle_migrations')::text AS t`;
			expect(t?.t).toBeNull();
		} finally {
			await db.drop();
		}
	}, 120_000);

	test("un CHECK ausente se rechaza sin línea base y sin tocar los datos", async () => {
		const db = await createDatabase("check_missing");
		try {
			await seedSchema(db.client);
			await db.client.unsafe(
				`ALTER TABLE community_invitations
				 DROP CONSTRAINT community_invitations_closed_without_email`,
			);
			await db.client.unsafe(
				`INSERT INTO platform_settings (key, value) VALUES ('marcador', 'se conserva')`,
			);

			const result = await runCli(db.url);
			expect(result.code, result.out + result.err).not.toBe(0);
			expect(result.err).toContain("no coincide con el actual");
			expect(result.err).toContain("community_invitations");
			const [t] = await db.client`
				SELECT to_regclass('drizzle.__drizzle_migrations')::text AS t`;
			expect(t?.t).toBeNull();
			const [marcador] = await db.client`
				SELECT value FROM platform_settings WHERE key = 'marcador'`;
			expect(marcador?.value).toBe("se conserva");
		} finally {
			await db.drop();
		}
	}, 120_000);

	test("un CHECK alterado por otro más débil se rechaza sin línea base", async () => {
		const db = await createDatabase("check_altered");
		try {
			await seedSchema(db.client);
			// Mismo nombre, misma tabla, pero ya no exige limpiar token_hash.
			await db.client.unsafe(
				`ALTER TABLE community_invitations
				 DROP CONSTRAINT community_invitations_closed_without_email`,
			);
			await db.client.unsafe(
				`ALTER TABLE community_invitations
				 ADD CONSTRAINT community_invitations_closed_without_email
				 CHECK (status = 'pending' OR email IS NULL)`,
			);

			const result = await runCli(db.url);
			expect(result.code, result.out + result.err).not.toBe(0);
			expect(result.err).toContain("no coincide con el actual");
			const [t] = await db.client`
				SELECT to_regclass('drizzle.__drizzle_migrations')::text AS t`;
			expect(t?.t).toBeNull();
		} finally {
			await db.drop();
		}
	}, 120_000);

	test("un CHECK equivalente y válido se acepta y registra la línea base", async () => {
		const db = await createDatabase("check_equivalent");
		try {
			await seedSchema(db.client);
			await db.client.unsafe(
				`ALTER TABLE community_invitations
				 DROP CONSTRAINT community_invitations_closed_without_email`,
			);
			await db.client.unsafe(
				`ALTER TABLE community_invitations
				 ADD CONSTRAINT community_invitations_closed_without_email
				 CHECK (status = 'pending' OR (email IS NULL AND token_hash IS NULL))`,
			);

			const result = await runCli(db.url);
			expect(result.code, result.out + result.err).toBe(0);
			expect(result.out).toContain("Esquema existente verificado");
			const [journal] = await db.client`
				SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations`;
			expect(Number(journal?.n)).toBe(1);
		} finally {
			await db.drop();
		}
	}, 120_000);

	test("sin el valor por defecto de user.email_verified se rechaza sin línea base y sin tocar los datos", async () => {
		const db = await createDatabase("default_missing");
		try {
			await seedSchema(db.client);
			await db.client.unsafe(
				`ALTER TABLE "user" ALTER COLUMN email_verified DROP DEFAULT`,
			);
			await db.client.unsafe(
				`INSERT INTO platform_settings (key, value) VALUES ('marcador', 'se conserva')`,
			);

			const result = await runCli(db.url);
			expect(result.code, result.out + result.err).not.toBe(0);
			expect(result.err).toContain(
				"valor por defecto de user.email_verified ausente (se esperaba false)",
			);
			const [t] = await db.client`
				SELECT to_regclass('drizzle.__drizzle_migrations')::text AS t`;
			expect(t?.t).toBeNull();
			const [marcador] = await db.client`
				SELECT value FROM platform_settings WHERE key = 'marcador'`;
			expect(marcador?.value).toBe("se conserva");
			const [schemas] = await db.client`
				SELECT count(*)::int AS n FROM pg_namespace
				WHERE nspname LIKE '__baseline_expected_%'`;
			expect(Number(schemas?.n)).toBe(0);
		} finally {
			await db.drop();
		}
	}, 120_000);

	test("un valor por defecto incompatible se rechaza sin línea base", async () => {
		const db = await createDatabase("default_incompatible");
		try {
			await seedSchema(db.client);
			await db.client.unsafe(
				`ALTER TABLE "user" ALTER COLUMN email_verified SET DEFAULT true`,
			);

			const result = await runCli(db.url);
			expect(result.code, result.out + result.err).not.toBe(0);
			expect(result.err).toContain(
				"valor por defecto de user.email_verified incompatible (false esperado, true encontrado)",
			);
			const [t] = await db.client`
				SELECT to_regclass('drizzle.__drizzle_migrations')::text AS t`;
			expect(t?.t).toBeNull();
		} finally {
			await db.drop();
		}
	}, 120_000);

	test("un valor por defecto equivalente se acepta y registra la línea base", async () => {
		const db = await createDatabase("default_equivalent");
		try {
			await seedSchema(db.client);
			await db.client.unsafe(
				`ALTER TABLE "user" ALTER COLUMN email_verified SET DEFAULT 'f'::boolean`,
			);

			const result = await runCli(db.url);
			expect(result.code, result.out + result.err).toBe(0);
			expect(result.out).toContain("Esquema existente verificado");
			const [journal] = await db.client`
				SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations`;
			expect(Number(journal?.n)).toBe(1);
		} finally {
			await db.drop();
		}
	}, 120_000);

	test("secuencias propias de la columna son equivalentes entre esquemas; una ajena no", async () => {
		const db = await createDatabase("default_sequence");
		try {
			await db.client.unsafe(`CREATE SCHEMA esperado`);
			for (const schema of ["esperado", "public"]) {
				await db.client.unsafe(`CREATE TABLE ${schema}.t (
					id SERIAL PRIMARY KEY,
					n BIGINT GENERATED ALWAYS AS IDENTITY
				)`);
			}
			const exec: MigrationExecutor = {
				query: async <T extends Record<string, unknown>>(
					sql: string,
					params: unknown[] = [],
				) => (await db.client.unsafe(sql, params as never[])) as T[],
				exec: (sql) => db.client.unsafe(sql),
				transaction: () => {
					throw new Error("no se usa en este test");
				},
			};
			const expected = await readSchema(exec, "esperado");
			expect(
				compareSchemas(expected, await readSchema(exec, "public")),
			).toEqual([]);

			await db.client.unsafe(`CREATE SEQUENCE ajena`);
			await db.client.unsafe(
				`ALTER TABLE public.t ALTER COLUMN id SET DEFAULT nextval('ajena'::regclass)`,
			);
			await db.client.unsafe(
				`ALTER TABLE public.t ALTER COLUMN n DROP IDENTITY`,
			);
			const diff = compareSchemas(expected, await readSchema(exec, "public"));
			expect(diff).toContain(
				"valor por defecto de t.id incompatible (nextval('<secuencia propia>'::regclass) esperado, nextval('ajena'::regclass) encontrado)",
			);
			expect(diff).toContain(
				"columna t.n (identidad ALWAYS esperada, ninguna encontrada)",
			);
		} finally {
			await db.drop();
		}
	}, 120_000);
});
