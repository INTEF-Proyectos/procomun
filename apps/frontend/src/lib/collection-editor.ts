import type {
	CatalogKeyword,
	CollectionRecord,
	CollectionVisibility,
	Resource,
} from "./api-client.ts";
import {
	assignmentsToSelections,
	type EducationalSelection,
	selectionsToAssignments,
} from "./educational-classification.ts";
import { url } from "./paths.ts";

/**
 * Estado del formulario de alta y edición de una colección (#623, #646).
 * `CollectionsCrudIsland` lo usa para el alta y `EditarColeccionPage` para la
 * edición, que ya no vive en un modal.
 */
export interface CollectionFormState {
	title: string;
	description: string;
	coverImageUrl: string;
	editorialStatus: string;
	visibility: CollectionVisibility;
	isOrdered: boolean;
}

// #613: toda colección nace privada.
export const EMPTY_COLLECTION_FORM: CollectionFormState = {
	title: "",
	description: "",
	coverImageUrl: "",
	editorialStatus: "draft",
	visibility: "private",
	isOrdered: false,
};

export interface CollectionMetadata {
	language: string;
	keywords: CatalogKeyword[];
	areas: string[];
	educational: EducationalSelection[];
}

export const EMPTY_COLLECTION_METADATA: CollectionMetadata = {
	language: "",
	keywords: [],
	areas: [],
	educational: [],
};

/** #613: la que no dice nada se trata como privada, como en las reglas. */
export function visibilityOf(row: {
	visibility?: CollectionVisibility | null;
}): CollectionVisibility {
	return row.visibility === "public" ? "public" : "private";
}

export function isOrderedValue(value: CollectionRecord["isOrdered"] | boolean) {
	return Boolean(value);
}

export function metadataPayload({
	language,
	keywords,
	areas,
	educational,
}: CollectionMetadata) {
	return {
		language: language || null,
		keywordIds: keywords.map(({ id }) => id),
		knowledgeAreaIds: areas,
		educationalAreas: selectionsToAssignments(educational),
	};
}

/** Campos de `current` que difieren de `loaded`: lo único que va en el PATCH (#623). */
export function changedFields<T extends Record<string, unknown>>(
	loaded: Partial<T>,
	current: T,
): Partial<T> {
	return Object.fromEntries(
		Object.entries(current).filter(
			([key, value]) => JSON.stringify(value) !== JSON.stringify(loaded[key]),
		),
	) as Partial<T>;
}

/**
 * Cuerpo del PATCH de edición a partir de los valores del formulario. Review
 * de #661: quien no puede cambiar la visibilidad no la envía, para no pisar
 * el cambio que haga el equipo editorial mientras edita.
 */
export function editPayload(
	form: CollectionFormState,
	metadata: CollectionMetadata,
	canChangeVisibility: boolean,
) {
	return {
		title: form.title,
		description: form.description,
		coverImageUrl: form.coverImageUrl.trim() || null,
		editorialStatus: form.editorialStatus,
		...(canChangeVisibility && { visibility: form.visibility }),
		isOrdered: form.isOrdered,
		...metadataPayload(metadata),
	};
}

/** URL de portada admitida: http(s) o una ruta de la plataforma. */
function isCoverUrl(value: string) {
	if (value.startsWith("/") && !value.startsWith("//")) return true;
	try {
		const parsed = new URL(value);
		return parsed.protocol === "http:" || parsed.protocol === "https:";
	} catch {
		return false;
	}
}

/**
 * #726: la portada solo se valida cuando se modifica. Vacía vale (se quita) y
 * el valor guardado no se revalida, para no bloquear datos anteriores. Misma
 * regla que la imagen de las comunidades: http(s) o ruta de la plataforma.
 */
export function coverImageUrlInvalid(
	value: string,
	savedValue: string,
): boolean {
	const next = value.trim();
	if (!next || next === savedValue.trim()) return false;
	return !isCoverUrl(next);
}

/** Mensaje que da la API al rechazar el alta (p. ej. un catálogo no válido). */
export function createErrorMessage(error: unknown): string {
	const { error: message, details } = (error ?? {}) as {
		error?: unknown;
		details?: unknown;
	};
	// `details` dice qué campo falla; `error` solo «Validación fallida».
	const reasons = Array.isArray(details)
		? details
				.map((detail) => (detail as { message?: unknown } | null)?.message)
				.filter((reason) => typeof reason === "string" && reason)
		: [];
	if (reasons.length) return reasons.join(" ");
	return typeof message === "string" && message
		? message
		: "Error al crear la coleccion.";
}

/**
 * #575: une las búsquedas de recursos (los gestionables y, para el propietario
 * sin rol de curación, el catálogo público) sin duplicados y sin los ya
 * enlazados. No recorta: cada búsqueda ya viene limitada, y recortar la unión
 * dejaba fuera el catálogo público cuando los propios llenaban el cupo (#624).
 */
export function mergeResourceCandidates(
	lists: readonly (readonly Resource[])[],
	excludedIds: ReadonlySet<string>,
): Resource[] {
	const candidates = new Map<string, Resource>();
	for (const list of lists) {
		for (const item of list) {
			if (!excludedIds.has(item.id)) candidates.set(item.id, item);
		}
	}
	return [...candidates.values()];
}

/** Página propia de edición de una colección (#646), como `editar` en recursos. */
export function collectionEditPath(id: string): string {
	return url(`editar-coleccion?id=${encodeURIComponent(id)}`);
}

/** Lo guardado, tal como se carga en el formulario de edición. */
export function collectionFormFromRecord(
	row: Pick<
		CollectionRecord,
		| "title"
		| "description"
		| "coverImageUrl"
		| "editorialStatus"
		| "visibility"
		| "isOrdered"
	>,
): CollectionFormState {
	return {
		title: row.title,
		description: row.description,
		coverImageUrl: row.coverImageUrl ?? "",
		editorialStatus: row.editorialStatus,
		visibility: visibilityOf(row),
		isOrdered: isOrderedValue(row.isOrdered),
	};
}

/** Los metadatos guardados, convertidos a las selecciones de sus editores. */
export function collectionMetadataFromRecord(
	row: Pick<
		CollectionRecord,
		"language" | "catalogKeywords" | "knowledgeAreas" | "educationalAreas"
	>,
): CollectionMetadata {
	return {
		language: row.language ?? "",
		keywords: row.catalogKeywords ?? [],
		areas: row.knowledgeAreas?.map(({ id }) => id) ?? [],
		educational: assignmentsToSelections(row.educationalAreas ?? []),
	};
}
