/**
 * Reglas compartidas del flujo de revisión editorial (#496, ADR-0049 y su
 * adenda 2026-12-14).
 *
 * El flujo de revisión previa es exclusivo del rol `author`: envía y reenvía a
 * revisión. Curators y admins deciden (aprobar, pedir correcciones o rechazar).
 * Un `editor` publica directamente y no inicia la revisión.
 *
 * Estas funciones son puras para que el servidor y el frontend apliquen la
 * misma regla.
 */
import {
	canReviewResource,
	type EditorialStatus,
	hasMinRole,
	TRANSITION_RULES,
	transitionRule,
	type ValidationResult,
	validateEditorialTransition,
} from "./validation.ts";

export const REVIEW_COMMENT_ASPECTS = [
	"content",
	"accessibility",
	"license",
	"metadata",
	"sources",
	"other",
] as const;
export type ReviewCommentAspect = (typeof REVIEW_COMMENT_ASPECTS)[number];

/** Criterios mínimos que el curator marca antes de aprobar (#408 + #496). */
export const REVIEW_CHECKLIST_ITEMS = [
	"metadata",
	"license",
	"accessibility",
] as const;
export type ReviewChecklistItem = (typeof REVIEW_CHECKLIST_ITEMS)[number];
export type ReviewChecklist = Record<ReviewChecklistItem, boolean>;

export const MAX_REVIEW_REASON_LENGTH = 5000;
export const MAX_REVIEW_COMMENT_LENGTH = 5000;

export interface EditorialUser {
	id: string;
	role?: string | null;
}

export interface EditorialResource {
	createdBy?: string | null;
	assignedCuratorId?: string | null;
	editorialStatus: string;
}

/**
 * Quién puede leer y escribir el hilo privado de revisión: el creador del
 * recurso, el admin y los curators que pueden verlo. Nunca es público, ni
 * siquiera en un recurso publicado.
 */
export function canAccessReviewThread(
	user: EditorialUser | null | undefined,
	resource: EditorialResource,
): boolean {
	if (!user) return false;
	if (hasMinRole(user.role, "admin")) return true;
	if (resource.createdBy === user.id) return true;
	// El curator no ve borradores ajenos (#460), que son trabajo del autor.
	if (hasMinRole(user.role, "curator")) {
		return resource.editorialStatus !== "draft";
	}
	return false;
}

const ACTION_BY_TRANSITION: Record<string, string> = {
	"draft→review": "submit",
	"changes_requested→review": "resubmit",
	"review→draft": "withdraw",
	"changes_requested→draft": "withdraw",
	"review→changes_requested": "request_changes",
	"review→rejected": "reject",
	"review→published": "approve",
	"draft→published": "publish_direct",
	"published→archived": "archive",
	"archived→draft": "restore",
};

/** Nombre de la acción de una transición, tal como queda en el historial. */
export function editorialActionFor(from: string, to: string): string {
	return ACTION_BY_TRANSITION[`${from}→${to}`] ?? "status_change";
}

export interface AllowedEditorialAction {
	action: string;
	to: EditorialStatus;
	reason: "required" | "optional" | "none";
	checklist: boolean;
}

/**
 * Acciones que `user` puede hacer sobre `resource` ahora mismo. Sale del
 * mismo permiso, la misma tabla y la misma validación que aplica el servidor,
 * así que la interfaz no repite las reglas.
 */
export function allowedEditorialActions(
	user: EditorialUser,
	resource: EditorialResource,
): AllowedEditorialAction[] {
	if (!canReviewResource(user, resource)) return [];
	return (TRANSITION_RULES[resource.editorialStatus] ?? [])
		.filter(
			(rule) =>
				validateEditorialTransition(
					resource.editorialStatus,
					rule.to,
					user.role ?? "reader",
					{ userId: user.id, createdBy: resource.createdBy },
				).valid,
		)
		.map((rule) => ({
			action: editorialActionFor(resource.editorialStatus, rule.to),
			to: rule.to,
			reason: transitionReasonRequirement(
				resource.editorialStatus,
				rule.to,
				resource.createdBy === user.id,
			),
			checklist: rule.reviewChecklist === true,
		}));
}

/**
 * Whether a transition requires a reason, accepts one or asks for none.
 * `isCreator` tells if the actor created the resource (#496, 2026-12-19): a
 * creator withdrawing their own submission acts as creator whatever their
 * role, so the reason is optional; anyone else must give one.
 */
export function transitionReasonRequirement(
	from: string,
	to: string,
	isCreator = false,
): "required" | "optional" | "none" {
	const rule = transitionRule(from, to);
	if (isCreator && rule?.creatorReason) return rule.creatorReason;
	return rule?.reason ?? "none";
}

