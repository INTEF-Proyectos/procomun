import * as repo from "@procomun/db/repository";
import { canViewResource, validateCollection } from "@procomun/db/validation";
import { logActivity } from "../../activity/log.ts";
import {
	canManageCollection,
	canSetCollectionVisibility,
	collectionDeleteError,
	collectionStatusChangeError,
	collectionVisibilityChangeError,
	getCurrentUser,
	hasMinRole,
} from "../../auth/roles.ts";
import { ensureCurrentUser } from "../../auth/user-sync.ts";
import { getDb } from "../../db.ts";
import { thumbnailUrlForViewer } from "../../thumbnails/access.ts";
import { buildCrudRoutes } from "../crud-builder.ts";
import {
	parseJsonBodyOrNull,
	requireManageableCollection,
	withLockedManageableCollection,
} from "./guards.ts";

// #613: cualquier usuario autenticado crea colecciones, que nacen privadas y
// en borrador si no es curator. canManageCollection limita el resto a las
// suyas (el curator, además, las públicas ajenas que no son borrador);
// collectionDeleteError, el borrado, y collectionVisibilityChangeError, la
// visibilidad, que solo cambian curator y admin.
const collectionRoutes = buildCrudRoutes({
	baseRole: "reader",
	list: (db, opts) =>
		repo.listCollections(
			db,
			opts as Parameters<typeof repo.listCollections>[1],
		),
	getById: (db, id) => repo.getCollectionById(db, id),
	// Review de #661: la edición y el borrado deciden sobre la fila bloqueada,
	// en la misma transacción que escriben (visibilidad y estado vigentes).
	lockForWrite: async (tx, id) => {
		if (!(await repo.lockCollectionForUpdate(tx, id))) return null;
		return repo.getCollectionById(tx, id);
	},
	create: (db, data) =>
		repo.createCollection(
			db,
			data as Parameters<typeof repo.createCollection>[1],
		),
	update: (db, id, data, user) => {
		const payload = data as Record<string, unknown>;
		return repo.updateCollection(db, id, {
			title: typeof payload.title === "string" ? payload.title : undefined,
			description:
				typeof payload.description === "string"
					? payload.description
					: undefined,
			coverImageUrl:
				typeof payload.coverImageUrl === "string"
					? payload.coverImageUrl
					: payload.coverImageUrl === null
						? null
						: undefined,
			editorialStatus:
				typeof payload.editorialStatus === "string"
					? payload.editorialStatus
					: undefined,
			// validateCollection ya ha comprobado el valor y forbiddenUpdate, quién.
			// Review de #661: quien no es curator nunca la escribe, ni siquiera
			// el valor que leyó, para no revertir el cambio que haga otra persona
			// mientras tanto.
			visibility:
				canSetCollectionVisibility(user) &&
				(payload.visibility === "private" || payload.visibility === "public")
					? payload.visibility
					: undefined,
			language: payload.language,
			educationalAreas: payload.educationalAreas,
			keywordIds: payload.keywordIds,
			knowledgeAreaIds: payload.knowledgeAreaIds,
			isOrdered:
				typeof payload.isOrdered === "boolean" ? payload.isOrdered : undefined,
		});
	},
	remove: repo.deleteCollection,
	validateCreate: validateCollection,
	validateUpdate: validateCollection,
	forbiddenUpdate: (entity, body, user) =>
		collectionVisibilityChangeError(
			user,
			entity.visibility,
			typeof body.visibility === "string" ? body.visibility : undefined,
		),
	validateUpdateWith: (entity, body, user) => {
		const error = collectionStatusChangeError(
			user,
			entity.editorialStatus,
			typeof body.editorialStatus === "string"
				? body.editorialStatus
				: undefined,
			entity.visibility,
		);
		return error
			? { valid: false, errors: [{ field: "editorialStatus", message: error }] }
			: { valid: true, errors: [] };
	},
	mergeOnUpdate: true,
	canManage: canManageCollection,
	forbiddenRemove: collectionDeleteError,
	listFilters: (user) => {
		// #432 y #613: quien no es curator solo ve las suyas.
		if (!hasMinRole(user.role, "curator")) return { curatorId: user.id };
		// #538 y #613: el curator no ve en el listado los borradores ni las
		// privadas de otra persona; el admin, todas. Misma regla que
		// canManageCollection, y que #460 en los recursos.
		const hideFor = hasMinRole(user.role, "admin") ? undefined : user.id;
		return {
			curatorId: undefined,
			hideOthersDraftsFor: hideFor,
			hidePrivateOf: hideFor,
		};
	},
	prepareCreate: async (body, user) => {
		await ensureCurrentUser(user);
		// #613: quien no es curator crea siempre una privada en borrador, diga
		// lo que diga la petición. Cierra el hueco de mandar el estado en el
		// alta.
		const curates = canSetCollectionVisibility(user);
		return {
			title: body.title,
			description: body.description,
			coverImageUrl:
				typeof body.coverImageUrl === "string" ? body.coverImageUrl : null,
			curatorId: user.id,
			editorialStatus:
				curates && typeof body.editorialStatus === "string"
					? body.editorialStatus
					: "draft",
			visibility:
				curates && body.visibility === "public" ? "public" : "private",
			isOrdered: !!body.isOrdered,
			language: body.language,
			educationalAreas: body.educationalAreas,
			keywordIds: body.keywordIds,
			knowledgeAreaIds: body.knowledgeAreaIds,
		};
	},
	afterCreate: async (user, result, data) => {
		const c = result as { id: string; title: string };
		await logActivity({
			userId: user.id,
			type: "collection_created",
			description: `Creaste la colección «${data.title}»`,
			metadata: { collectionId: c.id },
		});
	},
	afterUpdate: async (user, id, entity, data) => {
		const c = entity as { title: string };
		await logActivity({
			userId: user.id,
			type: "collection_updated",
			description: `Actualizaste la colección «${c.title}»`,
			metadata: { collectionId: id, updates: data },
		});
	},
	afterDelete: async (user, id, entity) => {
		const c = entity as { title: string };
		await logActivity({
			userId: user.id,
			type: "collection_deleted",
			description: `Eliminaste la colección «${c.title}»`,
			metadata: { collectionId: id },
		});
	},
	notFoundMessage: "Colección no encontrada",
});

