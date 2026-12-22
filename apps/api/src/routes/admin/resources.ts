import {
	allowedEditorialActions,
	canAccessReviewThread,
	transitionReasonRequirement,
	transitionRequiresReviewChecklist,
	validateOptionalReviewReason,
	validateReviewChecklist,
	validateReviewComment,
	validateReviewReason,
} from "@procomun/db/editorial";
import * as repo from "@procomun/db/repository";
import {
	DEFAULT_LICENSE,
	resourceEditLockError,
	validateCreateResource,
	validateEditorialTransition,
	validateResourceForStatus,
	validateResourceUpdateForStatus,
	validateStatus,
	validateUpdateResource,
} from "@procomun/db/validation";
import { isResourceValidated } from "@procomun/db/validation-seal";
import { Hono } from "hono";
import { logActivity } from "../../activity/log.ts";
import { type AuthEnv, requireRole } from "../../auth/middleware.ts";
import {
	canManageResource,
	canReviewResource,
	getCurrentUser,
	hasMinRole,
} from "../../auth/roles.ts";
import { ensureCurrentUser } from "../../auth/user-sync.ts";
import { getDb } from "../../db.ts";
import { elpxPreviewUrlForStatus } from "../../elpx/preview-token.ts";
import { updateSearchVector } from "../../fts/search.ts";
import { deleteManagedResource } from "../../resources/delete.ts";
import { onPublicContentChanged } from "../../resources/validation-seal.ts";
import { retireUploadArtifacts } from "../../services/elpx-retire.ts";
import { thumbnailUrlForStatus } from "../../thumbnails/access.ts";
import { contentDisposition, getUploadConfig } from "../../uploads/config.ts";
import { buildCrudRoutes } from "../crud-builder.ts";
import { readUploadContent, terminateUpload } from "../uploads.ts";
import {
	loadReviewableResource,
	parseJsonBodyOrNull,
	requireManageableResource,
	requireUploadSessionForManagedResource,
} from "./guards.ts";
import { registerResourceVersionRoutes } from "./versions.ts";

const db = () => getDb().db;

type CurrentUser = ReturnType<typeof getCurrentUser>;

type CrudDetail = { field: string; message: string };

type StatusChangeInput = {
	status: string;
	reason?: string;
	checklist?: unknown;
};

type StatusChangeOutcome =
	| { ok: true; id: string; status: string }
	| {
			ok: false;
			httpStatus: 400 | 403 | 404;
			error: string;
			details?: CrudDetail[];
	  };

/**
 * Cambia el estado editorial de un recurso aplicando exactamente las mismas
 * reglas que la ruta individual: permisos sobre el recurso, transición por rol,
 * campos obligatorios, motivo y lista de comprobación. La comparten el cambio
 * individual y las operaciones masivas (#718), que nunca se saltan validaciones.
 */
