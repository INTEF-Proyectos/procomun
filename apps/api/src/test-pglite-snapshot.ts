/**
 * Instantánea del esquema de PGlite para los tests (#694, ADR-0054).
 *
 * Un PGlite en memoria ejecuta `initdb` y todo `createTables` al arrancar: de
 * 1,3 a 7 s por proceso. `make test` lo paga una vez, pero las pruebas de
 * mutación lanzan un `bun test` por mutante (Stryker) o por fichero y mutante
 * (Fallow). La instantánea se crea una vez por máquina y cada proceso la carga
 * en unos 0,3 s.
 *
 * Se guarda en un directorio privado del usuario dentro del temporal del
 * sistema. La clave es el SQL que ejecuta `createTables` más la versión de PGlite:
 * cualquier cambio del esquema o de las semillas crea una instantánea nueva.
 */
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, renameSync, rmSync, statSync } from "node:fs";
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

/**
 * Directorio de las instantáneas, solo accesible por el usuario: en un /tmp
 * compartido, otro usuario podría dejar una instantánea manipulada (#699).
 */
function privateSnapshotDir(): string {
	const uid = process.getuid?.();
	const dir = path.join(tmpdir(), `procomun-pglite-${uid ?? "user"}`);
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	if (uid !== undefined && statSync(dir).uid !== uid) {
		throw new Error(`${dir} no pertenece al usuario actual.`);
	}
	return dir;
}

/** El gzip lleva un CRC32 al final: un fichero cortado o dañado no descomprime. */
async function isIntact(file: string): Promise<boolean> {
	try {
		Bun.gunzipSync(await Bun.file(file).bytes());
		return true;
	} catch {
		return false;
	}
}

/** Devuelve la ruta de la instantánea; la crea si falta o está dañada. */
export async function ensureSchemaSnapshot(
	dir = privateSnapshotDir(),
): Promise<string> {
	const key = schemaKey(await recordSchemaSql(), await pgliteVersion());
	const file = path.join(dir, `procomun-pglite-${key}.tar.gz`);
	if ((await Bun.file(file).exists()) && (await isIntact(file))) return file;

	// Cada proceso escribe su copia y la renombra: los procesos en paralelo
	// nunca leen un fichero a medias, y dos que la creen a la vez no se pisan.
	const partial = `${file}.${process.pid}.${randomUUID()}.tmp`;
	const pglite = new PGlite("memory://");
	try {
		await createTables(pglite);
		await Bun.write(partial, await pglite.dumpDataDir("gzip"));
		renameSync(partial, file);
	} finally {
		await pglite.close();
		rmSync(partial, { force: true });
	}
	return file;
}
