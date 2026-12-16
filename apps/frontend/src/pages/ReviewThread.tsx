import { type FormEvent, useEffect, useState } from "react";
import type {
	EditorialReview,
	EditorialTimelineEntry,
} from "../lib/api-client.ts";
import { getApiClient } from "../lib/get-api-client.ts";

const STATUS_LABELS: Record<string, string> = {
	draft: "Borrador",
	review: "En revisión",
	changes_requested: "Correcciones solicitadas",
	rejected: "Rechazado",
	published: "Publicado",
	archived: "Archivado",
};

const ROLE_LABELS: Record<string, string> = {
	author: "Autor",
	editor: "Editor",
	curator: "Curador",
	admin: "Administración",
};

const ACTION_LABELS: Record<string, string> = {
	submit: "Enviado a revisión",
	resubmit: "Reenviado a revisión",
	withdraw: "Retirado de revisión",
	request_changes: "Correcciones solicitadas",
	reject: "Rechazado definitivamente",
	approve: "Aprobado y publicado",
	publish_direct: "Publicado directamente",
	archive: "Archivado",
	restore: "Restaurado a borrador",
};

export const REVIEW_ASPECT_LABELS: Record<string, string> = {
	content: "Contenido",
	accessibility: "Accesibilidad",
	license: "Licencia",
	metadata: "Metadatos",
	sources: "Fuentes",
	other: "Otro",
};

/** Texto legible de una entrada del historial editorial (#496). */
export function eventLabel(entry: EditorialTimelineEntry): string {
	const action =
		(entry.action && ACTION_LABELS[entry.action]) ??
		entry.action ??
		"Cambio de estado";
	const from = entry.fromStatus
		? (STATUS_LABELS[entry.fromStatus] ?? entry.fromStatus)
		: "";
	const to = entry.toStatus
		? (STATUS_LABELS[entry.toStatus] ?? entry.toStatus)
		: "";
	if (!from || !to || from === to) return action;
	return `${action}: ${from} → ${to}`;
}

/** Nombre del aspecto de un comentario de revisión. */
export function aspectLabel(aspect: string | null | undefined): string {
	if (!aspect) return "";
	return REVIEW_ASPECT_LABELS[aspect] ?? aspect;
}

function formatDate(value: string): string {
	const date = new Date(value);
	return Number.isNaN(date.getTime())
		? value
		: date.toLocaleString("es-ES", { dateStyle: "short", timeStyle: "short" });
}

/**
 * Hilo privado de revisión (#496): historial de decisiones y comentarios entre
 * el autor y el equipo editorial. Solo lo pinta si la API lo autoriza; nunca es
 * público.
 */
export function ReviewThread({ resourceId }: { resourceId: string }) {
	const [review, setReview] = useState<EditorialReview | null>(null);
	const [error, setError] = useState("");
	const [notice, setNotice] = useState("");
	const [body, setBody] = useState("");
	const [aspect, setAspect] = useState("");
	const [busy, setBusy] = useState(false);

	async function load() {
		try {
			const api = await getApiClient();
			setReview(await api.getEditorialReview(resourceId));
		} catch {
			setError("No se pudo cargar el hilo de revisión.");
		}
	}

	// biome-ignore lint/correctness/useExhaustiveDependencies: solo al cambiar de recurso.
	useEffect(() => {
		void load();
	}, [resourceId]);

	async function submit(event: FormEvent) {
		event.preventDefault();
		// El hilo nunca debe arrastrar al formulario que lo contiene (#729).
		event.stopPropagation();
		if (!body.trim()) return;
		setBusy(true);
		setError("");
		setNotice("");
		try {
			const api = await getApiClient();
			await api.addReviewComment(resourceId, {
				body,
				...(aspect ? { aspect } : {}),
			});
			setBody("");
			setAspect("");
			setNotice("Comentario enviado.");
			await load();
		} catch {
			setError("No se pudo enviar el comentario.");
		} finally {
			setBusy(false);
		}
	}

	return (
		<section className="review-thread" aria-labelledby="review-thread-title">
			<h3 id="review-thread-title">Revisión editorial</h3>
			{error ? (
				<p className="edit-field-error" role="alert">
					{error}
				</p>
			) : null}
			{notice ? <p role="status">{notice}</p> : null}

			{review ? (
				<>
					<p className="review-thread-status">
						Estado:{" "}
						<strong>{STATUS_LABELS[review.status] ?? review.status}</strong>
						{review.validated ? " · Validado" : ""}
					</p>

					{review.timeline.length === 0 ? (
						<p>Sin decisiones ni comentarios todavía.</p>
					) : (
						<ol className="review-timeline">
							{review.timeline.map((entry) => (
								<li key={entry.id}>
									<p className="review-timeline-meta">
										<strong>
											{ROLE_LABELS[entry.actorRole ?? ""] ??
												entry.actorRole ??
												"Sistema"}
										</strong>{" "}
										·{" "}
										<time dateTime={entry.createdAt}>
											{formatDate(entry.createdAt)}
										</time>
									</p>
									{entry.type === "event" ? (
										<p>
											{eventLabel(entry)}
											{entry.reason ? (
												<span className="review-reason"> «{entry.reason}»</span>
											) : null}
										</p>
									) : (
										<p>
											{entry.aspect ? (
												<span className="review-aspect">
													{aspectLabel(entry.aspect)}:{" "}
												</span>
											) : null}
											{entry.body}
										</p>
									)}
								</li>
							))}
						</ol>
					)}

					<form className="review-comment-form" onSubmit={submit}>
						<div className="edit-field">
							<label htmlFor="review-comment-body">
								Comentario para el equipo editorial
							</label>
							<textarea
								id="review-comment-body"
								value={body}
								required
								aria-required="true"
								rows={3}
								onChange={(event) => setBody(event.target.value)}
							/>
						</div>
						<div className="edit-field">
							<label htmlFor="review-comment-aspect">Aspecto (opcional)</label>
							<select
								id="review-comment-aspect"
								value={aspect}
								onChange={(event) => setAspect(event.target.value)}
							>
								<option value="">General</option>
								{Object.entries(REVIEW_ASPECT_LABELS).map(([value, label]) => (
									<option key={value} value={value}>
										{label}
									</option>
								))}
							</select>
						</div>
						<button
							type="submit"
							className="edit-wf-btn edit-wf-btn-outline"
							disabled={busy || !body.trim()}
						>
							Enviar comentario
						</button>
					</form>
				</>
			) : (
				<p>Cargando el hilo de revisión…</p>
			)}
		</section>
	);
}
