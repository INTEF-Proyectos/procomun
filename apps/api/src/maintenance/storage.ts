/**
 * Retirada de ficheros de un recurso purgado (#664).
 *
 * La base de datos ya no referencia el recurso cuando se ejecuta esto: el
 * diario de purga guarda qué ficheros retirar. Antes de borrar se comprueba que
 * ninguna otra fila siga usando el mismo fichero: las miniaturas se guardan por
 * hash de contenido y pueden estar compartidas por varios recursos,
 * colecciones o comunidades.
 *
 * Todo es idempotente: un fichero que ya no está no es un error. Si algo falla,
 * el diario queda pendiente y la pasada siguiente lo reintenta.
 */
import { rm, unlink } from "node:fs/promises";
import path from "node:path";
import type { DrizzleDB } from "@procomun/db/repository";
import * as repo from "@procomun/db/repository";
import type { MaintenanceResourcePurgeStorage } from "@procomun/db/schema";
import {
	THUMBNAIL_FILE_RE,
	thumbnailPath,
} from "../services/legacy-preview-image.ts";

export type MaintenanceStorage = {
	purge(refs: MaintenanceResourcePurgeStorage): Promise<void>;
};

type FileOps = {
	unlink: (file: string) => Promise<void>;
	removeDir: (dir: string) => Promise<void>;
};

function isMissing(error: unknown): boolean {
	return (error as NodeJS.ErrnoException)?.code === "ENOENT";
}

/** Nombre de fichero de una referencia de miniatura (nombre suelto o URL). */
export function thumbnailFileFromReference(reference: string): string | null {
	const clean = reference.trim().split(/[?#]/, 1)[0] ?? "";
	const file = clean.split("/").at(-1) ?? "";
	return THUMBNAIL_FILE_RE.test(file) ? file : null;
}

export function createMaintenanceStorage(options: {
	db: DrizzleDB;
	storageDir: string;
	ops?: Partial<FileOps>;
}): MaintenanceStorage {
	const ops: FileOps = {
		unlink: options.ops?.unlink ?? ((file) => unlink(file)),
		removeDir:
			options.ops?.removeDir ??
			((dir) => rm(dir, { recursive: true, force: true })),
	};

	return {
		async purge(refs) {
			const errors: unknown[] = [];
			const uploads = refs?.uploads ?? [];
			const extractions = refs?.extractions ?? [];
			const thumbnails = (refs?.thumbnails ?? [])
				.map(thumbnailFileFromReference)
				.filter((file): file is string => file !== null);

			for (const uploadId of uploads) {
				try {
					await ops.unlink(path.join(options.storageDir, uploadId));
				} catch (error) {
					if (!isMissing(error)) errors.push(error);
				}
			}

			if (extractions.length > 0) {
				const referenced = await repo.listReferencedExtractionPaths(
					options.db,
					extractions,
				);
				for (const extraction of extractions) {
					if (referenced.has(extraction)) continue;
					try {
						await ops.removeDir(extraction);
					} catch (error) {
						if (!isMissing(error)) errors.push(error);
					}
				}
			}

			if (thumbnails.length > 0) {
				const referenced = await repo.listReferencedThumbnailFiles(
					options.db,
					thumbnails,
				);
				for (const file of thumbnails) {
					if (referenced.has(file)) continue;
					try {
						await ops.unlink(thumbnailPath(options.storageDir, file));
					} catch (error) {
						if (!isMissing(error)) errors.push(error);
					}
				}
			}

			if (errors.length > 0) {
				throw new AggregateError(
					errors,
					`No se pudieron retirar ${errors.length} ficheros del recurso purgado`,
				);
			}
		},
	};
}
