import {
	and,
	asc,
	eq,
	inArray,
	isNotNull,
	isNull,
	type SQLWrapper,
	sql,
} from "drizzle-orm";
import { collectionKeywords } from "../schema/collections.ts";
import { communityTags } from "../schema/communities.ts";
import { knowledgeAreas } from "../schema/knowledge-areas.ts";
import { resources } from "../schema/resources.ts";
import { resourceTags, tagAliases, tags } from "../schema/tags.ts";
import {
	type KeywordCatalogEntry,
	type KeywordSuggestion,
	keywordIndex,
	MAX_KEYWORD_SELECTIONS,
	matchLegacyLabels,
	normalizeKeywordKey,
	searchKeywordCatalog,
	validateKeywordSelection,
} from "../tags/keyword-catalog.ts";
import { normalizeTagLabel, tagSlugFromLabel } from "../tags/normalize.ts";
import type { DrizzleDB } from "./shared.ts";
import {
	allocateUniqueSlug,
	mergeTags,
	recomputeUsageCount,
	TagMergeError,
	TagNotFoundError,
} from "./tags.ts";

export type CatalogKeyword = { id: string; slug: string; label: string };

/**
 * Denominaciones de catálogo de un recurso, separadas por comas. Es lo que
 * FTS, feeds y recomendaciones leen junto a `keywords` (ADR-0042).
 */
export function catalogLabelsSql(resourceId: SQLWrapper) {
	return sql<
		string | null
	>`(select string_agg(t.label, ',' order by t.label) from resource_tags rt join tags t on t.id = rt.tag_id where rt.resource_id = ${resourceId} and t.catalog)`;
}

/**
 * Términos seleccionables del catálogo con sus alias: sin los retirados por
 * pasar a ser áreas de conocimiento (#448). Dos consultas en total.
 */
export async function listKeywordCatalog(
	db: DrizzleDB,
): Promise<KeywordCatalogEntry[]> {
	const rows = await db
		.select({ id: tags.id, slug: tags.slug, label: tags.label })
		.from(tags)
		.where(
			and(
				eq(tags.catalog, true),
				isNull(tags.canonicalTagId),
				isNull(tags.retiredAt),
			),
		);
	const aliasRows = await db
		.select({ tagId: tagAliases.tagId, alias: tagAliases.alias })
		.from(tagAliases);
	return rows.map((row) => ({
		...row,
		aliases: aliasRows
			.filter((alias) => alias.tagId === row.id)
			.map((alias) => alias.alias),
	}));
}

export async function searchCatalogKeywords(
	db: DrizzleDB,
	query: string,
): Promise<KeywordSuggestion[]> {
	return searchKeywordCatalog(query, await listKeywordCatalog(db));
}

/**
 * Alta de un término (admin/curator, ruta protegida). Rechaza una
 * denominación normalizada repetida; el índice tags_catalog_label_unique
 * cubre dos altas simultáneas.
 */
export async function createCatalogKeyword(
	db: DrizzleDB,
	input: { label: string; aliases?: string[]; createdBy: string },
): Promise<
	| { status: "invalid" }
	| { status: "duplicate" | "created"; keyword: CatalogKeyword }
> {
	const label = normalizeTagLabel(input.label);
	const key = label ? normalizeKeywordKey(label) : "";
	if (!label || !key) return { status: "invalid" };

	// Incluye los retirados: su denominación sigue ocupando el índice único.
	const findDuplicate = async (): Promise<CatalogKeyword | undefined> => {
		const rows = await db
			.select({ id: tags.id, slug: tags.slug, label: tags.label })
			.from(tags)
			.where(eq(tags.catalog, true));
		return rows.find((entry) => normalizeKeywordKey(entry.label) === key);
	};
	const existing = await findDuplicate();
	if (existing) return { status: "duplicate", keyword: existing };

	const keyword = {
		id: crypto.randomUUID(),
		slug: await allocateUniqueSlug(db, tagSlugFromLabel(label)),
		label,
	};
	const inserted = await db
		.insert(tags)
		.values({ ...keyword, catalog: true, createdBy: input.createdBy })
		.onConflictDoNothing()
		.returning({ id: tags.id });
	if (inserted.length === 0) {
		// Otra alta simultánea ganó el índice único.
		const raced = await findDuplicate();
		if (!raced) throw new Error("No se pudo crear la palabra clave");
		return { status: "duplicate", keyword: raced };
	}

	const seen = new Set([key]);
	for (const raw of input.aliases ?? []) {
		const alias = normalizeTagLabel(raw);
		const normalized = alias ? normalizeKeywordKey(alias) : "";
		if (!alias || !normalized || seen.has(normalized)) continue;
		seen.add(normalized);
		await db.insert(tagAliases).values({
			id: `${keyword.id}:${normalized}`,
			tagId: keyword.id,
			alias,
			normalized,
		});
	}
	return { status: "created", keyword };
}

