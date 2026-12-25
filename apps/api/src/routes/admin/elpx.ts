import { mkdir, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
	isGeneratedElpx,
	withGeneratedOrigin,
} from "@procomun/db/elpx-metadata";
import * as repo from "@procomun/db/repository";
import {
	DEFAULT_LICENSE,
	resourceEditLockError,
} from "@procomun/db/validation";
import { Hono } from "hono";
import { type AuthEnv, requireRole } from "../../auth/middleware.ts";
import { canManageResource, getCurrentUser } from "../../auth/roles.ts";
import { getDb } from "../../db.ts";
import { elpxPreviewUrlForStatus } from "../../elpx/preview-token.ts";
import { onPublicContentChanged } from "../../resources/validation-seal.ts";
import {
	DEFAULT_ELPX_THEME,
	generateElpxFromFiles,
	listElpxThemes,
} from "../../services/elpx-generator.ts";
import {
	parseElpxMetadata,
	processElpxUpload,
} from "../../services/elpx-processor.ts";
import {
	retireUploadArtifacts,
	retireWorkingCopyProject,
} from "../../services/elpx-retire.ts";
import {
	buildUploadPublicUrl,
	computeFileSha256,
	getUploadConfig,
	resolveStoredFilePath,
} from "../../uploads/config.ts";

function isElpxFile(name: string): boolean {
	const ext = path.extname(path.basename(name)).toLowerCase();
	return ext === ".elpx" || ext === ".elp";
}

export const elpxAdminRoutes = new Hono<AuthEnv>();

// Estilos de eXeLearning que se pueden aplicar al paquete generado (#653).
elpxAdminRoutes.get("/themes", requireRole("author"), async (c) =>
	c.json(await listElpxThemes()),
);

elpxAdminRoutes.post("/analyze", requireRole("author"), async (c) => {
	const body = await c.req.parseBody();
	const file = body.file;

	if (!file || !(file instanceof File)) {
		return c.json({ error: "Se requiere un archivo .elpx" }, 400);
	}
	if (!isElpxFile(file.name)) {
		return c.json({ error: "El archivo debe ser .elpx" }, 400);
	}

	const safeFilename = path.basename(file.name);
	const tempPath = path.join(
		tmpdir(),
		`procomun-elpx-${crypto.randomUUID()}.elpx`,
	);
	try {
		const buffer = await file.arrayBuffer();
		await writeFile(tempPath, Buffer.from(buffer));
		const metadata = await parseElpxMetadata(tempPath);
		return c.json({ ok: true, metadata, filename: safeFilename });
	} catch (err: unknown) {
		const message =
			err instanceof Error ? err.message : "Error al analizar el archivo";
		return c.json({ error: message }, 400);
	} finally {
		await unlink(tempPath).catch(() => {});
	}
});

// Por qué no se admite un paquete, o null. Se lee entero, como en /analyze,
// antes de retirar el anterior.
async function packageError(buffer: Buffer): Promise<string | null> {
	const tempPath = path.join(
		tmpdir(),
		`procomun-elpx-${crypto.randomUUID()}.elpx`,
	);
	try {
		await writeFile(tempPath, buffer);
		await parseElpxMetadata(tempPath);
		return null;
	} catch (err) {
		return (err as Error).message;
	} finally {
		await unlink(tempPath).catch(() => {});
	}
}

