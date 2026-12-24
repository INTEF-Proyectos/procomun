import {
	COMMUNITY_DESCRIPTION_MAX_LENGTH,
	COMMUNITY_TITLE_MAX_LENGTH,
	type CommunityVisibility,
} from "../community-access.ts";
import { buildSlug } from "../repository/shared/slugs.ts";
import { IMPORT_SOURCE } from "./field-mapper.ts";
import { cleanLegacyItineraryDescription } from "./itinerary.ts";
import { normalizeLegacyPublicatorEmail } from "./publicator-email.ts";
import { LEGACY_USER_ID_PREFIX } from "./users.ts";

/**
 * Comunidades del Procomún antiguo (#495, épica 006 F4). El exportador las da
 * todas en un JSON (un array). Ver `docs/epics/epic-006-comunidades/design.md`
 * («Importador», R-1, R-5, R-7 y las respuestas de #493 del 2026-12-09).
 */
export interface LegacyCommunityJson {
	id?: number | string | null;
	label?: string | null;
	/** `community` (pública) o `community_private` (privada). */
	type?: string | null;
	/** Estado de referencia: manda sobre `metadata.published`. */
	published?: number | string | boolean | null;
	description?: string | null;
	idElasticSearch?: string | null;
	/** `{ uidDrupal: correo }` o `-`. El correo solo sirve para comprobar. */
	miembros?: unknown;
	admins?: unknown;
	/**
	 * `[idDrupal: idElasticSearch], …`, `-` (Q-11) o, en la exportación real
	 * (#493), solo los IDs de Drupal separados por comas: `38341, 54004`.
	 */
	odes?: unknown;
	posts?: unknown;
	urlDrupal?: string[] | string | null;
	/** Ruta relativa al portal antiguo, cuando el exportador la incluya. */
	image?: string | null;
	/** De `metadata` solo se usa `labelsStr` (#493, 2026-12-09). */
	metadata?: { labelsStr?: unknown; [key: string]: unknown } | null;
}

export interface LegacyCommunityUserRef {
	uid: string;
	/** `legacy-procomun:user:<uid>`: el ID de la cuenta que crea #488. */
	legacyId: string;
	/** Normalizado. Nunca se guarda ni sale en el informe (R-5). */
	email: string | null;
}

export interface LegacyCommunityContentRef {
	/** ID de Drupal del ODE o del artículo. */
	legacyId: string;
	/** `idElasticSearch`: el `external_id` con el que se importó el recurso. */
	searchId: string | null;
}

export interface MappedLegacyCommunity {
	externalId: string;
	importSource: string;
	title: string;
	description: string;
	slugBase: string;
	visibility: CommunityVisibility;
	/** `published` del nivel superior. Sin administrador se queda en borrador. */
	published: boolean;
	legacySearchId: string | null;
	legacyUrls: string[];
	labels: string[];
	imagePath: string | null;
	admins: LegacyCommunityUserRef[];
	/** Sin los que ya son administradores. */
	members: LegacyCommunityUserRef[];
	odes: LegacyCommunityContentRef[];
	posts: LegacyCommunityContentRef[];
	/** Sin correos ni nombres. */
	warnings: string[];
}

export interface LegacyCommunityMappingResult {
	mapped: MappedLegacyCommunity | null;
	blockingErrors: string[];
}

const VISIBILITY_BY_TYPE: Record<string, CommunityVisibility> = {
	community: "public",
	community_private: "private",
};

const NUMERIC_ID = /^\d+$/;

function isEmptyRelation(value: unknown): boolean {
	return (
		value == null ||
		(typeof value === "string" && (value.trim() === "" || value.trim() === "-"))
	);
}

function asTrimmedString(value: unknown): string {
	if (typeof value === "number" && Number.isFinite(value)) return String(value);
	return typeof value === "string" ? value.trim() : "";
}

export function resolveLegacyCommunityId(json: unknown): string {
	const id = asTrimmedString((json as { id?: unknown } | null)?.id);
	return NUMERIC_ID.test(id) ? id : "";
}

/**
 * Miembros o administradores: `{ uid: correo }` (formato vigente), `-`, o la
 * lista antigua de uids separados por comas. Un uid no numérico se descarta y
 * se cuenta, sin repetirlo en ningún aviso: podría ser un correo.
 */
