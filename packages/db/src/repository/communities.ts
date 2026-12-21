import { and, asc, desc, eq, type SQL, sql } from "drizzle-orm";
import {
	COMMUNITY_REJECTION_REASON_MAX_LENGTH,
	type CommunityVisibility,
	communityStatusChangeError,
} from "../community-access.ts";
import {
	EDUCATIONAL_AREA_FIELD,
	EducationalAreaValidationError,
	inspectEducationalAssignments,
} from "../educational-areas.ts";
import { user } from "../schema/auth.ts";
import {
	communities,
	communityJoinRequests,
	communityKnowledgeAreas,
	communityMembers,
	communityResources,
	communityTags,
	communityViewSessions,
} from "../schema/communities.ts";
import { knowledgeAreas } from "../schema/knowledge-areas.ts";
import { resources } from "../schema/resources.ts";
import { tags } from "../schema/tags.ts";
import {
	activeAccountSql,
	CommunityError,
	countActiveCommunityAdmins,
	lockCommunity,
	lockCommunityAdminGuard,
	recordCommunityEvent,
} from "./community-members.ts";
import { lockAndAssertCatalogKeywordIds } from "./keyword-catalog.ts";
import { assertResourceKnowledgeAreaIds } from "./knowledge-areas.ts";
import {
	buildSearchTerm,
	buildSlug,
	type DrizzleDB,
	normalizePagination,
	normalizeSearch,
	optionalAndWhere,
} from "./shared.ts";

export { CommunityError } from "./community-members.ts";

type CommunityMetadataInput = {
	educationalAreas?: unknown;
	keywordIds?: unknown;
	knowledgeAreaIds?: unknown;
};

type CommunityFields = {
	title: string;
	description: string;
	coverImageUrl: string | null;
	visibility: CommunityVisibility;
	slug: string;
};

/**
 * `"communities"."id"` con la tabla explícita: en una consulta sin JOIN,
 * Drizzle escribe solo `"id"`, que dentro de una subconsulta correlacionada
 * se resolvería contra la tabla interior (`u.id`).
 */
const communityIdRef = sql.raw('"communities"."id"');

/** Administradores activos, con nombre y sin correo (R-3). */
const adminsSql = sql<{ id: string; name: string | null }[]>`coalesce((
	select json_agg(json_build_object('id', ${user.id}, 'name', ${user.name}) order by ${user.name}, ${user.id})
	from ${communityMembers} m
	inner join ${user} on ${user.id} = m.user_id
	where m.community_id = ${communityIdRef}
		and m.role = 'admin'
		and ${activeAccountSql}
), '[]'::json)`;

const memberCountSql = sql<number>`(
	select count(*)::int
	from ${communityMembers} m
	inner join ${user} u on u.id = m.user_id
	where m.community_id = ${communityIdRef} and u.deleted_at is null
)`.mapWith(Number);

/** Recursos enlazados que se listan: publicados y no borrados (RF-022). */
const visibleResourceSql = sql`${resources.editorialStatus} = 'published' AND ${resources.deletedAt} IS NULL`;

const resourceCountSql = sql<number>`(
	select count(*)::int
	from ${communityResources} cr
	inner join ${resources} r on r.id = cr.resource_id
	where cr.community_id = ${communityIdRef}
		and r.editorial_status = 'published'
		and r.deleted_at is null
)`.mapWith(Number);

const summarySelection = {
	id: communities.id,
	slug: communities.slug,
	title: communities.title,
	description: communities.description,
	coverImageUrl: communities.coverImageUrl,
	visibility: communities.visibility,
	status: communities.status,
	createdAt: communities.createdAt,
	publishedAt: communities.publishedAt,
	memberCount: memberCountSql,
	resourceCount: resourceCountSql,
	admins: adminsSql,
};

const detailSelection = {
	...summarySelection,
	educationalAreas: communities.educationalAreas,
	createdBy: communities.createdBy,
	// Metadato «Usuario»: sin nombre si la cuenta se dio de baja (#504).
	createdByName: sql<
		string | null
	>`case when ${user.deletedAt} is null then ${user.name} end`,
	updatedAt: communities.updatedAt,
	reviewedBy: communities.reviewedBy,
	reviewedAt: communities.reviewedAt,
	rejectionReason: communities.rejectionReason,
	viewCount: communities.viewCount,
};

function slugConflict() {
	return new CommunityError("Ya existe una comunidad con ese alias", 409);
}

