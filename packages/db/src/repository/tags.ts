import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { collectionKeywords } from "../schema/collections.ts";
import { communityTags } from "../schema/communities.ts";
import { resources } from "../schema/resources.ts";
import { resourceTags, tagAliases, tags } from "../schema/tags.ts";
import {
	findSimilarTags,
	normalizeTagLabel,
	parseKeywordString,
	tagSlugFromLabel,
	uniqueNormalizedLabels,
} from "../tags/normalize.ts";
import {
	andWhere,
	buildSearchTerm,
	type DrizzleDB,
	normalizePagination,
	normalizeSearch,
} from "./shared.ts";

export type TagRecord = {
	id: string;
	slug: string;
	label: string;
	description: string | null;
	usageCount: number;
	canonicalTagId: string | null;
	catalog: boolean;
	createdBy: string | null;
	createdAt: Date;
	updatedAt: Date;
};

const tagSelect = {
	id: tags.id,
	slug: tags.slug,
	label: tags.label,
	description: tags.description,
	usageCount: tags.usageCount,
	canonicalTagId: tags.canonicalTagId,
	catalog: tags.catalog,
	createdBy: tags.createdBy,
	createdAt: tags.createdAt,
	updatedAt: tags.updatedAt,
};

export class TagNotFoundError extends Error {
	constructor(idOrSlug: string) {
		super(`Tag not found: ${idOrSlug}`);
		this.name = "TagNotFoundError";
	}
}

export class TagMergeError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "TagMergeError";
	}
}

/**
 * Una operación concurrente cambió las etiquetas implicadas mientras esta
 * esperaba sus bloqueos: la fusión o el borrado pedidos ya no se pueden
 * aplicar tal como se vieron (#756). La API lo traduce a 409.
 */
export class TagConflictError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "TagConflictError";
	}
}

const TAG_CONFLICT_MESSAGE =
	"Otra operación cambió la etiqueta mientras se procesaba; recarga la lista y vuelve a intentarlo";

/**
 * Estado (`canonicalTagId`) de las etiquetas que existían antes de pedir los
 * bloqueos. Tras bloquear se compara con lo releído: una etiqueta que estaba y
 * ya no está, o una canónica que pasó a sinónimo, la cambió otra transacción.
 */
type TagStates = Map<string, string | null>;

async function readTagStates(db: DrizzleDB, ids: string[]): Promise<TagStates> {
	const rows = await db
		.select({ id: tags.id, canonicalTagId: tags.canonicalTagId })
		.from(tags)
		.where(inArray(tags.id, ids));
	return new Map(rows.map((row) => [row.id, row.canonicalTagId]));
}

/**
 * Señal interna: al revalidar los sinónimos de una fusión tras los bloqueos
 * aparece un id menor que el mayor retenido; pedirlo rompería el orden
 * ascendente global, así que se deshace la transacción y se reintenta.
 */
class TagMergeRetryError extends Error {
	constructor() {
		super("Tag locks changed while waiting");
		this.name = "TagMergeRetryError";
	}
}

const TAG_MERGE_MAX_ATTEMPTS = 3;

export async function allocateUniqueSlug(
	db: DrizzleDB,
	baseSlug: string,
	excludeId?: string,
): Promise<string> {
	let candidate = baseSlug;
	let n = 0;
	for (;;) {
		const rows = await db
			.select({ id: tags.id })
			.from(tags)
			.where(eq(tags.slug, candidate))
			.limit(1);
		const existing = rows[0];
		if (!existing || existing.id === excludeId) return candidate;
		n += 1;
		candidate = `${baseSlug}-${n}`;
	}
}

/** Resolve to canonical tag id when the row is a synonym. */
export async function resolveCanonicalTagId(
	db: DrizzleDB,
	tagId: string,
): Promise<string> {
	const row = await db
		.select({ id: tags.id, canonicalTagId: tags.canonicalTagId })
		.from(tags)
		.where(eq(tags.id, tagId))
		.limit(1);
	const found = row[0];
	if (!found) throw new TagNotFoundError(tagId);
	return found.canonicalTagId ?? found.id;
}

