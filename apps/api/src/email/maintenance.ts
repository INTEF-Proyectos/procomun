import { getFrontendUrl } from "../auth/urls.ts";
import * as m from "../paraglide/messages.js";
import {
	buildLocalizedEmail,
	EMAIL_LOCALE_TAGS,
	type LocalizedEmailTemplate,
	resolveEmailLocale,
} from "./i18n.ts";
import type { EmailMessage } from "./transport.ts";

type RuntimeEnv = Record<string, string | undefined>;

/**
 * Enlace del frontend con el prefijo de idioma, igual que `paths.url()` en la
 * interfaz (el español no lleva prefijo, ADR-0014). Conserva la ruta base del
 * despliegue.
 */
export function localizedFrontendLink(
	path: string,
	env: RuntimeEnv = process.env,
	language?: string | null,
): string {
	const url = new URL(getFrontendUrl(env as NodeJS.ProcessEnv));
	const locale = resolveEmailLocale(language);
	const base = url.pathname.replace(/\/+$/, "");
	url.pathname = `${base}${locale === "es" ? "" : `/${locale}`}/${path.replace(/^\/+/, "")}`;
	return url.href;
}

/** Enlace a la ficha del recurso, con el idioma de quien lo recibe. */
export function resourceMaintenanceLink(
	slug: string,
	env: RuntimeEnv = process.env,
	language?: string | null,
): string {
	const url = new URL(localizedFrontendLink("recurso", env, language));
	url.searchParams.set("slug", slug);
	return url.href;
}

/** Enlace para entrar en la plataforma antes de que venza el plazo. */
export function accountMaintenanceLink(
	env: RuntimeEnv = process.env,
	language?: string | null,
): string {
	return localizedFrontendLink("login", env, language);
}

/** Fecha límite legible, en el idioma de la cuenta y hora peninsular. */
export function formatMaintenanceDate(
	date: Date,
	language?: string | null,
): string {
	const locale = resolveEmailLocale(language);
	return date.toLocaleDateString(EMAIL_LOCALE_TAGS[locale], {
		timeZone: "Europe/Madrid",
		day: "numeric",
		month: "long",
		year: "numeric",
	});
}

const RESOURCE_WITHDRAWN_TEMPLATE: LocalizedEmailTemplate<{
	title: string;
	url: string;
	deadline: Date;
}> = {
	subject: ({ title }, locale) =>
		m.email_resource_withdrawn_subject({ title }, { locale }),
	text: ({ title, url, deadline }, locale) =>
		m.email_resource_withdrawn_body(
			{ title, url, deadline: formatMaintenanceDate(deadline, locale) },
			{ locale },
		),
};

/**
 * Aviso de retirada automática (#664): motivo, enlace al recurso y fecha
 * límite para republicarlo antes de que se elimine.
 */
export function buildResourceWithdrawalEmail(params: {
	email: string;
	resourceTitle: string;
	resourceUrl: string;
	deadline: Date;
	/** Idioma de la cuenta (#570); sin él, español. */
	language?: string | null;
}): EmailMessage {
	return buildLocalizedEmail(RESOURCE_WITHDRAWN_TEMPLATE, {
		to: params.email,
		language: params.language,
		data: {
			title: params.resourceTitle,
			url: params.resourceUrl,
			deadline: params.deadline,
		},
	});
}

const ACCOUNT_REMOVAL_TEMPLATE: LocalizedEmailTemplate<{
	url: string;
	deadline: Date;
}> = {
	subject: ({ deadline }, locale) =>
		m.email_account_removal_subject(
			{ deadline: formatMaintenanceDate(deadline, locale) },
			{ locale },
		),
	text: ({ url, deadline }, locale) =>
		m.email_account_removal_body(
			{ url, deadline: formatMaintenanceDate(deadline, locale) },
			{ locale },
		),
};

/** Aviso previo de baja de cuenta inactiva: al menos 30 días de plazo. */
export function buildAccountRemovalNoticeEmail(params: {
	email: string;
	accountUrl: string;
	deadline: Date;
	language?: string | null;
}): EmailMessage {
	return buildLocalizedEmail(ACCOUNT_REMOVAL_TEMPLATE, {
		to: params.email,
		language: params.language,
		data: { url: params.accountUrl, deadline: params.deadline },
	});
}
