/**
 * `bun run db:migrate` desde packages/db (#751): aplica las migraciones a
 * PostgreSQL. En una base nueva escribe primero la línea base documentada en
 * `migrate.ts` y después ejecuta el migrador de Drizzle.
 *
 * Todo el proceso (detección, línea base y migración) va bajo un bloqueo
 * asesor de sesión, así que dos procesos concurrentes no pueden inicializar la
 * misma base a la vez. El bloqueo se libera al terminar o al cerrar la sesión.
 */
import path from "node:path";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { type MigrationExecutor, prepareMigrationBaseline } from "./migrate.ts";

const url = process.env.DATABASE_URL;
if (!url) {
	console.error("DATABASE_URL no está definida");
	process.exit(1);
}

const LOCK = `hashtext('procomun:drizzle-migrations')`;

type Unsafe = (query: string, params?: unknown[]) => Promise<unknown>;

function baseExecutor(unsafe: Unsafe): Omit<MigrationExecutor, "transaction"> {
	return {
		query: async <T extends Record<string, unknown>>(
			query: string,
			params: unknown[] = [],
		) => (await unsafe(query, params)) as T[],
		exec: (query) => unsafe(query),
	};
}

const client = postgres(url, { max: 1, onnotice: () => {} });
const executor: MigrationExecutor = {
	...baseExecutor((query, params) => client.unsafe(query, params as never[])),
	transaction: (fn) =>
		client.begin((tx) =>
			fn({
				...baseExecutor((query, params) => tx.unsafe(query, params as never[])),
				transaction: () => {
					throw new Error("transacción anidada no soportada");
				},
			}),
		),
};
const migrationsFolder = path.join(import.meta.dir, "../migrations");

try {
	await client.unsafe(`SELECT pg_advisory_lock(${LOCK})`);
	const outcome = await prepareMigrationBaseline(executor, migrationsFolder);
	if (outcome === "baselined-empty") {
		console.log(
			"Base vacía: esquema creado desde TypeScript y journal en línea base.",
		);
	} else if (outcome === "baselined-existing") {
		console.log(
			"Esquema existente verificado: journal en línea base (no se reaplica historia).",
		);
	}
	await migrate(drizzle(client), { migrationsFolder });
	console.log("Migraciones al día.");
} catch (error) {
	console.error(
		`Fallo al migrar: ${error instanceof Error ? error.message : String(error)}`,
	);
	process.exitCode = 1;
} finally {
	await client.unsafe(`SELECT pg_advisory_unlock(${LOCK})`).catch(() => {});
	await client.end();
}