export async function listResourceCatalogKeywords(
	db: DrizzleDB,
	resourceId: string,
): Promise<CatalogKeyword[]> {
	return db
		.select({ id: tags.id, slug: tags.slug, label: tags.label })
		.from(resourceTags)
		.innerJoin(tags, eq(resourceTags.tagId, tags.id))
		.where(and(eq(resourceTags.resourceId, resourceId), eq(tags.catalog, true)))
		.orderBy(asc(tags.label));
}

/**
 * Valida una selección: lista de ids del catálogo, sin duplicados y como
 * máximo 5. Un término retirado (#448) solo vale si ya estaba en `keep` (las
 * palabras clave actuales del recurso). Lanza un Error con `status: 400`,
 * que las rutas CRUD convierten en respuesta.
 */
export async function assertCatalogKeywordIds(
	db: DrizzleDB,
	keywordIds: unknown,
	keep: readonly string[] = [],
): Promise<string[]> {
	const selection = validateKeywordSelection(keywordIds);
	if (!selection.ok) {
		throw Object.assign(new Error(selection.message), { status: 400 });
	}
	if (selection.ids.length > 0) {
		const found = await db
			.select({ id: tags.id, label: tags.label, retiredAt: tags.retiredAt })
			.from(tags)
			.where(and(inArray(tags.id, selection.ids), eq(tags.catalog, true)));
		if (found.length !== selection.ids.length) {
			throw Object.assign(
				new Error("Alguna palabra clave no pertenece al catálogo"),
				{ status: 400 },
			);
		}
		const retired = found.find(
			(row) => row.retiredAt !== null && !keep.includes(row.id),
		);
		if (retired) {
			throw Object.assign(
				new Error(
					`La palabra clave «${retired.label}» se ha retirado del catálogo: usa el área de conocimiento`,
				),
				{ status: 400 },
			);
		}
	}
	return selection.ids;
}

/**
 * Sustituye las palabras clave de catálogo del recurso. No toca las
 * etiquetas libres ni el texto de `keywords`.
 */
export async function setResourceCatalogKeywords(
	db: DrizzleDB,
	resourceId: string,
	keywordIds: unknown,
): Promise<void> {
	const current = (await listResourceCatalogKeywords(db, resourceId)).map(
		(keyword) => keyword.id,
	);
	const desired = await assertCatalogKeywordIds(db, keywordIds, current);
	const toRemove = current.filter((id) => !desired.includes(id));
	const toAdd = desired.filter((id) => !current.includes(id));

	if (toRemove.length > 0) {
		await db
			.delete(resourceTags)
			.where(
				and(
					eq(resourceTags.resourceId, resourceId),
					inArray(resourceTags.tagId, toRemove),
				),
			);
	}
	if (toAdd.length > 0) {
		await db
			.insert(resourceTags)
			.values(toAdd.map((tagId) => ({ resourceId, tagId })))
			.onConflictDoNothing();
	}
	for (const tagId of [...toRemove, ...toAdd]) {
		await recomputeUsageCount(db, tagId);
	}
}

export type LegacyKeywordReport = {
	dryRun: boolean;
	totals: {
		resources: number;
		withMatch: number;
		coverage: number;
		assigned: number;
		alreadyAssigned: number;
		overLimit: number;
	};
	/** Etiquetas sin correspondencia, con el número de recursos que las usan. */
	unmatched: Array<{ label: string; resources: number }>;
	/** Alias de varios términos (ABP): necesitan una correspondencia confirmada. */
	ambiguous: Array<{ label: string; resources: number }>;
	/** Superarían 5 términos: no se asigna nada hasta revisarlos. */
	overLimit: Array<{
		resourceId: string;
		title: string;
		current: string[];
		proposed: string[];
	}>;
	assigned: Array<{ resourceId: string; added: string[] }>;
};