export async function getTagById(
	db: DrizzleDB,
	id: string,
): Promise<TagRecord | null> {
	const rows = await db
		.select(tagSelect)
		.from(tags)
		.where(eq(tags.id, id))
		.limit(1);
	return rows[0] ?? null;
}

export async function getTagBySlug(
	db: DrizzleDB,
	slug: string,
): Promise<TagRecord | null> {
	const rows = await db
		.select(tagSelect)
		.from(tags)
		.where(eq(tags.slug, slug))
		.limit(1);
	return rows[0] ?? null;
}

/**
 * Find or create a canonical tag by label.
 * If a synonym matches, returns the canonical tag.
 *
 * Dos altas simultáneas del mismo alias no deben chocar en el índice único de
 * slug (#711): la inserción es idempotente y, si otra transacción ganó, se
 * reutiliza su fila. El llamador debe resolver las etiquetas en un orden
 * estable para que dos guardados con las mismas etiquetas no se interbloqueen.
 */
export async function ensureTag(
	db: DrizzleDB,
	rawLabel: string,
): Promise<TagRecord> {
	const label = normalizeTagLabel(rawLabel);
	if (!label) {
		throw new Error("Tag label is required");
	}
	const slug = tagSlugFromLabel(label);

	for (;;) {
		const bySlug = await getTagBySlug(db, slug);
		if (bySlug) {
			if (bySlug.canonicalTagId) {
				const canonical = await getTagById(db, bySlug.canonicalTagId);
				if (canonical) return canonical;
			}
			return bySlug;
		}

		const id = crypto.randomUUID();
		const now = new Date();
		const inserted = await db
			.insert(tags)
			.values({
				id,
				slug,
				label,
				description: null,
				usageCount: 0,
				canonicalTagId: null,
				createdAt: now,
				updatedAt: now,
			})
			.onConflictDoNothing({ target: tags.slug })
			.returning({ id: tags.id });
		if (inserted.length > 0) {
			const created = await getTagById(db, id);
			if (!created) throw new Error("Failed to create tag");
			return created;
		}
		// Otra transacción insertó el slug (o abortó y la fila desapareció):
		// la vuelta lo resuelve reutilizando la ganadora o reintentando.
	}
}

export async function listTags(
	db: DrizzleDB,
	opts: {
		limit?: number;
		offset?: number;
		search?: string;
		/** When true, only canonical tags (no synonyms). Default true. */
		canonicalOnly?: boolean;
		/** Añade `collectionCount`; solo lo pide el panel (#623). */
		withCollectionCount?: boolean;
	} = {},
) {
	const { limit, offset } = normalizePagination(opts.limit, opts.offset);
	const conditions = [];
	const canonicalOnly = opts.canonicalOnly !== false;

	if (canonicalOnly) {
		conditions.push(isNull(tags.canonicalTagId));
	}
	if (opts.search) {
		const term = buildSearchTerm(opts.search);
		conditions.push(
			sql`(${normalizeSearch(tags.label)} LIKE ${term} OR ${normalizeSearch(tags.slug)} LIKE ${term})`,
		);
	}

	const where = andWhere(conditions);
	const query = db
		.select({
			...tagSelect,
			// Borrar una palabra clave también la quita de las colecciones (#623).
			...(opts.withCollectionCount && {
				collectionCount: sql<number>`(select count(*)::int from ${collectionKeywords} ck where ck.tag_id = ${tags.id})`,
			}),
		})
		.from(tags)
		.limit(limit)
		.offset(offset)
		.orderBy(desc(tags.usageCount), asc(tags.label));
	const rows = where ? await query.where(where) : await query;

	const countQuery = db.select({ count: sql<number>`count(*)` }).from(tags);
	const countRows = where ? await countQuery.where(where) : await countQuery;

	return {
		data: rows,
		total: Number(countRows[0]?.count ?? 0),
		limit,
		offset,
	};
}

export async function listPopularTags(db: DrizzleDB, limit = 20) {
	const { limit: safeLimit } = normalizePagination(limit, 0);
	return db
		.select(tagSelect)
		.from(tags)
		.where(and(isNull(tags.canonicalTagId), sql`${tags.usageCount} > 0`))
		.orderBy(desc(tags.usageCount), asc(tags.label))
		.limit(Math.min(safeLimit, 50));
}

