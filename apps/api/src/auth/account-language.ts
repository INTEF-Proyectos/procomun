/**
 * Idioma preferido de la cuenta (#570).
 *
 * Es el idioma de los correos transaccionales, no el de la interfaz: la
 * interfaz se elige en la URL y no toca la cuenta salvo que se cambie con la
 * sesión iniciada. Se guarda en `user.language` y solo admite los cinco
 * idiomas de la plataforma; cualquier otra cosa se guarda como español, que es
 * el idioma base y el respaldo de las traducciones.
 */
export const ACCOUNT_LANGUAGES = ["es", "en", "ca", "gl", "eu"] as const;

export type AccountLanguage = (typeof ACCOUNT_LANGUAGES)[number];

export const DEFAULT_ACCOUNT_LANGUAGE: AccountLanguage = "es";

/** Cookie temporal con el idioma de la interfaz al iniciar el acceso OIDC. */
export const OIDC_LANGUAGE_COOKIE = "procomun_oidc_language";

/** Normaliza una etiqueta BCP 47 («en-GB», «gl_ES») a uno de los cinco idiomas. */
export function normalizeLanguage(value: unknown): AccountLanguage {
	if (typeof value !== "string") return DEFAULT_ACCOUNT_LANGUAGE;
	const tag = value.trim().toLowerCase().replaceAll("_", "-").split("-")[0];
	return (ACCOUNT_LANGUAGES as readonly string[]).includes(tag ?? "")
		? (tag as AccountLanguage)
		: DEFAULT_ACCOUNT_LANGUAGE;
}

/**
 * Idioma con el que nace una cuenta.
 *
 * El alta con contraseña envía el idioma de la interfaz en el cuerpo. El acceso
 * institucional (OIDC) no pasa por ese formulario: el idioma viaja en una
 * cookie temporal puesta al pulsar el botón y, si no está, la cuenta nace en
 * español. En los dos casos se ignora lo que pueda venir en el perfil del
 * proveedor: no es una preferencia de la persona.
 */
export function initialUserLanguage(params: {
	/** Ruta del endpoint de Better Auth que crea la cuenta. */
	path: string | undefined;
	/** Idioma recibido en los datos del alta (`user.language`). */
	requested: unknown;
	/** Valor de OIDC_LANGUAGE_COOKIE en la petición del callback. */
	oidcHint: string | null | undefined;
}): AccountLanguage {
	const isOidcCallback = params.path?.startsWith("/callback/") ?? false;
	return normalizeLanguage(isOidcCallback ? params.oidcHint : params.requested);
}
