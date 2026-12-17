/**
 * Claves de `platform_settings` para los umbrales de los badges (#749, #750).
 *
 * La sección de badges comparte el endpoint de ajustes con el aviso de portada
 * (#720), así que solo puede leer y escribir estas cuatro claves: mandar el
 * resto del objeto reenviaría valores viejos de otros ajustes y revertiría
 * cambios hechos desde otra pestaña.
 */
export const BADGE_SETTING_KEYS = [
	"badge_novedad_days",
	"badge_destacado_min_ratings",
	"badge_destacado_min_avg",
	"badge_destacado_min_favorites",
] as const;

export type BadgeSettingKey = (typeof BADGE_SETTING_KEYS)[number];

export type BadgeSettings = Record<BadgeSettingKey, string>;

export const DEFAULT_BADGE_SETTINGS: BadgeSettings = {
	badge_novedad_days: "30",
	badge_destacado_min_ratings: "3",
	badge_destacado_min_avg: "4.0",
	badge_destacado_min_favorites: "3",
};

/** Se queda solo con los umbrales de badges del conjunto de ajustes. */
export function badgeSettingsFromSettings(
	settings: Record<string, string>,
): BadgeSettings {
	const badgeSettings = { ...DEFAULT_BADGE_SETTINGS };
	for (const key of BADGE_SETTING_KEYS) {
		const value = settings[key];
		if (value !== undefined) badgeSettings[key] = value;
	}
	return badgeSettings;
}

/** Convierte el formulario en el PUT: solo las cuatro claves de badges. */
export function badgeSettingsToSettings(
	settings: BadgeSettings,
): Record<string, string> {
	const payload: Record<string, string> = {};
	for (const key of BADGE_SETTING_KEYS) {
		payload[key] = settings[key];
	}
	return payload;
}
