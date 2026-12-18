import { useEffect, useState } from "react";
import {
	ANNOUNCEMENT_MESSAGE_MAX,
	ANNOUNCEMENT_TITLE_MAX,
	announcementAfterSave,
	announcementChanges,
	announcementFromSettings,
	DEFAULT_ANNOUNCEMENT,
} from "../../lib/announcement.ts";
import type {
	AnnouncementConfig,
	AnnouncementVariant,
} from "../../lib/api-client.ts";
import { getApiClient } from "../../lib/get-api-client.ts";
import { AnnouncementBanner } from "../home/AnnouncementBanner.tsx";

const VARIANTS: { value: AnnouncementVariant; label: string }[] = [
	{ value: "info", label: "Informativo" },
	{ value: "warning", label: "Advertencia" },
	{ value: "maintenance", label: "Mantenimiento" },
];

/**
 * Gestión del aviso de portada (#720). Guarda en `platform_settings` con el
 * mismo endpoint que los umbrales de los badges, así que no necesita despliegue.
 */
export function AdminAnnouncementsSection() {
	const [announcement, setAnnouncement] =
		useState<AnnouncementConfig>(DEFAULT_ANNOUNCEMENT);
	// Aviso tal y como estaba guardado la última vez que se leyó. Solo se envía
	// lo que difiere de él, para no reenviar valores viejos de campos que otra
	// sesión haya cambiado entretanto (#757).
	const [loaded, setLoaded] =
		useState<AnnouncementConfig>(DEFAULT_ANNOUNCEMENT);
	const [saving, setSaving] = useState(false);
	const [status, setStatus] = useState("");
	// Mientras no se haya leído la configuración no se puede guardar: si la
	// carga falla, el formulario tiene los valores por defecto y guardarlos
	// sobrescribiría el aviso vigente (#724).
	const [loadState, setLoadState] = useState<"loading" | "ready" | "error">(
		"loading",
	);
	const [reloadToken, setReloadToken] = useState(0);

	// biome-ignore lint/correctness/useExhaustiveDependencies: reloadToken fuerza a reintentar la carga.
	useEffect(() => {
		let cancelled = false;
		setLoadState("loading");
		void (async () => {
			try {
				const api = await getApiClient();
				const settings = await api.getSettings();
				if (cancelled) return;
				const current = announcementFromSettings(settings);
				setLoaded(current);
				setAnnouncement(current);
				setLoadState("ready");
			} catch {
				if (!cancelled) setLoadState("error");
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [reloadToken]);

	function patch(changes: Partial<AnnouncementConfig>) {
		setAnnouncement((current) => ({ ...current, ...changes }));
	}

	async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (loadState !== "ready") return;
		const changes = announcementChanges(loaded, announcement);
		if (Object.keys(changes).length === 0) {
			setStatus("No hay cambios que guardar");
			return;
		}
		const submitted = announcement;
		setSaving(true);
		setStatus("");
		try {
			const api = await getApiClient();
			const saved = announcementFromSettings(await api.updateSettings(changes));
			// Si falla, `loaded` no cambia y el reintento vuelve a mandar lo
			// pendiente.
			setLoaded(saved);
			setAnnouncement((current) =>
				announcementAfterSave(saved, submitted, current),
			);
			setStatus("Avisos guardados");
		} catch {
			setStatus("No se pudieron guardar los avisos");
		} finally {
			setSaving(false);
		}
	}

	return (
		<form className="admin-announcements" onSubmit={handleSubmit}>
			<div className="admin-section-header">
				<h1>Avisos de la página principal</h1>
				<p>
					Configura el aviso que se muestra en la portada. Los cambios se
					aplican sin desplegar.
				</p>
			</div>

			<div className="admin-announcement-toggle">
				<input
					id="announcement-enabled"
					type="checkbox"
					checked={announcement.enabled}
					onChange={(event) => patch({ enabled: event.target.checked })}
				/>
				<label htmlFor="announcement-enabled">
					Mostrar el aviso en la página principal
				</label>
			</div>

			<div className="admin-announcement-fields">
				<div className="admin-announcement-field">
					<label htmlFor="announcement-title">Título</label>
					<input
						id="announcement-title"
						type="text"
						className="admin-dev-tools-select"
						value={announcement.title}
						maxLength={ANNOUNCEMENT_TITLE_MAX}
						required={announcement.enabled}
						onChange={(event) => patch({ title: event.target.value })}
					/>
				</div>

				<div className="admin-announcement-field">
					<label htmlFor="announcement-message">Mensaje</label>
					<textarea
						id="announcement-message"
						className="admin-dev-tools-select"
						rows={4}
						value={announcement.message}
						maxLength={ANNOUNCEMENT_MESSAGE_MAX}
						required={announcement.enabled}
						onChange={(event) => patch({ message: event.target.value })}
					/>
				</div>

				<fieldset className="admin-announcement-variants">
					<legend>Tipo de aviso</legend>
					{VARIANTS.map((variant) => (
						<label key={variant.value}>
							<input
								type="radio"
								name="announcement-variant"
								value={variant.value}
								checked={announcement.variant === variant.value}
								onChange={() => patch({ variant: variant.value })}
							/>
							{variant.label}
						</label>
					))}
				</fieldset>
			</div>

			<h2 className="admin-announcement-preview-title">Vista previa</h2>
			<div className="admin-announcement-preview">
				<AnnouncementBanner announcement={announcement} />
			</div>

			<div className="admin-announcement-actions">
				{loadState === "error" && (
					<p role="alert" className="admin-announcement-status">
						No se pudo cargar la configuración de avisos.{" "}
						<button
							type="button"
							className="admin-dev-btn"
							onClick={() => setReloadToken((token) => token + 1)}
						>
							Reintentar
						</button>
					</p>
				)}
				<button
					type="submit"
					className="admin-dev-btn admin-dev-btn--primary"
					disabled={saving || loadState !== "ready"}
				>
					<span className="material-symbols-outlined">save</span>
					{saving ? "Guardando..." : "Guardar avisos"}
				</button>
				<p
					role="status"
					aria-live="polite"
					className="admin-announcement-status"
				>
					{status}
				</p>
			</div>
		</form>
	);
}
