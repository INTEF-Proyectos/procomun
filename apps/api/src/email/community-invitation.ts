import { getFrontendUrl } from "../auth/urls.ts";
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
): string {
	const url = new URL("/comunidades/invitacion", getFrontendUrl(env));
	url.hash = new URLSearchParams({ token }).toString();
	return url.href;
}

export function buildCommunityInvitationEmail(params: {
	email: string;
	communityTitle: string;
	url: string;
	expiresAt: Date;
}): EmailMessage {
	const until = params.expiresAt.toLocaleDateString("es-ES", {
		timeZone: "Europe/Madrid",
		day: "2-digit",
		month: "2-digit",
		year: "numeric",
	});
	return {
		to: params.email,
		subject: `Te han invitado a la comunidad «${params.communityTitle}» en Procomún`,
		// Sin el nombre de quien invita: no hace falta para decidir y así el
		// correo no reparte datos de otra persona.
		text:
			"Hola,\n\n" +
			`Te han invitado a unirte a la comunidad «${params.communityTitle}» en Procomún. ` +
			"Abre este enlace para aceptar o rechazar la invitación:\n" +
			`${params.url}\n\n` +
			`La invitación vale hasta el ${until}. Para aceptarla tienes que entrar ` +
			"con una cuenta de Procomún con esta dirección de correo y el correo verificado.\n\n" +
			"Si no esperabas esta invitación, ignora este mensaje.",
	};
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
			url: communityInvitationLink(params.token, env),
			expiresAt: params.expiresAt,
		}),
	);
	return true;
}
