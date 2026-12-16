import {
	REVIEW_CHECKLIST_ITEMS,
	type ReviewChecklist,
	type ReviewChecklistItem,
	validateReviewChecklist,
	validateReviewReason,
} from "@procomun/db/editorial";
import { canTransition } from "@procomun/db/validation";
import { useState } from "react";

/** Botón de cambio de estado editorial en la edición de un recurso. */
export interface EditorialAction {
	to: string;
	label: string;
	icon: string;
	cssClass: string;
	/** Pide un motivo escrito antes de ejecutarse (#496). */
	reason?: boolean;
	/** Pide la lista de comprobación editorial antes de ejecutarse (#496). */
	checklist?: boolean;
}

export interface EditorialTransitionOptions {
	reason?: string;
	checklist?: ReviewChecklist;
}

// Solo la presentación: quién puede hacer cada transición lo decide
// canTransition, la misma regla que aplica la API (#506 y #496).
const EDITORIAL_ACTIONS: Record<string, EditorialAction[]> = {
	draft: [
		{
			to: "review",
			label: "Enviar a revisión",
			icon: "rate_review",
			cssClass: "edit-wf-btn-gold",
		},
		{
			to: "published",
			label: "Publicar directamente",
			icon: "check_circle",
			cssClass: "edit-wf-btn-green",
		},
	],
	review: [
		{
			to: "draft",
			label: "Retirar de revisión",
			icon: "undo",
			cssClass: "edit-wf-btn-outline",
		},
		{
			to: "changes_requested",
			label: "Solicitar correcciones",
			icon: "edit_note",
			cssClass: "edit-wf-btn-gold",
			reason: true,
		},
		{
			to: "rejected",
			label: "Rechazar",
			icon: "block",
			cssClass: "edit-wf-btn-danger",
			reason: true,
		},
		{
			to: "published",
			label: "Aprobar y publicar",
			icon: "check_circle",
			cssClass: "edit-wf-btn-green",
			checklist: true,
		},
	],
	changes_requested: [
		{
			to: "review",
			label: "Reenviar a revisión",
			icon: "send",
			cssClass: "edit-wf-btn-gold",
		},
		// Review de #729: salida a borrador para que un cambio de rol no deje
		// el recurso atrapado. No habilita el reenvío a revisión.
		{
			to: "draft",
			label: "Volver a borrador",
			icon: "undo",
			cssClass: "edit-wf-btn-outline",
		},
	],
	rejected: [],
	published: [
		{
			to: "archived",
			label: "Archivar",
			icon: "archive",
			cssClass: "edit-wf-btn-outline",
			// RF-2: archivar pide motivo al servidor.
			reason: true,
		},
	],
	archived: [
		{
			to: "draft",
			label: "Restaurar a borrador",
			icon: "restore",
			cssClass: "edit-wf-btn-outline",
		},
	],
};

/** Acciones que `role` puede hacer sobre un recurso en `status`. */
export function editorialActionsFor(
	status: string,
	role: string,
): EditorialAction[] {
	return (EDITORIAL_ACTIONS[status] ?? []).filter((action) =>
		canTransition(status, action.to, role),
	);
}

/**
 * Comprueba lo que pide una acción antes de llamar a la API: motivo no vacío
 * y los tres criterios de la lista. Devuelve el primer error o null.
 */
export function validateEditorialActionInput(
	action: EditorialAction,
	options: EditorialTransitionOptions,
): string | null {
	if (action.reason) {
		const reason = validateReviewReason(options.reason);
		if (!reason.valid) return reason.errors[0]?.message ?? "Falta el motivo";
	}
	if (action.checklist) {
		const checklist = validateReviewChecklist(options.checklist);
		if (!checklist.valid)
			return checklist.errors[0]?.message ?? "Falta la lista";
	}
	return null;
}

const CHECKLIST_LABELS: Record<ReviewChecklistItem, string> = {
	metadata: "Los metadatos describen bien el recurso (#408)",
	license: "La licencia es coherente con el contenido y las fuentes",
	accessibility:
		"Accesibilidad básica: texto alternativo, subtítulos y contraste",
};

interface EditorialActionsProps {
	status: string;
	role: string;
	onTransition: (to: string, options?: EditorialTransitionOptions) => void;
	/** Mientras se guarda o cambia el estado (#657). */
	disabled?: boolean;
}

export function EditorialActions({
	status,
	role,
	onTransition,
	disabled = false,
}: EditorialActionsProps) {
	const [pending, setPending] = useState<EditorialAction | null>(null);
	const [reason, setReason] = useState("");
	const [checklist, setChecklist] = useState<ReviewChecklist>({
		metadata: false,
		license: false,
		accessibility: false,
	});
	const [error, setError] = useState("");

	const actions = editorialActionsFor(status, role);
	if (actions.length === 0) return null;

	function start(action: EditorialAction) {
		if (!action.reason && !action.checklist) {
			onTransition(action.to);
			return;
		}
		setPending(action);
		setReason("");
		setChecklist({ metadata: false, license: false, accessibility: false });
		setError("");
	}

	function confirm() {
		if (!pending) return;
		const options: EditorialTransitionOptions = {
			...(pending.reason ? { reason } : {}),
			...(pending.checklist ? { checklist } : {}),
		};
		const failure = validateEditorialActionInput(pending, options);
		if (failure) {
			setError(failure);
			return;
		}
		onTransition(pending.to, options);
		setPending(null);
	}

	const allChecked = REVIEW_CHECKLIST_ITEMS.every((item) => checklist[item]);

	return (
		<div className="edit-wf-actions">
			{actions.map((action) => (
				<button
					key={action.to}
					type="button"
					className={`edit-wf-btn ${action.cssClass}`}
					disabled={disabled}
					onClick={() => start(action)}
				>
					<span className="material-symbols-outlined">{action.icon}</span>
					{action.label}
				</button>
			))}

			{pending ? (
				<fieldset className="edit-wf-decision">
					<legend
						id="edit-wf-decision-title"
						className="edit-wf-decision-title"
					>
						{pending.label}
					</legend>

					{pending.reason ? (
						<div className="edit-field">
							<label htmlFor="edit-wf-reason">Motivo</label>
							<textarea
								id="edit-wf-reason"
								value={reason}
								required
								aria-required="true"
								aria-invalid={error ? true : undefined}
								aria-describedby={error ? "edit-wf-error" : undefined}
								rows={4}
								onChange={(event) => setReason(event.target.value)}
							/>
						</div>
					) : null}

					{pending.checklist ? (
						<fieldset className="edit-wf-checklist">
							<legend>Lista de comprobación</legend>
							{REVIEW_CHECKLIST_ITEMS.map((item) => (
								<label key={item} className="edit-wf-check">
									<input
										type="checkbox"
										checked={checklist[item]}
										onChange={(event) =>
											setChecklist((current) => ({
												...current,
												[item]: event.target.checked,
											}))
										}
									/>
									{CHECKLIST_LABELS[item]}
								</label>
							))}
						</fieldset>
					) : null}

					{error ? (
						<p id="edit-wf-error" className="edit-field-error" role="alert">
							{error}
						</p>
					) : null}

					<div className="edit-wf-decision-actions">
						<button
							type="button"
							className="edit-wf-btn edit-wf-btn-green"
							disabled={disabled || (pending.checklist && !allChecked)}
							onClick={confirm}
						>
							Confirmar
						</button>
						<button
							type="button"
							className="edit-wf-btn edit-wf-btn-outline"
							disabled={disabled}
							onClick={() => setPending(null)}
						>
							Cancelar
						</button>
					</div>
				</fieldset>
			) : null}
		</div>
	);
}