async function changeResourceStatus(
	user: CurrentUser,
	id: string,
	input: StatusChangeInput,
): Promise<StatusChangeOutcome> {
	const validation = validateStatus(input.status);
	if (!validation.valid) {
		return {
			ok: false,
			httpStatus: 400,
			error: "Validación fallida",
			details: validation.errors,
		};
	}

	const check = await loadReviewableResource(user, id);
	if ("error" in check) {
		return {
			ok: false,
			httpStatus: check.error.status,
			error: check.error.message,
		};
	}
	const existing = check.data;
	const userRole = user.role ?? "reader";

	// #496: además del rol, la relación con el recurso (solo el author creador
	// envía y reenvía a revisión).
	const transitionCheck = validateEditorialTransition(
		existing.editorialStatus,
		input.status,
		userRole,
		{ userId: user.id, createdBy: existing.createdBy },
	);
	if (!transitionCheck.valid) {
		return {
			ok: false,
			httpStatus: 403,
			error: "Transición no permitida",
			details: transitionCheck.errors,
		};
	}

	// Issue #408: revisión y publicación exigen los mismos campos que el alta
	// y, desde #448, al menos un área de conocimiento.
	const completeness = validateResourceForStatus(existing, input.status);
	if (!completeness.valid) {
		return {
			ok: false,
			httpStatus: 400,
			error: "Validación fallida",
			details: completeness.errors,
		};
	}

	// #496: pedir correcciones, rechazar, archivar y restaurar exigen motivo;
	// retirar, solo a quien no es el creador (2026-12-19). El opcional también se acota para que el CHECK de la 0045 no
	// acabe en un 500.
	const reasonRequirement = transitionReasonRequirement(
		existing.editorialStatus,
		input.status,
		existing.createdBy === user.id,
	);
	if (reasonRequirement !== "none") {
		const reason =
			reasonRequirement === "required"
				? validateReviewReason(input.reason)
				: validateOptionalReviewReason(input.reason);
		if (!reason.valid) {
			return {
				ok: false,
				httpStatus: 400,
				error: "Validación fallida",
				details: reason.errors,
			};
		}
	}

	// #496: aprobar exige la lista de comprobación (metadatos de #408,
	// licencia y accesibilidad).
	if (
		transitionRequiresReviewChecklist(existing.editorialStatus, input.status)
	) {
		const checklist = validateReviewChecklist(input.checklist);
		if (!checklist.valid) {
			return {
				ok: false,
				httpStatus: 400,
				error: "Validación fallida",
				details: checklist.errors,
			};
		}
	}

	try {
		// La transición, el historial y el sello se escriben en una
		// transacción; dentro se vuelven a validar las reglas con la fila
		// bloqueada.
		await repo.applyEditorialTransition(db(), {
			resourceId: id,
			toStatus: input.status,
			actor: { id: user.id, role: userRole },
			reason: input.reason,
			checklist: input.checklist,
		});
	} catch (error) {
		if (error instanceof repo.EditorialTransitionError) {
			return {
				ok: false,
				httpStatus: 400,
				error: "Validación fallida",
				details: error.result.errors,
			};
		}
		throw error;
	}

	const statusLabels: Record<string, string> = {
		draft: "borrador",
		review: "revisión",
		changes_requested: "correcciones solicitadas",
		rejected: "rechazado",
		published: "publicado",
		archived: "archivado",
	};
	const activityType =
		input.status === "published"
			? "resource_published"
			: input.status === "draft"
				? "resource_drafted"
				: "resource_status_changed";
	await logActivity({
		userId: user.id,
		type: activityType,
		resourceId: id,
		resourceTitle: existing.title,
		resourceSlug: existing.slug,
		description: `Cambiaste el estado de «${existing.title}» a ${statusLabels[input.status] ?? input.status}`,
		metadata: { oldStatus: existing.editorialStatus, newStatus: input.status },
	});

	return { ok: true, id, status: input.status };
}

type BulkIdsResult =
	{ valid: true; ids: string[] } | { valid: false; errors: CrudDetail[] };

/** Ids de un lote: entre 1 y 100, texto no vacío, sin repetidos (#718). */
function validateBulkIds(value: unknown): BulkIdsResult {
	if (!Array.isArray(value) || value.length === 0) {
		return {
			valid: false,
			errors: [{ field: "ids", message: "Selecciona al menos un recurso" }],
		};
	}
	if (value.length > 100) {
		return {
			valid: false,
			errors: [
				{
					field: "ids",
					message: "No se pueden operar más de 100 recursos a la vez",
				},
			],
		};
	}
	if (value.some((id) => typeof id !== "string" || id.trim().length === 0)) {
		return {
			valid: false,
			errors: [
				{
					field: "ids",
					message: "Los identificadores deben ser texto no vacío",
				},
			],
		};
	}
	return { valid: true, ids: [...new Set(value as string[])] };
}

/** Mismo rastro de actividad que el borrado individual (#718). */
const describeDeletion = (title: string) => `Eliminaste el recurso «${title}»`;