collectionRoutes.get("/:id/resources", async (c) => {
	const { id } = c.req.param();
	const check = await requireManageableCollection(c, id);
	if ("response" in check) return check.response;

	const user = getCurrentUser(c);
	const resources = await repo.listCollectionResources(getDb().db, id, {
		limit: 100,
		viewer: user,
	});
	return c.json(
		resources.map((resource) => ({
			...resource,
			thumbnailUrl: thumbnailUrlForViewer(resource, user),
		})),
	);
});

collectionRoutes.post("/:id/resources", async (c) => {
	const { id } = c.req.param();
	const check = await requireManageableCollection(c, id);
	if ("response" in check) return check.response;

	const body = await parseJsonBodyOrNull<{ resourceId?: string }>(c);
	if (!body?.resourceId) {
		return c.json({ error: "resourceId es obligatorio" }, 400);
	}

	const resource = await repo.getResourceById(getDb().db, body.resourceId);
	// #460: un borrador ajeno no existe para el curator.
	if (!resource || !canViewResource(getCurrentUser(c), resource)) {
		return c.json({ error: "Recurso no encontrado" }, 404);
	}

	const resourceId = body.resourceId;
	const added = await withLockedManageableCollection(c, id, async (tx) => {
		const linkedResources = await repo.listCollectionResources(tx, id, {
			limit: 100,
		});
		if (linkedResources.some((item) => item.resourceId === resourceId)) {
			return false;
		}
		await repo.addResourceToCollection(tx, id, resourceId);
		return true;
	});
	if ("response" in added) return added.response;
	if (!added.data) {
		return c.json({ error: "El recurso ya está asociado a la colección" }, 409);
	}
	return c.json({ ok: true }, 201);
});

collectionRoutes.delete("/:id/resources/:resourceId", async (c) => {
	const { id, resourceId } = c.req.param();
	const check = await requireManageableCollection(c, id);
	if ("response" in check) return check.response;

	const removed = await withLockedManageableCollection(c, id, (tx) =>
		repo.removeResourceFromCollection(tx, id, resourceId),
	);
	if ("response" in removed) return removed.response;
	return c.json({ ok: true });
});

collectionRoutes.patch("/:id/resources/reorder", async (c) => {
	const { id } = c.req.param();
	const check = await requireManageableCollection(c, id);
	if ("response" in check) return check.response;

	const body = await parseJsonBodyOrNull<{
		resourceId?: string;
		direction?: "up" | "down";
	}>(c);
	if (
		!body?.resourceId ||
		!body.direction ||
		!["up", "down"].includes(body.direction)
	) {
		return c.json(
			{ error: "resourceId y direction válidos son obligatorios" },
			400,
		);
	}

	const { resourceId, direction } = body;
	const reordered = await withLockedManageableCollection(c, id, (tx) =>
		repo.reorderCollectionResource(
			tx,
			id,
			resourceId,
			direction,
			getCurrentUser(c),
		),
	);
	if ("response" in reordered) return reordered.response;
	if (!reordered.data) {
		return c.json({ error: "No se pudo reordenar el recurso" }, 400);
	}

	return c.json({ ok: true });
});

export { collectionRoutes };
