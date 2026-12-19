import type { ReviewChecklistItem } from "@procomun/db/editorial";

/**
 * Texto único de los criterios de la lista de comprobación editorial (#496),
 * compartido por la edición del recurso y las acciones del panel (#718).
 */
export const REVIEW_CHECKLIST_LABELS: Record<ReviewChecklistItem, string> = {
	metadata: "Los metadatos describen bien el recurso (#408)",
	license: "La licencia es coherente con el contenido y las fuentes",
	accessibility:
		"Accesibilidad básica: texto alternativo, subtítulos y contraste",
};
