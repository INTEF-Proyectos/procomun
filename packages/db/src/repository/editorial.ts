import { asc, eq } from "drizzle-orm";
import {
	editorialActionFor,
	transitionReasonRequirement,
	transitionRequiresReviewChecklist,
	validateOptionalReviewReason,
	validateReviewChecklist,
	validateReviewReason,
} from "../editorial.ts";
import {
	resourceEditorialEvents,
	resourceReviewComments,
} from "../schema/editorial.ts";
import type { ValidationResult } from "../validation.ts";
import {
	canReviewResource,
	hasMinRole,
	validateEditorialTransition,
	validateResourceForStatus,
} from "../validation.ts";
import { validationSealOnStatusChange } from "../validation-seal.ts";
import { lockResourceForUpdate } from "./reports.ts";
import { getResourceById, updateEditorialStatus } from "./resources.ts";
import type { DrizzleDB } from "./shared.ts";

/**
 * Flujo de revisión editorial (#496, ADR-0049 y adenda 2026-12-14).
 *
 * Cada transición se valida otra vez con la fila bloqueada, y el cambio de
 * estado y su evento se escriben en la misma transacción: si falla el evento,
 * no queda el estado cambiado.
 */

export class EditorialTransitionError extends Error {
	constructor(public readonly result: ValidationResult) {
		super(result.errors[0]?.message ?? "Transición editorial no permitida");
		this.name = "EditorialTransitionError";
	}
}

export interface EditorialActor {
	id: string;
	role?: string | null;
}

export interface EditorialTransitionInput {
	resourceId: string;
	toStatus: string;
	actor: EditorialActor;
	reason?: string | null;
	checklist?: unknown;
	details?: unknown;
}

export interface EditorialEventInput {
	resourceId: string;
	action: string;
	fromStatus: string;
	toStatus: string;
	actorId: string | null;
	actorRole?: string | null;
	reason?: string | null;
	details?: unknown;
}

/**
 * Escribe un evento del historial editorial append-only (#496). Lo usan las
 * transiciones y las rutas que cambian el estado fuera de ellas (moderación de
 * denuncias): el evento va siempre en la misma transacción que el cambio.
 */
export async function recordEditorialEvent(
	db: DrizzleDB,
	input: EditorialEventInput,
) {
	const [event] = await db
		.insert(resourceEditorialEvents)
		.values({
			id: crypto.randomUUID(),
			resourceId: input.resourceId,
			action: input.action,
			fromStatus: input.fromStatus,
			toStatus: input.toStatus,
			actorId: input.actorId,
			actorRole: input.actorRole ?? null,
			reason:
				typeof input.reason === "string" && input.reason.trim()
					? input.reason.trim()
					: null,
			details: input.details ?? null,
		})
		.returning();
	return event;
}

/**
 * Aplica una transición editorial con todas sus comprobaciones en el
 * servidor: rol y relación con el recurso, motivo obligatorio, lista de
 * comprobación al aprobar y metadatos obligatorios del estado de destino. Devuelve el recurso y el evento guardados.
 */