type LabelCounts = Map<string, { label: string; resources: number }>;

/** Cuenta cada etiqueta una vez por recurso. */
function tally(counts: LabelCounts, labels: string[]) {
	for (const key of new Set(labels.map(normalizeKeywordKey))) {
		const entry = counts.get(key) ?? {
			label: labels.find((label) => normalizeKeywordKey(label) === key) ?? key,
			resources: 0,
		};
		entry.resources += 1;
		counts.set(key, entry);
	}
}

function sortByUse(counts: LabelCounts) {
	return [...counts.values()].sort(
		(a, b) => b.resources - a.resources || a.label.localeCompare(b.label, "es"),
	);
}

/**
 * Correspondencia de las etiquetas de origen (`resources.keywords`) con el
 * catálogo (issue #384, apartado 5). Identidad y alias; nunca crea términos
 * ni toca `keywords`. Lee catálogo, recursos y enlaces una sola vez.
 * Repetirla no duplica nada: solo añade los ids que faltan.
 */
export async function mapLegacyKeywords(
	db: DrizzleDB,
	options: { dryRun: boolean },
): Promise<LegacyKeywordReport> {
	const index = keywordIndex(await listKeywordCatalog(db));
	const rows = await db
		.select({
			id: resources.id,
			title: resources.title,
			keywords: resources.keywords,
		})
		.from(resources)
		.where(and(isNull(resources.deletedAt), isNotNull(resources.keywords)));
	const links = await db
		.select({ resourceId: resourceTags.resourceId, tagId: resourceTags.tagId })
		.from(resourceTags)
		.innerJoin(tags, eq(resourceTags.tagId, tags.id))
		.where(eq(tags.catalog, true));
	const current = new Map<string, string[]>();
	for (const link of links) {
		current.set(link.resourceId, [
			...(current.get(link.resourceId) ?? []),
			link.tagId,
		]);
	}

	const unmatched: LabelCounts = new Map();
	const ambiguous: LabelCounts = new Map();
	const report: LegacyKeywordReport = {
		dryRun: options.dryRun,
		totals: {
			resources: rows.length,
			withMatch: 0,
			coverage: 0,
			assigned: 0,
			alreadyAssigned: 0,
			overLimit: 0,
		},
		unmatched: [],
		ambiguous: [],
		overLimit: [],
		assigned: [],
	};

	for (const row of rows) {
		// El importador unió las etiquetas de origen con comas (buildKeywords).
		const match = matchLegacyLabels((row.keywords ?? "").split(","), index);
		tally(unmatched, match.unmatched);
		tally(ambiguous, match.ambiguous);
		if (match.ids.length === 0) continue;
		report.totals.withMatch += 1;

		const have = current.get(row.id) ?? [];
		const added = match.ids.filter((id) => !have.includes(id));
		if (added.length === 0) {
			report.totals.alreadyAssigned += 1;
		} else if (have.length + added.length > MAX_KEYWORD_SELECTIONS) {
			report.overLimit.push({
				resourceId: row.id,
				title: row.title,
				current: have,
				proposed: match.ids,
			});
		} else {
			report.assigned.push({ resourceId: row.id, added });
		}
	}

	report.totals.coverage =
		rows.length === 0 ? 0 : report.totals.withMatch / rows.length;
	report.totals.assigned = report.assigned.length;
	report.totals.overLimit = report.overLimit.length;
	report.unmatched = sortByUse(unmatched);
	report.ambiguous = sortByUse(ambiguous);

	const values = report.assigned.flatMap(({ resourceId, added }) =>
		added.map((tagId) => ({ resourceId, tagId })),
	);
	if (!options.dryRun && values.length > 0) {
		// Lotes de 500 filas para no acercarse al límite de parámetros del driver.
		for (let i = 0; i < values.length; i += 500) {
			await db
				.insert(resourceTags)
				.values(values.slice(i, i + 500))
				.onConflictDoNothing();
		}
		for (const tagId of new Set(values.map((value) => value.tagId))) {
			await recomputeUsageCount(db, tagId);
		}
	}
	return report;
}

