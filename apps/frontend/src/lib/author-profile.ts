import type { PublicAuthor, Resource } from "./api-client.ts";

/** Una página de la ficha pública de autor (#458). */
export interface AuthorProfilePage {
	author: PublicAuthor;
	data: Resource[];
	total: number;
}

/**
 * Estado de la ficha, siempre asociado al ID de la ruta (#669).
 *
 * Perfil, recursos, total y página viajan juntos para que una respuesta
 * atrasada no se pinte bajo la cabecera de otra persona.
 */
export interface AuthorProfileSnapshot {
	authorId: string;
	author: PublicAuthor | null;
	resources: Resource[];
	total: number;
	page: number;
	loading: boolean;
	notFound: boolean;
	error: string;
}

export type FetchAuthorProfile = (
	authorId: string,
	page: number,
) => Promise<AuthorProfilePage | null>;

export function emptyAuthorProfile(
	authorId: string,
	loading = true,
): AuthorProfileSnapshot {
	return {
		authorId,
		author: null,
		resources: [],
		total: 0,
		page: 1,
		loading,
		notFound: false,
		error: "",
	};
}

export interface AuthorProfileLoader {
	load(authorId: string, page: number): Promise<void>;
	/** Descarta la petición en curso, p. ej. al desmontar la ficha. */
	cancel(): void;
}

/**
 * Carga paginada del perfil y sus recursos (#669).
 *
 * - Al cambiar de autor, el perfil anterior deja de estar disponible en el
 *   acto: el estado pasa a cargando con el ID nuevo, sin esperar a la
 *   respuesta. La vista decide entonces si enseña la carga.
 * - Solo se aplica la respuesta (o el error) de la última petición: una página
 *   que llega tarde no revive al autor anterior ni pisa la página pedida
 *   después.
 *
 * El mensaje de error llega ya traducido para no cargar Paraglide aquí.
 */
export function createAuthorProfileLoader(
	fetchPage: FetchAuthorProfile,
	onChange: (state: AuthorProfileSnapshot) => void,
	errorMessage: string,
): AuthorProfileLoader {
	let current = 0;
	let state: AuthorProfileSnapshot | null = null;

	const publish = (next: AuthorProfileSnapshot) => {
		state = next;
		onChange(next);
	};

	return {
		async load(authorId, page) {
			const request = ++current;
			if (!state || state.authorId !== authorId) {
				publish(emptyAuthorProfile(authorId));
			} else {
				publish({ ...state, loading: true, notFound: false, error: "" });
			}
			try {
				const result = await fetchPage(authorId, page);
				if (request !== current) return;
				if (!result) {
					publish({
						...(state ?? emptyAuthorProfile(authorId, false)),
						loading: false,
						notFound: true,
						error: "",
					});
					return;
				}
				publish({
					authorId,
					author: result.author,
					resources: result.data,
					total: result.total,
					page,
					loading: false,
					notFound: false,
					error: "",
				});
			} catch {
				if (request !== current) return;
				publish({
					...(state ?? emptyAuthorProfile(authorId, false)),
					loading: false,
					error: errorMessage,
				});
			}
		},
		cancel() {
			current++;
		},
	};
}

export type AuthorProfileView =
	| { status: "not-found" }
	| { status: "loading" }
	| { status: "error"; message: string }
	| {
			status: "ready";
			author: PublicAuthor;
			resources: Resource[];
			total: number;
			page: number;
			error: string;
	  };

/**
 * Qué se puede pintar para la ruta actual (#669).
 *
 * Mientras el perfil cargado no sea el del ID de la ruta, la vista queda en
 * carga: ni la cabecera ni los recursos del autor anterior se reutilizan.
 */
export function selectAuthorProfileView(
	routeId: string,
	snapshot: AuthorProfileSnapshot | null,
): AuthorProfileView {
	if (!snapshot || snapshot.authorId !== routeId) {
		return { status: "loading" };
	}
	if (snapshot.notFound) return { status: "not-found" };
	if (snapshot.author && snapshot.author.id === routeId) {
		return {
			status: "ready",
			author: snapshot.author,
			resources: snapshot.resources,
			total: snapshot.total,
			page: snapshot.page,
			error: snapshot.error,
		};
	}
	if (!snapshot.loading && snapshot.error) {
		return { status: "error", message: snapshot.error };
	}
	return { status: "loading" };
}
