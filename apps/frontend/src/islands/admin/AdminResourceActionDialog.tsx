import {
	MAX_REVIEW_REASON_LENGTH,
	REVIEW_CHECKLIST_ITEMS,
	type ReviewChecklist,
	transitionReasonRequirement,
	transitionRequiresReviewChecklist,
	validateOptionalReviewReason,
	validateReviewReason,
} from "@procomun/db/editorial";
import { canTransition } from "@procomun/db/validation";
import { useState } from "react";
import type { Resource } from "../../lib/api-client.ts";
import { ModalFrame } from "../shared/ModalFrame.tsx";
import { REVIEW_CHECKLIST_LABELS } from "../shared/review-checklist-labels.ts";

/** Acciones de ciclo de vida ofrecidas desde el listado del panel (#718). */
export type AdminResourceAction = "published" | "archived" | "delete";

const ACTION_COPY: Record<
	AdminResourceAction,
	{ title: string; confirm: string; busy: string }
> = {
	published: {
		title: "Publicar recursos",
		confirm: "Publicar",
		busy: "Publicando...",
	},
	archived: {
		title: "Despublicar recursos",
		confirm: "Despublicar",
		busy: "Despublicando...",
	},
	delete: {
		title: "Eliminar recursos",
		confirm: "Eliminar",
		busy: "Eliminando...",
	},
};

/**
 * Recursos del lote a los que `role` puede aplicar la acción, con las mismas
 * reglas de transición que el servidor (#496/#506). El borrado no se filtra
 * aquí: el listado ya solo deja seleccionar lo que el usuario gestiona.
 */
export function eligibleForAction(
	resources: Resource[],
	action: AdminResourceAction,
	role: string,
): Resource[] {
	if (action === "delete") return resources;
	return resources.filter((resource) =>
		canTransition(resource.editorialStatus, action, role),
	);
}

/**
 * Ids que viajan a la API para la acción: solo los elegibles que anuncia el
 * diálogo. El servidor vuelve a validar cada uno, pero no se le mandan recursos
 * que la propia interfaz ya sabe que no admiten la acción.
 */
export function bulkRequestIds(
	resources: Resource[],
	action: AdminResourceAction,
	role: string,
): string[] {
	return eligibleForAction(resources, action, role).map(
		(resource) => resource.id,
	);
}

/** Aprobar desde revisión exige la lista de comprobación editorial (#496). */
export function actionRequiresChecklist(
	resources: Resource[],
	action: AdminResourceAction,
): boolean {
	return (
		action === "published" &&
		resources.some((resource) =>
			transitionRequiresReviewChecklist(resource.editorialStatus, action),
		)
	);
}

/**
 * Motivo que pide la acción sobre el lote (#736): obligatorio si alguna de las
 * transiciones elegibles lo exige (despublicar un publicado), opcional si
 * alguna lo admite y ninguno lo exige. Sale de la misma tabla de transiciones
 * que valida el servidor, así que la interfaz no duplica la regla.
 */
export function actionReasonRequirement(
	resources: Resource[],
	action: AdminResourceAction,
	role: string,
): "required" | "optional" | "none" {
	let requirement: "required" | "optional" | "none" = "none";
	for (const resource of eligibleForAction(resources, action, role)) {
		const next = transitionReasonRequirement(resource.editorialStatus, action);
		if (next === "required") return "required";
		if (next === "optional") requirement = "optional";
	}
	return requirement;
}

function actionMessage(
	resources: Resource[],
	action: AdminResourceAction,
): string {
	const title = resources[0]?.title ?? "el recurso";
	if (resources.length > 1) {
		const count = resources.length;
		if (action === "published")
			return `Se publicarán ${count} recursos seleccionados.`;
		if (action === "archived")
			return `Se despublicarán ${count} recursos seleccionados y volverán a estar ocultos en el catálogo.`;
		return `Se eliminarán ${count} recursos seleccionados.`;
	}
	if (action === "published") return `Se publicará «${title}».`;
	if (action === "archived")
		return `Se despublicará «${title}» y volverá a estar oculto en el catálogo.`;
	return `Se eliminará «${title}».`;
}

interface AdminResourceActionDialogProps {
	open: boolean;
	action: AdminResourceAction;
	resources: Resource[];
	/** Rol de quien opera: decide qué transiciones se pueden aplicar. */
	userRole: string;
	busy?: boolean;
	onCancel: () => void;
	onConfirm: (options: {
		checklist?: ReviewChecklist;
		reason?: string;
	}) => void;
}

