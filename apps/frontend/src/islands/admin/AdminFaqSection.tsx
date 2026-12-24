import {
	type FormEvent,
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import type { AdminFaqEntry } from "../../lib/api-client.ts";
import {
	FAQ_ANSWER_MAX,
	FAQ_QUESTION_MAX,
	type FaqMove,
	moveFaqEntry,
} from "../../lib/faq.ts";
import { getApiClient } from "../../lib/get-api-client.ts";
import { ConfirmDialog } from "../shared/ConfirmDialog.tsx";
import { ModalFrame } from "../shared/ModalFrame.tsx";
import { keywordErrorMessage as errorMessage } from "./keyword-admin.ts";

const NEW_BUTTON_ID = "faq-new";

interface FaqEntryListProps {
	entries: AdminFaqEntry[];
	onMove: (entry: AdminFaqEntry, move: FaqMove) => void;
	onToggle: (entry: AdminFaqEntry) => void;
	onEdit: (entry: AdminFaqEntry) => void;
	onDelete: (entry: AdminFaqEntry) => void;
}

export function FaqEntryList({
	entries,
	onMove,
	onToggle,
	onEdit,
	onDelete,
}: FaqEntryListProps) {
	if (entries.length === 0) {
		return (
			<p className="admin-faq-empty">
				Todavía no hay preguntas frecuentes. La Ayuda mostrará un aviso hasta
				que publiques alguna.
			</p>
		);
	}

	return (
		<ol className="admin-faq-list">
			{entries.map((entry, index) => (
				<li key={entry.id} className="admin-faq-item">
					<div className="admin-faq-text">
						<h2>{entry.question}</h2>
						<p>{entry.answer}</p>
						<span
							className={`admin-active-badge admin-active-badge--${
								entry.published ? "active" : "inactive"
							}`}
						>
							{entry.published ? "Publicada" : "Oculta"}
						</span>
					</div>
					<div className="admin-faq-actions">
						<button
							type="button"
							id={`faq-up-${entry.id}`}
							className="admin-action-btn admin-action-btn--edit"
							disabled={index === 0}
							onClick={() => onMove(entry, "up")}
							aria-label={`Subir «${entry.question}»`}
						>
							<span className="material-symbols-outlined" aria-hidden="true">
								arrow_upward
							</span>
						</button>
						<button
							type="button"
							id={`faq-down-${entry.id}`}
							className="admin-action-btn admin-action-btn--edit"
							disabled={index === entries.length - 1}
							onClick={() => onMove(entry, "down")}
							aria-label={`Bajar «${entry.question}»`}
						>
							<span className="material-symbols-outlined" aria-hidden="true">
								arrow_downward
							</span>
						</button>
						<button
							type="button"
							className="admin-toggle-btn"
							onClick={() => onToggle(entry)}
							aria-label={`${entry.published ? "Ocultar" : "Publicar"} «${entry.question}»`}
						>
							{entry.published ? "Ocultar" : "Publicar"}
						</button>
						<button
							type="button"
							className="admin-action-btn admin-action-btn--edit"
							onClick={() => onEdit(entry)}
							aria-label={`Editar «${entry.question}»`}
						>
							<span className="material-symbols-outlined" aria-hidden="true">
								edit
							</span>
						</button>
						<button
							type="button"
							className="admin-action-btn admin-action-btn--delete"
							onClick={() => onDelete(entry)}
							aria-label={`Eliminar «${entry.question}»`}
						>
							<span className="material-symbols-outlined" aria-hidden="true">
								delete
							</span>
						</button>
					</div>
				</li>
			))}
		</ol>
	);
}

/** Frequently asked questions of the help page (#807). */
export function AdminFaqSection() {
	// null: not loaded yet, or the load failed (then `loadError` is set).
	const [entries, setEntries] = useState<AdminFaqEntry[] | null>(null);
	const [loadError, setLoadError] = useState("");
	const [status, setStatus] = useState("");
	const [actionError, setActionError] = useState("");
	const [busy, setBusy] = useState(false);

	// null: closed; "new": creating; an entry: editing it.
	const [editing, setEditing] = useState<AdminFaqEntry | "new" | null>(null);
	const [question, setQuestion] = useState("");
	const [answer, setAnswer] = useState("");
	const [published, setPublished] = useState(true);
	const [formError, setFormError] = useState("");
	const [deleting, setDeleting] = useState<AdminFaqEntry | null>(null);

	// Buttons to focus after the next change of the list: the first one that is
	// enabled. Moving a row takes the focus away from its button, and deleting
	// one removes the button that opened the dialog.
	const focusNext = useRef<string[]>([]);

	useLayoutEffect(() => {
		if (!entries) return;
		for (const id of focusNext.current) {
			const button = document.getElementById(id);
			if (button instanceof HTMLButtonElement && !button.disabled) {
				button.focus();
				break;
			}
		}
		focusNext.current = [];
	}, [entries]);

	const load = useCallback(async () => {
		setLoadError("");
		try {
			const api = await getApiClient();
			setEntries(await api.listAdminFaq());
		} catch (err) {
			setEntries(null);
			setLoadError(
				errorMessage(err, "No se pudieron cargar las preguntas frecuentes."),
			);
		}
	}, []);

	useEffect(() => {
		void load();
	}, [load]);

	/** Runs one change at a time and announces how it went. */
	async function run(
		change: () => Promise<string>,
		onError: (err: unknown) => void,
	) {
		if (busy) return;
		setBusy(true);
		setStatus("");
		setActionError("");
		try {
			setStatus(await change());
		} catch (err) {
			onError(err);
		} finally {
			setBusy(false);
		}
	}

	function replaceEntry(saved: AdminFaqEntry) {
		setEntries(
			(current) =>
				current?.map((entry) => (entry.id === saved.id ? saved : entry)) ??
				null,
		);
	}

	function handleMove(entry: AdminFaqEntry, move: FaqMove) {
		const ids = moveFaqEntry(entries ?? [], entry.id, move);
		if (!ids) return;
		void run(
			async () => {
				const api = await getApiClient();
				const sorted = await api.reorderFaq(ids);
				const other = move === "up" ? "down" : "up";
				focusNext.current = [
					`faq-${move}-${entry.id}`,
					`faq-${other}-${entry.id}`,
				];
				setEntries(sorted);
				return `«${entry.question}» está ahora en el puesto ${ids.indexOf(entry.id) + 1} de ${ids.length}.`;
			},
			(err) => {
				setActionError(errorMessage(err, "No se pudo cambiar el orden."));
				// Another session may have changed the list: show what there is now.
				void load();
			},
		);
	}

	function handleToggle(entry: AdminFaqEntry) {
		void run(
			async () => {
				const api = await getApiClient();
				const saved = await api.updateFaqEntry(entry.id, {
					published: !entry.published,
				});
				replaceEntry(saved);
				return saved.published
					? `«${saved.question}» ya se ve en la Ayuda.`
					: `«${saved.question}» ya no se ve en la Ayuda.`;
			},
			(err) =>
				setActionError(
					errorMessage(err, "No se pudo cambiar el estado de la pregunta."),
				),
		);
	}

	function openForm(target: AdminFaqEntry | "new") {
		setEditing(target);
		setQuestion(target === "new" ? "" : target.question);
		setAnswer(target === "new" ? "" : target.answer);
		setPublished(true);
		setFormError("");
	}

	function handleSubmit(event: FormEvent) {
		event.preventDefault();
		if (!editing) return;
		setFormError("");
		void run(
			async () => {
				const api = await getApiClient();
				if (editing === "new") {
					const created = await api.createFaqEntry({
						question,
						answer,
						published,
					});
					setEntries((current) => [...(current ?? []), created]);
					setEditing(null);
					return `«${created.question}» creada.`;
				}
				// Only what was changed here, so as not to undo what another session
				// may have saved in the other field.
				const saved = await api.updateFaqEntry(editing.id, {
					...(question !== editing.question && { question }),
					...(answer !== editing.answer && { answer }),
				});
				replaceEntry(saved);
				setEditing(null);
				return `«${saved.question}» guardada.`;
			},
			(err) =>
				setFormError(errorMessage(err, "No se pudo guardar la pregunta.")),
		);
	}

	function handleDelete() {
		if (!deleting) return;
		void run(
			async () => {
				const api = await getApiClient();
				await api.deleteFaqEntry(deleting.id);
				focusNext.current = [NEW_BUTTON_ID];
				setEntries(
					(current) =>
						current?.filter((entry) => entry.id !== deleting.id) ?? null,
				);
				setDeleting(null);
				return `«${deleting.question}» eliminada.`;
			},
			(err) => {
				setDeleting(null);
				setActionError(errorMessage(err, "No se pudo eliminar la pregunta."));
			},
		);
	}

	return (
		<div className="admin-faq">
			<div className="admin-section-header">
				<h1>Preguntas frecuentes</h1>
				<p>
					Las preguntas publicadas se muestran en la página de Ayuda, en este
					orden.
				</p>
			</div>

			<button
				type="button"
				id={NEW_BUTTON_ID}
				className="admin-form-btn admin-form-btn--primary"
				disabled={!entries}
				onClick={() => openForm("new")}
			>
				<span className="material-symbols-outlined" aria-hidden="true">
					add
				</span>
				Nueva pregunta
			</button>

			<p className="admin-faq-status" role="status">
				{!entries && !loadError ? "Cargando las preguntas..." : status}
			</p>
			{actionError ? (
				<p className="admin-form-error" role="alert">
					{actionError}
				</p>
			) : null}
			{loadError ? (
				<div className="admin-form-error" role="alert">
					<p>{loadError}</p>
					<button
						type="button"
						className="admin-form-btn"
						onClick={() => void load()}
					>
						Reintentar
					</button>
				</div>
			) : null}

			{entries ? (
				<FaqEntryList
					entries={entries}
					onMove={handleMove}
					onToggle={handleToggle}
					onEdit={openForm}
					onDelete={setDeleting}
				/>
			) : null}

			{editing ? (
				<ModalFrame
					open
					className="admin-edit-dialog"
					titleId="faq-form-title"
					onClose={() => setEditing(null)}
				>
					<form className="admin-faq-form" onSubmit={handleSubmit}>
						<h2 id="faq-form-title">
							{editing === "new" ? "Nueva pregunta" : "Editar pregunta"}
						</h2>
						<div className="admin-form-field">
							<label htmlFor="faq-question">Pregunta</label>
							<input
								id="faq-question"
								value={question}
								maxLength={FAQ_QUESTION_MAX}
								aria-describedby="faq-question-hint"
								onChange={(e) => setQuestion(e.target.value)}
								required
							/>
							<p id="faq-question-hint" className="admin-dialog-hint">
								Hasta {FAQ_QUESTION_MAX} caracteres.
							</p>
						</div>
						<div className="admin-form-field">
							<label htmlFor="faq-answer">Respuesta</label>
							<textarea
								id="faq-answer"
								rows={6}
								value={answer}
								maxLength={FAQ_ANSWER_MAX}
								aria-describedby="faq-answer-hint"
								onChange={(e) => setAnswer(e.target.value)}
								required
							/>
							<p id="faq-answer-hint" className="admin-dialog-hint">
								Texto sin formato, hasta {FAQ_ANSWER_MAX} caracteres. Los saltos
								de línea se conservan.
							</p>
						</div>
						{editing === "new" ? (
							<label className="admin-form-check">
								<input
									type="checkbox"
									checked={published}
									onChange={(e) => setPublished(e.target.checked)}
								/>
								Publicar en la Ayuda al guardar
							</label>
						) : null}
						{formError ? (
							<p className="admin-form-error" role="alert">
								{formError}
							</p>
						) : null}
						<div className="admin-dialog-actions">
							<button
								type="button"
								className="admin-form-btn"
								onClick={() => setEditing(null)}
							>
								Cancelar
							</button>
							<button
								type="submit"
								className="admin-form-btn admin-form-btn--primary"
								disabled={busy}
							>
								{busy ? "Guardando..." : "Guardar"}
							</button>
						</div>
					</form>
				</ModalFrame>
			) : null}

			<ConfirmDialog
				open={deleting !== null}
				title="Eliminar pregunta frecuente"
				message={`¿Seguro que deseas eliminar «${deleting?.question}»? Dejará de verse en la Ayuda y no se podrá recuperar. Si solo quieres quitarla un tiempo, puedes ocultarla.`}
				confirmLabel="Eliminar"
				busy={busy}
				onCancel={() => setDeleting(null)}
				onConfirm={handleDelete}
			/>
		</div>
	);
}