/** Mensajes de la gestión del catálogo (#721), compartidos con la API. */
export const KEYWORD_ADMIN_MESSAGES = {
	labelRequired: "La denominación es obligatoria",
	aliasesInvalid: "Los alias deben ser una lista de textos",
	retiredInvalid: "El estado debe ser verdadero o falso",
	duplicate: "Ya existe una palabra clave con esa denominación",
	notFound: "Palabra clave no encontrada",
	inUse:
		"La palabra clave está en uso: fusiónala con otra o retírala para conservar las asociaciones",
	areaOverlap:
		"ya es un área de conocimiento: no se puede reactivar como palabra clave",
} as const;

/** Fila de la pantalla de gestión: catálogo, uso y estado. */
export type AdminCatalogKeyword = {
	id: string;
	slug: string;
	label: string;
	aliases: string[];
	retired: boolean;
	/** Recursos que la tienen, en cualquier estado editorial. */
	resources: number;
	/** Colecciones que la tienen (#611). */
	collections: number;
	/** Comunidades que la tienen (#493). */
	communities: number;
	/** Términos fusionados en esta (apuntan aquí como sinónimos). */
	synonyms: number;
};

/**
 * Catálogo completo para el panel (#721), incluidas las retiradas: la
 * pantalla las muestra con su estado para poder reactivarlas o fusionarlas.
 * Los términos ya fusionados no salen; su fila canónica es la del destino.
 */
export async function listAdminCatalogKeywords(
	db: DrizzleDB,
): Promise<AdminCatalogKeyword[]> {
	const rows = await db
		.select({
			id: tags.id,
			slug: tags.slug,
			label: tags.label,
			retiredAt: tags.retiredAt,
			resources: sql<number>`(select count(*)::int from ${resourceTags} rt where rt.tag_id = ${tags.id})`,
			collections: sql<number>`(select count(*)::int from ${collectionKeywords} ck where ck.tag_id = ${tags.id})`,
			communities: sql<number>`(select count(*)::int from ${communityTags} ct where ct.tag_id = ${tags.id})`,
		})
		.from(tags)
		.where(and(eq(tags.catalog, true), isNull(tags.canonicalTagId)))
		.orderBy(asc(tags.label));
	const aliasRows = await db
		.select({ tagId: tagAliases.tagId, alias: tagAliases.alias })
		.from(tagAliases)
		.orderBy(asc(tagAliases.alias));
	const synonymRows = await db
		.select({ canonicalTagId: tags.canonicalTagId })
		.from(tags)
		.where(isNotNull(tags.canonicalTagId));
	const synonyms = new Map<string, number>();
	for (const row of synonymRows) {
		if (!row.canonicalTagId) continue;
		synonyms.set(
			row.canonicalTagId,
			(synonyms.get(row.canonicalTagId) ?? 0) + 1,
		);
	}
	return rows.map((row) => ({
		id: row.id,
		slug: row.slug,
		label: row.label,
		aliases: aliasRows
			.filter((alias) => alias.tagId === row.id)
			.map((alias) => alias.alias),
		retired: row.retiredAt !== null,
		resources: Number(row.resources),
		collections: Number(row.collections),
		communities: Number(row.communities),
		synonyms: synonyms.get(row.id) ?? 0,
	}));
}

export type CatalogKeywordUpdateResult =
	| { status: "not_found" }
	| { status: "invalid"; message: string }
	| { status: "duplicate"; keyword: CatalogKeyword }
	| { status: "updated"; keyword: AdminCatalogKeyword };

/**
 * Edita una palabra clave conservando su id (y su slug) para no romper las
 * asociaciones ni los enlaces existentes. `aliases` sustituye la lista
 * completa; `retired` la retira del autocompletado sin borrar nada (#721).
 */