/** Si una transición exige marcar la lista de comprobación editorial. */
export function transitionRequiresReviewChecklist(
	from: string,
	to: string,
): boolean {
	return transitionRule(from, to)?.reviewChecklist === true;
}

/** Motivo de una decisión editorial: texto no vacío y acotado. */
export function validateReviewReason(reason: unknown): ValidationResult {
	if (typeof reason !== "string" || reason.trim().length === 0) {
		return {
			valid: false,
			errors: [{ field: "reason", message: "El motivo es obligatorio" }],
		};
	}
	if (reason.length > MAX_REVIEW_REASON_LENGTH) {
		return {
			valid: false,
			errors: [
				{
					field: "reason",
					message: `El motivo no puede superar ${MAX_REVIEW_REASON_LENGTH} caracteres`,
				},
			],
		};
	}
	return { valid: true, errors: [] };
}

/**
 * Motivo de una transición que lo admite pero no lo exige (#496): vacío vale
 * como sin motivo, y si viene texto se aplica el mismo límite que al
 * obligatorio para no romper el CHECK de la migración 0045.
 */
export function validateOptionalReviewReason(
	reason: unknown,
): ValidationResult {
	if (reason === undefined || reason === null) {
		return { valid: true, errors: [] };
	}
	if (typeof reason !== "string") {
		return {
			valid: false,
			errors: [{ field: "reason", message: "El motivo debe ser texto" }],
		};
	}
	if (reason.trim().length === 0) return { valid: true, errors: [] };
	if (reason.trim().length > MAX_REVIEW_REASON_LENGTH) {
		return {
			valid: false,
			errors: [
				{
					field: "reason",
					message: `El motivo no puede superar ${MAX_REVIEW_REASON_LENGTH} caracteres`,
				},
			],
		};
	}
	return { valid: true, errors: [] };
}

/**
 * #496 (2026-12-19): the resolution of a report that archives the resource is
 * mandatory, because it becomes the archive reason in the editorial history.
 * Trimmed, non-empty and within the same limit as any editorial reason.
 */
export function validateArchiveResolution(
	resolution: unknown,
): ValidationResult {
	const text = typeof resolution === "string" ? resolution.trim() : "";
	if (!text) {
		return {
			valid: false,
			errors: [
				{
					field: "resolution",
					message: "La resolución es obligatoria para archivar el recurso",
				},
			],
		};
	}
	if (text.length > MAX_REVIEW_REASON_LENGTH) {
		return {
			valid: false,
			errors: [
				{
					field: "resolution",
					message: `La resolución no puede superar ${MAX_REVIEW_REASON_LENGTH} caracteres`,
				},
			],
		};
	}
	return { valid: true, errors: [] };
}

/**
 * Lista de comprobación de la aprobación: metadatos (#408), licencia y
 * accesibilidad. Hay que marcarlo todo para publicar desde revisión.
 */
export function validateReviewChecklist(value: unknown): ValidationResult {
	const checklist =
		value && typeof value === "object"
			? (value as Record<string, unknown>)
			: {};
	const errors = REVIEW_CHECKLIST_ITEMS.filter(
		(item) => checklist[item] !== true,
	).map((item) => ({
		field: "checklist",
		message: `Falta confirmar el criterio de revisión: ${item}`,
	}));
	return { valid: errors.length === 0, errors };
}

/** Comentario del hilo privado: texto plano, acotado y aspecto conocido. */
export function validateReviewComment(value: unknown): ValidationResult {
	const comment =
		value && typeof value === "object"
			? (value as Record<string, unknown>)
			: {};
	const body = comment.body;
	if (typeof body !== "string" || body.trim().length === 0) {
		return {
			valid: false,
			errors: [{ field: "body", message: "El comentario es obligatorio" }],
		};
	}
	if (body.length > MAX_REVIEW_COMMENT_LENGTH) {
		return {
			valid: false,
			errors: [
				{
					field: "body",
					message: `El comentario no puede superar ${MAX_REVIEW_COMMENT_LENGTH} caracteres`,
				},
			],
		};
	}
	if (
		comment.aspect != null &&
		!REVIEW_COMMENT_ASPECTS.includes(comment.aspect as ReviewCommentAspect)
	) {
		return {
			valid: false,
			errors: [
				{
					field: "aspect",
					message: `Aspecto no válido. Valores permitidos: ${REVIEW_COMMENT_ASPECTS.join(", ")}`,
				},
			],
		};
	}
	return { valid: true, errors: [] };
}
