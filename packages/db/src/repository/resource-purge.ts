/**
 * Purga física de recursos eliminados por el mantenimiento (#664).
 *
 * La decisión aceptada en #664 es borrar todos los datos asociados del recurso
 * (versiones, ficheros, valoraciones, favoritos, etiquetas, colecciones y
 * comunidades) y conservar solo un registro mínimo de auditoría con
 * identificador, motivo y fecha.
 *
 * El borrado en base de datos y el de ficheros no es atómico. Por eso la
 * transacción que borra los datos deja un diario (`maintenance_resource_purges`)
 * con las referencias de almacenamiento; la API retira los ficheros después y
 * marca la fila como completada. Si el proceso cae entre medias, la pasada
 * siguiente reanuda la purga: borrar un fichero que ya no está es idempotente.
 */
import {
	and,
	asc,
	eq,
	gt,
	inArray,
	isNotNull,
	isNull,
	lte,
	or,
	sql,
} from "drizzle-orm";
import {
	addDays,
	isAutoWithdrawnDraftExpired,
	isNeverPublishedDraftExpired,
	MAINTENANCE_POLICY,
} from "../maintenance-policy.ts";
import { collections } from "../schema/collections.ts";
import { communities } from "../schema/communities.ts";
import { elpxProjects } from "../schema/elpx.ts";
import {
	type MaintenanceResourcePurgeStorage,
	maintenanceResourcePurges,
	maintenanceRuns,
} from "../schema/maintenance.ts";
import { resources } from "../schema/resources.ts";
import { activityEvents } from "../schema/social.ts";
import { resourceTags } from "../schema/tags.ts";
import { uploadSessions } from "../schema/uploads.ts";
import { resourceVersions } from "../schema/versions.ts";
import type { DrizzleDB } from "./shared.ts";
import { recomputeUsageCount } from "./tags.ts";

/** La pasada perdió el bloqueo de ejecución: no puede seguir tocando datos. */
export class MaintenanceLeaseLostError extends Error {
	constructor(runId: string) {
		super(`La ejecución de mantenimiento ${runId} ya no es la dueña`);
		this.name = "MaintenanceLeaseLostError";
	}
}

/**
 * Comprueba bajo bloqueo que la pasada sigue siendo la dueña del bloqueo de
 * ejecución. La fila se bloquea hasta el final de la transacción: mientras se
 * borra, otra pasada no puede marcar esta como abandonada.
 */
export async function assertMaintenanceRunOwned(
	tx: DrizzleDB,
	runId: string,
): Promise<void> {
	const [lease] = await tx
		.select({ id: maintenanceRuns.id })
		.from(maintenanceRuns)
		.where(
			and(eq(maintenanceRuns.id, runId), eq(maintenanceRuns.status, "running")),
		)
		.for("update");
	if (!lease) throw new MaintenanceLeaseLostError(runId);
}

export type ResourcePurgeKind =
	"auto-withdrawn" | "never-published" | "account-removal";

export type DraftDeletionRow = {
	id: string;
	slug: string;
	title: string;
};

/**
 * Regla 2: borradores retirados automáticamente que cumplen 90 días desde la
 * retirada o desde el aviso, el que sea posterior. Sin aviso enviado no son
 * candidatos: no se elimina lo que el titular no sabe que va a perderse.
 */
export async function listAutoWithdrawnDraftsForDeletion(
	db: DrizzleDB,
	input: { now: Date; limit: number; offset?: number; graceDays?: number },
): Promise<DraftDeletionRow[]> {
	const cutoff = addDays(
		input.now,
		-(input.graceDays ?? MAINTENANCE_POLICY.withdrawnDraftGraceDays),
	);
	return db
		.select({ id: resources.id, slug: resources.slug, title: resources.title })
		.from(resources)
		.where(
			and(
				isNull(resources.deletedAt),
				eq(resources.editorialStatus, "draft"),
				isNotNull(resources.autoWithdrawnAt),
				isNotNull(resources.autoWithdrawalNotifiedAt),
				// Una republicación posterior sale de la eliminación.
				or(
					isNull(resources.publishedAt),
					lte(resources.publishedAt, resources.autoWithdrawnAt),
				),
				lte(
					sql`greatest(${resources.autoWithdrawnAt}, ${resources.autoWithdrawalNotifiedAt})`,
					cutoff,
				),
			),
		)
		.orderBy(asc(resources.autoWithdrawnAt), asc(resources.id))
		.limit(input.limit)
		.offset(input.offset ?? 0);
}

