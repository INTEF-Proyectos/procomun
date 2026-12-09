/**
 * Instantánea del esquema de PGlite para los tests (#694, ADR-0054).
 *
 * Un PGlite en memoria ejecuta `initdb` y todo `createTables` al arrancar: de
 * 1,3 a 7 s por proceso. `make test` lo paga una vez, pero las pruebas de
 * mutación lanzan un `bun test` por mutante (Stryker) o por fichero y mutante
 * (Fallow). La instantánea se crea una vez por máquina y cada proceso la carga
 * en unos 0,3 s.
 *
 * La clave es el SQL que ejecuta `createTables` más la versión de PGlite:
 * cualquier cambio del esquema o de las semillas crea una instantánea nueva.
 */
import { createHash } from "node:crypto";
import { renameSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { createTables } from "@procomun/db/setup";

export function schemaKey(statements: readonly string[], version: string) {
	const hash = createHash("sha256").update(version);
	for (const sql of statements) hash.update("\0").update(sql);
	return hash.digest("hex").slice(0, 16);
}

/** El SQL que ejecutaría `createTables`, sin base de datos. */
export async function recordSchemaSql(): Promise<string[]> {
	const statements: string[] = [];
	await createTables({
		exec: async (sql) => {
			statements.push(sql);
		},
	});
	return statements;
}

async function pgliteVersion(): Promise<string> {
	const manifest = Bun.resolveSync(
		"@electric-sql/pglite/package.json",
		import.meta.dir,
	);
	return ((await Bun.file(manifest).json()) as { version: string }).version;
}

/** Devuelve la ruta de la instantánea; la crea si aún no existe. */
export async function ensureSchemaSnapshot(dir = tmpdir()): Promise<string> {
	const key = schemaKey(await recordSchemaSql(), await pgliteVersion());
	const file = path.join(dir, `procomun-pglite-${key}.tar.gz`);
	if (await Bun.file(file).exists()) return file;

	const pglite = new PGlite("memory://");
	await createTables(pglite);
	// Cada proceso escribe su copia y la renombra: los procesos en paralelo
	// nunca leen un fichero a medias.
	const partial = `${file}.${process.pid}.tmp`;
	await Bun.write(partial, await pglite.dumpDataDir("gzip"));
	await pglite.close();
	renameSync(partial, file);
	return file;
}
