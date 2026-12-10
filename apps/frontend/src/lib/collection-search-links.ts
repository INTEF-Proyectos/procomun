import {
	EDUCATIONAL_CATEGORIES,
	type EducationalAssignment,
} from "@procomun/db/educational-areas";
import { url } from "./paths.ts";

/** Píldora de la ficha: texto visible y búsqueda de colecciones que abre. */
export interface CollectionSearchLink {
	key: string;
	label: string;
	href: string;
}

/**
 * Listado de colecciones con los filtros dados (#646). Los nombres son los que
 * lee `readListingState`: `tag`, `language`, `knowledgeAreas`,
 * `educationalCategory` y `educationalOption`.
 */
function collectionsSearchHref(filters: Array<[string, string]>): string {
	const query = filters
		.map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
		.join("&");
	return url(`colecciones?${query}`);
}

/** Colecciones con esa palabra clave del catálogo (por su slug). */
export function collectionKeywordHref(slug: string): string {
	return collectionsSearchHref([["tag", slug]]);
}

/** Colecciones en ese idioma (código ISO, «en»). */
export function collectionLanguageHref(code: string): string {
	return collectionsSearchHref([["language", code]]);
}

/** Colecciones con esa área de conocimiento (por su id de catálogo). */
export function collectionKnowledgeAreaHref(areaId: string): string {
	return collectionsSearchHref([["knowledgeAreas", areaId]]);
}

/**
 * Contexto educativo como píldoras, en el orden del catálogo: una por etapa
 * («Educación Primaria: Primer ciclo (1.º y 2.º)»), que filtra por categoría y
 * etapa, o una por categoría si no concreta etapa. Lo que no está en el
 * catálogo se descarta, igual que hace el filtro del listado.
 */
export function collectionEducationalLinks(
	areas: EducationalAssignment[] | null | undefined,
): CollectionSearchLink[] {
	const links: CollectionSearchLink[] = [];
	for (const category of EDUCATIONAL_CATEGORIES) {
		const assigned = (areas ?? []).filter(
			(area) => area.categoryId === category.id,
		);
		if (assigned.length === 0) continue;
		const optionIds = new Set(assigned.map((area) => area.optionId));
		const options = category.options.filter((option) =>
			optionIds.has(option.id),
		);
		if (options.length === 0) {
			links.push({
				key: category.id,
				label: category.label,
				href: collectionsSearchHref([["educationalCategory", category.id]]),
			});
			continue;
		}
		for (const option of options) {
			links.push({
				key: `${category.id}:${option.id}`,
				label: `${category.label}: ${option.label}`,
				href: collectionsSearchHref([
					["educationalCategory", category.id],
					["educationalOption", option.id],
				]),
			});
		}
	}
	return links;
}
