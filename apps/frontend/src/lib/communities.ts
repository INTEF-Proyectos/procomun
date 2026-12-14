/**
 * Reglas de la interfaz de comunidades (#493, F2), sin React ni mensajes
 * para poder probarlas sin cargar Paraglide.
 *
 * Los botones salen del bloque `viewer` de la API y de las funciones de
 * `@procomun/db/community-access`: la interfaz no ofrece nada que la API
 * vaya a rechazar.
 */
import { validateCommunityInput } from "@procomun/db/community-access";
import type { EducationalAssignment } from "@procomun/db/educational-areas";
import type {
	CommunityDetail,
	CommunityInput,
	CommunityVisibility,
} from "./community-api.ts";

export const COMMUNITIES_PAGE_SIZE = 9;
export const COMMUNITY_CONTENT_PAGE_SIZE = 12;

// ---------------------------------------------------------------------------
// Listado: estado en la URL
// ---------------------------------------------------------------------------

export interface CommunityListState {
	query: string;
	visibility: "" | CommunityVisibility;
	tag: string;
	admin: string;
	from: string;
	to: string;
	page: number;
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function cleanDate(value: string | null) {
	return value && DATE_PATTERN.test(value) ? value : "";
}

export function readCommunityListState(search: string): CommunityListState {
	const params = new URLSearchParams(search);
	const visibility = params.get("visibility");
	const page = Number(params.get("page") ?? "1");
	return {
		query: params.get("q")?.trim() ?? "",
		visibility:
			visibility === "public" || visibility === "private" ? visibility : "",
		tag: params.get("tag")?.trim() ?? "",
		admin: params.get("admin")?.trim() ?? "",
		from: cleanDate(params.get("from")),
		to: cleanDate(params.get("to")),
		page: Number.isSafeInteger(page) && page > 0 ? page : 1,
	};
}

export function communityListSearch(state: CommunityListState): string {
	const params = new URLSearchParams();
	if (state.query) params.set("q", state.query);
	if (state.visibility) params.set("visibility", state.visibility);
	if (state.tag) params.set("tag", state.tag);
	if (state.admin) params.set("admin", state.admin);
	if (state.from) params.set("from", state.from);
	if (state.to) params.set("to", state.to);
	if (state.page > 1) params.set("page", String(state.page));
	const text = params.toString();
	return text ? `?${text}` : "";
}

/** Filtros aplicados, sin el texto ni la página. */
export function activeCommunityFilters(state: CommunityListState): number {
	return (
		(state.visibility ? 1 : 0) +
		(state.tag ? 1 : 0) +
		(state.admin ? 1 : 0) +
		(state.from ? 1 : 0) +
		(state.to ? 1 : 0)
	);
}

/**
 * Parámetros de la API para el estado del listado. «Hasta» incluye el día
 * entero: la API filtra con `createdAt < to`.
 */
export function communityListQuery(state: CommunityListState) {
	let to: string | undefined;
	if (state.to) {
		const next = new Date(`${state.to}T00:00:00Z`);
		next.setUTCDate(next.getUTCDate() + 1);
		to = next.toISOString().slice(0, 10);
	}
	return {
		q: state.query || undefined,
		visibility: state.visibility || undefined,
		tag: state.tag || undefined,
		admin: state.admin || undefined,
		from: state.from || undefined,
		to,
		limit: COMMUNITIES_PAGE_SIZE,
		offset: (state.page - 1) * COMMUNITIES_PAGE_SIZE,
	};
}

export function totalPages(total: number, pageSize: number): number {
	return Math.max(1, Math.ceil(total / pageSize));
}

// ---------------------------------------------------------------------------
// Ficha: qué acciones se ofrecen
// ---------------------------------------------------------------------------

export interface CommunityActions {
	/** Sin sesión, en una publicada: invitar a iniciar sesión. */
	signInToJoin: boolean;
	requestJoin: boolean;
	withdrawRequest: boolean;
	leave: boolean;
	manage: boolean;
	editRequest: boolean;
	invite: boolean;
}

export function communityActions(
	detail: Pick<CommunityDetail, "status" | "viewer">,
	signedIn: boolean,
): CommunityActions {
	const { viewer, status } = detail;
	const published = status === "published";
	const isMember = !!viewer.role;
	return {
		signInToJoin: !signedIn && published,
		requestJoin:
			signedIn && published && !isMember && !viewer.pendingJoinRequest,
		withdrawRequest: signedIn && !isMember && viewer.pendingJoinRequest,
		leave: signedIn && isMember,
		manage: viewer.canManage && (status === "published" || status === "draft"),
		editRequest: viewer.canEditRequest,
		invite: viewer.canInvite,
	};
}

// ---------------------------------------------------------------------------
// Formulario de solicitud y de edición
// ---------------------------------------------------------------------------

export interface CommunityFormValues {
	title: string;
	description: string;
	coverImageUrl: string;
	visibility: CommunityVisibility;
	slug: string;
}

export const EMPTY_COMMUNITY_FORM: CommunityFormValues = {
	title: "",
	description: "",
	coverImageUrl: "",
	visibility: "public",
	slug: "",
};

export type CommunityFormField = keyof CommunityFormValues;

/**
 * Campos con error según la misma validación de la API. El alias solo se
 * comprueba si se puede editar (solicitud nueva, pendiente o rechazada).
 */
export function communityFormErrors(
	values: CommunityFormValues,
	{ slugEditable = true }: { slugEditable?: boolean } = {},
): CommunityFormField[] {
	const body: Record<string, unknown> = {
		title: values.title,
		description: values.description,
		visibility: values.visibility,
		coverImageUrl: values.coverImageUrl.trim() || null,
	};
	if (slugEditable && values.slug.trim()) body.slug = values.slug.trim();
	const { errors } = validateCommunityInput(body, "create");
	const fields = new Set(errors.map((error) => error.field));
	return (
		["title", "description", "coverImageUrl", "visibility", "slug"] as const
	).filter((field) => fields.has(field));
}

export function communityPayload(
	values: CommunityFormValues,
	metadata: {
		keywordIds: string[];
		knowledgeAreaIds: string[];
		educationalAreas: EducationalAssignment[];
	},
	{ slugEditable = true }: { slugEditable?: boolean } = {},
): CommunityInput {
	const payload: CommunityInput = {
		title: values.title.trim(),
		description: values.description.trim(),
		coverImageUrl: values.coverImageUrl.trim() || null,
		visibility: values.visibility,
		keywordIds: metadata.keywordIds,
		knowledgeAreaIds: metadata.knowledgeAreaIds,
		educationalAreas: metadata.educationalAreas,
	};
	if (slugEditable && values.slug.trim()) payload.slug = values.slug.trim();
	return payload;
}

export function communityFormValues(
	detail: Pick<
		CommunityDetail,
		"title" | "description" | "coverImageUrl" | "visibility" | "slug"
	>,
): CommunityFormValues {
	return {
		title: detail.title,
		description: detail.description,
		coverImageUrl: detail.coverImageUrl ?? "",
		visibility: detail.visibility,
		slug: detail.slug,
	};
}

// ---------------------------------------------------------------------------
// Invitación por enlace y vuelta tras iniciar sesión
// ---------------------------------------------------------------------------

/** Token del fragmento `#token=…` del enlace del correo (F3). */
export function invitationTokenFromHash(hash: string): string | null {
	const params = new URLSearchParams(hash.replace(/^#/, ""));
	const token = params.get("token")?.trim();
	return token ? token : null;
}

/**
 * Ruta interna a la que volver tras iniciar sesión, o null si no es una
 * ruta de la propia plataforma (evita redirecciones abiertas).
 */
export function safeReturnPath(
	value: string | null | undefined,
): string | null {
	if (!value?.startsWith("/") || value.startsWith("//")) return null;
	if (
		value.includes("\\") ||
		[...value].some((char) => (char.codePointAt(0) ?? 0) < 32)
	) {
		return null;
	}
	return value;
}