async function communityMetadata(db: DrizzleDB, id: string) {
	const [tagRows, areas] = await Promise.all([
		db
			.select({ id: tags.id, slug: tags.slug, label: tags.label })
			.from(communityTags)
			.innerJoin(tags, eq(communityTags.tagId, tags.id))
			.where(eq(communityTags.communityId, id))
			.orderBy(asc(tags.label)),
		db
			.select({
				id: knowledgeAreas.id,
				label: knowledgeAreas.label,
				blockId: knowledgeAreas.blockId,
			})
			.from(communityKnowledgeAreas)
			.innerJoin(
				knowledgeAreas,
				eq(communityKnowledgeAreas.areaId, knowledgeAreas.id),
			)
			.where(eq(communityKnowledgeAreas.communityId, id))
			.orderBy(asc(knowledgeAreas.label)),
	]);
	return { tags: tagRows, knowledgeAreas: areas };
}

async function getCommunityWhere(db: DrizzleDB, where: SQL) {
	const [row] = await db
		.select(detailSelection)
		.from(communities)
		.leftJoin(user, eq(user.id, communities.createdBy))
		.where(where)
		.limit(1);
	return row ? { ...row, ...(await communityMetadata(db, row.id)) } : null;
}

export async function getCommunityById(db: DrizzleDB, id: string) {
	return getCommunityWhere(db, eq(communities.id, id));
}

export async function getCommunityBySlug(db: DrizzleDB, slug: string) {
	return getCommunityWhere(db, eq(communities.slug, slug));
}

export type CommunityDetail = NonNullable<
	Awaited<ReturnType<typeof getCommunityById>>
>;

async function slugTaken(db: DrizzleDB, slug: string, exceptId?: string) {
	const [row] = await db
		.select({ id: communities.id })
		.from(communities)
		.where(eq(communities.slug, slug))
		.limit(1);
	return !!row && row.id !== exceptId;
}

/** Escribe etiquetas, áreas y contexto ya en la transacción de `id`. */
async function writeCommunityMetadata(
	tx: DrizzleDB,
	id: string,
	{ educationalAreas, keywordIds, knowledgeAreaIds }: CommunityMetadataInput,
) {
	if (educationalAreas !== undefined) {
		const classification = inspectEducationalAssignments(educationalAreas);
		if (classification.errors.length) {
			throw Object.assign(
				new EducationalAreaValidationError(classification.errors),
				{ status: 400, field: EDUCATIONAL_AREA_FIELD },
			);
		}
		await tx
			.update(communities)
			.set({ educationalAreas: classification.assignments })
			.where(eq(communities.id, id));
	}
	if (keywordIds === undefined && knowledgeAreaIds === undefined) return;
	const current = await communityMetadata(tx, id);
	if (keywordIds !== undefined) {
		const ids = await lockAndAssertCatalogKeywordIds(
			tx,
			keywordIds,
			current.tags.map(({ id }) => id),
		);
		await tx.delete(communityTags).where(eq(communityTags.communityId, id));
		if (ids.length) {
			await tx
				.insert(communityTags)
				.values(ids.map((tagId) => ({ communityId: id, tagId })))
				.onConflictDoNothing();
		}
	}
	if (knowledgeAreaIds !== undefined) {
		const ids = await assertResourceKnowledgeAreaIds(
			tx,
			null,
			knowledgeAreaIds,
			current.knowledgeAreas.map(({ id }) => id),
		);
		await tx
			.delete(communityKnowledgeAreas)
			.where(eq(communityKnowledgeAreas.communityId, id));
		if (ids.length) {
			await tx
				.insert(communityKnowledgeAreas)
				.values(ids.map((areaId) => ({ communityId: id, areaId })))
				.onConflictDoNothing();
		}
	}
}

/**
 * Solicitudes de creación pendientes que puede tener a la vez una cuenta
 * (F3). Frena el abuso sin limitar a quien espera una respuesta.
 */
export const COMMUNITY_PENDING_REQUESTS_LIMIT = 3;

async function lockUser(db: DrizzleDB, userId: string) {
	await db
		.select({ id: user.id })
		.from(user)
		.where(eq(user.id, userId))
		.for("update");
}