/** Autocomplete: prefix / contains match, fast path for tagging UI. */
export async function suggestTags(
	db: DrizzleDB,
	query: string,
	limit = 10,
): Promise<TagRecord[]> {
	const q = query.trim();
	if (!q) {
		return listPopularTags(db, limit);
	}
	const result = await listTags(db, {
		search: q,
		limit: Math.min(limit, 25),
		offset: 0,
		canonicalOnly: true,
	});
	return result.data;
}

export async function listResourceTags(
	db: DrizzleDB,
	resourceId: string,
): Promise<TagRecord[]> {
	const rows = await db
		.select(tagSelect)
		.from(resourceTags)
		.innerJoin(tags, eq(resourceTags.tagId, tags.id))
		.where(eq(resourceTags.resourceId, resourceId))
		.orderBy(asc(tags.label));
	return rows;
}

/**
 * Bloquea filas de `tags` en orden ascendente de id (FOR NO KEY UPDATE) y
 * devuelve los ids ya ordenados.
 *
 * Todas las rutas que cambian enlaces o contadores de etiquetas deben tomar
 * sus bloqueos así antes de tocar nada: el orden fijo evita los interbloqueos
 * entre la edición de un recurso, la fusión, el borrado y el recálculo de
 * contadores (#709, #711). NO KEY UPDATE no choca con el KEY SHARE que
 * PostgreSQL toma en las claves foráneas de `resource_tags`, así que insertar
 * enlaces desde otra transacción no se queda esperando.
 */
export async function lockTagsInIdOrder(
	db: DrizzleDB,
	ids: Iterable<string>,
): Promise<string[]> {
	const ordered = [...new Set(ids)].sort();
	if (ordered.length === 0) return ordered;
	// ORDER BY + FOR: el nodo LockRows bloquea después de ordenar, de modo que
	// las filas se adquieren siempre en el mismo orden.
	await db
		.select({ id: tags.id })
		.from(tags)
		.where(inArray(tags.id, ordered))
		.orderBy(asc(tags.id))
		.for("no key update");
	return ordered;
}

export async function recomputeUsageCount(db: DrizzleDB, tagId: string) {
	const countRows = await db
		.select({ count: sql<number>`count(*)` })
		.from(resourceTags)
		.where(eq(resourceTags.tagId, tagId));
	const count = Number(countRows[0]?.count ?? 0);
	await db
		.update(tags)
		.set({ usageCount: count, updatedAt: new Date() })
		.where(eq(tags.id, tagId));
	return count;
}

/**
 * Replace the free tags of a resource with the given labels (create missing).
 * Returns the final tag list. Also refreshes denormalized usage counts.
 * ADR-0042: free text never attaches or removes catalog keywords, and
 * `resources.keywords` keeps the original text.
 *
 * `markContentChanged` (por defecto true) anota `content_changed_at` en la
 * misma transacción que el cambio de etiquetas. La pasada masiva de
 * `migrateKeywordsToTags` lo desactiva: enlazar lo ya importado no es una
 * edición y no debe impedir recuperar el sello legacy (#666).
 */
export async function setResourceTagsByLabels(
	db: DrizzleDB,
	resourceId: string,
	labels: string[],
	opts: { markContentChanged?: boolean } = {},
): Promise<TagRecord[]> {
	// Una fusión concurrente puede convertir en sinónima una etiqueta después
	// de que el guardado la haya bloqueado. Si la revalidación obliga a pedir
	// un id menor que uno ya retenido, se deshace la transacción y se repite:
	// los bloqueos se vuelven a adquirir en orden ascendente desde cero y el
	// ciclo de esperas entre transacciones no puede cerrarse (#711).
	for (let attempt = 1; ; attempt++) {
		try {
			return await db.transaction((tx: DrizzleDB) =>
				syncResourceTags(tx, resourceId, labels, opts),
			);
		} catch (error) {
			if (
				error instanceof TagLockRetryError &&
				attempt < TAG_LOCK_MAX_ATTEMPTS
			) {
				continue;
			}
			throw error;
		}
	}
}