// --- Upload routes (montadas en /uploads por admin/index.ts) ---

const adminUploadRoutes = new Hono<AuthEnv>();

adminUploadRoutes.get("/config", async (c) => {
	// No exponer storageDir (ruta absoluta interna del servidor) al cliente.
	const { storageDir: _storageDir, ...clientConfig } = getUploadConfig();
	return c.json(clientConfig);
});

adminUploadRoutes.use("/:id/*", requireRole("author"));

adminUploadRoutes.delete("/:id", requireRole("author"), async (c) => {
	const user = getCurrentUser(c);
	const id = c.req.param("id");
	if (!id) return c.json({ error: "Falta id" }, 400);
	const check = await requireUploadSessionForManagedResource(c, id);
	if ("response" in check) return check.response;
	// #496: the creator cannot edit while the resource is in review.
	const locked = resourceEditLockError(user, check.data.resource);
	if (locked) return c.json({ error: locked }, 403);

	await terminateUpload(id, user);
	return c.json({ id, cancelled: true });
});

adminUploadRoutes.get("/:id/content", async (c) => {
	const id = c.req.param("id");
	if (!id) return c.json({ error: "Falta id" }, 400);
	const check = await requireUploadSessionForManagedResource(c, id);
	if ("response" in check) return check.response;

	const body = await readUploadContent(id);
	return c.body(body, 200, {
		"Content-Type": check.data.session.mimeType ?? "application/octet-stream",
		"Content-Disposition": contentDisposition(
			"inline",
			check.data.session.originalFilename,
		),
	});
});

// --- Resource CRUD (montadas en /resources por admin/index.ts) ---

/**
 * Revisión de #481: el backoffice ve recursos en cualquier estado y la preview
 * legacy de lo no publicado solo sale firmada. `listFilters` y `canManage` ya
 * dejan fuera lo que el usuario no puede ver. `thumbnailUrl` no es editable,
 * así que el enlace firmado nunca vuelve a la base de datos.
 */
function withThumbnailForStatus<
	T extends { thumbnailUrl: string | null; editorialStatus: string },
>(resource: T): T {
	return {
		...resource,
		thumbnailUrl: thumbnailUrlForStatus(
			resource.thumbnailUrl,
			resource.editorialStatus,
		),
	};
}

