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
 * Antes de migrar, dentro de una transacción:
 * - si el journal ya tiene filas, no se toca nada (actualización normal);
 * - si la base está vacía, se crea el esquema actual desde TypeScript
 *   (`SCHEMA_STATEMENTS`) y se escribe una línea base;
 * - si no hay journal pero ya hay tablas, NO se acepta por existir `"user"`:
 *   se construye el esquema esperado en un esquema temporal con las mismas
 *   definiciones de arranque, se introspecciona el catálogo y solo se escribe
 *   la línea base si columnas (tipo, nulabilidad, valor por defecto, identidad
 *   y generación), índices y restricciones están todos presentes.
 *   Si no coinciden, aborta con un diagnóstico sin modificar nada.
 *
 * La línea base se sitúa en el `when` máximo del journal de la carpeta, que es
 * la versión del esquema que corresponde al código actual: `SCHEMA_STATEMENTS`
 * refleja todas las migraciones de la carpeta (hay una regresión que detecta la
 * deriva en `migrations.unit.test.ts`). Las migraciones posteriores (con
 * `when` mayor) se aplican normalmente. Nunca se reescribe una migración ya
 * aplicada ni se marca nada fuera de este mecanismo.
 */
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { SCHEMA_STATEMENTS } from "./setup.ts";

/** Acceso mínimo a la base, válido para postgres-js y para PGlite. */
export interface MigrationExecutor {
	/** Filas de una consulta. */
	query<T extends Record<string, unknown>>(
		sql: string,
		params?: unknown[],
	): Promise<T[]>;
	/** Ejecuta una sentencia sin leer filas. */
	exec(sql: string): Promise<unknown>;
	/** Ejecuta `fn` en una transacción (PostgreSQL y PGlite admiten DDL transaccional). */
	transaction<T>(fn: (tx: MigrationExecutor) => Promise<T>): Promise<T>;
}

export type BaselineOutcome =
	"upgrade" | "baselined-empty" | "baselined-existing";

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

/**
 * Esquema temporal donde se materializa el esquema esperado para compararlo.
 * El nombre es único por ejecución: nunca se borra un esquema que no haya
 * creado esta ejecución (revisión de la PR #752).
 */
function expectedSchemaName(): string {
	return `__baseline_expected_${randomUUID().replaceAll("-", "")}`;
}

type ColumnShape = {
	udt: string;
	nullable: boolean;
	/** Expresión deparseada del valor por defecto (o de la columna generada). */
	default: string | null;
	/** "", "identidad ALWAYS", "identidad BY DEFAULT" o "generada STORED". */
	kind: string;
};
type TableShape = {
	columns: Map<string, ColumnShape>;
	/** "único|col1,col2" o "índice|col1,col2". */
	indexes: Set<string>;
	/** "p|col", "u|col", "f|col->tabla.col" o "c|definición". */
	constraints: Set<string>;
};
type SchemaShape = Map<string, TableShape>;

async function countRows(
	executor: MigrationExecutor,
	sql: string,
	params?: unknown[],
): Promise<number> {
	const [row] = await executor.query<{ n: number }>(sql, params);
	return Number(row?.n ?? 0);
}