/**
 * Señal interna: tras adquirir los bloqueos, revalidar descubrió etiquetas
 * que no se pueden bloquear sin romper el orden ascendente de id.
 */
class TagLockRetryError extends Error {
	constructor() {
		super("Tag locks changed while waiting");
		this.name = "TagLockRetryError";
	}
}

const TAG_LOCK_MAX_ATTEMPTS = 3;

/**
 * Sigue la cadena de sinónimos con lecturas frescas (READ COMMITTED ve lo que
 * la fusión haya confirmado) y devuelve la etiqueta canónica.
 */
async function canonicalTag(
	db: DrizzleDB,
	tag: TagRecord,
	cache: Map<string, TagRecord>,
): Promise<TagRecord> {
	let current = tag;
	const seen = new Set<string>();
	for (;;) {
		if (seen.has(current.id)) {
			throw new Error(`Ciclo de sinónimos en la etiqueta ${current.id}`);
		}
		seen.add(current.id);
		const fresh = cache.get(current.id) ?? (await getTagById(db, current.id));
		if (!fresh) return current;
		cache.set(fresh.id, fresh);
		if (!fresh.canonicalTagId || fresh.canonicalTagId === fresh.id) {
			return fresh;
		}
		current = fresh;
	}
}

async function syncResourceTags(
	tx: DrizzleDB,
	resourceId: string,
	labels: string[],
	opts: { markContentChanged?: boolean },
): Promise<TagRecord[]> {
	// Mismo orden que restoreResourceVersion, antes de calcular las diferencias (#709).
	// NO KEY UPDATE, no FOR UPDATE: sigue serializando con la restauración y
	// con otra edición, pero no choca con el KEY SHARE que la clave foránea
	// de resource_tags pide en el recurso durante una fusión (#711).
	await tx
		.select({ id: resources.id })
		.from(resources)
		.where(eq(resources.id, resourceId))
		.for("no key update");
	// Orden estable por slug (desempate por etiqueta): dos guardados que
	// crean las mismas etiquetas nuevas las resuelven en el mismo orden y
	// no se interbloquean en el índice único (#711).
	const normalized = uniqueNormalizedLabels(labels)
		.map((label) => ({ label, slug: tagSlugFromLabel(label) }))
		.sort((a, b) => {
			if (a.slug !== b.slug) return a.slug < b.slug ? -1 : 1;
			if (a.label === b.label) return 0;
			return a.label < b.label ? -1 : 1;
		})
		.map(({ label }) => label);

	const locked = new Set<string>();
	for (;;) {
		const desired: TagRecord[] = [];
		for (const label of normalized) {
			const tag = await ensureTag(tx, label);
			if (!tag.catalog) desired.push(tag);
		}
		const current = (await listResourceTags(tx, resourceId)).filter(
			(t) => !t.catalog,
		);

		// Revalidar DESPUÉS de los bloqueos: mientras se esperaba, la fusión
		// pudo mover enlaces o marcar como sinónima alguna de estas etiquetas.
		// Las filas ya retenidas no cambian hasta el final de la transacción.
		const cache = new Map<string, TagRecord>();
		const canonicalOf = new Map<string, TagRecord>();
		for (const tag of [...desired, ...current]) {
			if (!canonicalOf.has(tag.id)) {
				canonicalOf.set(tag.id, await canonicalTag(tx, tag, cache));
			}
		}

		const needed = new Set<string>();
		// Se bloquean tanto las filas reales (las que se pueden borrar o
		// recalcular) como sus canónicas (las que heredan el enlace tras una
		// fusión): cualquier cambio posterior en ellas queda serializado.
		for (const tag of [...desired, ...current]) needed.add(tag.id);
		for (const tag of canonicalOf.values()) needed.add(tag.id);

		const pending = [...needed].filter((id) => !locked.has(id));
		if (pending.length > 0) {
			const maxLocked = [...locked].sort().at(-1);
			if (maxLocked && pending.some((id) => id < maxLocked)) {
				// Pedir un id menor que uno retenido rompería el orden global.
				throw new TagLockRetryError();
			}
			// Bloquear en orden de id ANTES de tocar enlaces (#711): así el
			// KEY SHARE de la clave foránea nunca se pide en un orden distinto
			// al de otra transacción (fusión, borrado, catálogo).
			await lockTagsInIdOrder(tx, [...locked, ...needed]);
			for (const id of needed) locked.add(id);
			continue; // releer con los bloqueos ya adquiridos
		}

		// Todos los implicados están bloqueados y revalidados: plan definitivo.
		// Se compara por id exacto: un enlace a un sinónimo se sustituye por la
		// canónica y una etiqueta pedida que ya está enlazada no se duplica.
		const desiredById = new Map<string, TagRecord>();
		for (const tag of desired) {
			const canonical = canonicalOf.get(tag.id) as TagRecord;
			desiredById.set(canonical.id, canonical);
		}
		const desiredIds = new Set(desiredById.keys());
		const currentIds = new Set(current.map((tag) => tag.id));
		const toRemove = current.filter((tag) => !desiredIds.has(tag.id));
		const toAdd = [...desiredById.values()].filter(
			(tag) => !currentIds.has(tag.id),
		);

		// Revisión de #666: la marca `content_changed_at` va en la misma transacción
		// que el cambio de etiquetas, para que `--mark-certified` no los vea separados.
		if (toRemove.length > 0 || toAdd.length > 0) {
			if (toRemove.length > 0) {
				await tx.delete(resourceTags).where(
					and(
						eq(resourceTags.resourceId, resourceId),
						inArray(
							resourceTags.tagId,
							toRemove.map((t) => t.id),
						),
					),
				);
			}

			const now = new Date();
			for (const tag of toAdd) {
				// La fusión pudo mover el mismo enlace mientras esperábamos su
				// bloqueo: el enlace ya existe y no hay nada que insertar (#711).
				await tx
					.insert(resourceTags)
					.values({ resourceId, tagId: tag.id, createdAt: now })
					.onConflictDoNothing();
			}

			if (opts.markContentChanged !== false) {
				await tx
					.update(resources)
					.set({ contentChangedAt: new Date() })
					.where(eq(resources.id, resourceId));
			}
		}

		const recount = new Set<string>();
		for (const tag of toRemove) {
			recount.add(tag.id);
			recount.add((canonicalOf.get(tag.id) as TagRecord).id);
		}
		for (const tag of toAdd) recount.add(tag.id);
		for (const tagId of recount) {
			await recomputeUsageCount(tx, tagId);
		}

		return listResourceTags(tx, resourceId);
	}
}

