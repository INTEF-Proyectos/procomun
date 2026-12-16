import { getFrontendUrl } from "../auth/urls.ts";
import * as m from "../paraglide/messages.js";
import {
	buildLocalizedEmail,
	EMAIL_LOCALE_TAGS,
	type LocalizedEmailTemplate,
	resolveEmailLocale,
} from "./i18n.ts";
import {
	type EmailMessage,
	type EmailPort,
	getEmailTransport,
	hasEmailTransport,
	sendWithoutWaiting,
} from "./transport.ts";

type RuntimeEnv = Record<string, string | undefined>;

/**
 * Enlace de una invitación a una comunidad (#493, F3). Como en la
 * recuperación de contraseña (#551), el token va en el fragmento: el navegador
 * no lo manda en la petición, así que no llega a ningún proxy ni log. La
 * pantalla lo lee y lo envía a la API en el cuerpo de un POST.
 */
export function communityInvitationLink(
	token: string,
	env: RuntimeEnv = process.env,
	language?: string | null,
): string {
	const url = new URL(getFrontendUrl(env));
	const locale = resolveEmailLocale(language);
	// Conserva la ruta base del despliegue y añade el prefijo de idioma, como
	// paths.url() en el frontend (el español no lleva prefijo, ADR-0014).
	const base = url.pathname.replace(/\/+$/, "");
	url.pathname = `${base}${locale === "es" ? "" : `/${locale}`}/comunidades/invitacion`;
	url.hash = new URLSearchParams({ token }).toString();
	return url.href;
}

const COMMUNITY_INVITATION_TEMPLATE: LocalizedEmailTemplate<{
	communityTitle: string;
	url: string;
	expiresAt: Date;
}> = {
	subject: ({ communityTitle }, locale) =>
		m.email_community_invitation_subject({ communityTitle }, { locale }),
	// Sin el nombre de quien invita: no hace falta para decidir y así el
	// correo no reparte datos de otra persona.
	text: ({ communityTitle, url, expiresAt }, locale) =>
		m.email_community_invitation_body(
			{
				communityTitle,
				url,
				until: expiresAt.toLocaleDateString(EMAIL_LOCALE_TAGS[locale], {
					timeZone: "Europe/Madrid",
					day: "2-digit",
					month: "2-digit",
					year: "numeric",
				}),
			},
			{ locale },
		),
};

export function buildCommunityInvitationEmail(params: {
	email: string;
	communityTitle: string;
	url: string;
	expiresAt: Date;
	/** Idioma de la cuenta del destinatario (#570); sin ella, español. */
	language?: string | null;
}): EmailMessage {
	return buildLocalizedEmail(COMMUNITY_INVITATION_TEMPLATE, {
		to: params.email,
		language: params.language,
		data: {
			communityTitle: params.communityTitle,
			url: params.url,
			expiresAt: params.expiresAt,
		},
	});
}

/**
 * Envía la invitación sin que la respuesta HTTP espere al SMTP, igual exista
 * o no una cuenta con ese correo. Sin transporte configurado no envía nada y
 * devuelve false: la invitación sigue valiendo desde «Mis comunidades».
 */
export function sendCommunityInvitationEmail(
	params: {
		email: string;
		communityTitle: string;
		token: string;
		expiresAt: Date;
		language?: string | null;
	},
	env: RuntimeEnv = process.env,
	transport: (env: RuntimeEnv) => EmailPort = getEmailTransport,
): boolean {
	if (!hasEmailTransport(env)) return false;
	sendWithoutWaiting(
		transport(env),
		buildCommunityInvitationEmail({
			email: params.email,
			communityTitle: params.communityTitle,
			url: communityInvitationLink(params.token, env, params.language),
			expiresAt: params.expiresAt,
			language: params.language,
		}),
	);
	return true;
}