export function parseLegacyCommunityUsers(value: unknown): {
	users: LegacyCommunityUserRef[];
	invalid: number;
} {
	const pairs: Array<[unknown, unknown]> = [];
	if (isEmptyRelation(value)) return { users: [], invalid: 0 };
	if (typeof value === "string") {
		for (const part of value.split(",")) pairs.push([part, null]);
	} else if (typeof value === "number") {
		pairs.push([value, null]);
	} else if (Array.isArray(value)) {
		for (const item of value) pairs.push([item, null]);
	} else if (typeof value === "object") {
		pairs.push(...Object.entries(value as Record<string, unknown>));
	} else {
		return { users: [], invalid: 1 };
	}
	const users: LegacyCommunityUserRef[] = [];
	const seen = new Set<string>();
	let invalid = 0;
	for (const [rawUid, rawEmail] of pairs) {
		const uid = asTrimmedString(rawUid);
		if (!uid) continue;
		if (!NUMERIC_ID.test(uid)) {
			invalid++;
			continue;
		}
		if (seen.has(uid)) continue;
		seen.add(uid);
		const email = isEmptyRelation(rawEmail)
			? null
			: normalizeLegacyPublicatorEmail(rawEmail);
		users.push({ uid, legacyId: `${LEGACY_USER_ID_PREFIX}${uid}`, email });
	}
	return { users, invalid };
}

/**
 * ODE o artículos (Q-11): `[idDrupal: idElasticSearch]`, separados por comas,
 * con o sin un corchete por pareja; también un objeto `{ idDrupal: idES }`.
 * El formato antiguo, solo con el ID de Drupal, se acepta sin ID de búsqueda:
 * no se puede resolver y queda pendiente.
 */
export function parseLegacyCommunityContent(value: unknown): {
	refs: LegacyCommunityContentRef[];
	invalid: number;
} {
	if (isEmptyRelation(value)) return { refs: [], invalid: 0 };
	const entries: Array<[string, string | null]> = [];
	const splitPairs = (text: string) => {
		for (const part of text.replace(/[[\]]/g, "").split(",")) {
			const [id, ...rest] = part.split(":");
			entries.push([id ?? "", rest.length ? rest.join(":") : null]);
		}
	};
	if (typeof value === "string") splitPairs(value);
	else if (typeof value === "number") entries.push([String(value), null]);
	else if (Array.isArray(value)) {
		for (const item of value) {
			if (typeof item === "string") splitPairs(item);
			else if (typeof item === "number") entries.push([String(item), null]);
		}
	} else if (typeof value === "object") {
		for (const [id, searchId] of Object.entries(
			value as Record<string, unknown>,
		)) {
			entries.push([id, typeof searchId === "string" ? searchId : null]);
		}
	}
	const refs: LegacyCommunityContentRef[] = [];
	const seen = new Set<string>();
	let invalid = 0;
	for (const [rawId, rawSearchId] of entries) {
		const legacyId = rawId.trim();
		if (!legacyId) continue;
		if (!NUMERIC_ID.test(legacyId)) {
			invalid++;
			continue;
		}
		if (seen.has(legacyId)) continue;
		seen.add(legacyId);
		const searchId = rawSearchId?.trim() || null;
		refs.push({ legacyId, searchId });
	}
	return { refs, invalid };
}

/**
 * Drupal node id → `external_id` of the imported ODE or article, built from
 * the resource export (`idDrupal` and `idODE`/`id` of each `.json`). The real
 * community export lists contents by bare Drupal id (#493), and resources are
 * imported by `external_id`. A Drupal id that points to two different
 * resources maps to `null`: it is ambiguous and never resolved.
 */
export type LegacyDrupalIdIndex = Map<string, string | null>;

export function buildLegacyDrupalIdIndex(
	records: Iterable<{ idDrupal: unknown; externalId: string }>,
): LegacyDrupalIdIndex {
	const index: LegacyDrupalIdIndex = new Map();
	for (const { idDrupal, externalId } of records) {
		const drupalId = asTrimmedString(idDrupal);
		if (!NUMERIC_ID.test(drupalId) || !externalId) continue;
		const known = index.get(drupalId);
		if (known === undefined) index.set(drupalId, externalId);
		else if (known !== externalId) index.set(drupalId, null);
	}
	return index;
}

/** Fills the missing search id from the index; returns how many were ambiguous. */
function fillSearchIds(
	refs: LegacyCommunityContentRef[],
	index: LegacyDrupalIdIndex | undefined,
): number {
	let ambiguous = 0;
	if (!index) return ambiguous;
	for (const ref of refs) {
		if (ref.searchId) continue;
		const externalId = index.get(ref.legacyId);
		if (externalId === null) ambiguous++;
		else if (externalId) ref.searchId = externalId;
	}
	return ambiguous;
}

const QUOTES = "\"'“”«»";

function stripQuotes(value: string): string {
	let start = 0;
	let end = value.length;
	while (start < end && QUOTES.includes(value.charAt(start))) start++;
	while (end > start && QUOTES.includes(value.charAt(end - 1))) end--;
	return value.slice(start, end);
}

/**
 * `labelsStr`: el exportador a veces deja las comillas de Elasticsearch
 * (`"\"tic\""`). Cada etiqueta se separa por comas, como en los itinerarios.
 */
