/**
 * Reglas de acceso a las comunidades (#493, ADR-0050, adenda de ADR-0008).
 *
 * Los roles globales `reader`, `author`, `editor` y `curator` no dan permisos
 * sobre comunidades: cuenta la pertenencia (`member` o `admin` de la
 * comunidad). Solo el `admin` de la plataforma actúa sobre cualquiera.
 * Viven en @procomun/db para que la API y la interfaz usen las mismas reglas.
 */
import { hasMinRole, type ValidationResult } from "./validation.ts";

export const COMMUNITY_STATUSES = [
	"pending",
	"rejected",
	"draft",
	"published",
] as const;
export type CommunityStatus = (typeof COMMUNITY_STATUSES)[number];

export const COMMUNITY_VISIBILITIES = ["public", "private"] as const;
export type CommunityVisibility = (typeof COMMUNITY_VISIBILITIES)[number];

export const COMMUNITY_MEMBER_ROLES = ["admin", "member"] as const;
export type CommunityMembershipRole = (typeof COMMUNITY_MEMBER_ROLES)[number];

export const COMMUNITY_TITLE_MAX_LENGTH = 300;
export const COMMUNITY_DESCRIPTION_MAX_LENGTH = 10_000;
export const COMMUNITY_REJECTION_REASON_MAX_LENGTH = 2000;
const COVER_URL_MAX_LENGTH = 2000;
const SLUG_MAX_LENGTH = 200;
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/**
 * Segmentos fijos de `/api/v1/communities/…` (`/mine`, `/mine/invitations`,
 * `/invitations/…`) y de la interfaz (`/comunidades/nueva`,
 * `/comunidades/invitacion`, F2): una comunidad con ese alias quedaría tapada
 * por ellos.
 */
const RESERVED_SLUGS = new Set(["mine", "invitations", "nueva", "invitacion"]);

/** Mensaje opcional de una solicitud de ingreso (F3). */
export const COMMUNITY_JOIN_MESSAGE_MAX_LENGTH = 1000;
/** Caducidad de las invitaciones (Q-4, R-3). */
export const COMMUNITY_INVITATION_TTL_DAYS = 14;
const EMAIL_MAX_LENGTH = 254;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Viewer = { id: string; role?: string | null } | null;

export type CommunityAccessTarget = {
	status: string;
	visibility: string;
	createdBy?: string | null;
};

type MembershipRole = CommunityMembershipRole | null | undefined;

function isPlatformAdmin(viewer: Viewer) {
	return !!viewer && hasMinRole(viewer.role, "admin");
}

/**
 * Quién ve que la comunidad existe (ficha descriptiva). Para el resto, la API
 * responde 404, no 403.
 */
export function canViewCommunity(
	viewer: Viewer,
	community: CommunityAccessTarget,
	membership: MembershipRole,
) {
	if (community.status === "published") return true;
	if (!viewer) return false;
	if (isPlatformAdmin(viewer)) return true;
	if (community.status === "draft") return membership === "admin";
	// pending y rejected: la solicitud es de quien la envió.
	return community.createdBy === viewer.id;
}

/**
 * Quién ve los recursos enlazados. En una privada, quien no es miembro ve la
 * descripción, los recuentos y quién administra, pero no el contenido.
 */
export function canViewCommunityContent(
	viewer: Viewer,
	community: CommunityAccessTarget,
	membership: MembershipRole,
) {
	if (!canViewCommunity(viewer, community, membership)) return false;
	if (isPlatformAdmin(viewer)) return true;
	if (community.status === "published" && community.visibility === "public") {
		return true;
	}
	return !!membership;
}

/** La lista nominal de miembros solo la ven los miembros y el `admin` (Q-3). */
export function canViewCommunityMembers(
	viewer: Viewer,
	community: CommunityAccessTarget,
	membership: MembershipRole,
) {
	if (!canViewCommunity(viewer, community, membership)) return false;
	return isPlatformAdmin(viewer) || !!membership;
}