elpxAdminRoutes.post(
	"/upload/:resourceId",
	requireRole("author"),
	async (c) => {
		const user = getCurrentUser(c);
		const resourceId = c.req.param("resourceId");
		if (!resourceId) return c.json({ error: "Falta resourceId" }, 400);

		const resource = await repo.getResourceById(getDb().db, resourceId);
		if (!resource) return c.json({ error: "Recurso no encontrado" }, 404);
		if (!canManageResource(user, resource)) {
			return c.json({ error: "Permisos insuficientes" }, 403);
		}
		// #496: the creator cannot edit while the resource is in review.
		const locked = resourceEditLockError(user, resource);
		if (locked) return c.json({ error: locked }, 403);

		const body = await c.req.parseBody();
		const file = body.file;
		if (!file || !(file instanceof File)) {
			return c.json({ error: "Se requiere un archivo .elpx" }, 400);
		}
		if (!isElpxFile(file.name)) {
			return c.json({ error: "El archivo debe ser .elpx" }, 400);
		}

		// #420: un .elpx nuevo del autor quita el sello «Validado». Antes del
		// primer cambio: si el proceso falla a medias, no queda con sello.
		await onPublicContentChanged(getDb().db, resourceId, user);

		const buffer = Buffer.from(await file.arrayBuffer());
		const error = await packageError(buffer);
		if (error) return c.json({ error }, 400);

		const config = getUploadConfig();
		const existingMediaRows = await repo.listMediaItemsForResource(
			getDb().db,
			resourceId,
		);
		const prevElpxItems = existingMediaRows.filter((m) => {
			const ext = path.extname(m.filename ?? "").toLowerCase();
			return ext === ".elpx" || ext === ".elp";
		});
		await Promise.all(
			prevElpxItems.map(async (m) => {
				if (m.uploadId) {
					await retireUploadArtifacts(getDb().db, m.uploadId, config);
				}
				await repo.deleteMediaItem(getDb().db, m.id).catch(() => {});
			}),
		);

		const uploadId = crypto.randomUUID();
		const storagePath = path.join(config.storageDir, uploadId);
		const reserved = await repo.createUploadSessionWithinQuota(
			getDb().db,
			{
				id: uploadId,
				resourceId,
				ownerId: user.id,
				originalFilename: file.name,
				mimeType: "application/zip",
				storageKey: `resource/${resourceId}/${uploadId}/${file.name}`,
				declaredSize: file.size,
				expiresAt: null,
			},
			config.maxTotalBytesPerUser,
		);
		if (!reserved) {
			return c.json({ error: "Cuota de almacenamiento superada" }, 413);
		}
		await mkdir(path.dirname(storagePath), { recursive: true });
		await writeFile(storagePath, buffer);
		const checksum = await computeFileSha256(storagePath);

		const media = await repo.createMediaItem(getDb().db, {
			resourceId,
			type: "file",
			mimeType: "application/zip",
			url: buildUploadPublicUrl(uploadId),
			fileSize: file.size,
			filename: file.name,
			isPrimary: true,
		});
		await repo.completeUploadSession(getDb().db, uploadId, {
			receivedBytes: file.size,
			publicUrl: buildUploadPublicUrl(uploadId),
			mediaItemId: media.id,
			finalChecksum: checksum,
		});

		const existingElpx = await repo.getElpxProjectByResourceId(
			getDb().db,
			resourceId,
		);
		if (existingElpx) {
			await retireWorkingCopyProject(getDb().db, existingElpx);
		}

		const result = await processElpxUpload(storagePath, config.storageDir);
		const { id: elpxProjectId } = await repo.createElpxProject(getDb().db, {
			resourceId,
			hash: result.hash,
			extractPath: result.extractPath,
			originalFilename: file.name,
			uploadSessionId: uploadId,
			version: 3,
			hasPreview: result.hasPreview,
			hasScreenshot: result.hasScreenshot,
			elpxMetadata: result.metadata,
		});
		const version = await repo.publishResourceVersion(getDb().db, {
			resourceId,
			elpxProjectId,
			createdBy: user.id,
		});
		return c.json({
			ok: true,
			uploadId,
			mediaItemId: media.id,
			elpxHash: result.hash,
			hasPreview: result.hasPreview,
			previewUrl: result.hasPreview
				? elpxPreviewUrlForStatus(result.hash, resource.editorialStatus)
				: null,
			versionNumber: version.versionNumber,
		});
	},
);