async function assertPendingRequestsBelowLimit(db: DrizzleDB, userId: string) {
	const [row] = await db
		.select({ count: sql<number>`count(*)` })
		.from(communities)
		.where(
			and(eq(communities.createdBy, userId), eq(communities.status, "pending")),
		);
	if (Number(row?.count ?? 0) >= COMMUNITY_PENDING_REQUESTS_LIMIT) {
		throw new CommunityError(
			`Ya tienes ${COMMUNITY_PENDING_REQUESTS_LIMIT} solicitudes de comunidad pendientes: espera a que se revisen`,
			409,
		);
	}
}

/**
 * Solicitud de creación (RF-010, RF-011): queda en `pending`, sin miembros,
 * hasta que un `admin` la apruebe.
 */
export async function createCommunityRequest(
	db: DrizzleDB,
	data: {
		title: string;
		description: string;
		visibility: CommunityVisibility;
		createdBy: string;
		coverImageUrl?: string | null;
		slug?: string | null;
	} & CommunityMetadataInput,
) {
	const id = crypto.randomUUID();
	const slug = data.slug || `${buildSlug(data.title)}-${id.slice(0, 8)}`;
	const now = new Date();
	await db.transaction(async (tx: DrizzleDB) => {
		// Bloquear la cuenta serializa dos solicitudes simultáneas de la misma
		// persona: las dos no pueden ver hueco a la vez.
		await lockUser(tx, data.createdBy);
		await assertPendingRequestsBelowLimit(tx, data.createdBy);
		if (await slugTaken(tx, slug)) throw slugConflict();
		await tx.insert(communities).values({
			id,
			slug,
			title: data.title.trim(),
			description: data.description.trim(),
			coverImageUrl: data.coverImageUrl ?? null,
			visibility: data.visibility,
			status: "pending",
			createdBy: data.createdBy,
			createdAt: now,
			updatedAt: now,
		});
		await writeCommunityMetadata(tx, id, data);
		await recordCommunityEvent(tx, {
			userId: data.createdBy,
			type: "community_requested",
			communityId: id,
			description: `Solicitaste la comunidad «${data.title.trim()}»`,
		});
	});
	return { id, slug };
}

/**
 * Metadatos. El alias solo cambia mientras la solicitud no está aprobada,
 * para no romper los enlaces de una comunidad publicada.
 */
export async function updateCommunity(
	db: DrizzleDB,
	id: string,
	data: Partial<CommunityFields> & CommunityMetadataInput,
) {
	const { educationalAreas, keywordIds, knowledgeAreaIds, slug, ...fields } =
		data;
	await db.transaction(async (tx: DrizzleDB) => {
		const community = await lockCommunity(tx, id);
		const set: Partial<typeof communities.$inferInsert> = {
			updatedAt: new Date(),
		};
		if (fields.title !== undefined) set.title = fields.title.trim();
		if (fields.description !== undefined)
			set.description = fields.description.trim();
		if (fields.coverImageUrl !== undefined)
			set.coverImageUrl = fields.coverImageUrl;
		if (fields.visibility !== undefined) set.visibility = fields.visibility;
		if (slug !== undefined && slug !== null && slug !== "") {
			if (community.status !== "pending" && community.status !== "rejected") {
				throw new CommunityError(
					"El alias no se cambia una vez aprobada la comunidad",
					409,
				);
			}
			if (await slugTaken(tx, slug, id)) throw slugConflict();
			set.slug = slug;
		}
		await tx.update(communities).set(set).where(eq(communities.id, id));
		await writeCommunityMetadata(tx, id, {
			educationalAreas,
			keywordIds,
			knowledgeAreaIds,
		});
	});
}

/**
 * Aprobar (RF-012): publica la comunidad y hace a quien la pidió su primer
 * administrador, en la misma transacción. Si esa cuenta ya no está activa no
 * se aprueba: la comunidad se publicaría sin administrador.
 */
