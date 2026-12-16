import type { AnnouncementConfig } from "../../lib/api-client.ts";
import * as m from "../../paraglide/messages.js";
import "./AnnouncementBanner.css";

const VARIANT_ICONS: Record<AnnouncementConfig["variant"], string> = {
	info: "info",
	warning: "warning",
	maintenance: "build",
};

const VARIANT_LABELS: Record<AnnouncementConfig["variant"], () => string> = {
	info: m.home_announcement_info,
	warning: m.home_announcement_warning,
	maintenance: m.home_announcement_maintenance,
};

function isVariant(value: string): value is AnnouncementConfig["variant"] {
	return value === "info" || value === "warning" || value === "maintenance";
}

/**
 * Aviso configurable de la portada (#720). Todo el contenido se pinta como
 * texto de React, así que nunca se interpreta HTML venido de la configuración.
 */
export function AnnouncementBanner({
	announcement,
}: {
	announcement: AnnouncementConfig;
}) {
	const title = announcement.title.trim();
	const message = announcement.message.trim();
	if (!announcement.enabled || !title || !message) return null;

	const variant = isVariant(announcement.variant)
		? announcement.variant
		: "info";
	const titleId = "home-announcement-title";

	return (
		<section
			className={`home-announcement home-announcement--${variant}`}
			aria-labelledby={titleId}
		>
			<span
				className="material-symbols-outlined home-announcement-icon"
				aria-hidden="true"
			>
				{VARIANT_ICONS[variant]}
			</span>
			<div className="home-announcement-body">
				<h2 className="home-announcement-title" id={titleId}>
					{title}
				</h2>
				<p className="home-announcement-message">{message}</p>
			</div>
			<span className="home-announcement-kind">
				{VARIANT_LABELS[variant]()}
			</span>
		</section>
	);
}