elpxAdminRoutes.post("/save/:resourceId", requireRole("author"), async (c) => {
	const user = getCurrentUser(c);
	const resourceId = c.req.param("resourceId");
	if (!resourceId) return c.json({ error: "Falta resourceId" }, 400);

	const resource = await repo.getResourceById(getDb().db, resourceId);
	if (!resource) return c.json({ error: "Recurso no encontrado" }, 404);
	if (!canManageResource(user, resource)) {
		return c.json({ error: "Permisos insuficientes" }, 403);
	}
	// #496: the creator cannot edit while the resource is in review.
	const locked = resourceEditLockError(user, resource);
	if (locked) return c.json({ error: locked }, 403);

	const body = await c.req.parseBody();
	const file = body.file;
	if (!file || !(file instanceof File)) {
		return c.json({ error: "Se requiere un archivo .elpx" }, 400);
	}

	// #420: guardar desde el editor como autor quita el sello «Validado».
	// Antes del primer cambio: si el proceso falla a medias, no queda con sello.
	await onPublicContentChanged(getDb().db, resourceId, user);

	const buffer = Buffer.from(await file.arrayBuffer());
	const error = await packageError(buffer);
	if (error) return c.json({ error }, 400);

	const config = getUploadConfig();
	const filename = file.name || "project.elpx";
	const existingElpx = await repo.getElpxProjectByResourceId(
		getDb().db,
		resourceId,
	);
	if (existingElpx) {
		await retireWorkingCopyProject(getDb().db, existingElpx);
	}

	const uploadId = crypto.randomUUID();
	const storagePath = path.join(config.storageDir, uploadId);
	const reserved = await repo.createUploadSessionWithinQuota(
		getDb().db,
		{
			id: uploadId,
			resourceId,
			ownerId: user.id,
			originalFilename: filename,
			mimeType: "application/zip",
			storageKey: `resource/${resourceId}/${uploadId}/${filename}`,
			declaredSize: buffer.byteLength,
			expiresAt: null,
		},
		config.maxTotalBytesPerUser,
	);
	if (!reserved) {
		return c.json({ error: "Cuota de almacenamiento superada" }, 413);
	}
	await writeFile(storagePath, buffer);
	const checksum = await computeFileSha256(storagePath);

	const media = await repo.createMediaItem(getDb().db, {
		resourceId,
		type: "file",
		mimeType: "application/zip",
		url: buildUploadPublicUrl(uploadId),
		fileSize: buffer.byteLength,
		filename,
		isPrimary: true,
	});
	await repo.completeUploadSession(getDb().db, uploadId, {
		receivedBytes: buffer.byteLength,
		publicUrl: buildUploadPublicUrl(uploadId),
		mediaItemId: media.id,
		finalChecksum: checksum,
	});

	const result = await processElpxUpload(storagePath, config.storageDir);
	const { id: elpxProjectId } = await repo.createElpxProject(getDb().db, {
		resourceId,
		hash: result.hash,
		extractPath: result.extractPath,
		originalFilename: filename,
		uploadSessionId: uploadId,
		version: 3,
		hasPreview: result.hasPreview,
		hasScreenshot: result.hasScreenshot,
		elpxMetadata: result.metadata,
	});
	const version = await repo.publishResourceVersion(getDb().db, {
		resourceId,
		elpxProjectId,
		createdBy: user.id,
	});
	return c.json({
		ok: true,
		hash: result.hash,
		hasPreview: result.hasPreview,
		previewUrl: result.hasPreview
			? elpxPreviewUrlForStatus(result.hash, resource.editorialStatus)
			: null,
		elpxFileUrl: `/api/admin/uploads/${uploadId}/content`,
		versionNumber: version.versionNumber,
	});
});