/**
 * Confirmación de una operación de ciclo de vida sobre uno o varios recursos.
 * Reutiliza las validaciones editoriales: si la transición exige la lista de
 * comprobación, hay que marcarla antes de confirmar.
 */
export function AdminResourceActionDialog({
	open,
	action,
	resources,
	userRole,
	busy = false,
	onCancel,
	onConfirm,
}: AdminResourceActionDialogProps) {
	const [checklist, setChecklist] = useState<ReviewChecklist>({
		metadata: false,
		license: false,
		accessibility: false,
	});
	const [reason, setReason] = useState("");
	const [reasonError, setReasonError] = useState<string | null>(null);

	if (!open) return null;

	const copy = ACTION_COPY[action];
	const requiresChecklist = actionRequiresChecklist(resources, action);
	const allChecked = REVIEW_CHECKLIST_ITEMS.every((item) => checklist[item]);
	const eligible = eligibleForAction(resources, action, userRole);
	const blocked = resources.length - eligible.length;
	const reasonRequirement = actionReasonRequirement(
		resources,
		action,
		userRole,
	);
	const reasonValidation =
		reasonRequirement === "required"
			? validateReviewReason(reason)
			: validateOptionalReviewReason(reason);
	const reasonInvalid = reasonRequirement !== "none" && !reasonValidation.valid;

	return (
		<ModalFrame
			open={open}
			className="admin-confirm-dialog"
			titleId="admin-resource-action-title"
			onClose={onCancel}
		>
			<form
				method="dialog"
				onSubmit={(event) => {
					event.preventDefault();
					event.stopPropagation();
					if (requiresChecklist && !allChecked) return;
					if (reasonInvalid) {
						setReasonError(
							reasonValidation.errors[0]?.message ?? "Revisa el motivo",
						);
						return;
					}
					onConfirm({
						...(requiresChecklist ? { checklist } : {}),
						...(reasonRequirement !== "none" && reason.trim()
							? { reason: reason.trim() }
							: {}),
					});
				}}
			>
				<h2 id="admin-resource-action-title" className="sr-only">
					{copy.title}
				</h2>
				<p>{actionMessage(resources, action)}</p>
				{action === "delete" ? (
					<p className="admin-dialog-warning">
						Es un borrado lógico, pero no se puede deshacer desde el panel.
					</p>
				) : null}
				{blocked > 0 ? (
					<p className="admin-dialog-warning">
						Se aplicará a {eligible.length} de {resources.length} recursos: el
						resto no permite esta acción con tu rol o su estado actual.
					</p>
				) : null}

				{requiresChecklist ? (
					<fieldset className="admin-resource-dialog-checklist">
						<legend>Lista de comprobación</legend>
						{REVIEW_CHECKLIST_ITEMS.map((item) => (
							<label key={item} className="admin-resource-dialog-check">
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
								{REVIEW_CHECKLIST_LABELS[item]}
							</label>
						))}
					</fieldset>
				) : null}

				{reasonRequirement !== "none" ? (
					<div className="admin-resource-dialog-reason">
						<label htmlFor="admin-resource-action-reason">Motivo</label>
						<textarea
							id="admin-resource-action-reason"
							value={reason}
							required={reasonRequirement === "required"}
							aria-required={reasonRequirement === "required"}
							aria-invalid={reasonError ? true : undefined}
							aria-describedby={
								reasonError ? "admin-resource-action-reason-error" : undefined
							}
							maxLength={MAX_REVIEW_REASON_LENGTH}
							rows={4}
							onChange={(event) => {
								setReason(event.target.value);
								setReasonError(null);
							}}
						/>
						{reasonRequirement === "required" ? (
							<p className="admin-dialog-hint">
								Obligatorio para despublicar: queda en el historial editorial
								del recurso.
							</p>
						) : null}
						{reasonError ? (
							<p
								id="admin-resource-action-reason-error"
								className="admin-dialog-warning"
								role="alert"
							>
								{reasonError}
							</p>
						) : null}
					</div>
				) : null}

				<div className="admin-dialog-actions">
					<button
						type="button"
						className="admin-btn"
						onClick={onCancel}
						disabled={busy}
					>
						Cancelar
					</button>
					<button
						type="submit"
						className={`admin-btn ${action === "delete" ? "admin-btn--danger" : "admin-btn--primary"}`}
						disabled={
							busy ||
							eligible.length === 0 ||
							(requiresChecklist && !allChecked) ||
							reasonInvalid
						}
					>
						{busy ? copy.busy : copy.confirm}
					</button>
				</div>
			</form>
		</ModalFrame>
	);
}