const resourceRoutes = buildCrudRoutes({
	baseRole: "author",
	list: async (db, opts) => {
		const result = await repo.listResources(
			db,
			opts as Parameters<typeof repo.listResources>[1],
		);
		return { ...result, data: result.data.map(withThumbnailForStatus) };
	},
	getById: async (db, id) => {
		const resource = await repo.getResourceById(db, id);
		return resource ? withThumbnailForStatus(resource) : null;
	},
	create: (db, data) =>
		repo.createResource(db, data as Parameters<typeof repo.createResource>[1]),
	update: async (db, id, data, user) => {
		await repo.updateResource(
			db,
			id,
			data as Parameters<typeof repo.updateResource>[2],
		);
		// #420: si edita el autor, el recurso pierde el sello «Validado».
		await onPublicContentChanged(db, id, user);
	},
	validateCreate: validateCreateResource,
	validateUpdate: validateUpdateResource,
	canManage: canManageResource,
	// #496: any curator opens a resource with requested corrections.
	canView: canReviewResource,
	// #496: the creator cannot edit while the resource is in review.
	forbiddenUpdate: (entity, _body, user) =>
		resourceEditLockError(
			user,
			entity as Parameters<typeof resourceEditLockError>[1],
		),
	listFilters: (user, params) => {
		const isAdmin = hasMinRole(user.role, "admin");
		const isCurator = !isAdmin && hasMinRole(user.role, "curator");
		return {
			status: params.status,
			// #806: any other value means no filter.
			validation:
				params.validation === "validated" ||
				params.validation === "not_validated"
					? params.validation
					: undefined,
			// #718: los mismos filtros del catálogo, en el listado del panel.
			resourceType: params.resourceType,
			language: params.language,
			license: params.license,
			authorEmail: params.authorEmail,
			createdFrom: params.createdFrom,
			createdTo: params.createdTo,
			createdBy: isAdmin || isCurator ? undefined : user.id,
			// #460: el curator no ve los borradores ajenos (misma regla que
			// canViewResource/canManageResource).
			hideOthersDraftsFor: isCurator ? user.id : undefined,
		};
	},
	prepareCreate: async (body, user) => {
		await ensureCurrentUser(user);
		// Whitelist explícito: el alta desde el backoffice NUNCA acepta
		// editorialStatus/featuredAt/assignedCuratorId/slug/… del cuerpo (mass
		// assignment). El recurso nace como borrador (createResource por defecto)
		// y solo cambia de estado vía PATCH /:id/status con validateTransition.
		return {
			...repo.pickEditableResourceFields(body),
			subjects: Array.isArray(body.subjects) ? body.subjects : undefined,
			levels: Array.isArray(body.levels) ? body.levels : undefined,
			keywordIds: body.keywordIds,
			educationalAreas: Array.isArray(body.educationalAreas)
				? body.educationalAreas
				: undefined,
			// #448: el repositorio comprueba que existan, estén activas y, las
			// familias, que el recurso sea de FP.
			knowledgeAreaIds: body.knowledgeAreaIds,
			professionalFamilyIds: body.professionalFamilyIds,
			createdBy: user.id,
		};
	},
	// #448: un recurso en revisión o publicado no se queda sin áreas.
	validateUpdateWith: (entity, body) =>
		validateResourceUpdateForStatus(
			entity as Parameters<typeof validateResourceUpdateForStatus>[0],
			body,
		),
	afterCreate: async (user, result, data) => {
		const r = result as { id: string; slug: string };
		await logActivity({
			userId: user.id,
			type: "resource_created",
			resourceId: r.id,
			resourceTitle: (data as { title?: string }).title ?? null,
			resourceSlug: r.slug,
			description: `Creaste el recurso «${(data as { title?: string }).title}»`,
		});
		// Update search vector for the new resource
		await updateSearchVector(db(), r.id);
	},
	afterUpdate: async (user, id, entity, _data) => {
		const r = entity as { title?: string; slug?: string };
		await logActivity({
			userId: user.id,
			type: "resource_updated",
			resourceId: id,
			resourceTitle: r.title ?? null,
			resourceSlug: r.slug ?? null,
			description: `Actualizaste el recurso «${r.title}»`,
		});
		// Re-generate search vector on metadata update
		await updateSearchVector(db(), id);
	},
	notFoundMessage: "Recurso no encontrado",
});

// DELETE /:id fuera de buildCrudRoutes (#768): como el borrado masivo, decide
// el permiso sobre la fila bloqueada y borra y registra la actividad en la
// misma transacción.
resourceRoutes.delete("/:id", async (c) => {
	const id = c.req.param("id");
	const outcome = await deleteManagedResource(
		db(),
		getCurrentUser(c),
		id,
		describeDeletion,
	);
	if (outcome === "not_found")
		return c.json({ error: "Recurso no encontrado" }, 404);
	if (outcome === "forbidden")
		return c.json({ error: "Permisos insuficientes" }, 403);
	return c.json({ id, deleted: true });
});

// --- Draft creation (bypasses required-field validation) ---

resourceRoutes.post("/draft", requireRole("author"), async (c) => {
	const user = getCurrentUser(c);
	await ensureCurrentUser(user);
	const result = await repo.createResource(db(), {
		title: "Nuevo recurso",
		description: " ",
		language: "es",
		license: DEFAULT_LICENSE,
		resourceType: "actividad-didactica",
		editorialStatus: "draft",
		createdBy: user.id,
		// Precarga editable: el editor exige autor al crear (issue #382).
		author: user.name,
	});
	return c.json(result, 201);
});