/**
 * Sync tags from a free-text keywords string (create + attach, dual-write path).
 */
export async function syncTagsFromKeywords(
	db: DrizzleDB,
	resourceId: string,
	keywords: string | null | undefined,
	opts: { markContentChanged?: boolean } = {},
): Promise<TagRecord[]> {
	const labels = parseKeywordString(keywords);
	return setResourceTagsByLabels(db, resourceId, labels, opts);
}

/**
 * Bulk migrate resources.keywords → resource_tags.
 * Idempotent: re-running re-syncs labels from keywords.
 */
export async function migrateKeywordsToTags(db: DrizzleDB): Promise<{
	resourcesProcessed: number;
	tagsCreated: number;
	linksCreated: number;
}> {
	const rows = await db
		.select({ id: resources.id, keywords: resources.keywords })
		.from(resources)
		.where(
			and(isNull(resources.deletedAt), sql`${resources.keywords} IS NOT NULL`),
		);

	let tagsCreated = 0;
	let linksCreated = 0;
	const beforeCount = await db
		.select({ count: sql<number>`count(*)` })
		.from(tags);
	const tagsBefore = Number(beforeCount[0]?.count ?? 0);
	const linksBeforeRows = await db
		.select({ count: sql<number>`count(*)` })
		.from(resourceTags);
	const linksBefore = Number(linksBeforeRows[0]?.count ?? 0);

	for (const row of rows) {
		// Enlazar las palabras clave importadas no es una edición manual: no
		// debe anotar `content_changed_at` ni bloquear el sello legacy (#666).
		await syncTagsFromKeywords(db, row.id, row.keywords, {
			markContentChanged: false,
		});
	}

	const afterCount = await db
		.select({ count: sql<number>`count(*)` })
		.from(tags);
	const tagsAfter = Number(afterCount[0]?.count ?? 0);
	const linksAfterRows = await db
		.select({ count: sql<number>`count(*)` })
		.from(resourceTags);
	const linksAfter = Number(linksAfterRows[0]?.count ?? 0);

	tagsCreated = Math.max(0, tagsAfter - tagsBefore);
	linksCreated = Math.max(0, linksAfter - linksBefore);

	return {
		resourcesProcessed: rows.length,
		tagsCreated,
		linksCreated,
	};
}

