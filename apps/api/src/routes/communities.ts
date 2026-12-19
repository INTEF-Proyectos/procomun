/**
 * Comunidades (#493, ADR-0050, F1). Rutas públicas y de quien tiene sesión,
 * en `/api/v1/communities`. La sesión es opcional para leer; cada acción
 * comprueba en el servidor los permisos de comunidad (`community-access`).
 * Lo que alguien no puede ver responde 404, no 403, para no revelar que existe.
 *
 * Solicitar el ingreso e invitar (F3) están en `community-membership.ts`.
 */
import {
	COMMUNITY_MEMBER_ROLES,
	type CommunityMembershipRole,
	type CommunityVisibility,
	canDecideJoinRequest,
	canInviteToCommunity,
	canLinkCommunityResource,
	canManageCommunity,
	canUnlinkCommunityResource,
	canViewCommunity,
	canViewCommunityContent,
	canViewCommunityMembers,
	validateCommunityInput,
} from "@procomun/db/community-access";
import * as repo from "@procomun/db/repository";
import { type Context, Hono } from "hono";
import { type AuthEnv, requireAuth, requireUser } from "../auth/middleware.ts";
import { getDb } from "../db.ts";
import { parsePagination } from "../http/pagination.ts";
import {
	hashViewSession,
	isValidViewSessionId,
	VIEW_SESSION_WINDOW_MS,
} from "../social/resource-views-service.ts";

const communityRoutes = new Hono<AuthEnv>();

export const NOT_FOUND = "Comunidad no encontrada";

type Viewer = { id: string; role?: string | null } | null;

/**
 * Traduce los errores del repositorio (`CommunityError` y los de validación
 * de catálogos con `status: 400`) a la respuesta JSON de la API.
 */
export function communityErrorResponse(c: Context, error: unknown) {
	const status = (error as { status?: unknown })?.status;
	if (status === 400 || status === 403 || status === 404 || status === 409) {
		return c.json(
			{ error: error instanceof Error ? error.message : "Petición no válida" },
			status,
		);
	}
	throw error;
}

function viewerOf(c: Context<AuthEnv>): Viewer {
	const user = c.get("user") as { id: string; role?: string | null } | null;
	return user ?? null;
}

type DrizzleDB = ReturnType<typeof getDb>["db"];

/** Comunidad del slug con el rol de quien la pide, o null si no existe. */
async function loadCommunityFrom(db: DrizzleDB, c: Context<AuthEnv>) {
	const community = await repo.getCommunityBySlug(
		db,
		c.req.param("slug") ?? "",
	);
	if (!community) return null;
	const viewer = viewerOf(c);
	const membership = viewer
		? await repo.getCommunityMembership(db, community.id, viewer.id)
		: null;
	return {
		community,
		viewer,
		role: (membership?.role ?? null) as CommunityMembershipRole | null,
	};
}

export async function loadCommunity(c: Context<AuthEnv>) {
	return loadCommunityFrom(getDb().db, c);
}

function parseDate(value: string | undefined) {
	if (!value) return undefined;
	const date = new Date(value);
	return Number.isNaN(date.getTime()) ? undefined : date;
}

/** Campos editables del cuerpo, sin pasar nada que no se haya enviado. */
function communityFields(body: Record<string, unknown>) {
	return {
		title: typeof body.title === "string" ? body.title : undefined,
		description:
			typeof body.description === "string" ? body.description : undefined,
		coverImageUrl:
			typeof body.coverImageUrl === "string" || body.coverImageUrl === null
				? (body.coverImageUrl as string | null)
				: undefined,
		visibility:
			typeof body.visibility === "string"
				? (body.visibility as CommunityVisibility)
				: undefined,
		slug: typeof body.slug === "string" ? body.slug : undefined,
		keywordIds: body.keywordIds,
		knowledgeAreaIds: body.knowledgeAreaIds,
		educationalAreas: body.educationalAreas,
	};
}

export async function jsonBody(c: Context) {
	const body = await c.req.json().catch(() => null);
	return body && typeof body === "object" && !Array.isArray(body)
		? (body as Record<string, unknown>)
		: null;
}

