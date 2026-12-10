import type { CollectionRecord } from "./api-client.ts";

/** Colecciones de una ficha de autor, siempre asociadas a su ID (#605, #669). */
export interface AuthorCollectionsSnapshot {
	authorId: string;
	data: CollectionRecord[];
	total: number;
	page: number;
	error: string;
}

export type FetchAuthorCollections = (
	authorId: string,
	page: number,
) => Promise<{ data: CollectionRecord[]; total: number }>;

export function emptyAuthorCollections(
	authorId: string,
): AuthorCollectionsSnapshot {
	return { authorId, data: [], total: 0, page: 1, error: "" };
}

export interface AuthorCollectionsLoader {
	load(authorId: string, page: number): Promise<void>;
	/** Descarta la petición en curso, p. ej. al desmontar la ficha. */
	cancel(): void;
}

/**
 * Carga paginada de las colecciones de un autor (#669).
 *
 * - Al cambiar de autor, las colecciones del anterior se vacían en el acto y la
 *   paginación vuelve a la primera página, sin esperar a la nueva respuesta.
 * - Solo se aplica la respuesta (o el error) de la última petición: una página
 *   que llega tarde no pisa la que se pidió después.
 *
 * El mensaje de error llega ya traducido para no cargar Paraglide aquí.
 */
export function createAuthorCollectionsLoader(
	fetchPage: FetchAuthorCollections,
	onChange: (state: AuthorCollectionsSnapshot) => void,
	errorMessage: string,
): AuthorCollectionsLoader {
	let current = 0;
	let state: AuthorCollectionsSnapshot | null = null;

	const publish = (next: AuthorCollectionsSnapshot) => {
		state = next;
		onChange(next);
	};

	return {
		async load(authorId, page) {
			const request = ++current;
			if (!state || state.authorId !== authorId) {
				publish(emptyAuthorCollections(authorId));
			} else if (state.error) {
				publish({ ...state, error: "" });
			}
			try {
				const result = await fetchPage(authorId, page);
				if (request !== current) return;
				publish({
					authorId,
					data: result.data,
					total: result.total,
					page,
					error: "",
				});
			} catch {
				if (request !== current) return;
				publish({
					...(state ?? emptyAuthorCollections(authorId)),
					error: errorMessage,
				});
			}
		},
		cancel() {
			current++;
		},
	};
}