export async function approveCommunity(
	db: DrizzleDB,
	id: string,
	reviewerId: string,
) {
	await db.transaction(async (tx: DrizzleDB) => {
		await lockCommunityAdminGuard(tx);
		const community = await lockCommunity(tx, id);
		if (community.status !== "pending") {
			throw new CommunityError("Solo se aprueba una solicitud pendiente", 409);
		}
		const creatorId = community.createdBy;
		const [creator] = creatorId
			? await tx
					.select({ id: user.id })
					.from(user)
					.where(and(eq(user.id, creatorId), activeAccountSql))
					.limit(1)
			: [];
		if (!creatorId || !creator) {
			throw new CommunityError(
				"La cuenta que pidió la comunidad no está activa: no tendría administrador",
				409,
			);
		}
		const now = new Date();
		await tx
			.update(communities)
			.set({
				status: "published",
				publishedAt: community.publishedAt ?? now,
				reviewedBy: reviewerId,
				reviewedAt: now,
				rejectionReason: null,
				updatedAt: now,
			})
			.where(eq(communities.id, id));
		await tx
			.insert(communityMembers)
			.values({
				communityId: id,
				userId: creatorId,
				role: "admin",
				addedBy: reviewerId,
				joinedAt: now,
			})
			.onConflictDoUpdate({
				target: [communityMembers.communityId, communityMembers.userId],
				set: { role: "admin" },
			});
		await recordCommunityEvent(tx, {
			userId: reviewerId,
			type: "community_approved",
			communityId: id,
			description: `Aprobada la comunidad «${community.title}»`,
			metadata: { creatorId },
		});
	});
}

/** Rechazar con motivo (RF-012). */
export async function rejectCommunity(
	db: DrizzleDB,
	id: string,
	reviewerId: string,
	reason: string,
) {
	const trimmed = reason.trim();
	if (!trimmed || trimmed.length > COMMUNITY_REJECTION_REASON_MAX_LENGTH) {
		throw new CommunityError("El motivo del rechazo es obligatorio", 400);
	}
	await db.transaction(async (tx: DrizzleDB) => {
		const community = await lockCommunity(tx, id);
		if (community.status !== "pending") {
			throw new CommunityError("Solo se rechaza una solicitud pendiente", 409);
		}
		const now = new Date();
		await tx
			.update(communities)
			.set({
				status: "rejected",
				reviewedBy: reviewerId,
				reviewedAt: now,
				rejectionReason: trimmed,
				updatedAt: now,
			})
			.where(eq(communities.id, id));
		await recordCommunityEvent(tx, {
			userId: reviewerId,
			type: "community_rejected",
			communityId: id,
			description: `Rechazada la comunidad «${community.title}»`,
		});
	});
}

/** Quien pidió una comunidad rechazada la reenvía tras corregirla (Q-6). */
export async function resubmitCommunity(
	db: DrizzleDB,
	id: string,
	userId: string,
) {
	await db.transaction(async (tx: DrizzleDB) => {
		// Primero la cuenta y luego la comunidad, el mismo orden que la baja y
		// el bloqueo de la cuenta (`draftCommunitiesWithoutActiveAdmin`).
		await lockUser(tx, userId);
		const community = await lockCommunity(tx, id);
		if (community.status !== "rejected" || community.createdBy !== userId) {
			throw new CommunityError(
				"Solo quien la pidió reenvía una solicitud rechazada",
				409,
			);
		}
		await assertPendingRequestsBelowLimit(tx, userId);
		await tx
			.update(communities)
			.set({
				status: "pending",
				rejectionReason: null,
				updatedAt: new Date(),
			})
			.where(eq(communities.id, id));
		await recordCommunityEvent(tx, {
			userId,
			type: "community_resubmitted",
			communityId: id,
			description: `Reenviaste la comunidad «${community.title}»`,
		});
	});
}

/**
 * Publicar un borrador (con administrador activo) o despublicar. No aprueba
 * solicitudes: para eso está {@link approveCommunity}.
 */
export async function setCommunityStatus(
	db: DrizzleDB,
	id: string,
	to: string,
	actorId: string,
) {
	await db.transaction(async (tx: DrizzleDB) => {
		if (to === "published") await lockCommunityAdminGuard(tx);
		const community = await lockCommunity(tx, id);
		const error = communityStatusChangeError(
			community.status,
			to,
			await countActiveCommunityAdmins(tx, id),
		);
		if (error) throw new CommunityError(error, 409);
		const now = new Date();
		await tx
			.update(communities)
			.set({
				status: to,
				publishedAt:
					to === "published" ? (community.publishedAt ?? now) : undefined,
				updatedAt: now,
			})
			.where(eq(communities.id, id));
		await recordCommunityEvent(tx, {
			userId: actorId,
			type: "community_status_changed",
			communityId: id,
			description: `La comunidad «${community.title}» pasa de ${community.status} a ${to}`,
			metadata: { from: community.status, to },
		});
	});
}

