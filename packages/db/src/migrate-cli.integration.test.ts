/**
 * Instalación inicial sobre PostgreSQL 17 real (#751). Verifica el camino
 * soportado: base completamente vacía → línea base con el esquema actual →
 * migrador de Drizzle → segunda ejecución sin cambios, y el CLI real
 * `bun run db:migrate`.
 *
 *   docker run -d --rm -p 55432:5432 -e POSTGRES_PASSWORD=pg postgres:17-alpine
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
	type MigrationExecutor,
	prepareMigrationBaseline,
	readMigrationJournal,
} from "./migrate.ts";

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
});
