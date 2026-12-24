/**
 * Avisos de la página principal (#720), guardados en `platform_settings` para
 * que se puedan cambiar desde el panel de administración sin desplegar.
 *
 * El contenido es siempre texto plano: se limpia aquí y la interfaz lo pinta
 * como texto (React escapa), nunca como HTML.
 */

export const ANNOUNCEMENT_SETTINGS = {
	enabled: "announcement_enabled",
	title: "announcement_title",
	message: "announcement_message",
	variant: "announcement_variant",
} as const;

export const ANNOUNCEMENT_TITLE_MAX = 120;
export const ANNOUNCEMENT_MESSAGE_MAX = 500;

export const ANNOUNCEMENT_VARIANTS = [
	"info",
	"warning",
	"maintenance",
] as const;
export type AnnouncementVariant = (typeof ANNOUNCEMENT_VARIANTS)[number];

export interface Announcement {
	enabled: boolean;
	title: string;
	message: string;
	variant: AnnouncementVariant;
}

const DISABLED_ANNOUNCEMENT: Announcement = {
	enabled: false,
	title: "",
	message: "",
	variant: "info",
};

/** Quita los caracteres de control que no tienen sentido en el texto del
 * aviso, salvo tabulador y saltos de línea (el mensaje los conserva). */
function stripControlChars(value: string): string {
	let result = "";
	for (const char of value) {
		const code = char.codePointAt(0) ?? 0;
		const allowed = code === 9 || code === 10 || code === 13;
		const control = (code < 32 && !allowed) || code === 127;
		if (!control) result += char;
	}
	return result;
}

function isVariant(value: string): value is AnnouncementVariant {
	return (ANNOUNCEMENT_VARIANTS as readonly string[]).includes(value);
}

function cleanText(value: string): string {
	return stripControlChars(value).trim();
}

export function normalizeText(
	label: string,
	value: string,
	max: number,
): string {
	const cleaned = cleanText(value);
	if (cleaned.length > max) {
		throw new Error(`${label} no puede superar los ${max} caracteres`);
	}
	return cleaned;
}

/**
 * Lee el aviso de la tabla de configuración. Solo se devuelve activo si está
 * encendido y tiene título y mensaje; si no, se oculta también el contenido
 * guardado para no publicar borradores.
 */
export function parseAnnouncement(
	settings: Record<string, string>,
): Announcement {
	const title = cleanText(settings[ANNOUNCEMENT_SETTINGS.title] ?? "");
	const message = cleanText(settings[ANNOUNCEMENT_SETTINGS.message] ?? "");
	const rawVariant = (settings[ANNOUNCEMENT_SETTINGS.variant] ?? "")
		.trim()
		.toLowerCase();
	const variant = isVariant(rawVariant) ? rawVariant : "info";

	const enabled =
		(settings[ANNOUNCEMENT_SETTINGS.enabled] ?? "").trim().toLowerCase() ===
		"true";
	if (!enabled || !title || !message) {
		return { ...DISABLED_ANNOUNCEMENT };
	}

	return { enabled: true, title, message, variant };
}

/**
 * Valida y normaliza una clave de aviso antes de guardarla. Las claves que no
 * son de avisos se devuelven sin tocar: el endpoint de configuración también
 * guarda los umbrales de los badges.
 */
export function normalizeAnnouncementSetting(
	key: string,
	value: string,
): string {
	switch (key) {
		case ANNOUNCEMENT_SETTINGS.enabled: {
			const normalized = value.trim().toLowerCase();
			if (normalized !== "true" && normalized !== "false") {
				throw new Error("El estado del aviso debe ser «true» o «false»");
			}
			return normalized;
		}
		case ANNOUNCEMENT_SETTINGS.title:
			return normalizeText(
				"El título del aviso",
				value,
				ANNOUNCEMENT_TITLE_MAX,
			);
		case ANNOUNCEMENT_SETTINGS.message:
			return normalizeText(
				"El mensaje del aviso",
				value,
				ANNOUNCEMENT_MESSAGE_MAX,
			);
		case ANNOUNCEMENT_SETTINGS.variant: {
			const normalized = value.trim().toLowerCase();
			if (!normalized) return "info";
			if (!isVariant(normalized)) {
				throw new Error(
					`La variante del aviso debe ser una de: ${ANNOUNCEMENT_VARIANTS.join(", ")}`,
				);
			}
			return normalized;
		}
		default:
			return value;
	}
}

/**
 * Comprueba el estado resultante tras mezclar lo recibido con lo guardado: un
 * aviso activo necesita título y mensaje aunque el PUT solo envíe el estado.
 */
export function assertAnnouncementConsistency(
	settings: Record<string, string>,
): void {
	if (settings[ANNOUNCEMENT_SETTINGS.enabled] !== "true") return;
	const title = cleanText(settings[ANNOUNCEMENT_SETTINGS.title] ?? "");
	const message = cleanText(settings[ANNOUNCEMENT_SETTINGS.message] ?? "");
	if (!title || !message) {
		throw new Error(
			"Un aviso activo necesita título y mensaje; desactívalo o complétalo",
		);
	}
}