/** Borrado físico (solo `admin`): miembros, enlaces y visitas, en cascada. */
export async function deleteCommunity(
	db: DrizzleDB,
	id: string,
	actorId: string,
) {
	await db.transaction(async (tx: DrizzleDB) => {
		const community = await lockCommunity(tx, id);
		await tx.delete(communities).where(eq(communities.id, id));
		await recordCommunityEvent(tx, {
			userId: actorId,
			type: "community_deleted",
			communityId: id,
			description: `Eliminada la comunidad «${community.title}»`,
		});
	});
}

export type PublishedCommunityFilters = {
	search?: string;
	visibility?: string;
	tagSlug?: string;
	adminId?: string;
	from?: Date;
	to?: Date;
	limit?: number;
	offset?: number;
};

/** Listado público (RF-002 a RF-004): solo publicadas, públicas y privadas. */
export async function listPublishedCommunities(
	db: DrizzleDB,
	opts: PublishedCommunityFilters = {},
) {
	const { limit, offset } = normalizePagination(opts.limit, opts.offset, 50);
	const conditions: (SQL | undefined)[] = [eq(communities.status, "published")];
	if (opts.search) {
		const term = buildSearchTerm(opts.search);
		conditions.push(
			sql`(${normalizeSearch(communities.title)} LIKE ${term} OR ${normalizeSearch(communities.description)} LIKE ${term})`,
		);
	}
	if (opts.visibility) {
		conditions.push(eq(communities.visibility, opts.visibility));
	}
	if (opts.tagSlug) {
		// Mismo criterio que el filtro de colecciones: incluye equivalencias.
		conditions.push(sql`exists (
			select 1 from ${communityTags} ct
			inner join ${tags} t on t.id = ct.tag_id
			where ct.community_id = ${communityIdRef}
				and coalesce(t.canonical_tag_id, t.id) = (
					select coalesce(c.canonical_tag_id, c.id)
					from ${tags} c where c.slug = ${opts.tagSlug} limit 1
				)
		)`);
	}
	if (opts.adminId) {
		conditions.push(sql`exists (
			select 1 from ${communityMembers} m
			inner join ${user} on ${user.id} = m.user_id
			where m.community_id = ${communityIdRef}
				and m.user_id = ${opts.adminId}
				and m.role = 'admin'
				and ${activeAccountSql}
		)`);
	}
	if (opts.from) conditions.push(sql`${communities.createdAt} >= ${opts.from}`);
	if (opts.to) conditions.push(sql`${communities.createdAt} < ${opts.to}`);
	const where = optionalAndWhere(conditions);

	const data = await db
		.select(summarySelection)
		.from(communities)
		.where(where)
		.orderBy(
			desc(sql`coalesce(${communities.publishedAt}, ${communities.createdAt})`),
			asc(communities.id),
		)
		.limit(limit)
		.offset(offset);
	const [count] = await db
		.select({ count: sql<number>`count(*)` })
		.from(communities)
		.where(where);
	return { data, total: Number(count?.count ?? 0), limit, offset };
}

/**
 * Panel del `admin`: solicitudes por estado, la lista «Sin administrador»
 * (borradores y publicadas sin ningún administrador activo) y el listado
 * completo (#775), con búsqueda y filtros. Las colas salen por antigüedad;
 * el listado, de la más reciente a la más antigua (`newestFirst`).
 * Miembros y administradores son subconsultas de `summarySelection`: una
 * sola consulta por página, sin N+1.
 */
export async function listCommunitiesForReview(
	db: DrizzleDB,
	opts: {
		status?: string;
		visibility?: CommunityVisibility;
		search?: string;
		withoutAdmin?: boolean;
		newestFirst?: boolean;
		limit?: number;
		offset?: number;
	} = {},
) {
	const { limit, offset } = normalizePagination(opts.limit, opts.offset, 100);
	const conditions: (SQL | undefined)[] = [];
	if (opts.status) conditions.push(eq(communities.status, opts.status));
	if (opts.visibility) {
		conditions.push(eq(communities.visibility, opts.visibility));
	}
	if (opts.search) {
		const term = buildSearchTerm(opts.search);
		conditions.push(
			sql`(${normalizeSearch(communities.title)} LIKE ${term} OR ${normalizeSearch(communities.description)} LIKE ${term})`,
		);
	}
	if (opts.withoutAdmin) {
		conditions.push(sql`${communities.status} in ('draft', 'published')`);
		conditions.push(sql`not exists (
			select 1 from ${communityMembers} m
			inner join ${user} on ${user.id} = m.user_id
			where m.community_id = ${communityIdRef}
				and m.role = 'admin'
				and ${activeAccountSql}
		)`);
	}
	const where = optionalAndWhere(conditions);
	const data = await db
		.select({
			...summarySelection,
			createdBy: communities.createdBy,
			createdByName: user.name,
			rejectionReason: communities.rejectionReason,
		})
		.from(communities)
		.leftJoin(user, eq(user.id, communities.createdBy))
		.where(where)
		.orderBy(
			opts.newestFirst
				? desc(communities.createdAt)
				: asc(communities.createdAt),
			asc(communities.id),
		)
		.limit(limit)
		.offset(offset);
	const [count] = await db
		.select({ count: sql<number>`count(*)` })
		.from(communities)
		.where(where);
	return { data, total: Number(count?.count ?? 0), limit, offset };
}

