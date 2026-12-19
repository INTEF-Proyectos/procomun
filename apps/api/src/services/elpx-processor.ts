import { access, lstat, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ElpxMetadata } from "@procomun/db/elpx-metadata";
import { parseContentXml } from "@procomun/db/elpx-metadata";
import {
	DEFAULT_ELPX_EXTRACT_LIMITS,
	type ElpxExtractLimits,
	safeExtractElpx,
} from "./elpx-safe-extract.ts";

export type { ElpxMetadata };

export type ElpxProcessResult = {
	hash: string;
	extractPath: string;
	hasPreview: boolean;
	/** eXeLearning 4 guarda la miniatura del proyecto en la raíz (#409). */
	hasScreenshot: boolean;
	metadata: ElpxMetadata;
};

async function fileExists(filePath: string): Promise<boolean> {
	try {
		await access(filePath);
		return true;
	} catch {
		return false;
	}
}

/** Solo la miniatura de la raíz: `theme/screenshot.png` es la del tema. */
export async function hasRootScreenshot(extractPath: string): Promise<boolean> {
	try {
		return (await lstat(path.join(extractPath, "screenshot.png"))).isFile();
	} catch {
		return false;
	}
}

// Leemos los metadatos de la misma extracción validada que se va a servir.
// Así no duplicamos el vídeo en disco ni convertimos el ZIP entero a texto.
async function extractProject(
	filePath: string,
	dir: string,
	limits = DEFAULT_ELPX_EXTRACT_LIMITS,
): Promise<ElpxMetadata> {
	if (!(await fileExists(filePath))) throw new Error("El archivo no existe");
	await safeExtractElpx(filePath, dir, limits);
	const content = Bun.file(path.join(dir, "content.xml"));
	if (!(await content.exists())) {
		if (await fileExists(path.join(dir, "contentv3.xml"))) {
			throw new Error(
				"Este archivo fue creado con una versión antigua de eXeLearning. Ábralo con eXeLearning 3.x y guárdelo de nuevo.",
			);
		}
		throw new Error(
			"El archivo no es un .elpx válido (no contiene content.xml)",
		);
	}
	return parseContentXml(await content.text());
}

export async function parseElpxMetadata(
	filePath: string,
	limits: ElpxExtractLimits = DEFAULT_ELPX_EXTRACT_LIMITS,
): Promise<ElpxMetadata> {
	const tempDir = await mkdtemp(path.join(tmpdir(), "elpx-parse-"));
	try {
		return await extractProject(filePath, tempDir, limits);
	} finally {
		await removeElpxExtraction(tempDir);
	}
}

export function buildElpxPath(baseDir: string, hash: string): string {
	return path.join(baseDir, "elpx", hash);
}

export async function processElpxUpload(
	filePath: string,
	baseDir: string,
	opts?: { hash?: string },
): Promise<ElpxProcessResult> {
	const hash = opts?.hash ?? crypto.randomUUID();
	const extractPath = buildElpxPath(baseDir, hash);
	await mkdir(path.dirname(extractPath), { recursive: true });
	// El rollback solo puede borrar una carpeta creada por este intento.
	await mkdir(extractPath);
	let metadata: ElpxMetadata;
	try {
		metadata = await extractProject(filePath, extractPath);
	} catch (error) {
		await removeElpxExtraction(extractPath);
		throw error;
	}

	const hasPreview = await fileExists(path.join(extractPath, "index.html"));
	const hasScreenshot = await hasRootScreenshot(extractPath);

	return { hash, extractPath, hasPreview, hasScreenshot, metadata };
}

export async function removeElpxExtraction(extractPath: string): Promise<void> {
	await rm(extractPath, { recursive: true, force: true });
}