/** Forma comparable del catálogo de un esquema (sin nombres generados). */
export async function readSchema(
	executor: MigrationExecutor,
	schema: string,
): Promise<SchemaShape> {
	const shape: SchemaShape = new Map();
	const tables = await executor.query<{ table_name: string }>(
		`SELECT table_name FROM information_schema.tables
		 WHERE table_schema = $1 AND table_type = 'BASE TABLE'`,
		[schema],
	);
	for (const { table_name } of tables) {
		shape.set(table_name, {
			columns: new Map(),
			indexes: new Set(),
			constraints: new Set(),
		});
	}
	const columns = await executor.query<{
		table_name: string;
		column_name: string;
		udt_name: string;
		is_nullable: string;
	}>(
		`SELECT table_name, column_name, udt_name, is_nullable
		 FROM information_schema.columns WHERE table_schema = $1`,
		[schema],
	);
	for (const column of columns) {
		shape.get(column.table_name)?.columns.set(column.column_name, {
			udt: column.udt_name,
			nullable: column.is_nullable === "YES",
			default: null,
			kind: "",
		});
	}
	// Tipo con modificadores, valores por defecto, identidad y columnas
	// generadas (revisión de la PR #752): sin el valor por defecto, una
	// columna NOT NULL rompe las inserciones que confían en él. `owned_sequence` es la secuencia que
	// pertenece a la columna (SERIAL o identidad), escrita como la deparsea
	// pg_get_expr; solo esa referencia se normaliza, porque su esquema cambia
	// entre el esquema temporal y el real. Una secuencia ajena se compara tal
	// cual y no coincide.
	const defaults = await executor.query<{
		table_name: string;
		column_name: string;
		type: string;
		default_expr: string | null;
		identity: string;
		generated: string;
		owned_sequence: string | null;
	}>(
		`SELECT c.relname AS table_name, a.attname AS column_name,
		        format_type(a.atttypid, a.atttypmod) AS type,
		        pg_get_expr(d.adbin, d.adrelid) AS default_expr,
		        a.attidentity::text AS identity,
		        a.attgenerated::text AS generated,
		        (SELECT s.oid::regclass::text
		           FROM pg_depend dep
		           JOIN pg_class s ON s.oid = dep.objid AND s.relkind = 'S'
		          WHERE dep.classid = 'pg_class'::regclass
		            AND dep.refclassid = 'pg_class'::regclass
		            AND dep.refobjid = c.oid AND dep.refobjsubid = a.attnum
		            AND dep.deptype IN ('a', 'i')
		          LIMIT 1) AS owned_sequence
		 FROM pg_attribute a
		 JOIN pg_class c ON c.oid = a.attrelid
		 JOIN pg_namespace n ON n.oid = c.relnamespace
		 LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
		 WHERE n.nspname = $1 AND c.relkind = 'r' AND a.attnum > 0
		   AND NOT a.attisdropped`,
		[schema],
	);
	for (const row of defaults) {
		const column = shape.get(row.table_name)?.columns.get(row.column_name);
		if (!column) continue;
		let expr = row.default_expr;
		if (expr && row.owned_sequence) {
			expr = expr.replaceAll(
				`'${row.owned_sequence.replaceAll("'", "''")}'::regclass`,
				"'<secuencia propia>'::regclass",
			);
		}
		// Con modificadores: varchar(20) no equivale a varchar(50).
		column.udt = row.type;
		column.default = expr;
		column.kind =
			row.identity === "a"
				? "identidad ALWAYS"
				: row.identity === "d"
					? "identidad BY DEFAULT"
					: row.generated === "s"
						? "generada STORED"
						: "";
	}
	// Índices por columnas, expresión y predicado: un índice de `lower(email)`
	// no equivale a uno de `lower(name)`, ni un parcial con otro `WHERE`.
	const indexes = await executor.query<{
		table_name: string;
		is_unique: boolean;
		columns: string;
		expression: string;
		predicate: string;
	}>(
		`SELECT c.relname AS table_name,
		        ix.indisunique AS is_unique,
		        (SELECT coalesce(array_to_string(array_agg(a.attname ORDER BY k.ord), ','), '')
		           FROM unnest(ix.indkey) WITH ORDINALITY AS k(attnum, ord)
		           JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = k.attnum) AS columns,
		        coalesce(pg_get_expr(ix.indexprs, ix.indrelid), '') AS expression,
		        coalesce(pg_get_expr(ix.indpred, ix.indrelid), '') AS predicate
		 FROM pg_index ix
		 JOIN pg_class c ON c.oid = ix.indrelid
		 JOIN pg_namespace n ON n.oid = c.relnamespace
		 WHERE n.nspname = $1 AND c.relkind = 'r'`,
		[schema],
	);
	for (const index of indexes) {
		const parts = [
			index.is_unique ? "único" : "índice",
			index.columns,
			index.expression ? `expresión ${index.expression}` : "",
			index.predicate ? `parcial ${index.predicate}` : "",
		].filter(Boolean);
		shape.get(index.table_name)?.indexes.add(parts.join("|"));
	}
	// Claves primarias, únicas, foráneas y CHECK. Para las CHECK se compara la
	// definición deparseada (sin el nombre, que puede variar) y si está validada:
	// una restricción `NOT VALID` no garantiza nada sobre las filas existentes.
	// El texto de pg_get_expr no cualifica el esquema de la tabla, así que es
	// comparable entre el esquema temporal y el público.
	const constraints = await executor.query<{
		contype: string;
		table_name: string;
		columns: string;
		ref_table: string | null;
		ref_columns: string | null;
		definition: string | null;
		validated: boolean;
		on_delete: string;
		on_update: string;
	}>(
		`SELECT con.contype::text AS contype, c.relname AS table_name,
		        (SELECT array_to_string(array_agg(a.attname ORDER BY k.ord), ',')
		           FROM unnest(con.conkey) WITH ORDINALITY k(attnum, ord)
		           JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = k.attnum) AS columns,
		        ref.relname AS ref_table,
		        (SELECT array_to_string(array_agg(a.attname ORDER BY k.ord), ',')
		           FROM unnest(con.confkey) WITH ORDINALITY k(attnum, ord)
		           JOIN pg_attribute a ON a.attrelid = con.confrelid AND a.attnum = k.attnum) AS ref_columns,
		        pg_get_expr(con.conbin, con.conrelid) AS definition,
		        con.convalidated AS validated,
		        con.confdeltype::text AS on_delete,
		        con.confupdtype::text AS on_update
		 FROM pg_constraint con
		 JOIN pg_class c ON c.oid = con.conrelid
		 JOIN pg_namespace n ON n.oid = c.relnamespace
		 LEFT JOIN pg_class ref ON ref.oid = con.confrelid
		 WHERE n.nspname = $1 AND con.contype IN ('p','u','f','c')`,
		[schema],
	);
	for (const constraint of constraints) {
		const notValid = constraint.validated ? "" : "| NOT VALID";
		let key: string;
		if (constraint.contype === "c") {
			key = `c|${constraint.definition}${notValid}`;
		} else if (constraint.contype === "f") {
			// La acción ON DELETE/ON UPDATE (a, r, c, n, d) cambia qué pasa con
			// las filas hijas: CASCADE no equivale a NO ACTION.
			key = `f|${constraint.columns}->${constraint.ref_table}.${constraint.ref_columns}|ON DELETE ${constraint.on_delete} ON UPDATE ${constraint.on_update}${notValid}`;
		} else {
			key = `${constraint.contype}|${constraint.columns}${notValid}`;
		}
		shape.get(constraint.table_name)?.constraints.add(key);
	}
	return shape;
}