export async function updateCatalogKeyword(
	db: DrizzleDB,
	id: string,
	input: { label?: unknown; aliases?: unknown; retired?: unknown },
): Promise<CatalogKeywordUpdateResult> {
	const [current] = await db
		.select({ id: tags.id, label: tags.label, retiredAt: tags.retiredAt })
		.from(tags)
		.where(
			and(eq(tags.id, id), eq(tags.catalog, true), isNull(tags.canonicalTagId)),
		)
		.limit(1);
	if (!current) return { status: "not_found" };

	let label: string | undefined;
	if (input.label !== undefined) {
		if (typeof input.label !== "string") {
			return {
				status: "invalid",
				message: KEYWORD_ADMIN_MESSAGES.labelRequired,
			};
		}
		const normalized = normalizeTagLabel(input.label);
		if (!normalized) {
			return {
				status: "invalid",
				message: KEYWORD_ADMIN_MESSAGES.labelRequired,
			};
		}
		const key = normalizeKeywordKey(normalized);
		const catalog = await db
			.select({ id: tags.id, slug: tags.slug, label: tags.label })
			.from(tags)
			.where(eq(tags.catalog, true));
		const duplicate = catalog.find(
			(entry) => entry.id !== id && normalizeKeywordKey(entry.label) === key,
		);
		if (duplicate) return { status: "duplicate", keyword: duplicate };
		label = normalized;
	}

	let aliases: string[] | undefined;
	if (input.aliases !== undefined) {
		if (
			!Array.isArray(input.aliases) ||
			input.aliases.some((alias) => typeof alias !== "string")
		) {
			return {
				status: "invalid",
				message: KEYWORD_ADMIN_MESSAGES.aliasesInvalid,
			};
		}
		const seen = new Set([normalizeKeywordKey(label ?? current.label)]);
		aliases = [];
		for (const raw of input.aliases as string[]) {
			const alias = normalizeTagLabel(raw);
			const key = alias ? normalizeKeywordKey(alias) : "";
			if (!alias || !key || seen.has(key)) continue;
			seen.add(key);
			aliases.push(alias);
		}
	}

	let retiredAt: Date | null | undefined;
	if (input.retired !== undefined) {
		if (typeof input.retired !== "boolean") {
			return {
				status: "invalid",
				message: KEYWORD_ADMIN_MESSAGES.retiredInvalid,
			};
		}
		retiredAt = input.retired ? new Date() : null;
	}

	// #448: un término que ya es área no se ofrece como palabra clave, ni al
	// reactivarlo ni al renombrarlo mientras siga activo. Da igual que la
	// edición cambie o no `retired`: lo que decide es el estado resultante.
	const willBeRetired =
		retiredAt !== undefined ? retiredAt !== null : current.retiredAt !== null;
	const labelChanged =
		label !== undefined &&
		normalizeKeywordKey(label) !== normalizeKeywordKey(current.label);
	if (!willBeRetired && (labelChanged || retiredAt === null)) {
		const areas = await db
			.select({ label: knowledgeAreas.label })
			.from(knowledgeAreas)
			.where(eq(knowledgeAreas.active, true));
		const labelKey = normalizeKeywordKey(label ?? current.label);
		const overlap = areas.find(
			(area) => normalizeKeywordKey(area.label) === labelKey,
		);
		if (overlap) {
			return {
				status: "invalid",
				message: `«${overlap.label}» ${KEYWORD_ADMIN_MESSAGES.areaOverlap}`,
			};
		}
	}

	await db.transaction(async (tx: DrizzleDB) => {
		const patch: {
			label?: string;
			retiredAt?: Date | null;
			updatedAt: Date;
		} = { updatedAt: new Date() };
		if (label !== undefined) patch.label = label;
		if (retiredAt !== undefined) patch.retiredAt = retiredAt;
		await tx.update(tags).set(patch).where(eq(tags.id, id));

		if (aliases !== undefined) {
			await tx.delete(tagAliases).where(eq(tagAliases.tagId, id));
			if (aliases.length > 0) {
				await tx
					.insert(tagAliases)
					.values(
						aliases.map((alias) => ({
							id: `${id}:${normalizeKeywordKey(alias)}`,
							tagId: id,
							alias,
							normalized: normalizeKeywordKey(alias),
						})),
					)
					.onConflictDoNothing();
			}
		}
	});

	const keyword = (await listAdminCatalogKeywords(db)).find(
		(entry) => entry.id === id,
	);
	if (!keyword) return { status: "not_found" };
	return { status: "updated", keyword };
}

