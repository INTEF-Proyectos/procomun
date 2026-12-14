/**
 * Migrador de PostgreSQL con línea base para instalaciones nuevas (#751).
 *
 * La cadena histórica de migraciones no se puede reproducir desde cero: la
 * 0001 convierte `email_verified` de entero a booleano sin `USING`, el journal
 * tiene entradas con `when` desordenado y le faltan entradas que sí tienen
 * SQL. El migrador de Drizzle solo aplica entradas con `when` mayor que el
 * máximo ya aplicado, así que una base vacía aborta o se salta migraciones en
 * silencio.
 *
 * Por eso, antes de migrar:
 * - si el journal ya tiene filas, se migra normal (actualización de una base
 *   existente);
 * - si no hay journal y la base está vacía, se crea el esquema actual desde
 *   TypeScript (`SCHEMA_STATEMENTS`) y se escribe una línea base en el journal;
 * - si no hay journal pero ya hay tablas de la aplicación (arranque por
 *   `seed`, que crea el esquema desde TypeScript), solo se escribe la línea
 *   base.
 *
 * La línea base se sitúa en el `when` máximo del journal de la carpeta, que es
 * la versión del esquema que corresponde al código actual. Las migraciones
 * posteriores (con `when` mayor) se aplican normalmente. Nunca se reescribe
 * una migración ya aplicada ni se marca nada fuera de este mecanismo.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { SCHEMA_STATEMENTS } from "./setup.ts";

/** Acceso mínimo a la base, válido para postgres-js y para PGlite. */
export interface MigrationExecutor {
	/** Filas de una consulta. */
	query<T extends Record<string, unknown>>(sql: string): Promise<T[]>;
	/** Ejecuta una sentencia sin leer filas. */
	exec(sql: string): Promise<unknown>;
}

export type BaselineOutcome =
	| "upgrade"
	| "baselined-empty"
	| "baselined-existing";

type Journal = { entries: Array<{ when: number; tag: string }> };

export async function readMigrationJournal(
	migrationsFolder: string,
): Promise<Journal> {
	const raw = await readFile(
		path.join(migrationsFolder, "meta", "_journal.json"),
		"utf8",
	);
	return JSON.parse(raw) as Journal;
}

async function countRows(
	executor: MigrationExecutor,
	sql: string,
): Promise<number> {
	const [row] = await executor.query<{ n: number }>(sql);
	return Number(row?.n ?? 0);
}

/**
 * Deja la base lista para `migrate()` (drizzle-orm). Devuelve qué hizo para
 * poder registrarlo y probarlo.
 */
export async function prepareMigrationBaseline(
	executor: MigrationExecutor,
	migrationsFolder: string,
): Promise<BaselineOutcome> {
	const journal = await readMigrationJournal(migrationsFolder);
	const maxWhen = Math.max(...journal.entries.map((entry) => entry.when));

	const [journalTable] = await executor.query<{ t: string | null }>(
		`SELECT to_regclass('drizzle.__drizzle_migrations')::text AS t`,
	);
	if (journalTable?.t) {
		const applied = await countRows(
			executor,
			`SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations`,
		);
		if (applied > 0) return "upgrade";
	}

	const tables = await countRows(
		executor,
		`SELECT count(*)::int AS n FROM information_schema.tables
		 WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`,
	);

	let outcome: BaselineOutcome;
	if (tables === 0) {
		for (const statement of SCHEMA_STATEMENTS) {
			await executor.exec(statement);
		}
		outcome = "baselined-empty";
	} else {
		const [appUser] = await executor.query<{ t: string | null }>(
			`SELECT to_regclass('public."user"')::text AS t`,
		);
		if (!appUser?.t) {
			throw new Error(
				'La base tiene tablas pero no parece un esquema de Procomún (falta "user"): no se aplica una línea base a ciegas',
			);
		}
		outcome = "baselined-existing";
	}

	await executor.exec(`CREATE SCHEMA IF NOT EXISTS drizzle`);
	await executor.exec(
		`CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations (
			id SERIAL PRIMARY KEY,
			"hash" text NOT NULL,
			created_at bigint
		)`,
	);
	await executor.exec(
		`INSERT INTO drizzle.__drizzle_migrations ("hash", created_at)
		 VALUES ('baseline:${maxWhen}', ${maxWhen})`,
	);
	return outcome;
}
