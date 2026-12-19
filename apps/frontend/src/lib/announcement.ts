import type { AnnouncementConfig, AnnouncementVariant } from "./api-client.ts";

/** Claves de `platform_settings` para el aviso de portada (#720). */
export const ANNOUNCEMENT_SETTING_KEYS = {
	enabled: "announcement_enabled",
	title: "announcement_title",
	message: "announcement_message",
	variant: "announcement_variant",
} as const;

export const ANNOUNCEMENT_TITLE_MAX = 120;
export const ANNOUNCEMENT_MESSAGE_MAX = 500;

export const DEFAULT_ANNOUNCEMENT: AnnouncementConfig = {
	enabled: false,
	title: "",
	message: "",
	variant: "info",
};

const VARIANTS: AnnouncementVariant[] = ["info", "warning", "maintenance"];

function toVariant(value: string | undefined): AnnouncementVariant {
	return VARIANTS.find((variant) => variant === value) ?? "info";
}

/** Convierte la configuración de la plataforma en el aviso que pinta la portada. */
export function announcementFromSettings(
	settings: Record<string, string>,
): AnnouncementConfig {
	return {
		enabled: settings[ANNOUNCEMENT_SETTING_KEYS.enabled] === "true",
		title: (settings[ANNOUNCEMENT_SETTING_KEYS.title] ?? "").trim(),
		message: (settings[ANNOUNCEMENT_SETTING_KEYS.message] ?? "").trim(),
		variant: toVariant(settings[ANNOUNCEMENT_SETTING_KEYS.variant]),
	};
}

/** Convierte el aviso del formulario en las claves que guarda la API. */
export function announcementToSettings(
	announcement: AnnouncementConfig,
): Record<string, string> {
	return {
		[ANNOUNCEMENT_SETTING_KEYS.enabled]: announcement.enabled
			? "true"
			: "false",
		[ANNOUNCEMENT_SETTING_KEYS.title]: announcement.title.trim(),
		[ANNOUNCEMENT_SETTING_KEYS.message]: announcement.message.trim(),
		[ANNOUNCEMENT_SETTING_KEYS.variant]: toVariant(announcement.variant),
	};
}

/**
 * Claves que el administrador ha cambiado respecto al aviso que cargó (#757).
 *
 * El PUT de ajustes aplica tal cual lo que recibe, así que reenviar un campo
 * sin tocar con el valor que tenía al abrir el formulario revertiría lo que
 * otra sesión haya guardado después (por ejemplo, reactivaría un aviso que
 * otro administrador acaba de desactivar).
 */
export function announcementChanges(
	loaded: AnnouncementConfig,
	edited: AnnouncementConfig,
): Record<string, string> {
	const before = announcementToSettings(loaded);
	const after = announcementToSettings(edited);
	const changes: Record<string, string> = {};
	for (const [key, value] of Object.entries(after)) {
		if (before[key] !== value) changes[key] = value;
	}
	return changes;
}

/**
 * Formulario tras un guardado correcto (#757): muestra el aviso que devuelve
 * la API, que puede incluir cambios de otra sesión, pero conserva lo que el
 * administrador haya tecleado mientras se guardaba.
 */
export function announcementAfterSave(
	saved: AnnouncementConfig,
	submitted: AnnouncementConfig,
	current: AnnouncementConfig,
): AnnouncementConfig {
	return {
		enabled:
			current.enabled === submitted.enabled ? saved.enabled : current.enabled,
		title: current.title === submitted.title ? saved.title : current.title,
		message:
			current.message === submitted.message ? saved.message : current.message,
		variant:
			current.variant === submitted.variant ? saved.variant : current.variant,
	};
}
