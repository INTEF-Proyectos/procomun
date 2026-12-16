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
	expectedAreas?: string[];
}

/**
 * Cuerpo de la revisión de curación (#448): solo envía las áreas si el curador
 * las ha cambiado respecto a las que vio al abrirla. Guardar un motivo no toca
 * la clasificación, y un cambio lleva la base para que el servidor detecte si
 * otra sesión la modificó antes.
 */
export function curationReviewPayload(
	areaIds: readonly string[],
	openedAreaIds: readonly string[],
	reason: string | null,
): CurationReviewPayload {
	if (sameKnowledgeAreaSelection(areaIds, openedAreaIds)) return { reason };
	return {
		reason,
		areas: [...areaIds],
		expectedAreas: [...openedAreaIds],
	};
}
