/**
 * `bun run db:migrate` desde packages/db (#751): aplica las migraciones a
 * PostgreSQL. En una base nueva escribe primero la línea base documentada en
 * `migrate.ts` y después ejecuta el migrador de Drizzle.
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

const client = postgres(url, { max: 1, onnotice: () => {} });
const migrationsFolder = path.join(import.meta.dir, "../migrations");

try {
	const executor: MigrationExecutor = {
		query: async <T extends Record<string, unknown>>(sql: string) =>
			(await client.unsafe(sql)) as T[],
		exec: (sql) => client.unsafe(sql),
	};
	const outcome = await prepareMigrationBaseline(executor, migrationsFolder);
	if (outcome === "baselined-empty") {
		console.log(
			"Base vacía: esquema creado desde TypeScript y journal en línea base.",
		);
	} else if (outcome === "baselined-existing") {
		console.log(
			"Esquema existente sin journal: journal en línea base (no se reaplica historia).",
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
	await client.end();
}