export async function applyEditorialTransition(
	db: DrizzleDB,
	input: EditorialTransitionInput,
) {
	return db.transaction(async (tx) => {
		const txDb = tx as unknown as DrizzleDB;
		const current = await lockResourceForUpdate(txDb, input.resourceId);
		if (!current) {
			throw new EditorialTransitionError({
				valid: false,
				errors: [{ field: "resource", message: "Recurso no encontrado" }],
			});
		}

		// #496 (2026-12-22): the status may have changed since the caller read
		// the resource, and with it who can act on it.
		if (!canReviewResource(input.actor, current)) {
			throw new EditorialTransitionError({
				valid: false,
				errors: [{ field: "status", message: "Permisos insuficientes" }],
			});
		}

		const role = input.actor.role ?? "reader";
		const transition = validateEditorialTransition(
			current.editorialStatus,
			input.toStatus,
			role,
			{ userId: input.actor.id, createdBy: current.createdBy },
		);
		if (!transition.valid) throw new EditorialTransitionError(transition);

		const reasonRequirement = transitionReasonRequirement(
			current.editorialStatus,
			input.toStatus,
			current.createdBy === input.actor.id,
		);
		if (reasonRequirement !== "none") {
			const reason =
				reasonRequirement === "required"
					? validateReviewReason(input.reason)
					: validateOptionalReviewReason(input.reason);
			if (!reason.valid) throw new EditorialTransitionError(reason);
		}

		const requiresChecklist = transitionRequiresReviewChecklist(
			current.editorialStatus,
			input.toStatus,
		);
		if (requiresChecklist) {
			const checklist = validateReviewChecklist(input.checklist);
			if (!checklist.valid) throw new EditorialTransitionError(checklist);
		}

		// Revisión de #729: los metadatos obligatorios (#408, #448) se leen con
		// la fila bloqueada. La edición del recurso bloquea la misma fila con su
		// UPDATE antes de tocar las áreas, así que aquí se ve lo ya confirmado.
		const stored = await getResourceById(txDb, input.resourceId);
		const completeness = validateResourceForStatus(
			stored ?? {},
			input.toStatus,
		);
		if (!completeness.valid) throw new EditorialTransitionError(completeness);

		const extra =
			input.details && typeof input.details === "object"
				? (input.details as Record<string, unknown>)
				: {};
		// #767: the reason and the checklist are only kept when the transition
		// asks for them. A bulk action shares them across resources whose
		// transitions differ, and an unvalidated reason broke the 0045 CHECK.
		const details = {
			...(requiresChecklist ? { checklist: input.checklist } : {}),
			...extra,
		};

		await updateEditorialStatus(
			txDb,
			input.resourceId,
			input.toStatus,
			input.actor.id,
			{
				// #420: aprobar desde revisión pone el sello; si quien aprueba es
				// el autor, no lo pone y lo quita.
				validationSeal: validationSealOnStatusChange(
					current.editorialStatus,
					input.toStatus,
					current.createdBy === input.actor.id,
				),
				// #496: el envío del author no lo asigna como curator del recurso.
				assignCurator: hasMinRole(role, "curator"),
			},
		);

		const event = await recordEditorialEvent(txDb, {
			resourceId: input.resourceId,
			action: editorialActionFor(current.editorialStatus, input.toStatus),
			fromStatus: current.editorialStatus,
			toStatus: input.toStatus,
			actorId: input.actor.id,
			actorRole: role,
			reason: reasonRequirement === "none" ? null : input.reason,
			details: Object.keys(details).length > 0 ? details : undefined,
		});

		const resource = await getResourceById(txDb, input.resourceId);
		return { resource, event };
	});
}

/** Entradas del historial editorial, de la más antigua a la más reciente. */
export async function listEditorialEvents(db: DrizzleDB, resourceId: string) {
	return db
		.select()
		.from(resourceEditorialEvents)
		.where(eq(resourceEditorialEvents.resourceId, resourceId))
		.orderBy(
			asc(resourceEditorialEvents.createdAt),
			asc(resourceEditorialEvents.id),
		);
}

export interface ReviewCommentInput {
	resourceId: string;
	authorId: string | null;
	authorRole?: string | null;
	aspect?: string | null;
	body: string;
	statusAtTime?: string | null;
}

/** Comentario del hilo privado de revisión. No se edita ni se borra. */
export async function createReviewComment(
	db: DrizzleDB,
	input: ReviewCommentInput,
) {
	const [comment] = await db
		.insert(resourceReviewComments)
		.values({
			id: crypto.randomUUID(),
			resourceId: input.resourceId,
			authorId: input.authorId,
			authorRole: input.authorRole ?? null,
			aspect: input.aspect ?? null,
			body: input.body.trim(),
			statusAtTime: input.statusAtTime ?? null,
		})
		.returning();
	return comment;
}

/** Comentarios del hilo privado, del más antiguo al más reciente. */
export async function listReviewComments(db: DrizzleDB, resourceId: string) {
	return db
		.select()
		.from(resourceReviewComments)
		.where(eq(resourceReviewComments.resourceId, resourceId))
		.orderBy(
			asc(resourceReviewComments.createdAt),
			asc(resourceReviewComments.id),
		);
}