/**
 * Fusiona dos palabras clave: mueve recursos, colecciones, comunidades y
 * alias al destino y deja el origen como sinónimo (no se ofrece ni se borra).
 * Es la forma de «borrar» un término en uso sin perder sus asociaciones
 * históricas (#721).
 */
export async function mergeCatalogKeywords(
	db: DrizzleDB,
	sourceId: string,
	targetId: string,
): Promise<{ target: AdminCatalogKeyword; reassigned: number }> {
	if (sourceId === targetId) {
		throw new TagMergeError(
			"No se puede fusionar una palabra clave consigo misma",
		);
	}
	const rows = await db
		.select({
			id: tags.id,
			catalog: tags.catalog,
			canonicalTagId: tags.canonicalTagId,
		})
		.from(tags)
		.where(inArray(tags.id, [sourceId, targetId]));
	const source = rows.find((row) => row.id === sourceId);
	const target = rows.find((row) => row.id === targetId);
	if (!source?.catalog || source.canonicalTagId) {
		throw new TagNotFoundError(sourceId);
	}
	if (!target?.catalog || target.canonicalTagId) {
		throw new TagNotFoundError(targetId);
	}

	const result = await mergeTags(db, sourceId, targetId);
	const merged = (await listAdminCatalogKeywords(db)).find(
		(entry) => entry.id === targetId,
	);
	if (!merged) throw new Error(KEYWORD_ADMIN_MESSAGES.notFound);
	return { target: merged, reassigned: result.reassigned };
}

export type CatalogKeywordDeleteResult =
	| { status: "not_found" }
	| {
			status: "in_use";
			resources: number;
			collections: number;
			communities: number;
			synonyms: number;
	  }
	| { status: "deleted" };

/**
 * Borra un término solo si no deja rastro: sin recursos, colecciones,
 * comunidades ni sinónimos apuntándole. Si está en uso, la pantalla ofrece
 * fusionar o retirar, que conservan las asociaciones (#721).
 *
 * El recuento y el borrado van en la misma transacción, con la fila bloqueada
 * con FOR UPDATE: el alta de una asociación concurrente (que sostiene un KEY
 * SHARE por la clave foránea) espera o confirma antes, de modo que nunca se
 * borra un enlace guardado después de contar.
 */
export async function deleteCatalogKeyword(
	db: DrizzleDB,
	id: string,
): Promise<CatalogKeywordDeleteResult> {
	return db.transaction(async (tx: DrizzleDB) => {
		const [row] = await tx
			.select({
				id: tags.id,
				catalog: tags.catalog,
				canonicalTagId: tags.canonicalTagId,
			})
			.from(tags)
			.where(eq(tags.id, id))
			.for("update")
			.limit(1);
		if (!row?.catalog || row.canonicalTagId) return { status: "not_found" };

		// Consultas separadas: una subconsulta correlada sobre la misma tabla
		// `tags` resolvería el nombre interior, no la fila exterior.
		const count = async (query: Promise<Array<{ count: number }>>) =>
			Number((await query)[0]?.count ?? 0);
		const inUse = {
			status: "in_use" as const,
			resources: await count(
				tx
					.select({ count: sql<number>`count(*)::int` })
					.from(resourceTags)
					.where(eq(resourceTags.tagId, id)),
			),
			collections: await count(
				tx
					.select({ count: sql<number>`count(*)::int` })
					.from(collectionKeywords)
					.where(eq(collectionKeywords.tagId, id)),
			),
			communities: await count(
				tx
					.select({ count: sql<number>`count(*)::int` })
					.from(communityTags)
					.where(eq(communityTags.tagId, id)),
			),
			synonyms: await count(
				tx
					.select({ count: sql<number>`count(*)::int` })
					.from(tags)
					.where(eq(tags.canonicalTagId, id)),
			),
		};
		if (
			inUse.resources > 0 ||
			inUse.collections > 0 ||
			inUse.communities > 0 ||
			inUse.synonyms > 0
		) {
			return inUse;
		}

		await tx.delete(tagAliases).where(eq(tagAliases.tagId, id));
		await tx.delete(tags).where(eq(tags.id, id));
		return { status: "deleted" };
	});
}
