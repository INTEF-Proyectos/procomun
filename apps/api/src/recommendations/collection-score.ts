/**
 * Colecciones relacionadas en la ficha de colección (#610).
 * Funciones puras: la consulta trae las señales y aquí se ordena y recorta.
 *
 * Criterio aprobado en la issue, por este orden:
 *   1. comparten áreas de conocimiento o etapa educativa;
 *   2. comparten palabras clave;
 *   3. son del mismo autor.
 * Si no llegan al límite, se rellena con las más visitadas.
 */

import { RELATED_LIMIT_DEFAULT, SAME_AUTHOR_LIMIT } from "./score.ts";

export const RELATED_COLLECTIONS_LIMIT = RELATED_LIMIT_DEFAULT;
export const SAME_AUTHOR_COLLECTIONS_LIMIT = SAME_AUTHOR_LIMIT;

export type CollectionSignals = {
	sharedKnowledgeAreas: number;
	/** Etapas educativas (categoría de la categorización educativa) en común. */
	sharedStages: number;
	sharedKeywords: number;
	sameAuthor: boolean;
};

export type CollectionCandidate = {
	id: string;
	slug: string;
	viewCount: number;
	updatedAt?: Date | string | number | null;
	signals: CollectionSignals;
};

/** Por qué sale: parecida a la actual o relleno con las más visitadas. */
export type RelatedCollectionReason = "similar" | "popular";

export type PickedCollection<T extends CollectionCandidate> = T & {
	reason: RelatedCollectionReason;
};

export type RelatedCollectionsPick<T extends CollectionCandidate> = {
	related: Array<PickedCollection<T>>;
	sameAuthor: Array<PickedCollection<T>>;
};

/** Escalón del criterio (1 es el más fuerte) o null si no se parece en nada. */
export function collectionTier(
	candidate: CollectionCandidate,
): 1 | 2 | 3 | null {
	const s = candidate.signals;
	if (s.sharedKnowledgeAreas > 0 || s.sharedStages > 0) return 1;
	if (s.sharedKeywords > 0) return 2;
	if (s.sameAuthor) return 3;
	return null;
}

function updatedAtMs(value: CollectionCandidate["updatedAt"]): number {
	if (value == null) return 0;
	const t = value instanceof Date ? value.getTime() : new Date(value).getTime();
	return Number.isFinite(t) ? t : 0;
}

/** Más visitada primero; luego la más reciente y, al final, el slug. */
function byPopularity(a: CollectionCandidate, b: CollectionCandidate): number {
	if (b.viewCount !== a.viewCount) return b.viewCount - a.viewCount;
	const diff = updatedAtMs(b.updatedAt) - updatedAtMs(a.updatedAt);
	if (diff !== 0) return diff;
	return a.slug.localeCompare(b.slug);
}

function bySimilarity(a: CollectionCandidate, b: CollectionCandidate): number {
	const ta = collectionTier(a) ?? 4;
	const tb = collectionTier(b) ?? 4;
	if (ta !== tb) return ta - tb;
	const sa = a.signals.sharedKnowledgeAreas + a.signals.sharedStages;
	const sb = b.signals.sharedKnowledgeAreas + b.signals.sharedStages;
	if (sb !== sa) return sb - sa;
	if (b.signals.sharedKeywords !== a.signals.sharedKeywords) {
		return b.signals.sharedKeywords - a.signals.sharedKeywords;
	}
	if (a.signals.sameAuthor !== b.signals.sameAuthor) {
		return a.signals.sameAuthor ? -1 : 1;
	}
	return byPopularity(a, b);
}

/**
 * Elige las relacionadas y la tira «Más del mismo autor».
 * `candidates` son todas las colecciones publicadas salvo la actual.
 */
export function pickRelatedCollections<T extends CollectionCandidate>(
	candidates: readonly T[],
	limit: number = RELATED_COLLECTIONS_LIMIT,
	sameAuthorLimit: number = SAME_AUTHOR_COLLECTIONS_LIMIT,
): RelatedCollectionsPick<T> {
	const safeLimit = Math.max(0, Math.trunc(limit));
	const similar = candidates
		.filter((c) => collectionTier(c) !== null)
		.sort(bySimilarity);

	const related: Array<PickedCollection<T>> = similar
		.slice(0, safeLimit)
		.map((c) => ({ ...c, reason: "similar" as const }));

	if (related.length < safeLimit) {
		const shown = new Set(related.map((c) => c.id));
		const popular = candidates
			.filter((c) => !shown.has(c.id))
			.sort(byPopularity)
			.slice(0, safeLimit - related.length);
		for (const c of popular) related.push({ ...c, reason: "popular" });
	}

	const shown = new Set(related.map((c) => c.id));
	const sameAuthor = similar
		.filter((c) => c.signals.sameAuthor && !shown.has(c.id))
		.slice(0, Math.max(0, Math.trunc(sameAuthorLimit)))
		.map((c) => ({ ...c, reason: "similar" as const }));

	return { related, sameAuthor };
}