function parseLabels(value: unknown): string[] {
	const values = Array.isArray(value) ? value : [value];
	const labels = values
		.filter((item): item is string => typeof item === "string")
		.flatMap((item) => item.split(","))
		.map((item) => stripQuotes(item.trim()).trim())
		.filter(Boolean);
	const seen = new Set<string>();
	return labels.filter((label) => {
		const key = label.toLocaleLowerCase("es");
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
}

function parsePublished(value: unknown): boolean | null {
	if (value === 1 || value === "1" || value === true) return true;
	if (value === 0 || value === "0" || value === false) return false;
	return null;
}

function parseUrls(value: unknown): string[] {
	const values = Array.isArray(value) ? value : [value];
	return [
		...new Set(
			values
				.filter((item): item is string => typeof item === "string")
				.map((item) => item.trim())
				.filter(Boolean),
		),
	];
}

/** Ruta relativa al portal (`/sites/…`), como las miniaturas de #521. */
function parseImagePath(value: unknown): string | null | "invalid" {
	if (value == null) return null;
	const path = typeof value === "string" ? value.trim() : "";
	if (!path) return null;
	return path.startsWith("/") && !path.startsWith("//") ? path : "invalid";
}

function truncate(value: string, max: number): string {
	return value.length > max ? value.slice(0, max) : value;
}

/**
 * Mapea una comunidad del JSON del exportador. Función pura: no toca la base
 * de datos. Los avisos y errores no llevan correos ni nombres (#543).
 */
export function mapLegacyCommunity(
	json: LegacyCommunityJson,
	options: { drupalIndex?: LegacyDrupalIdIndex } = {},
): LegacyCommunityMappingResult {
	const blockingErrors: string[] = [];
	const warnings: string[] = [];

	const externalId = resolveLegacyCommunityId(json);
	if (!externalId) {
		blockingErrors.push(
			"Falta id numérico: no se puede identificar ni deduplicar la comunidad",
		);
	}
	const rawTitle = asTrimmedString(json.label);
	if (!rawTitle) blockingErrors.push("Falta label");
	// Una modalidad desconocida no se adivina: podría hacer pública una privada.
	const visibility = VISIBILITY_BY_TYPE[asTrimmedString(json.type)];
	if (!visibility) {
		blockingErrors.push(
			"type desconocido: debe ser community o community_private",
		);
	}
	if (blockingErrors.length > 0 || !visibility) {
		return { mapped: null, blockingErrors };
	}

	const title = truncate(rawTitle, COMMUNITY_TITLE_MAX_LENGTH);
	if (title.length < rawTitle.length) {
		warnings.push(`label truncado a ${COMMUNITY_TITLE_MAX_LENGTH} caracteres`);
	}

	let description = cleanLegacyItineraryDescription(json.description);
	if (!description) {
		description = title;
		warnings.push("description vacía: se usa el título como descripción");
	} else if (description.length > COMMUNITY_DESCRIPTION_MAX_LENGTH) {
		description = truncate(description, COMMUNITY_DESCRIPTION_MAX_LENGTH);
		warnings.push(
			`description truncada a ${COMMUNITY_DESCRIPTION_MAX_LENGTH} caracteres`,
		);
	}

	const published = parsePublished(json.published);
	if (published === null) {
		warnings.push("published ausente o desconocido: entra como no publicada");
	}

	const image = parseImagePath(json.image);
	if (image === "invalid") {
		warnings.push("image no es una ruta relativa al portal: se ignora");
	}

	const admins = parseLegacyCommunityUsers(json.admins);
	const members = parseLegacyCommunityUsers(json.miembros);
	const odes = parseLegacyCommunityContent(json.odes);
	const posts = parseLegacyCommunityContent(json.posts);
	for (const [field, invalid] of [
		["admins", admins.invalid],
		["miembros", members.invalid],
		["odes", odes.invalid],
		["posts", posts.invalid],
	] as const) {
		if (invalid > 0) {
			warnings.push(
				`${field}: ${invalid} identificador(es) no válidos ignorados`,
			);
		}
	}
	for (const [field, refs] of [
		["odes", odes.refs],
		["posts", posts.refs],
	] as const) {
		const ambiguous = fillSearchIds(refs, options.drupalIndex);
		if (ambiguous > 0) {
			warnings.push(
				`${field}: ${ambiguous} identificador(es) de Drupal ambiguos: quedan pendientes`,
			);
		}
	}
	const adminUids = new Set(admins.users.map((ref) => ref.uid));

	return {
		mapped: {
			externalId,
			importSource: IMPORT_SOURCE,
			title,
			description,
			slugBase: buildSlug(title) || "comunidad",
			visibility,
			published: published ?? false,
			legacySearchId: asTrimmedString(json.idElasticSearch) || null,
			legacyUrls: parseUrls(json.urlDrupal),
			labels: parseLabels(json.metadata?.labelsStr),
			imagePath: image === "invalid" ? null : image,
			admins: admins.users,
			members: members.users.filter((ref) => !adminUids.has(ref.uid)),
			odes: odes.refs,
			posts: posts.refs,
			warnings,
		},
		blockingErrors: [],
	};
}