/**
 * Editar metadatos, publicar y despublicar, gestionar miembros y contenido.
 * Las solicitudes pendientes o rechazadas no tienen administradores: las
 * corrige quien las envió y las decide el `admin`.
 */
export function canManageCommunity(
	viewer: Viewer,
	community: CommunityAccessTarget,
	membership: MembershipRole,
) {
	if (!viewer) return false;
	if (isPlatformAdmin(viewer)) return true;
	return (
		membership === "admin" &&
		(community.status === "draft" || community.status === "published")
	);
}

/** Aprobar o rechazar la creación de una comunidad. */
export function canReviewCommunityRequest(viewer: Viewer) {
	return isPlatformAdmin(viewer);
}

/**
 * Enlazar un recurso: tiene que estar publicado. Los administradores de la
 * comunidad enlazan cualquiera; un miembro, solo los suyos y en una comunidad
 * publicada (Q-2).
 */
export function canLinkCommunityResource(
	viewer: Viewer,
	community: CommunityAccessTarget,
	membership: MembershipRole,
	resource: { createdBy?: string | null; editorialStatus?: string | null },
) {
	if (!viewer || resource.editorialStatus !== "published") return false;
	if (canManageCommunity(viewer, community, membership)) return true;
	return (
		membership === "member" &&
		community.status === "published" &&
		resource.createdBy === viewer.id
	);
}

/** Quitar un enlace: un miembro solo los que añadió él (Q-2). */
export function canUnlinkCommunityResource(
	viewer: Viewer,
	community: CommunityAccessTarget,
	membership: MembershipRole,
	link: { addedBy?: string | null },
) {
	if (!viewer) return false;
	if (canManageCommunity(viewer, community, membership)) return true;
	return membership === "member" && link.addedBy === viewer.id;
}

/**
 * Aceptar o rechazar solicitudes de ingreso (RF-015, Q-13): los
 * administradores de la comunidad y el `admin`. Un miembro o un `curator` sin
 * pertenencia, no.
 */
export function canDecideJoinRequest(
	viewer: Viewer,
	community: CommunityAccessTarget,
	membership: MembershipRole,
) {
	return (
		canManageCommunity(viewer, community, membership) &&
		(community.status === "draft" || community.status === "published")
	);
}

/**
 * Invitar por correo (Q-4). En una comunidad privada solo invitan sus
 * administradores y el `admin` de la plataforma; en una pública, además, sus
 * miembros si está publicada (decisión de #493 del 2026-12-14). Quien la
 * gestiona puede hacerlo también mientras está en borrador.
 */
export function canInviteToCommunity(
	viewer: Viewer,
	community: CommunityAccessTarget,
	membership: MembershipRole,
) {
	if (!viewer) return false;
	if (canDecideJoinRequest(viewer, community, membership)) return true;
	return (
		community.visibility === "public" &&
		membership === "member" &&
		community.status === "published"
	);
}

/** Ver las invitaciones pendientes de la comunidad, con su correo. */
export function canViewCommunityInvitations(
	viewer: Viewer,
	community: CommunityAccessTarget,
	membership: MembershipRole,
) {
	return canDecideJoinRequest(viewer, community, membership);
}

/** Revocar una invitación pendiente: quien la envió o quien gestiona. */
export function canRevokeCommunityInvitation(
	viewer: Viewer,
	community: CommunityAccessTarget,
	membership: MembershipRole,
	invitation: { invitedBy?: string | null },
) {
	if (!viewer) return false;
	if (canDecideJoinRequest(viewer, community, membership)) return true;
	return !!invitation.invitedBy && invitation.invitedBy === viewer.id;
}

/**
 * Correo de una invitación recortado y en minúsculas, o null si no lo
 * parece. Se compara igual con el de la cuenta al aceptarla (R-6).
 */
export function normalizeInvitationEmail(value: unknown): string | null {
	if (typeof value !== "string") return null;
	const email = value.trim().toLowerCase();
	if (email.length > EMAIL_MAX_LENGTH || !EMAIL_PATTERN.test(email)) {
		return null;
	}
	return email;
}