const MAX_DETAILS = 10;

/** Diferencias donde falta algo del esquema esperado (lo extra no molesta). */
export function compareSchemas(
	expected: SchemaShape,
	actual: SchemaShape,
): string[] {
	const missing: string[] = [];
	for (const [table, expectedTable] of expected) {
		const actualTable = actual.get(table);
		if (!actualTable) {
			missing.push(`tabla ${table}`);
			continue;
		}
		for (const [column, definition] of expectedTable.columns) {
			const found = actualTable.columns.get(column);
			if (!found) {
				missing.push(`columna ${table}.${column}`);
			} else if (
				found.udt !== definition.udt ||
				found.nullable !== definition.nullable
			) {
				missing.push(
					`columna ${table}.${column} (${definition.udt}${definition.nullable ? "" : " NOT NULL"} esperado, ${found.udt}${found.nullable ? "" : " NOT NULL"} encontrado)`,
				);
			}
			if (!found) continue;
			if (found.kind !== definition.kind) {
				missing.push(
					`columna ${table}.${column} (${definition.kind || "ninguna"} esperada, ${found.kind || "ninguna"} encontrada)`,
				);
			}
			if (found.default === definition.default) continue;
			if (found.default === null) {
				missing.push(
					`valor por defecto de ${table}.${column} ausente (se esperaba ${definition.default})`,
				);
			} else {
				missing.push(
					`valor por defecto de ${table}.${column} incompatible (${definition.default ?? "ninguno"} esperado, ${found.default} encontrado)`,
				);
			}
		}
		for (const index of expectedTable.indexes) {
			if (!actualTable.indexes.has(index)) {
				missing.push(`índice ${table} (${index})`);
			}
		}
		for (const constraint of expectedTable.constraints) {
			if (!actualTable.constraints.has(constraint)) {
				missing.push(`restricción ${table} (${constraint})`);
			}
		}
	}
	return missing;
}

/** Materializa el esquema esperado en un esquema temporal propio y lo devuelve. */
async function expectedSchema(tx: MigrationExecutor): Promise<SchemaShape> {
	const schema = expectedSchemaName();
	// Sin IF NOT EXISTS: si el nombre ya existiera, falla en vez de borrarlo.
	await tx.exec(`CREATE SCHEMA "${schema}"`);
	await tx.exec(`SET LOCAL search_path TO "${schema}"`);
	for (const statement of SCHEMA_STATEMENTS) {
		await tx.exec(statement);
	}
	// Se introspecciona con el search_path normal para que el deparseo de
	// expresiones y predicados sea comparable con el del esquema real.
	await tx.exec(`SET LOCAL search_path TO public`);
	const shape = await readSchema(tx, schema);
	// Solo se elimina el esquema creado por esta ejecución. Si algo falla antes,
	// la transacción completa se deshace, incluido el esquema temporal.
	await tx.exec(`DROP SCHEMA "${schema}" CASCADE`);
	return shape;
}

async function writeBaseline(
	executor: MigrationExecutor,
	maxWhen: number,
): Promise<void> {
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
}

/**
 * Deja la base lista para `migrate()` (drizzle-orm) de forma atómica: o queda
 * el esquema completo con su línea base, o no queda nada. Devuelve qué hizo.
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

	return executor.transaction(async (tx) => {
		const tables = await countRows(
			tx,
			`SELECT count(*)::int AS n FROM information_schema.tables
			 WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`,
		);
		if (tables === 0) {
			for (const statement of SCHEMA_STATEMENTS) {
				await tx.exec(statement);
			}
			await writeBaseline(tx, maxWhen);
			return "baselined-empty";
		}

		const expected = await expectedSchema(tx);
		const actual = await readSchema(tx, "public");
		const missing = compareSchemas(expected, actual);
		if (missing.length) {
			const shown = missing.slice(0, MAX_DETAILS).join("; ");
			const rest =
				missing.length > MAX_DETAILS
					? `; y ${missing.length - MAX_DETAILS} más`
					: "";
			throw new Error(
				`El esquema existente no coincide con el actual y no se registra una línea base: faltan ${shown}${rest}. ` +
					"Crea la base desde cero o aplica las migraciones pendientes con una instalación conocida.",
			);
		}
		await writeBaseline(tx, maxWhen);
		return "baselined-existing";
	});
}
