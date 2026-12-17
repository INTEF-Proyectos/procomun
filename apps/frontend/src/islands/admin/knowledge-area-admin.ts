import type { KnowledgeAreaRecord } from "../../lib/api-client.ts";

export type KnowledgeAreaStatusFilter = "all" | "active" | "inactive";

/** Sin mayúsculas ni tildes, como la comprobación de duplicados del servidor. */
export function foldKnowledgeAreaText(value: string): string {
	return value.trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
}

/** Filtro del panel: texto (denominación o descripción), bloque y estado. */
export function filterKnowledgeAreas(
	areas: readonly KnowledgeAreaRecord[],
	filters: { q: string; blockId: string; status: KnowledgeAreaStatusFilter },
): KnowledgeAreaRecord[] {
	const q = foldKnowledgeAreaText(filters.q);
	return areas.filter((area) => {
		if (filters.blockId && area.blockId !== filters.blockId) return false;
		if (filters.status === "active" && !area.active) return false;
		if (filters.status === "inactive" && area.active) return false;
		if (!q) return true;
		return foldKnowledgeAreaText(
			`${area.label} ${area.description ?? ""}`,
		).includes(q);
	});
}

/** Mensaje de error de una respuesta `{ error }` del servidor. */
export function knowledgeAreaErrorMessage(
	err: unknown,
	fallback: string,
): string {
	return err && typeof err === "object" && "error" in err
		? String((err as { error: unknown }).error)
		: fallback;
}

/** Misma selección de áreas, sin importar el orden en que llegue. */
export function sameKnowledgeAreaSelection(
	first: readonly string[],
	second: readonly string[],
): boolean {
	return (
		first.length === second.length &&
		first.every((areaId) => second.includes(areaId))
	);
}

export interface CurationReviewPayload {
	reason: string | null;
	areas?: string[];
	expectedAreas: string[];
	expectedReviewedAt: string | null;
}

/** Revisión tal como se abrió: base del control de concurrencia (#755). */
export interface OpenedCurationReview {
	areaIds: readonly string[];
	reviewedAt: string | null;
}

/**
 * Cuerpo de la revisión de curación (#448): solo envía las áreas si el curador
 * las ha cambiado respecto a las que vio al abrirla. Siempre lleva la base que
 * se abrió (áreas y `reviewedAt`) para que el servidor rechace con 409 un
 * guardado o un cierre desde una sesión desactualizada (#755).
 */
export function curationReviewPayload(
	areaIds: readonly string[],
	opened: OpenedCurationReview,
	reason: string | null,
): CurationReviewPayload {
	const base = {
		reason,
		expectedAreas: [...opened.areaIds],
		expectedReviewedAt: opened.reviewedAt,
	};
	if (sameKnowledgeAreaSelection(areaIds, opened.areaIds)) return base;
	return { ...base, areas: [...areaIds] };
}