export async function updateTag(
	db: DrizzleDB,
	id: string,
	data: { label?: string; description?: string | null },
): Promise<TagRecord> {
	const existing = await getTagById(db, id);
	if (!existing) throw new TagNotFoundError(id);

	const patch: {
		label?: string;
		slug?: string;
		description?: string | null;
		updatedAt: Date;
	} = { updatedAt: new Date() };

	if (data.label !== undefined) {
		const label = normalizeTagLabel(data.label);
		if (!label) throw new Error("Tag label is required");
		const slug = await allocateUniqueSlug(db, tagSlugFromLabel(label), id);
		patch.label = label;
		patch.slug = slug;
	}
	if (data.description !== undefined) {
		patch.description = data.description;
	}

	await db.update(tags).set(patch).where(eq(tags.id, id));
	const updated = await getTagById(db, id);
	if (!updated) throw new TagNotFoundError(id);
	return updated;
}

/**
 * Merge source into target: reassign resource links, mark source as synonym of target.
 */
export async function mergeTags(
	db: DrizzleDB,
	sourceId: string,
	targetId: string,
): Promise<{ target: TagRecord; reassigned: number }> {
	const seen = await readTagStates(db, [sourceId, targetId]);
	for (let attempt = 1; ; attempt++) {
		try {
			return await db.transaction((tx) =>
				mergeTagAssignments(tx, sourceId, targetId, seen),
			);
		} catch (error) {
			if (error instanceof TagMergeRetryError) {
				if (attempt < TAG_MERGE_MAX_ATTEMPTS) continue;
				throw new TagConflictError(TAG_CONFLICT_MESSAGE);
			}
			throw error;
		}
	}
}

/**
 * Bloquea origen, destino y sinónimos antes de leer o modificar enlaces.
 *
 * Es la única forma de bloquear que usan la fusión y el borrado: todas las
 * etiquetas implicadas (incluidos los sinónimos, que pueden ordenar antes que
 * su canónica) en una sola pasada ascendente de id. Si la revalidación pide un
 * id menor que uno ya retenido, se reintenta desde cero (#711, #725, #756).
 */
async function lockTagAndSynonymsInOrder(
	db: DrizzleDB,
	sourceId: string,
	targetId?: string,
): Promise<void> {
	const involved = new Set<string>([sourceId]);
	if (targetId !== undefined) involved.add(targetId);
	const synonymsOfSource = async () =>
		(
			await db
				.select({ id: tags.id })
				.from(tags)
				.where(eq(tags.canonicalTagId, sourceId))
		).map((row) => row.id);
	// Primera lectura sin bloqueo solo para reunir el conjunto inicial; se
	// revalida después de bloquear.
	for (const id of await synonymsOfSource()) involved.add(id);
	for (;;) {
		await lockTagsInIdOrder(db, involved);
		const pending = (await synonymsOfSource()).filter(
			(id) => !involved.has(id),
		);
		if (pending.length === 0) break;
		const maxLocked = [...involved].sort().at(-1);
		if (maxLocked && pending.some((id) => id < maxLocked)) {
			throw new TagMergeRetryError();
		}
		for (const id of pending) involved.add(id);
	}
}