/**
 * «Mis comunidades»: a las que pertenezco, con mi rol, y mis solicitudes de
 * creación aún sin aprobar (pendientes o rechazadas).
 */
export async function listUserCommunities(db: DrizzleDB, userId: string) {
	const memberships = await db
		.select({ ...summarySelection, role: communityMembers.role })
		.from(communityMembers)
		.innerJoin(communities, eq(communities.id, communityMembers.communityId))
		.where(eq(communityMembers.userId, userId))
		.orderBy(asc(communities.title), asc(communities.id));
	const requests = await db
		.select({
			id: communities.id,
			slug: communities.slug,
			title: communities.title,
			status: communities.status,
			rejectionReason: communities.rejectionReason,
			createdAt: communities.createdAt,
		})
		.from(communities)
		.where(
			and(
				eq(communities.createdBy, userId),
				sql`${communities.status} in ('pending', 'rejected')`,
			),
		)
		.orderBy(desc(communities.createdAt), asc(communities.id));
	// Solicitudes de ingreso pendientes (F3), para poder retirarlas.
	const joinRequests = await db
		.select({
			communityId: communities.id,
			slug: communities.slug,
			title: communities.title,
			createdAt: communityJoinRequests.createdAt,
		})
		.from(communityJoinRequests)
		.innerJoin(
			communities,
			eq(communities.id, communityJoinRequests.communityId),
		)
		.where(eq(communityJoinRequests.userId, userId))
		.orderBy(desc(communityJoinRequests.createdAt), asc(communities.id));
	return { memberships, requests, joinRequests };
}

/**
 * «Está en las comunidades…» de la ficha del recurso (F2, Q-1): solo las
 * públicas y publicadas que lo enlazan. Las privadas no se revelan.
 */
export async function listPublicCommunitiesForResource(
	db: DrizzleDB,
	resourceId: string,
	limit = 20,
) {
	return db
		.select(summarySelection)
		.from(communities)
		.innerJoin(
			communityResources,
			eq(communityResources.communityId, communities.id),
		)
		.where(
			and(
				eq(communityResources.resourceId, resourceId),
				eq(communities.status, "published"),
				eq(communities.visibility, "public"),
			),
		)
		.orderBy(asc(communities.title), asc(communities.id))
		.limit(Math.min(Math.max(limit, 1), 50));
}

/** Enlace existente, para decidir quién puede quitarlo. */
export async function getCommunityResourceLink(
	db: DrizzleDB,
	communityId: string,
	resourceId: string,
) {
	const [row] = await db
		.select({ addedBy: communityResources.addedBy })
		.from(communityResources)
		.where(
			and(
				eq(communityResources.communityId, communityId),
				eq(communityResources.resourceId, resourceId),
			),
		)
		.limit(1);
	return row ?? null;
}

/**
 * Enlaza un recurso publicado (RF-020, RF-021). No cambia el recurso. Quién
 * puede enlazarlo lo decide `canLinkCommunityResource` en la API.
 */
export async function linkCommunityResource(
	db: DrizzleDB,
	communityId: string,
	resourceId: string,
	addedBy: string,
) {
	await db.transaction(async (tx: DrizzleDB) => {
		await lockCommunity(tx, communityId);
		const [resource] = await tx
			.select({ id: resources.id })
			.from(resources)
			.where(and(eq(resources.id, resourceId), visibleResourceSql))
			.limit(1);
		if (!resource) throw new CommunityError("Recurso no encontrado", 404);
		const inserted = await tx
			.insert(communityResources)
			.values({ communityId, resourceId, addedBy, addedAt: new Date() })
			.onConflictDoNothing()
			.returning({ resourceId: communityResources.resourceId });
		if (!inserted[0]) {
			throw new CommunityError("El recurso ya está en la comunidad", 409);
		}
	});
}