elpxAdminRoutes.post(
	"/generate/:resourceId",
	requireRole("author"),
	async (c) => {
		const user = getCurrentUser(c);
		const resourceId = c.req.param("resourceId");
		if (!resourceId) return c.json({ error: "Falta resourceId" }, 400);

		const resource = await repo.getResourceById(getDb().db, resourceId);
		if (!resource) return c.json({ error: "Recurso no encontrado" }, 404);
		if (!canManageResource(user, resource)) {
			return c.json({ error: "Permisos insuficientes" }, 403);
		}
		// #496: the creator cannot edit while the resource is in review.
		const locked = resourceEditLockError(user, resource);
		if (locked) return c.json({ error: locked }, 403);

		// Estilo: el pedido, o el del paquete actual, o «base» (#653). Solo se
		// aceptan nombres del listado del editor; sin editor, solo «base».
		const body = (await c.req.json().catch(() => ({}))) as {
			theme?: unknown;
		};
		const existingElpx = await repo.getElpxProjectByResourceId(
			getDb().db,
			resourceId,
		);
		const available = new Set([
			DEFAULT_ELPX_THEME,
			...(await listElpxThemes()).map((t) => t.name),
		]);
		const previousTheme = (existingElpx?.elpxMetadata as { theme?: string })
			?.theme;
		let theme = DEFAULT_ELPX_THEME;
		if (body.theme !== undefined) {
			if (typeof body.theme !== "string" || !available.has(body.theme)) {
				return c.json({ error: "Estilo no disponible" }, 400);
			}
			theme = body.theme;
		} else if (previousTheme && available.has(previousTheme)) {
			theme = previousTheme;
		}

		// Cambiar solo el estilo de un paquete generado no es una entrega nueva:
		// sustituye el paquete de la versión vigente en vez de crear otra versión
		// (adenda de ADR-0039). Una entrega subida o guardada desde el editor
		// nunca se sustituye: el origen lo marca el servidor al generar, no el
		// nombre del archivo, y uno desconocido crea versión (#654).
		const generatedFilename = "recurso-generado.elpx";
		const currentElpx = await repo.getCurrentElpxProjectByResourceId(
			getDb().db,
			resourceId,
		);
		const replaceElpxProjectId =
			body.theme !== undefined &&
			currentElpx &&
			isGeneratedElpx(currentElpx.elpxMetadata)
				? currentElpx.id
				: undefined;

		const config = getUploadConfig();
		const mediaRows = await repo.listMediaItemsForResource(
			getDb().db,
			resourceId,
		);
		const filesToBundle = mediaRows
			.filter((m) => {
				if (!m.uploadId) return false;
				const ext = path.extname(m.filename ?? "").toLowerCase();
				return ext !== ".elpx" && ext !== ".elp";
			})
			.map((m) => ({
				filename: m.filename ?? m.id,
				filePath: resolveStoredFilePath(config, m.uploadId as string),
			}));

		const tempOutput = path.join(
			tmpdir(),
			`procomun-generated-${crypto.randomUUID()}.elpx`,
		);
		try {
			await generateElpxFromFiles({
				title: resource.title,
				author: resource.author ?? "",
				// Sin idioma no se declara ninguno en el paquete (#473).
				language: resource.language ?? undefined,
				license: resource.license ?? DEFAULT_LICENSE,
				files: filesToBundle,
				outputPath: tempOutput,
				theme,
			});
		} catch (err: unknown) {
			const message =
				err instanceof Error
					? err.message
					: "Error al generar el paquete .elpx";
			return c.json({ error: message }, 500);
		}

		const uploadId = crypto.randomUUID();
		const storagePath = path.join(config.storageDir, uploadId);
		await mkdir(path.dirname(storagePath), { recursive: true });
		const buffer = Buffer.from(await Bun.file(tempOutput).arrayBuffer());
		await unlink(tempOutput).catch(() => {});
		// ponytail: la reserva exige sitio para el paquete nuevo y el anterior a
		// la vez, aunque al sustituir el anterior se libere después. Si alguien
		// llega al límite por esto, descontar aquí el paquete que se va a retirar.
		const reserved = await repo.createUploadSessionWithinQuota(
			getDb().db,
			{
				id: uploadId,
				resourceId,
				ownerId: user.id,
				originalFilename: generatedFilename,
				mimeType: "application/zip",
				storageKey: `resource/${resourceId}/${uploadId}/${generatedFilename}`,
				declaredSize: buffer.byteLength,
				expiresAt: null,
			},
			config.maxTotalBytesPerUser,
		);
		if (!reserved) {
			return c.json({ error: "Cuota de almacenamiento superada" }, 413);
		}
		// #420: retira el sello antes de modificar el contenido público.
		await onPublicContentChanged(getDb().db, resourceId, user);
		await writeFile(storagePath, buffer);
		const checksum = await computeFileSha256(storagePath);
		const media = await repo.createMediaItem(getDb().db, {
			resourceId,
			type: "file",
			mimeType: "application/zip",
			url: buildUploadPublicUrl(uploadId),
			fileSize: buffer.byteLength,
			filename: generatedFilename,
			isPrimary: true,
		});
		await repo.completeUploadSession(getDb().db, uploadId, {
			receivedBytes: buffer.byteLength,
			publicUrl: buildUploadPublicUrl(uploadId),
			mediaItemId: media.id,
			finalChecksum: checksum,
		});

		const result = await processElpxUpload(storagePath, config.storageDir, {
			hash: crypto.randomUUID(),
		});
		const { id: elpxProjectId } = await repo.createElpxProject(getDb().db, {
			resourceId,
			hash: result.hash,
			extractPath: result.extractPath,
			originalFilename: generatedFilename,
			uploadSessionId: uploadId,
			version: 3,
			hasPreview: result.hasPreview,
			hasScreenshot: result.hasScreenshot,
			elpxMetadata: withGeneratedOrigin(result.metadata),
		});
		let version: { versionNumber: number };
		try {
			version = await repo.publishResourceVersion(getDb().db, {
				resourceId,
				elpxProjectId,
				createdBy: user.id,
				replaceElpxProjectId,
			});
		} catch (err) {
			if (!(err instanceof repo.ResourceVersionConflictError)) throw err;
			// Otra entrega ha pasado a ser la versión vigente mientras se generaba
			// (#654). Se retira el paquete provisional y su reserva de cuota, y la
			// entrega conserva su versión y su archivo.
			await retireWorkingCopyProject(getDb().db, {
				id: elpxProjectId,
				extractPath: result.extractPath,
			});
			await retireUploadArtifacts(getDb().db, uploadId, config);
			await repo.deleteMediaItem(getDb().db, media.id).catch(() => {});
			return c.json(
				{
					error:
						"El paquete del recurso ha cambiado mientras se aplicaba el estilo. Vuelve a intentarlo.",
				},
				409,
			);
		}

		// El paquete anterior se retira cuando el nuevo ya está listo: si la cuota
		// no alcanza (413) o falla un paso, el recurso conserva su adjunto.
		if (existingElpx) {
			await retireWorkingCopyProject(getDb().db, existingElpx);
		}
		// El paquete sustituido ya no está en el historial. Puede no ser el
		// último proyecto creado si había una copia de trabajo sin versionar.
		if (
			replaceElpxProjectId &&
			currentElpx &&
			currentElpx.id !== existingElpx?.id
		) {
			await retireWorkingCopyProject(getDb().db, currentElpx);
		}
		await Promise.all(
			mediaRows
				.filter((m) => m.filename === generatedFilename)
				.map(async (m) => {
					if (m.uploadId) {
						await retireUploadArtifacts(getDb().db, m.uploadId, config);
					}
					await repo.deleteMediaItem(getDb().db, m.id).catch(() => {});
				}),
		);

		return c.json({
			ok: true,
			uploadId,
			mediaItemId: media.id,
			elpxHash: result.hash,
			hasPreview: result.hasPreview,
			previewUrl: result.hasPreview
				? elpxPreviewUrlForStatus(result.hash, resource.editorialStatus)
				: null,
			elpxFileUrl: `/api/admin/uploads/${uploadId}/content`,
			versionNumber: version.versionNumber,
		});
	},
);
