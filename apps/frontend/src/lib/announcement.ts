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