// ---------------------------------------------------------------------------
// Listado público (RF-002, RF-003)
// ---------------------------------------------------------------------------
communityRoutes.get("/", async (c) => {
	const { limit, offset, search } = parsePagination(c);
	const visibility = c.req.query("visibility");
	return c.json(
		await repo.listPublishedCommunities(getDb().db, {
			search,
			visibility:
				visibility === "public" || visibility === "private"
					? visibility
					: undefined,
			tagSlug: c.req.query("tag") || undefined,
			adminId: c.req.query("admin") || undefined,
			from: parseDate(c.req.query("from")),
			to: parseDate(c.req.query("to")),
			limit,
			offset,
		}),
	);
});

// ---------------------------------------------------------------------------
// Solicitud de creación (RF-010, RF-011)
// ---------------------------------------------------------------------------
communityRoutes.post("/", requireAuth, async (c) => {
	const user = requireUser(c);
	const body = await jsonBody(c);
	const validation = validateCommunityInput(body, "create");
	if (!body || !validation.valid) {
		return c.json(
			{ error: "Datos inválidos", details: validation.errors },
			400,
		);
	}
	const fields = communityFields(body);
	try {
		const created = await repo.createCommunityRequest(getDb().db, {
			...fields,
			title: fields.title ?? "",
			description: fields.description ?? "",
			visibility: fields.visibility ?? "public",
			createdBy: user.id,
		});
		return c.json({ ...created, status: "pending" }, 201);
	} catch (error) {
		return communityErrorResponse(c, error);
	}
});

// «Mis comunidades»: va antes de /:slug.
communityRoutes.get("/mine", requireAuth, async (c) => {
	const user = requireUser(c);
	return c.json(await repo.listUserCommunities(getDb().db, user.id));
});

// ---------------------------------------------------------------------------
// Ficha (RF-005 a RF-007)
// ---------------------------------------------------------------------------
communityRoutes.get("/:slug", async (c) => {
	const loaded = await loadCommunity(c);
	if (
		!loaded ||
		!canViewCommunity(loaded.viewer, loaded.community, loaded.role)
	) {
		return c.json({ error: NOT_FOUND }, 404);
	}
	const { community, viewer, role } = loaded;
	const isRequester = !!viewer && community.createdBy === viewer.id;
	const canManage = canManageCommunity(viewer, community, role);
	const pendingJoinRequest =
		!!viewer &&
		!role &&
		!!(await repo.getPendingCommunityJoinRequest(
			getDb().db,
			community.id,
			viewer.id,
		));
	const {
		reviewedBy,
		reviewedAt,
		rejectionReason,
		updatedAt,
		...publicFields
	} = community;
	return c.json({
		...publicFields,
		// La decisión del admin solo la ven quien la pidió y quien gestiona.
		...(isRequester || canManage
			? { reviewedBy, reviewedAt, rejectionReason, updatedAt }
			: {}),
		viewer: {
			role,
			canManage,
			canViewContent: canViewCommunityContent(viewer, community, role),
			canViewMembers: canViewCommunityMembers(viewer, community, role),
			canEditRequest:
				isRequester &&
				(community.status === "pending" || community.status === "rejected"),
			// F3: botón «Solicitar ingreso» o «Retirar solicitud», invitar y
			// la bandeja de solicitudes.
			pendingJoinRequest,
			canInvite: canInviteToCommunity(viewer, community, role),
			canDecideJoinRequests: canDecideJoinRequest(viewer, community, role),
		},
	});
});

// Contenido (RF-008): 403 en una privada para quien no es miembro.
// #493: comunidad, pertenencia y recursos se leen de la misma instantánea.
// Si la comunidad pasa a privada a mitad, la respuesta sigue un solo estado y
// nunca mezcla un enlace añadido después del cambio.
communityRoutes.get("/:slug/resources", async (c) => {
	const { limit, offset, search } = parsePagination(c);
	return getDb().db.transaction(
		async (tx) => {
			const loaded = await loadCommunityFrom(tx, c);
			if (
				!loaded ||
				!canViewCommunity(loaded.viewer, loaded.community, loaded.role)
			) {
				return c.json({ error: NOT_FOUND }, 404);
			}
			if (
				!canViewCommunityContent(loaded.viewer, loaded.community, loaded.role)
			) {
				return c.json(
					{ error: "El contenido de esta comunidad es solo para sus miembros" },
					403,
				);
			}
			return c.json(
				await repo.listCommunityResources(tx, loaded.community.id, {
					search,
					resourceType: c.req.query("type") || undefined,
					limit,
					offset,
				}),
			);
		},
		{ isolationLevel: "repeatable read", accessMode: "read only" },
	);
});

