import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import type { DrizzleDB } from "@procomun/db/repository";
import * as schema from "@procomun/db/schema";
import { createTables } from "@procomun/db/setup";
import { drizzle } from "drizzle-orm/pglite";
import {
	createMaintenanceStorage,
	thumbnailFileFromReference,
} from "./storage.ts";

/*
 * Retirada de ficheros de un recurso purgado (#664) contra PGlite y un
 * directorio temporal propio. Nunca toca datos reales.
 */

const THUMBNAIL = `${"a".repeat(64)}.png`;
const OTHER_THUMBNAIL = `${"b".repeat(64)}.jpg`;

describe("almacenamiento del mantenimiento (#664)", () => {
	let client: PGlite;
	let db: DrizzleDB;
	let storageDir: string;

	beforeEach(async () => {
		client = new PGlite();
		await createTables(client);
		db = drizzle(client, { schema }) as unknown as DrizzleDB;
		storageDir = await mkdtemp(path.join(tmpdir(), "procomun-maint-"));
		await mkdir(path.join(storageDir, "thumbnails"), { recursive: true });
	});

	afterEach(async () => {
		await client.close();
		await rm(storageDir, { recursive: true, force: true });
	});

	async function makeResource(thumbnailUrl: string | null) {
		const id = crypto.randomUUID();
		await db.insert(schema.resources).values({
			id,
			slug: id,
			title: `Recurso ${id}`,
			description: "descripción",
			license: "cc-by",
			resourceType: "documento",
			thumbnailUrl,
		});
		return id;
	}

	test("borra la subida y la extracción cuando nadie más las usa", async () => {
		const uploadId = crypto.randomUUID();
		const uploadFile = path.join(storageDir, uploadId);
		const extraction = path.join(storageDir, "extraccion");
		await writeFile(uploadFile, "contenido");
		await mkdir(extraction, { recursive: true });
		await writeFile(path.join(extraction, "index.html"), "<html></html>");

		const storage = createMaintenanceStorage({ db, storageDir });
		await storage.purge({
			uploads: [uploadId],
			extractions: [extraction],
			thumbnails: [],
		});

		await expect(readFile(uploadFile)).rejects.toThrow();
		await expect(
			readFile(path.join(extraction, "index.html")),
		).rejects.toThrow();
	});

	test("no borra una miniatura compartida hasta que el último recurso desaparece", async () => {
		const url = `/api/v1/thumbnails/${THUMBNAIL}`;
		await makeResource(url);
		await makeResource(url);
		const file = path.join(storageDir, "thumbnails", THUMBNAIL);
		await writeFile(file, "imagen");

		const storage = createMaintenanceStorage({ db, storageDir });
		await storage.purge({ uploads: [], extractions: [], thumbnails: [url] });
		expect((await readFile(file)).length).toBeGreaterThan(0);

		// Ya no queda ninguna referencia: ahora sí se borra.
		await db.delete(schema.resources);
		await storage.purge({ uploads: [], extractions: [], thumbnails: [url] });
		await expect(readFile(file)).rejects.toThrow();
	});

	test("no borra una extracción que otro proyecto elpx referencia", async () => {
		const extraction = path.join(storageDir, "compartida");
		await mkdir(extraction, { recursive: true });
		await writeFile(path.join(extraction, "index.html"), "<html></html>");
		for (const label of ["uno", "dos"]) {
			const resourceId = await makeResource(null);
			await db.insert(schema.elpxProjects).values({
				id: crypto.randomUUID(),
				resourceId,
				hash: `${label}-${crypto.randomUUID()}`
					.replaceAll("-", "")
					.slice(0, 64),
				extractPath: extraction,
				originalFilename: "recurso.elpx",
			});
		}
		const storage = createMaintenanceStorage({ db, storageDir });
		await storage.purge({
			uploads: [],
			extractions: [extraction],
			thumbnails: [],
		});
		expect(
			(await readFile(path.join(extraction, "index.html"))).length,
		).toBeGreaterThan(0);
	});

	test("un fallo parcial no impide reintentar la purga", async () => {
		const uploadId = crypto.randomUUID();
		const uploadFile = path.join(storageDir, uploadId);
		await writeFile(uploadFile, "contenido");
		let failOnce = true;
		const storage = createMaintenanceStorage({
			db,
			storageDir,
			ops: {
				unlink: async (file) => {
					if (failOnce) {
						failOnce = false;
						throw new Error("disco ocupado");
					}
					await rm(file, { force: true });
				},
			},
		});

		await expect(
			storage.purge({ uploads: [uploadId], extractions: [], thumbnails: [] }),
		).rejects.toBeInstanceOf(AggregateError);
		expect((await readFile(uploadFile)).length).toBeGreaterThan(0);

		// El diario reintenta la misma purga: borrar lo que ya no está no falla.
		await storage.purge({
			uploads: [uploadId],
			extractions: [],
			thumbnails: [],
		});
		await expect(readFile(uploadFile)).rejects.toThrow();
	});

	test("un fichero que ya no está no es un error", async () => {
		const storage = createMaintenanceStorage({ db, storageDir });
		await storage.purge({
			uploads: [crypto.randomUUID()],
			extractions: [path.join(storageDir, "no-existe")],
			thumbnails: [`/api/v1/thumbnails/${OTHER_THUMBNAIL}`],
		});
	});

	test("solo acepta nombres de miniatura del almacén", () => {
		expect(thumbnailFileFromReference(`/api/v1/thumbnails/${THUMBNAIL}`)).toBe(
			THUMBNAIL,
		);
		expect(thumbnailFileFromReference(THUMBNAIL)).toBe(THUMBNAIL);
		expect(thumbnailFileFromReference("../../etc/passwd")).toBeNull();
		expect(
			thumbnailFileFromReference("https://otro.sitio/imagen.png"),
		).toBeNull();
	});
});