async function mergeTagAssignments(
	db: DrizzleDB,
	sourceId: string,
	targetId: string,
	seen: TagStates,
): Promise<{ target: TagRecord; reassigned: number }> {
	if (sourceId === targetId) {
		throw new TagMergeError("Cannot merge a tag into itself");
	}
	await lockTagAndSynonymsInOrder(db, sourceId, targetId);
	// Lecturas después de los bloqueos: ven lo ya confirmado y no cambian
	// mientras la transacción los retiene.
	const source = await getTagById(db, sourceId);
	const target = await getTagById(db, targetId);
	// Revalidar contra lo visto antes de esperar (#756): si otra transacción
	// borró una de las dos o fusionó una canónica mientras tanto, la fusión
	// pedida ya no es la que se ve; aplicarla repuntaría sinónimos a un
	// término distinto del que recibió sus enlaces.
	const changedMeanwhile = (id: string, now: TagRecord | null) =>
		seen.has(id) && (!now || (seen.get(id) === null && !!now.canonicalTagId));
	if (
		changedMeanwhile(sourceId, source) ||
		changedMeanwhile(targetId, target)
	) {
		throw new TagConflictError(TAG_CONFLICT_MESSAGE);
	}
	if (!source) throw new TagNotFoundError(sourceId);
	if (!target) throw new TagNotFoundError(targetId);
	if (target.canonicalTagId) {
		throw new TagMergeError(
			"Target tag is itself a synonym; merge into canonical",
		);
	}
	// Moving free-tag links onto a catalog keyword could exceed 5 per resource.
	if (source.catalog !== target.catalog) {
		throw new TagMergeError(
			"Cannot merge a free tag with a catalog keyword (ADR-0042)",
		);
	}

	const sourceLinks = await db
		.select({ resourceId: resourceTags.resourceId })
		.from(resourceTags)
		.where(eq(resourceTags.tagId, sourceId));

	let reassigned = 0;
	const now = new Date();
	for (const link of sourceLinks) {
		const existing = await db
			.select({ resourceId: resourceTags.resourceId })
			.from(resourceTags)
			.where(
				and(
					eq(resourceTags.resourceId, link.resourceId),
					eq(resourceTags.tagId, targetId),
				),
			)
			.limit(1);
		if (existing.length === 0) {
			await db.insert(resourceTags).values({
				resourceId: link.resourceId,
				tagId: targetId,
				createdAt: now,
			});
			reassigned += 1;
		}
	}

	await db.delete(resourceTags).where(eq(resourceTags.tagId, sourceId));

	// Las colecciones también enlazan palabras clave de catálogo (#611).
	const collectionLinks = await db
		.select({ collectionId: collectionKeywords.collectionId })
		.from(collectionKeywords)
		.where(eq(collectionKeywords.tagId, sourceId));
	if (collectionLinks.length > 0) {
		await db
			.insert(collectionKeywords)
			.values(
				collectionLinks.map(({ collectionId }) => ({
					collectionId,
					tagId: targetId,
				})),
			)
			.onConflictDoNothing();
		await db
			.delete(collectionKeywords)
			.where(eq(collectionKeywords.tagId, sourceId));
	}

	// Las comunidades también enlazan palabras clave del catálogo (#493).
	const communityLinks = await db
		.select({ communityId: communityTags.communityId })
		.from(communityTags)
		.where(eq(communityTags.tagId, sourceId));
	if (communityLinks.length > 0) {
		await db
			.insert(communityTags)
			.values(
				communityLinks.map(({ communityId }) => ({
					communityId,
					tagId: targetId,
				})),
			)
			.onConflictDoNothing();
		await db.delete(communityTags).where(eq(communityTags.tagId, sourceId));
	}

	// Los alias de búsqueda siguen al término canónico: si se quedaran en el
	// sinónimo, dejarían de encontrar nada al ocultarse su fila (ADR-0042).
	const aliases = await db
		.select({ alias: tagAliases.alias, normalized: tagAliases.normalized })
		.from(tagAliases)
		.where(eq(tagAliases.tagId, sourceId));
	if (aliases.length > 0) {
		await db
			.insert(tagAliases)
			.values(
				aliases.map(({ alias, normalized }) => ({
					id: `${targetId}:${normalized}`,
					tagId: targetId,
					alias,
					normalized,
				})),
			)
			.onConflictDoNothing();
		await db.delete(tagAliases).where(eq(tagAliases.tagId, sourceId));
	}

	await db
		.update(tags)
		.set({
			canonicalTagId: targetId,
			usageCount: 0,
			updatedAt: now,
		})
		.where(eq(tags.id, sourceId));

	// Los sinónimos del origen ya están bloqueados.
	await db
		.update(tags)
		.set({ canonicalTagId: targetId, updatedAt: now })
		.where(eq(tags.canonicalTagId, sourceId));

	await recomputeUsageCount(db, targetId);
	const updatedTarget = await getTagById(db, targetId);
	if (!updatedTarget) throw new TagNotFoundError(targetId);
	return { target: updatedTarget, reassigned };
}