// Lista nominal (Q-3): solo miembros y admin.
communityRoutes.get("/:slug/members", async (c) => {
	return getDb().db.transaction(
		async (tx) => {
			const loaded = await loadCommunityFrom(tx, c);
			if (
				!loaded ||
				!canViewCommunity(loaded.viewer, loaded.community, loaded.role)
			) {
				return c.json({ error: NOT_FOUND }, 404);
			}
			if (
				!canViewCommunityMembers(loaded.viewer, loaded.community, loaded.role)
			) {
				return c.json(
					{ error: "La lista de miembros es solo para los miembros" },
					403,
				);
			}
			const { limit, offset } = parsePagination(c);
			return c.json({
				data: await repo.listCommunityMembers(tx, loaded.community.id, {
					limit,
					offset,
				}),
				total: loaded.community.memberCount,
				limit,
				offset,
			});
		},
		{ isolationLevel: "repeatable read", accessMode: "read only" },
	);
});

// Visitas (RF-026, ADR-0044): una por sesión de pestaña, sin datos personales.
communityRoutes.post("/:slug/view", async (c) => {
	const body = await jsonBody(c);
	if (!isValidViewSessionId(body?.sessionId)) {
		return c.json({ error: "Identificador de sesión no válido" }, 400);
	}
	const viewCount = await repo.recordCommunityView(
		getDb().db,
		c.req.param("slug"),
		hashViewSession(`community:${body.sessionId}`),
		VIEW_SESSION_WINDOW_MS,
	);
	if (viewCount === null) return c.json({ error: NOT_FOUND }, 404);
	return c.json({ viewCount });
});

// ---------------------------------------------------------------------------
// Gestión
// ---------------------------------------------------------------------------

/**
 * Editar metadatos: quien gestiona una comunidad aprobada, o quien pidió una
 * solicitud pendiente o rechazada para corregirla (Q-6).
 */
communityRoutes.patch("/:slug", requireAuth, async (c) => {
	const loaded = await loadCommunity(c);
	if (
		!loaded ||
		!canViewCommunity(loaded.viewer, loaded.community, loaded.role)
	) {
		return c.json({ error: NOT_FOUND }, 404);
	}
	const { community, viewer, role } = loaded;
	const isOpenRequest =
		community.status === "pending" || community.status === "rejected";
	const canEdit = isOpenRequest
		? community.createdBy === viewer?.id ||
			canManageCommunity(viewer, community, role)
		: canManageCommunity(viewer, community, role);
	if (!canEdit) return c.json({ error: "Permisos insuficientes" }, 403);

	const body = await jsonBody(c);
	const validation = validateCommunityInput(body, "update");
	if (!body || !validation.valid) {
		return c.json(
			{ error: "Datos inválidos", details: validation.errors },
			400,
		);
	}
	try {
		await repo.updateCommunity(getDb().db, community.id, communityFields(body));
	} catch (error) {
		return communityErrorResponse(c, error);
	}
	const updated = await repo.getCommunityById(getDb().db, community.id);
	return c.json({ id: community.id, slug: updated?.slug ?? community.slug });
});

// Reenviar una solicitud rechazada tras corregirla (Q-6).
communityRoutes.post("/:slug/resubmit", requireAuth, async (c) => {
	const loaded = await loadCommunity(c);
	if (
		!loaded ||
		!canViewCommunity(loaded.viewer, loaded.community, loaded.role)
	) {
		return c.json({ error: NOT_FOUND }, 404);
	}
	try {
		await repo.resubmitCommunity(
			getDb().db,
			loaded.community.id,
			requireUser(c).id,
		);
	} catch (error) {
		return communityErrorResponse(c, error);
	}
	return c.json({ id: loaded.community.id, status: "pending" });
});

// Publicar un borrador con administrador o despublicar (Q-7).
communityRoutes.patch("/:slug/status", requireAuth, async (c) => {
	const loaded = await loadCommunity(c);
	if (
		!loaded ||
		!canViewCommunity(loaded.viewer, loaded.community, loaded.role)
	) {
		return c.json({ error: NOT_FOUND }, 404);
	}
	if (!canManageCommunity(loaded.viewer, loaded.community, loaded.role)) {
		return c.json({ error: "Permisos insuficientes" }, 403);
	}
	const body = await jsonBody(c);
	if (typeof body?.status !== "string") {
		return c.json({ error: "status es obligatorio" }, 400);
	}
	try {
		await repo.setCommunityStatus(
			getDb().db,
			loaded.community.id,
			body.status,
			requireUser(c).id,
		);
	} catch (error) {
		return communityErrorResponse(c, error);
	}
	return c.json({ id: loaded.community.id, status: body.status });
});

