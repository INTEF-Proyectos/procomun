import * as repo from "@procomun/db/repository";
import type { Context } from "hono";
import type { AuthEnv } from "../../auth/middleware.ts";
import {
	canManageCollection,
	canManageResource,
	canReviewResource,
	getCurrentUser,
} from "../../auth/roles.ts";
import { getDb } from "../../db.ts";

type GuardFailure = { response: Response };
type GuardSuccess<T> = { data: T };

/** Usuario de sesión tal como lo entrega `getCurrentUser`. */
type SessionUser = {
	id: string;
	role?: string;
	name?: string;
	email?: string;
};

export async function parseJsonBodyOrNull<T>(c: Context<AuthEnv>) {
	return (await c.req.json().catch(() => null)) as T | null;
}

/**
 * Resultado de comprobar que el usuario puede gestionar un recurso, sin
 * acoplarlo a una respuesta HTTP: lo comparten las rutas individuales y las
 * operaciones masivas (#718).
 */
export type ManageableResource =
	| { error: { message: string; status: 404 | 403 } }
	| {
			data: NonNullable<Awaited<ReturnType<typeof repo.getResourceById>>>;
	  };

export function loadManageableResource(
	user: SessionUser,
	resourceId: string,
): Promise<ManageableResource> {
	return loadResourceIf(canManageResource, user, resourceId);
}

/** Same, for changing the editorial status: `canReviewResource` (#496). */
export function loadReviewableResource(
	user: SessionUser,
	resourceId: string,
): Promise<ManageableResource> {
	return loadResourceIf(canReviewResource, user, resourceId);
}

async function loadResourceIf(
	isAllowed: typeof canManageResource,
	user: SessionUser,
	resourceId: string,
): Promise<ManageableResource> {
	const resource = await repo.getResourceById(getDb().db, resourceId);
	if (!resource) {
		return { error: { message: "Recurso no encontrado", status: 404 } };
	}
	if (!isAllowed(user, resource)) {
		return { error: { message: "Permisos insuficientes", status: 403 } };
	}
	return { data: resource };
}

export async function requireManageableResource(
	c: Context<AuthEnv>,
	resourceId: string,
): Promise<
	| GuardFailure
	| GuardSuccess<NonNullable<Awaited<ReturnType<typeof repo.getResourceById>>>>
> {
	const user = getCurrentUser(c);
	const result = await loadManageableResource(user, resourceId);
	if ("error" in result) {
		return {
			response: c.json({ error: result.error.message }, result.error.status),
		};
	}
	return result;
}

export async function requireManageableCollection(
	c: Context<AuthEnv>,
	collectionId: string,
): Promise<
	| GuardFailure
	| GuardSuccess<
			NonNullable<Awaited<ReturnType<typeof repo.getCollectionById>>>
	  >
> {
	const user = getCurrentUser(c);
	const collection = await repo.getCollectionById(getDb().db, collectionId);
	if (!collection) {
		return { response: c.json({ error: "Colección no encontrada" }, 404) };
	}
	if (!canManageCollection(user, collection)) {
		return { response: c.json({ error: "Permisos insuficientes" }, 403) };
	}
	return { data: collection };
}

/**
 * Segunda review de #661: ejecuta `write` con la colección bloqueada y tras
 * volver a comprobar `canManageCollection` sobre la fila vigente, en la misma
 * transacción. Si la visibilidad cambió desde la primera lectura, decide esta.
 */
export async function withLockedManageableCollection<T>(
	c: Context<AuthEnv>,
	collectionId: string,
	write: (tx: repo.DrizzleDB) => Promise<T>,
): Promise<GuardFailure | GuardSuccess<T>> {
	const user = getCurrentUser(c);
	return getDb().db.transaction(async (tx: repo.DrizzleDB) => {
		const current = await repo.lockCollectionForUpdate(tx, collectionId);
		if (!current) {
			return { response: c.json({ error: "Colección no encontrada" }, 404) };
		}
		if (!canManageCollection(user, current)) {
			return { response: c.json({ error: "Permisos insuficientes" }, 403) };
		}
		return { data: await write(tx) };
	});
}

export async function requireUploadSessionForManagedResource(
	c: Context<AuthEnv>,
	uploadId: string,
) {
	const session = await repo.getUploadSessionById(getDb().db, uploadId);
	if (!session) {
		return { response: c.json({ error: "Upload no encontrado" }, 404) };
	}

	const resourceCheck = await requireManageableResource(c, session.resourceId);
	if ("response" in resourceCheck) {
		return resourceCheck;
	}

	return { data: { session, resource: resourceCheck.data } };
}