/** Regla 3: borradores que nunca se publicaron y cumplen 90 días desde su alta. */
export async function listNeverPublishedDraftsForDeletion(
	db: DrizzleDB,
	input: { now: Date; limit: number; offset?: number; graceDays?: number },
): Promise<DraftDeletionRow[]> {
	const cutoff = addDays(
		input.now,
		-(input.graceDays ?? MAINTENANCE_POLICY.neverPublishedDraftGraceDays),
	);
	return db
		.select({ id: resources.id, slug: resources.slug, title: resources.title })
		.from(resources)
		.where(
			and(
				isNull(resources.deletedAt),
				eq(resources.editorialStatus, "draft"),
				isNull(resources.publishedAt),
				isNull(resources.autoWithdrawnAt),
				lte(resources.createdAt, cutoff),
			),
		)
		.orderBy(asc(resources.createdAt), asc(resources.id))
		.limit(input.limit)
		.offset(input.offset ?? 0);
}

export type ResourcePurgeJournal = {
	id: string;
	resourceId: string;
	reason: ResourcePurgeKind;
	requestedAt: Date;
	storage: MaintenanceResourcePurgeStorage;
	attempts: number;
};

const EMPTY_STORAGE: MaintenanceResourcePurgeStorage = {
	uploads: [],
	extractions: [],
	thumbnails: [],
};

function normalizeStorage(
	value: Partial<MaintenanceResourcePurgeStorage> | null | undefined,
): MaintenanceResourcePurgeStorage {
	return {
		uploads: value?.uploads ?? [],
		extractions: value?.extractions ?? [],
		thumbnails: value?.thumbnails ?? [],
	};
}

/**
 * Borra físicamente un borrador vencido, con la elegibilidad recomprobada bajo
 * bloqueo de fila justo antes del borrado irreversible. Devuelve el diario que
 * la API debe completar tras retirar los ficheros, o null si ya no procede.
 *
 * `runId` es obligatorio en las ejecuciones reales: la transacción verifica
 * que la pasada sigue siendo dueña del bloqueo antes de borrar.
 */
export async function purgeExpiredDraft(
	db: DrizzleDB,
	input: {
		id: string;
		kind: ResourcePurgeKind;
		now: Date;
		graceDays?: number;
		runId?: string;
	},
): Promise<ResourcePurgeJournal | null> {
	return db.transaction(async (tx) => {
		if (input.runId) await assertMaintenanceRunOwned(tx, input.runId);
		const [resource] = await tx
			.select({
				id: resources.id,
				editorialStatus: resources.editorialStatus,
				deletedAt: resources.deletedAt,
				createdAt: resources.createdAt,
				publishedAt: resources.publishedAt,
				autoWithdrawnAt: resources.autoWithdrawnAt,
				autoWithdrawalNotifiedAt: resources.autoWithdrawalNotifiedAt,
				thumbnailUrl: resources.thumbnailUrl,
			})
			.from(resources)
			.where(eq(resources.id, input.id))
			.for("update");
		if (!resource || resource.deletedAt) return null;
		if (resource.editorialStatus !== "draft") return null;
		if (input.kind === "auto-withdrawn") {
			if (
				!resource.autoWithdrawnAt ||
				!isAutoWithdrawnDraftExpired({
					autoWithdrawnAt: resource.autoWithdrawnAt,
					notifiedAt: resource.autoWithdrawalNotifiedAt,
					publishedAt: resource.publishedAt,
					now: input.now,
					graceDays: input.graceDays,
				})
			) {
				return null;
			}
		} else if (
			!isNeverPublishedDraftExpired({
				createdAt: resource.createdAt,
				publishedAt: resource.publishedAt,
				autoWithdrawnAt: resource.autoWithdrawnAt,
				now: input.now,
				graceDays: input.graceDays,
			})
		) {
			return null;
		}

		return purgeResourceRows(tx, resource, input.kind, input.now);
	});
}

/**
 * Borra un recurso no publicado que pertenece a una cuenta dada de baja
 * (ADR-0051: «se borra siempre todo lo que no está publicado»). Revalida bajo
 * bloqueo que sigue siendo de esa cuenta y que no se publicó mientras tanto.
 */
