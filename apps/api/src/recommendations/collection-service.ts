/**
 * Colecciones relacionadas en la ficha de colección (#610).
 * La consulta saca las señales de cada candidata y collection-score.ts
 * decide el orden: áreas o etapa, palabras clave, mismo autor y, si faltan,
 * las más visitadas. Las importadas se tratan igual que el resto.
 */

import { LEGACY_IMPORT_SYSTEM_USER_ID } from "@procomun/db/legacy-import";
import { type DrizzleDB, publicCollectionWhere } from "@procomun/db/repository";
import { collections } from "@procomun/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { rowsFromExecute } from "../fts/search.ts";
import {
	type CollectionSignals,
	pickRelatedCollections,
	RELATED_COLLECTIONS_LIMIT,
	type RelatedCollectionReason,
	SAME_AUTHOR_COLLECTIONS_LIMIT,
} from "./collection-score.ts";

export type RelatedCollectionCard = {
	id: string;
	slug: string;
	title: string;
	description: string;
	coverImageUrl: string | null;
	curatorId: string;
	curatorName: string | null;
	resourceCount: number;
	viewCount: number;
	updatedAt: Date | string | null;
	reason: RelatedCollectionReason;
	signals: CollectionSignals;
};

export type RelatedCollectionsResult = {
	data: RelatedCollectionCard[];
	sameAuthor: RelatedCollectionCard[];
	limit: number;
};

type CandidateRow = {
	id: string;
	slug: string;
	title: string;
	description: string;
	cover_image_url: string | null;
	curator_id: string;
	curator_name: string | null;
	resource_count: string | number;
	view_count: string | number;
	updated_at: Date | string | null;
	shared_knowledge_areas: string | number;
	shared_stages: string | number;
	shared_keywords: string | number;
	same_author: string | number | boolean;
};

function toNumber(value: string | number | null | undefined): number {
	const n = Number(value ?? 0);
	return Number.isFinite(n) ? n : 0;
}

function toBool(value: string | number | boolean): boolean {
	if (typeof value === "boolean") return value;
	if (typeof value === "number") return value !== 0;
	return value === "t" || value === "true" || value === "1";
}

/**
 * Candidatas: colecciones publicadas salvo la actual que se parecen en algo,
 * más las `popularPool` más visitadas para el relleno.
 */