// Nombrar o retirar administradores (RF-017).
communityRoutes.patch("/:slug/members/:userId", requireAuth, async (c) => {
	const loaded = await loadCommunity(c);
	if (
		!loaded ||
		!canViewCommunity(loaded.viewer, loaded.community, loaded.role)
	) {
		return c.json({ error: NOT_FOUND }, 404);
	}
	if (!canManageCommunity(loaded.viewer, loaded.community, loaded.role)) {
		return c.json({ error: "Permisos insuficientes" }, 403);
	}
	const body = await jsonBody(c);
	const role = COMMUNITY_MEMBER_ROLES.find((value) => value === body?.role);
	if (!role) {
		return c.json({ error: "El rol debe ser admin o member" }, 400);
	}
	try {
		await repo.setCommunityMemberRole(
			getDb().db,
			loaded.community.id,
			c.req.param("userId") ?? "",
			role,
			requireUser(c).id,
		);
	} catch (error) {
		return communityErrorResponse(c, error);
	}
	return c.json({ userId: c.req.param("userId") ?? "", role });
});

// Abandonar (la propia cuenta) o expulsar (RF-017, RF-018).
communityRoutes.delete("/:slug/members/:userId", requireAuth, async (c) => {
	const loaded = await loadCommunity(c);
	if (
		!loaded ||
		!canViewCommunity(loaded.viewer, loaded.community, loaded.role)
	) {
		return c.json({ error: NOT_FOUND }, 404);
	}
	const user = requireUser(c);
	const target = c.req.param("userId") ?? "";
	const leaving = target === user.id;
	if (
		!leaving &&
		!canManageCommunity(loaded.viewer, loaded.community, loaded.role)
	) {
		return c.json({ error: "Permisos insuficientes" }, 403);
	}
	try {
		await repo.removeCommunityMember(
			getDb().db,
			loaded.community.id,
			target,
			user.id,
		);
	} catch (error) {
		return communityErrorResponse(c, error);
	}
	return c.json({ userId: target, removed: true });
});

// Enlazar un recurso publicado (RF-020, Q-2).
communityRoutes.put("/:slug/resources/:resourceId", requireAuth, async (c) => {
	const loaded = await loadCommunity(c);
	if (
		!loaded ||
		!canViewCommunity(loaded.viewer, loaded.community, loaded.role)
	) {
		return c.json({ error: NOT_FOUND }, 404);
	}
	const resource = await repo.getResourceById(
		getDb().db,
		c.req.param("resourceId") ?? "",
	);
	// Un recurso que no está publicado no existe para esta acción.
	if (resource?.editorialStatus !== "published") {
		return c.json({ error: "Recurso no encontrado" }, 404);
	}
	if (
		!canLinkCommunityResource(
			loaded.viewer,
			loaded.community,
			loaded.role,
			resource,
		)
	) {
		return c.json({ error: "Permisos insuficientes" }, 403);
	}
	try {
		await repo.linkCommunityResource(
			getDb().db,
			loaded.community.id,
			resource.id,
			requireUser(c).id,
		);
	} catch (error) {
		return communityErrorResponse(c, error);
	}
	return c.json({ resourceId: resource.id, linked: true }, 201);
});

// Quitar un enlace: un miembro, solo los que añadió (Q-2).
communityRoutes.delete(
	"/:slug/resources/:resourceId",
	requireAuth,
	async (c) => {
		const loaded = await loadCommunity(c);
		if (
			!loaded ||
			!canViewCommunity(loaded.viewer, loaded.community, loaded.role)
		) {
			return c.json({ error: NOT_FOUND }, 404);
		}
		const resourceId = c.req.param("resourceId") ?? "";
		const link = await repo.getCommunityResourceLink(
			getDb().db,
			loaded.community.id,
			resourceId,
		);
		if (!link) return c.json({ error: "Recurso no encontrado" }, 404);
		if (
			!canUnlinkCommunityResource(
				loaded.viewer,
				loaded.community,
				loaded.role,
				link,
			)
		) {
			return c.json({ error: "Permisos insuficientes" }, 403);
		}
		try {
			await repo.unlinkCommunityResource(
				getDb().db,
				loaded.community.id,
				resourceId,
			);
		} catch (error) {
			return communityErrorResponse(c, error);
		}
		return c.json({ resourceId, linked: false });
	},
);

export { communityRoutes };