/** Mensaje opcional de la solicitud de ingreso: vacío se guarda como null. */
export function validateJoinRequestMessage(
	value: unknown,
): { ok: true; message: string | null } | { ok: false; error: string } {
	if (value === undefined || value === null) return { ok: true, message: null };
	if (typeof value !== "string") {
		return { ok: false, error: "El mensaje debe ser texto" };
	}
	const message = value.trim();
	if (message.length > COMMUNITY_JOIN_MESSAGE_MAX_LENGTH) {
		return {
			ok: false,
			error: `El mensaje supera ${COMMUNITY_JOIN_MESSAGE_MAX_LENGTH} caracteres`,
		};
	}
	return { ok: true, message: message || null };
}

/**
 * Cambios de estado que hace quien gestiona la comunidad: publicar un
 * borrador, si tiene al menos un administrador activo, y despublicar. Pasar de
 * `pending` a otro estado es aprobar o rechazar; de `rejected`, reenviar.
 * Devuelve el error, o null.
 */
export function communityStatusChangeError(
	from: string,
	to: string,
	activeAdminCount: number,
): string | null {
	if (from === "published" && to === "draft") return null;
	if (from === "draft" && to === "published") {
		return activeAdminCount > 0
			? null
			: "No se puede publicar una comunidad sin al menos un administrador activo";
	}
	return `No se puede cambiar el estado de una comunidad de ${from} a ${to}`;
}

function isCoverUrl(value: string) {
	if (value.startsWith("/") && !value.startsWith("//")) return true;
	try {
		const url = new URL(value);
		return url.protocol === "https:" || url.protocol === "http:";
	} catch {
		return false;
	}
}

/**
 * Metadatos propios de la comunidad. Etiquetas, áreas y contexto educativo
 * los valida el repositorio contra sus catálogos, como en las colecciones.
 */
export function validateCommunityInput(
	body: unknown,
	mode: "create" | "update",
): ValidationResult {
	const errors: ValidationResult["errors"] = [];
	const b = (body ?? {}) as Record<string, unknown>;
	const required = mode === "create";

	const checkText = (field: "title" | "description", max: number) => {
		const value = b[field];
		if (value === undefined && !required) return;
		if (typeof value !== "string" || !value.trim()) {
			errors.push({ field, message: `${field} es obligatorio` });
		} else if (value.length > max) {
			errors.push({ field, message: `${field} supera ${max} caracteres` });
		}
	};
	checkText("title", COMMUNITY_TITLE_MAX_LENGTH);
	checkText("description", COMMUNITY_DESCRIPTION_MAX_LENGTH);

	if (b.visibility !== undefined || required) {
		if (
			!COMMUNITY_VISIBILITIES.some((visibility) => visibility === b.visibility)
		) {
			errors.push({
				field: "visibility",
				message: "La modalidad debe ser public o private",
			});
		}
	}

	if (b.slug !== undefined && b.slug !== null && b.slug !== "") {
		if (
			typeof b.slug !== "string" ||
			b.slug.length > SLUG_MAX_LENGTH ||
			!SLUG_PATTERN.test(b.slug)
		) {
			errors.push({
				field: "slug",
				message: "El alias solo admite minúsculas sin tildes, cifras y guiones",
			});
		} else if (RESERVED_SLUGS.has(b.slug)) {
			errors.push({
				field: "slug",
				message: "Ese alias está reservado para una ruta de la plataforma",
			});
		}
	}

	if (b.coverImageUrl !== undefined && b.coverImageUrl !== null) {
		if (
			typeof b.coverImageUrl !== "string" ||
			b.coverImageUrl.length > COVER_URL_MAX_LENGTH ||
			!isCoverUrl(b.coverImageUrl)
		) {
			errors.push({
				field: "coverImageUrl",
				message:
					"La imagen debe ser una URL http(s) o una ruta de la plataforma",
			});
		}
	}

	return { valid: errors.length === 0, errors };
}