export async function purgeUnpublishedResourceOfAccount(
	db: DrizzleDB,
	input: { id: string; userId: string; now: Date; runId?: string },
): Promise<ResourcePurgeJournal | null> {
	return db.transaction(async (tx) => {
		if (input.runId) await assertMaintenanceRunOwned(tx, input.runId);
		const [resource] = await tx
			.select({
				id: resources.id,
				createdBy: resources.createdBy,
				editorialStatus: resources.editorialStatus,
				deletedAt: resources.deletedAt,
				thumbnailUrl: resources.thumbnailUrl,
			})
			.from(resources)
			.where(eq(resources.id, input.id))
			.for("update");
		if (
			!resource ||
			resource.deletedAt ||
			resource.createdBy !== input.userId ||
			resource.editorialStatus === "published"
		) {
			return null;
		}
		return purgeResourceRows(tx, resource, "account-removal", input.now);
	});
}

/** Recursos no publicados de una cuenta (para purgarlos antes de suprimirlos). */
export async function listUnpublishedResourcesOfAccount(
	db: DrizzleDB,
	input: { userId: string; limit: number; offset?: number; afterId?: string },
): Promise<string[]> {
	const rows = await db
		.select({ id: resources.id })
		.from(resources)
		.where(
			and(
				eq(resources.createdBy, input.userId),
				isNull(resources.deletedAt),
				sql`${resources.editorialStatus} <> 'published'`,
				input.afterId ? gt(resources.id, input.afterId) : undefined,
			),
		)
		.orderBy(asc(resources.id))
		.limit(input.limit)
		.offset(input.offset ?? 0);
	return rows.map((row) => row.id);
}

/**
 * Borra las filas de un recurso y deja el diario de ficheros. Debe ejecutarse
 * dentro de la transacción que ya bloqueó el recurso y revalidó el motivo.
 */
async function purgeResourceRows(
	tx: DrizzleDB,
	resource: { id: string; thumbnailUrl: string | null },
	reason: ResourcePurgeKind,
	now: Date,
): Promise<ResourcePurgeJournal> {
	const uploads = await tx
		.select({ id: uploadSessions.id })
		.from(uploadSessions)
		.where(eq(uploadSessions.resourceId, resource.id));
	const projects = await tx
		.select({
			id: elpxProjects.id,
			extractPath: elpxProjects.extractPath,
			thumbnailFile: elpxProjects.thumbnailFile,
		})
		.from(elpxProjects)
		.where(eq(elpxProjects.resourceId, resource.id));
	const thumbnails = new Set<string>();
	if (resource.thumbnailUrl?.trim()) {
		thumbnails.add(resource.thumbnailUrl.trim());
	}
	for (const project of projects) {
		if (project.thumbnailFile?.trim()) {
			thumbnails.add(project.thumbnailFile.trim());
		}
	}
	const tagRows = await tx
		.select({ tagId: resourceTags.tagId })
		.from(resourceTags)
		.where(eq(resourceTags.resourceId, resource.id));

	// Orden de claves ajenas: las versiones apuntan a elpx_projects con
	// RESTRICT, así que salen antes que los proyectos.
	await tx
		.delete(resourceVersions)
		.where(eq(resourceVersions.resourceId, resource.id));
	for (const project of projects) {
		const [external] = await tx
			.select({ count: sql<number>`count(*)` })
			.from(resourceVersions)
			.where(eq(resourceVersions.elpxProjectId, project.id));
		if (Number(external?.count ?? 0) > 0) {
			throw new Error(
				`El proyecto elpx ${project.id} lo referencia otra versión ajena al recurso`,
			);
		}
	}
	await tx.delete(elpxProjects).where(eq(elpxProjects.resourceId, resource.id));
	await tx
		.delete(uploadSessions)
		.where(eq(uploadSessions.resourceId, resource.id));
	// Eventos de actividad: la FK los dejaría con SET NULL, pero son datos
	// asociados al recurso y la decisión es borrarlos.
	await tx
		.delete(activityEvents)
		.where(eq(activityEvents.resourceId, resource.id));

	const purgeId = crypto.randomUUID();
	const storage: MaintenanceResourcePurgeStorage = {
		uploads: uploads.map((row) => row.id),
		extractions: projects.map((row) => row.extractPath),
		thumbnails: [...thumbnails],
	};
	await tx.insert(maintenanceResourcePurges).values({
		id: purgeId,
		resourceId: resource.id,
		reason,
		requestedAt: now,
		storageRefs: storage,
	});

	// El resto de tablas hijas caen por CASCADE (valoraciones, favoritos,
	// etiquetas, colecciones, comunidades, visitas, descargas, denuncias…).
	await tx.delete(resources).where(eq(resources.id, resource.id));
	for (const tag of tagRows) {
		await recomputeUsageCount(tx, tag.tagId);
	}

	return {
		id: purgeId,
		resourceId: resource.id,
		reason,
		requestedAt: now,
		storage,
		attempts: 0,
	};
}