async function loadCandidateRows(
	db: DrizzleDB,
	seedId: string,
	popularPool: number,
): Promise<CandidateRow[]> {
	const raw: unknown = await db.execute(sql`
		WITH seed AS (
			SELECT id, curator_id, educational_areas
			FROM collections
			WHERE id = ${seedId}
		),
		seed_areas AS (
			SELECT cka.area_id
			FROM collection_knowledge_areas cka
			INNER JOIN seed s ON s.id = cka.collection_id
		),
		seed_stages AS (
			SELECT DISTINCT ea->>'categoryId' AS stage
			FROM seed s
			CROSS JOIN LATERAL jsonb_array_elements(s.educational_areas) AS ea
		),
		-- Mismas equivalencias de palabras clave que el filtro del listado.
		seed_keywords AS (
			SELECT DISTINCT coalesce(t.canonical_tag_id, t.id) AS keyword
			FROM collection_keywords ck
			INNER JOIN seed s ON s.id = ck.collection_id
			INNER JOIN tags t ON t.id = ck.tag_id
		),
		candidates AS (
			SELECT
				c.id,
				c.slug,
				c.title,
				c.description,
				c.cover_image_url,
				c.curator_id,
				u.name AS curator_name,
				c.view_count,
				c.updated_at,
				(
					SELECT count(*)::int
					FROM collection_knowledge_areas cka
					INNER JOIN seed_areas sa ON sa.area_id = cka.area_id
					WHERE cka.collection_id = c.id
				) AS shared_knowledge_areas,
				(
					SELECT count(DISTINCT ea->>'categoryId')::int
					FROM jsonb_array_elements(c.educational_areas) AS ea
					INNER JOIN seed_stages ss ON ss.stage = ea->>'categoryId'
				) AS shared_stages,
				(
					SELECT count(DISTINCT coalesce(t.canonical_tag_id, t.id))::int
					FROM collection_keywords ck
					INNER JOIN tags t ON t.id = ck.tag_id
					INNER JOIN seed_keywords sk
						ON sk.keyword = coalesce(t.canonical_tag_id, t.id)
					WHERE ck.collection_id = c.id
				) AS shared_keywords,
				-- El usuario del importador no es un autor: no empareja nada.
				(
					c.curator_id = s.curator_id
					AND s.curator_id <> ${LEGACY_IMPORT_SYSTEM_USER_ID}
				) AS same_author,
				row_number() OVER (
					ORDER BY c.view_count DESC, c.updated_at DESC, c.slug ASC
				) AS popularity_rank
			FROM collections c
			CROSS JOIN seed s
			LEFT JOIN "user" u ON u.id = c.curator_id
			-- #613: solo públicas y publicadas (publicCollectionWhere en SQL crudo).
			WHERE c.editorial_status = 'published'
				AND c.visibility = 'public'
				AND c.id <> s.id
		)
		SELECT
			cand.*,
			(
				SELECT count(*)::int
				FROM collection_resources cr
				INNER JOIN resources r ON r.id = cr.resource_id
				WHERE cr.collection_id = cand.id
					AND r.deleted_at IS NULL
					AND r.editorial_status = 'published'
			) AS resource_count
		FROM candidates cand
		WHERE cand.shared_knowledge_areas > 0
			OR cand.shared_stages > 0
			OR cand.shared_keywords > 0
			OR cand.same_author
			OR cand.popularity_rank <= ${popularPool}
	`);
	return rowsFromExecute<CandidateRow>(raw);
}

/** Relacionadas de una colección por id. Vacío si no tiene candidatas. */
export async function getRelatedCollectionsById(
	db: DrizzleDB,
	seedId: string,
): Promise<RelatedCollectionsResult> {
	const limit = RELATED_COLLECTIONS_LIMIT;
	// Con limit + 4 populares el relleno no se queda corto aunque alguna ya
	// salga entre las parecidas.
	const rows = await loadCandidateRows(
		db,
		seedId,
		limit + SAME_AUTHOR_COLLECTIONS_LIMIT,
	);
	const candidates = rows.map((row) => ({
		id: row.id,
		slug: row.slug,
		viewCount: toNumber(row.view_count),
		updatedAt: row.updated_at,
		signals: {
			sharedKnowledgeAreas: toNumber(row.shared_knowledge_areas),
			sharedStages: toNumber(row.shared_stages),
			sharedKeywords: toNumber(row.shared_keywords),
			sameAuthor: toBool(row.same_author),
		},
		row,
	}));

	const picked = pickRelatedCollections(candidates, limit);
	const toCard = ({
		row,
		reason,
		signals,
		viewCount,
	}: (typeof picked.related)[number]): RelatedCollectionCard => ({
		id: row.id,
		slug: row.slug,
		title: row.title,
		description: row.description,
		coverImageUrl: row.cover_image_url,
		curatorId: row.curator_id,
		curatorName: row.curator_name,
		resourceCount: toNumber(row.resource_count),
		viewCount,
		updatedAt: row.updated_at,
		reason,
		signals,
	});

	return {
		data: picked.related.map(toCard),
		sameAuthor: picked.sameAuthor.map(toCard),
		limit,
	};
}

/**
 * Relacionadas por slug. Null si la colección no existe o no es pública
 * (la ruta responde 404, como la ficha).
 */
export async function getRelatedCollectionsBySlug(
	db: DrizzleDB,
	slug: string,
): Promise<RelatedCollectionsResult | null> {
	const [seed] = await db
		.select({ id: collections.id })
		.from(collections)
		.where(and(eq(collections.slug, slug), publicCollectionWhere()))
		.limit(1);
	if (!seed) return null;
	return getRelatedCollectionsById(db, seed.id);
}
