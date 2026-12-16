import {
	ACCOUNT_LANGUAGES,
	type AccountLanguage,
	normalizeLanguage,
} from "../auth/account-language.ts";
import type { EmailMessage } from "./transport.ts";

/**
 * Idioma de los correos transaccionales (#570).
 *
 * Cada correo se construye con una plantilla `LocalizedEmailTemplate` y
 * `buildLocalizedEmail`: el asunto y el cuerpo se piden a Paraglide con el
 * idioma de la cuenta (`{ locale }`), sin depender del idioma del navegador que
 * hace la petición. Si una traducción falta, Paraglide cae al español, que es
 * el idioma base del proyecto (`apps/api/project.inlang`).
 *
 * Para un correo nuevo (por ejemplo, los avisos de mantenimiento de #664):
 * añadir sus claves a `apps/api/messages/{es,en,ca,gl,eu}.json`, definir la
 * plantilla y llamar a `buildLocalizedEmail` con el `language` de la cuenta.
 */
export const EMAIL_LOCALES = ACCOUNT_LANGUAGES;

export type EmailLocale = AccountLanguage;

export const DEFAULT_EMAIL_LOCALE: EmailLocale = "es";

/** Etiqueta BCP 47 de cada idioma, para fechas y números con `Intl`. */
export const EMAIL_LOCALE_TAGS: Record<EmailLocale, string> = {
	es: "es-ES",
	en: "en-GB",
	ca: "ca-ES",
	gl: "gl-ES",
	eu: "eu-ES",
};

/**
 * Idioma del correo a partir del guardado en la cuenta. Acepta etiquetas
 * completas («en-GB») y cae al español con lo que no se entiende.
 */
export function resolveEmailLocale(
	language: string | null | undefined,
): EmailLocale {
	return normalizeLanguage(language);
}

export type LocalizedEmailTemplate<Data> = {
	subject: (data: Data, locale: EmailLocale) => string;
	text: (data: Data, locale: EmailLocale) => string;
};

/** Asunto y cuerpo de un correo en el idioma de la cuenta. */
export function buildLocalizedEmail<Data>(
	template: LocalizedEmailTemplate<Data>,
	params: {
		to: string;
		language?: string | null;
		data: Data;
	},
): EmailMessage {
	const locale = resolveEmailLocale(params.language);
	return {
		to: params.to,
		subject: template.subject(params.data, locale),
		text: template.text(params.data, locale),
	};
}