/** Purga pendiente de retirar sus ficheros (o de marcar como completada). */
export async function listPendingResourcePurges(
	db: DrizzleDB,
	limit: number,
): Promise<ResourcePurgeJournal[]> {
	const rows = await db
		.select()
		.from(maintenanceResourcePurges)
		.where(isNull(maintenanceResourcePurges.completedAt))
		.orderBy(asc(maintenanceResourcePurges.requestedAt))
		.limit(limit);
	return rows.map((row) => ({
		id: row.id,
		resourceId: row.resourceId,
		reason: row.reason as ResourcePurgeKind,
		requestedAt: row.requestedAt,
		storage: normalizeStorage(row.storageRefs),
		attempts: row.attempts,
	}));
}

/**
 * Cierra la purga: los ficheros ya no están y el diario se queda en el registro
 * mínimo (identificador, motivo y fecha).
 */
export async function completeResourcePurge(
	db: DrizzleDB,
	purgeId: string,
	now: Date,
): Promise<boolean> {
	const rows = await db
		.update(maintenanceResourcePurges)
		.set({
			filesPurgedAt: now,
			completedAt: now,
			storageRefs: EMPTY_STORAGE,
			lastError: null,
		})
		.where(
			and(
				eq(maintenanceResourcePurges.id, purgeId),
				isNull(maintenanceResourcePurges.completedAt),
			),
		)
		.returning({ id: maintenanceResourcePurges.id });
	return rows.length > 0;
}

/** Anota el fallo de la retirada de ficheros para reintentarla en otra pasada. */
export async function failResourcePurge(
	db: DrizzleDB,
	purgeId: string,
	message: string,
): Promise<void> {
	await db
		.update(maintenanceResourcePurges)
		.set({
			attempts: sql`${maintenanceResourcePurges.attempts} + 1`,
			lastError: message.slice(0, 500),
		})
		.where(
			and(
				eq(maintenanceResourcePurges.id, purgeId),
				isNull(maintenanceResourcePurges.completedAt),
			),
		);
}

/**
 * Nombres de fichero de miniatura que siguen referenciados por cualquier
 * recurso, proyecto elpx, colección o comunidad. Igual que `thumbnails:prune`:
 * una miniatura se guarda por hash de contenido y puede ser compartida, así
 * que no se borra un fichero mientras otra fila lo use.
 */
export async function listReferencedThumbnailFiles(
	db: DrizzleDB,
	files: string[],
): Promise<Set<string>> {
	if (files.length === 0) return new Set();
	const [projectRows, resourceRows, collectionRows, communityRows] =
		await Promise.all([
			db.select({ reference: elpxProjects.thumbnailFile }).from(elpxProjects),
			db.select({ reference: resources.thumbnailUrl }).from(resources),
			db.select({ reference: collections.coverImageUrl }).from(collections),
			db.select({ reference: communities.coverImageUrl }).from(communities),
		]);
	const wanted = new Set(files);
	const referenced = new Set<string>();
	for (const row of [
		...projectRows,
		...resourceRows,
		...collectionRows,
		...communityRows,
	]) {
		const reference = row.reference?.trim();
		if (!reference) continue;
		// Una referencia puede ser el nombre o una URL que acaba en él.
		const file = reference.split(/[?#]/, 1)[0]?.split("/").at(-1) ?? "";
		if (wanted.has(file)) referenced.add(file);
	}
	return referenced;
}

/** Rutas de extracción todavía usadas por algún proyecto elpx. */
export async function listReferencedExtractionPaths(
	db: DrizzleDB,
	paths: string[],
): Promise<Set<string>> {
	if (paths.length === 0) return new Set();
	const rows = await db
		.select({ extractPath: elpxProjects.extractPath })
		.from(elpxProjects)
		.where(inArray(elpxProjects.extractPath, paths));
	return new Set(rows.map((row) => row.extractPath));
}
