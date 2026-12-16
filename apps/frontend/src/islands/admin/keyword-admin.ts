import type { AdminCatalogKeyword } from "../../lib/api-client.ts";

export type KeywordStatusFilter = "all" | "active" | "retired";

/** Sin mayúsculas ni tildes, como la comprobación de duplicados del servidor. */
export function foldKeywordText(value: string): string {
	return value
		.trim()
		.toLowerCase()
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "");
}

/** Filtro del panel: texto (denominación o alias) y estado. */
export function filterAdminKeywords(
	keywords: readonly AdminCatalogKeyword[],
	filters: { q: string; status: KeywordStatusFilter },
): AdminCatalogKeyword[] {
	const q = foldKeywordText(filters.q);
	return keywords.filter((keyword) => {
		if (filters.status === "active" && keyword.retired) return false;
		if (filters.status === "retired" && !keyword.retired) return false;
		if (!q) return true;
		return foldKeywordText(
			`${keyword.label} ${keyword.aliases.join(" ")}`,
		).includes(q);
	});
}

/** Un término con asociaciones o sinónimos no se borra: se fusiona o se retira. */
export function keywordDeleteBlocked(keyword: AdminCatalogKeyword): boolean {
	return (
		keyword.resources > 0 ||
		keyword.collections > 0 ||
		keyword.communities > 0 ||
		keyword.synonyms > 0
	);
}

export function keywordDeleteMessage(keyword: AdminCatalogKeyword): string {
	if (keywordDeleteBlocked(keyword)) {
		return `«${keyword.label}» está en ${keyword.resources} recursos, ${keyword.collections} colecciones, ${keyword.communities} comunidades y tiene ${keyword.synonyms} términos fusionados. No se puede borrar sin perder esas asociaciones: fusiónala con otra palabra clave o retírala.`;
	}
	return `¿Seguro que deseas eliminar «${keyword.label}»? No tiene recursos, colecciones, comunidades ni términos fusionados.`;
}

/** Mensaje de error de una respuesta `{ error }` del servidor. */
export function keywordErrorMessage(err: unknown, fallback: string): string {
	return err && typeof err === "object" && "error" in err
		? String((err as { error: unknown }).error)
		: fallback;
}