// --- Sub-resource routes (custom, appended to resourceRoutes) ---

resourceRoutes.get("/:id/media", async (c) => {
	const id = c.req.param("id");
	if (!id) return c.json({ error: "Falta id" }, 400);
	const check = await requireManageableResource(c, id);
	if ("response" in check) return check.response;
	const items = await repo.listMediaItemsForResource(db(), id);
	// Rewrite URLs to the admin endpoint so authenticated users can download
	// files regardless of the resource's editorial status.
	const adminItems = items.map((item) => ({
		...item,
		url: item.url.replace(/^\/api\/v1\/uploads\//, "/api/admin/uploads/"),
	}));
	return c.json(adminItems);
});

resourceRoutes.delete("/:id/media/:mediaItemId", async (c) => {
	const id = c.req.param("id");
	const mediaItemId = c.req.param("mediaItemId");
	if (!id) return c.json({ error: "Falta id" }, 400);
	if (!mediaItemId) return c.json({ error: "Falta mediaItemId" }, 400);
	const check = await requireManageableResource(c, id);
	if ("response" in check) return check.response;
	// #496: the creator cannot edit while the resource is in review.
	const locked = resourceEditLockError(getCurrentUser(c), check.data);
	if (locked) return c.json({ error: locked }, 403);

	const items = await repo.listMediaItemsForResource(db(), id);
	const item = items.find((m) => m.id === mediaItemId);
	if (!item) return c.json({ error: "Archivo no encontrado" }, 404);

	const config = getUploadConfig();
	if (item.uploadId) {
		// Conserva archivo y sesión si pertenecen a una versión publicada (issue #31)
		await retireUploadArtifacts(db(), item.uploadId, config);
	}
	await repo.deleteMediaItem(db(), mediaItemId);
	await onPublicContentChanged(db(), id, getCurrentUser(c));

	return c.json({ id: mediaItemId, deleted: true });
});

resourceRoutes.get("/:id/uploads", async (c) => {
	const id = c.req.param("id");
	if (!id) return c.json({ error: "Falta id" }, 400);
	const check = await requireManageableResource(c, id);
	if ("response" in check) return check.response;
	return c.json(await repo.listUploadSessionsForResource(db(), id));
});

resourceRoutes.get("/:id/elpx", async (c) => {
	const id = c.req.param("id");
	if (!id) return c.json({ error: "Falta id" }, 400);
	const check = await requireManageableResource(c, id);
	if ("response" in check) return check.response;

	// El editor debe abrir el ELPX de la versión vigente tras una restauración,
	// no simplemente el último proyecto creado para el recurso.
	const elpx = await repo.getCurrentElpxProjectByResourceId(db(), id);
	if (!elpx)
		return c.json(
			{ error: "Este recurso no tiene un proyecto eXeLearning asociado" },
			404,
		);

	// Find the raw .elpx download URL from the upload session or media item
	let elpxFileUrl: string | null = null;
	if (elpx.uploadSessionId) {
		elpxFileUrl = `/api/admin/uploads/${elpx.uploadSessionId}/content`;
	} else {
		// Fallback: find the media item for this resource with .elpx filename
		const mediaItems = await repo.listMediaItemsForResource(db(), id);
		const elpxMedia = mediaItems.find(
			(m: { filename?: string | null }) =>
				m.filename?.endsWith(".elpx") || m.filename?.endsWith(".elp"),
		);
		if (elpxMedia) elpxFileUrl = elpxMedia.url;
	}

	const metadata = elpx.elpxMetadata ?? null;
	return c.json({
		id: elpx.id,
		hash: elpx.hash,
		hasPreview: elpx.hasPreview,
		previewUrl: elpx.hasPreview
			? elpxPreviewUrlForStatus(elpx.hash, check.data.editorialStatus)
			: null,
		elpxFileUrl,
		metadata,
		originalFilename: elpx.originalFilename,
		version: elpx.version,
		createdAt: elpx.createdAt,
	});
});

// Historial de versiones (issue #31): /:id/versions, publicar y restaurar.
registerResourceVersionRoutes(resourceRoutes);

resourceRoutes.patch("/:id/status", async (c) => {
	const user = getCurrentUser(c);
	const id = c.req.param("id");
	if (!id) return c.json({ error: "Falta id" }, 400);
	const body = await parseJsonBodyOrNull<{
		status?: string;
		reason?: string;
		checklist?: unknown;
	}>(c);
	if (!body) return c.json({ error: "Cuerpo inválido" }, 400);
	if (typeof body.status !== "string") {
		return c.json(
			{
				error: "Validación fallida",
				details: [{ field: "status", message: "El estado es obligatorio" }],
			},
			400,
		);
	}

	const result = await changeResourceStatus(user, id, {
		status: body.status,
		reason: body.reason,
		checklist: body.checklist,
	});
	if (!result.ok) {
		return c.json(
			result.details
				? { error: result.error, details: result.details }
				: { error: result.error },
			result.httpStatus,
		);
	}
	return c.json({ id: result.id, status: result.status });
});

// --- Operaciones masivas (#718) ---

/**
 * Revisión de #736: un fallo inesperado de un recurso no corta el lote. Se
 * registra en el servidor con su detalle y al cliente solo le llega un mensaje
 * genérico para ese recurso. Cada recurso conserva su propia transacción.
 */
function bulkInternalFailure(
	operation: "bulk-status" | "bulk-delete",
	id: string,
	error: unknown,
): { id: string; ok: false; error: string } {
	console.error(
		`[admin/resources ${operation}] Fallo en el recurso ${id}:`,
		error,
	);
	return { id, ok: false, error: "Error interno" };
}

resourceRoutes.post("/bulk-status", async (c) => {
	const user = getCurrentUser(c);
	const body = await parseJsonBodyOrNull<{
		ids?: unknown;
		status?: unknown;
		reason?: unknown;
		checklist?: unknown;
	}>(c);
	if (!body) return c.json({ error: "Cuerpo inválido" }, 400);

	const ids = validateBulkIds(body.ids);
	if (!ids.valid)
		return c.json({ error: "Validación fallida", details: ids.errors }, 400);
	if (typeof body.status !== "string") {
		return c.json(
			{
				error: "Validación fallida",
				details: [{ field: "status", message: "El estado es obligatorio" }],
			},
			400,
		);
	}
	// El estado es del lote entero: uno inválido se rechaza antes de operar.
	const statusValidation = validateStatus(body.status);
	if (!statusValidation.valid)
		return c.json(
			{ error: "Validación fallida", details: statusValidation.errors },
			400,
		);

	const results: Array<
		| { id: string; ok: true; status: string }
		| { id: string; ok: false; error: string; details?: CrudDetail[] }
	> = [];
	for (const id of ids.ids) {
		let outcome: StatusChangeOutcome;
		try {
			outcome = await changeResourceStatus(user, id, {
				status: body.status,
				reason: typeof body.reason === "string" ? body.reason : undefined,
				checklist: body.checklist,
			});
		} catch (error) {
			results.push(bulkInternalFailure("bulk-status", id, error));
			continue;
		}
		results.push(
			outcome.ok
				? { id: outcome.id, ok: true, status: outcome.status }
				: {
						id,
						ok: false,
						error: outcome.error,
						...(outcome.details ? { details: outcome.details } : {}),
					},
		);
	}
	const succeeded = results.filter((result) => result.ok).length;
	return c.json({ results, succeeded, failed: results.length - succeeded });
});

resourceRoutes.post("/bulk-delete", async (c) => {
	const user = getCurrentUser(c);
	const body = await parseJsonBodyOrNull<{ ids?: unknown }>(c);
	if (!body) return c.json({ error: "Cuerpo inválido" }, 400);

	const ids = validateBulkIds(body.ids);
	if (!ids.valid)
		return c.json({ error: "Validación fallida", details: ids.errors }, 400);

	const results: Array<{ id: string; ok: boolean; error?: string }> = [];
	for (const id of ids.ids) {
		try {
			const outcome = await deleteManagedResource(
				db(),
				user,
				id,
				describeDeletion,
			);
			results.push(
				outcome === "deleted"
					? { id, ok: true }
					: {
							id,
							ok: false,
							error:
								outcome === "not_found"
									? "Recurso no encontrado"
									: "Permisos insuficientes",
						},
			);
		} catch (error) {
			results.push(bulkInternalFailure("bulk-delete", id, error));
		}
	}
	const succeeded = results.filter((result) => result.ok).length;
	return c.json({ results, succeeded, failed: results.length - succeeded });
});

/**
 * #496: vista del hilo editorial. Devuelve el estado, el sello, las acciones
 * que el servidor permitiría y la línea de tiempo (eventos y comentarios).
 * Nunca es público: solo el creador, el admin y los curators que ven el
 * recurso.
 */
resourceRoutes.get("/:id/editorial", async (c) => {
	const user = getCurrentUser(c);
	const id = c.req.param("id");
	if (!id) return c.json({ error: "Falta id" }, 400);
	const resource = await repo.getResourceById(db(), id);
	if (!resource) return c.json({ error: "Recurso no encontrado" }, 404);
	if (!canAccessReviewThread(user, resource))
		return c.json({ error: "Permisos insuficientes" }, 403);

	const [events, comments] = await Promise.all([
		repo.listEditorialEvents(db(), id),
		repo.listReviewComments(db(), id),
	]);
	const timeline = [
		...events.map((event) => ({
			type: "event" as const,
			id: event.id,
			action: event.action,
			fromStatus: event.fromStatus,
			toStatus: event.toStatus,
			actorId: event.actorId,
			actorRole: event.actorRole,
			reason: event.reason,
			details: event.details,
			createdAt: event.createdAt,
		})),
		...comments.map((reviewComment) => ({
			type: "comment" as const,
			id: reviewComment.id,
			actorId: reviewComment.authorId,
			actorRole: reviewComment.authorRole,
			aspect: reviewComment.aspect,
			body: reviewComment.body,
			statusAtTime: reviewComment.statusAtTime,
			createdAt: reviewComment.createdAt,
		})),
	].sort(
		(a, b) =>
			new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime() ||
			a.id.localeCompare(b.id),
	);

	return c.json({
		status: resource.editorialStatus,
		assignedCuratorId: resource.assignedCuratorId,
		validated: isResourceValidated(resource),
		validatedAt: resource.validatedAt,
		allowedActions: allowedEditorialActions(user, resource),
		timeline,
	});
});

/** #496: comentario en el hilo privado de revisión (texto plano). */
resourceRoutes.post("/:id/review-comments", async (c) => {
	const user = getCurrentUser(c);
	const id = c.req.param("id");
	if (!id) return c.json({ error: "Falta id" }, 400);
	const body = await parseJsonBodyOrNull<{ body?: string; aspect?: string }>(c);
	if (!body) return c.json({ error: "Cuerpo inválido" }, 400);
	const validation = validateReviewComment(body);
	if (!validation.valid)
		return c.json(
			{ error: "Validación fallida", details: validation.errors },
			400,
		);

	const resource = await repo.getResourceById(db(), id);
	if (!resource) return c.json({ error: "Recurso no encontrado" }, 404);
	if (!canAccessReviewThread(user, resource))
		return c.json({ error: "Permisos insuficientes" }, 403);

	const reviewComment = await repo.createReviewComment(db(), {
		resourceId: id,
		authorId: user.id,
		authorRole: user.role ?? "reader",
		aspect: body.aspect ?? null,
		body: body.body ?? "",
		statusAtTime: resource.editorialStatus,
	});
	return c.json(reviewComment, 201);
});

export { adminUploadRoutes, resourceRoutes };