export async function unlinkCommunityResource(
	db: DrizzleDB,
	communityId: string,
	resourceId: string,
) {
	const removed = await db
		.delete(communityResources)
		.where(
			and(
				eq(communityResources.communityId, communityId),
				eq(communityResources.resourceId, resourceId),
			),
		)
		.returning({ resourceId: communityResources.resourceId });
	if (!removed[0]) throw new CommunityError("Recurso no encontrado", 404);
}

/**
 * Contenido de la comunidad (RF-008): recursos y artículos enlazados que
 * siguen publicados, con buscador, filtro por tipo y recuento por tipo.
 */
export async function listCommunityResources(
	db: DrizzleDB,
	communityId: string,
	opts: {
		search?: string;
		resourceType?: string;
		limit?: number;
		offset?: number;
	} = {},
) {
	const { limit, offset } = normalizePagination(opts.limit, opts.offset, 50);
	const base: (SQL | undefined)[] = [
		eq(communityResources.communityId, communityId),
		visibleResourceSql,
	];
	if (opts.search) {
		const term = buildSearchTerm(opts.search);
		base.push(
			sql`(${normalizeSearch(resources.title)} LIKE ${term} OR ${normalizeSearch(resources.description)} LIKE ${term})`,
		);
	}
	const typeCounts = await db
		.select({
			resourceType: resources.resourceType,
			count: sql<number>`count(*)::int`.mapWith(Number),
		})
		.from(communityResources)
		.innerJoin(resources, eq(resources.id, communityResources.resourceId))
		.where(optionalAndWhere(base))
		.groupBy(resources.resourceType)
		.orderBy(asc(resources.resourceType));
	const where = optionalAndWhere([
		...base,
		opts.resourceType
			? eq(resources.resourceType, opts.resourceType)
			: undefined,
	]);
	const data = await db
		.select({
			id: resources.id,
			slug: resources.slug,
			title: resources.title,
			description: resources.description,
			resourceType: resources.resourceType,
			language: resources.language,
			thumbnailUrl: resources.thumbnailUrl,
			addedAt: communityResources.addedAt,
			addedBy: communityResources.addedBy,
		})
		.from(communityResources)
		.innerJoin(resources, eq(resources.id, communityResources.resourceId))
		.where(where)
		.orderBy(desc(communityResources.addedAt), asc(resources.id))
		.limit(limit)
		.offset(offset);
	const [count] = await db
		.select({ count: sql<number>`count(*)` })
		.from(communityResources)
		.innerJoin(resources, eq(resources.id, communityResources.resourceId))
		.where(where);
	return {
		data,
		total: Number(count?.count ?? 0),
		typeCounts,
		limit,
		offset,
	};
}

/**
 * Visita a la ficha (RF-026, ADR-0044): una por sesión de pestaña y ventana,
 * solo en publicadas. Bloquea la comunidad para no perder incrementos.
 */
export async function recordCommunityView(
	db: DrizzleDB,
	slug: string,
	sessionHash: string,
	windowMs: number,
) {
	const now = new Date();
	return db.transaction(async (tx: DrizzleDB) => {
		const [community] = await tx
			.select({ id: communities.id, viewCount: communities.viewCount })
			.from(communities)
			.where(
				and(eq(communities.slug, slug), eq(communities.status, "published")),
			)
			.for("update");
		if (!community) return null;
		await tx
			.delete(communityViewSessions)
			.where(
				and(
					eq(communityViewSessions.communityId, community.id),
					sql`${communityViewSessions.createdAt} < ${new Date(now.getTime() - windowMs)}`,
				),
			);
		const [inserted] = await tx
			.insert(communityViewSessions)
			.values({ communityId: community.id, sessionHash, createdAt: now })
			.onConflictDoNothing()
			.returning({ communityId: communityViewSessions.communityId });
		if (!inserted) return community.viewCount;
		const viewCount = community.viewCount + 1;
		await tx
			.update(communities)
			.set({ viewCount })
			.where(eq(communities.id, community.id));
		return viewCount;
	});
}