export async function deleteTag(
	db: DrizzleDB,
	id: string,
	opts: { reassignToId?: string } = {},
): Promise<void> {
	const seen = await readTagStates(
		db,
		opts.reassignToId ? [id, opts.reassignToId] : [id],
	);
	for (let attempt = 1; ; attempt++) {
		try {
			await db.transaction(async (tx) => {
				if (opts.reassignToId) {
					await mergeTagAssignments(tx, id, opts.reassignToId, seen);
				} else {
					// Mismo conjunto y orden que la fusión: la etiqueta y todos
					// sus sinónimos en una pasada ascendente (#756).
					await lockTagAndSynonymsInOrder(tx, id);
					if (!(await getTagById(tx, id))) {
						// Estaba al empezar: la borró otra transacción.
						if (seen.has(id)) throw new TagConflictError(TAG_CONFLICT_MESSAGE);
						throw new TagNotFoundError(id);
					}
				}

				await tx.delete(resourceTags).where(eq(resourceTags.tagId, id));
				await tx
					.update(tags)
					.set({ canonicalTagId: null })
					.where(eq(tags.canonicalTagId, id));
				await tx.delete(tags).where(eq(tags.id, id));
			});
			return;
		} catch (error) {
			if (error instanceof TagMergeRetryError) {
				if (attempt < TAG_MERGE_MAX_ATTEMPTS) continue;
				throw new TagConflictError(TAG_CONFLICT_MESSAGE);
			}
			throw error;
		}
	}
}

export async function listSimilarTagsFor(
	db: DrizzleDB,
	tagId: string,
	opts: { maxDistance?: number; limit?: number } = {},
): Promise<TagRecord[]> {
	const tag = await getTagById(db, tagId);
	if (!tag) throw new TagNotFoundError(tagId);

	const catalog = await db
		.select({ id: tags.id, label: tags.label, slug: tags.slug })
		.from(tags)
		.where(isNull(tags.canonicalTagId));

	const similar = findSimilarTags(catalog, {
		label: tag.label,
		slug: tag.slug,
		excludeId: tag.id,
		maxDistance: opts.maxDistance,
		limit: opts.limit,
	});

	if (similar.length === 0) return [];
	const ids = similar.map((s) => s.id);
	const rows = await db
		.select(tagSelect)
		.from(tags)
		.where(inArray(tags.id, ids));
	// Preserve similarity order
	const byId = new Map(rows.map((r) => [r.id, r]));
	return ids.map((id) => byId.get(id)).filter((r): r is TagRecord => r != null);
}

/** Resource ids that carry the given tag (canonical). */
export async function listResourceIdsByTagSlug(
	db: DrizzleDB,
	slug: string,
): Promise<{ tag: TagRecord; resourceIds: string[] }> {
	const tag = await getTagBySlug(db, slug);
	if (!tag) throw new TagNotFoundError(slug);
	const canonicalId = tag.canonicalTagId ?? tag.id;
	const canonical =
		canonicalId === tag.id ? tag : ((await getTagById(db, canonicalId)) ?? tag);

	// Include synonyms that point to this canonical
	const synonymRows = await db
		.select({ id: tags.id })
		.from(tags)
		.where(eq(tags.canonicalTagId, canonical.id));
	const tagIds = [canonical.id, ...synonymRows.map((s) => s.id)];

	const links = await db
		.select({ resourceId: resourceTags.resourceId })
		.from(resourceTags)
		.where(inArray(resourceTags.tagId, tagIds));

	return {
		tag: canonical,
		resourceIds: [...new Set(links.map((l) => l.resourceId))],
	};
}
