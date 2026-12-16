import { describe, expect, test } from "bun:test";
import {
	buildCommunityInvitationEmail,
	communityInvitationLink,
	sendCommunityInvitationEmail,
} from "./community-invitation.ts";
import { type EmailMessage, redactTokens } from "./transport.ts";

describe("correo de invitación a una comunidad (#493, F3)", () => {
	test("el enlace va a la pantalla del frontend con el token en el fragmento", () => {
		expect(
			communityInvitationLink("abc_DEF-123", {
				FRONTEND_URL: "https://procomun.example/",
			}),
		).toBe("https://procomun.example/comunidades/invitacion#token=abc_DEF-123");
		// #570: el enlace de la invitación va en el idioma del destinatario y
		// conserva la ruta base del despliegue.
		expect(
			communityInvitationLink(
				"abc_DEF-123",
				{ FRONTEND_URL: "https://procomun.example/preview/" },
				"en",
			),
		).toBe(
			"https://procomun.example/preview/en/comunidades/invitacion#token=abc_DEF-123",
		);
		expect(
			communityInvitationLink("t", { FRONTEND_URL: "https://x.test" }, "gl"),
		).toBe("https://x.test/gl/comunidades/invitacion#token=t");
		expect(communityInvitationLink("t", {})).toBe(
			"http://localhost:5173/comunidades/invitacion#token=t",
		);
	});

	test("el texto lleva la comunidad, el enlace y la caducidad, y el registro tacha el token", () => {
		const message = buildCommunityInvitationEmail({
			email: "ana@ejemplo.test",
			communityTitle: "Docentes de Física",
			url: "https://procomun.example/comunidades/invitacion#token=secreto",
			expiresAt: new Date("2026-12-23T10:00:00Z"),
		});
		expect(message.to).toBe("ana@ejemplo.test");
		expect(message.subject).toContain("Docentes de Física");
		expect(message.text).toContain(
			"https://procomun.example/comunidades/invitacion#token=secreto",
		);
		expect(message.text).toContain("23/12/2026");
		expect(message.text).toContain("verificado");
		expect(redactTokens(message.text)).not.toContain("secreto");
	});

	test("sin transporte de correo no envía nada y lo dice", async () => {
		const sent: EmailMessage[] = [];
		const port = { sendEmail: async (m: EmailMessage) => void sent.push(m) };
		const params = {
			email: "ana@ejemplo.test",
			communityTitle: "C",
			token: "t",
			expiresAt: new Date(),
		};
		expect(
			sendCommunityInvitationEmail(
				params,
				{ NODE_ENV: "production" },
				() => port,
			),
		).toBe(false);
		expect(sent).toEqual([]);
		expect(
			sendCommunityInvitationEmail(params, { NODE_ENV: "test" }, () => port),
		).toBe(true);
		await Promise.resolve();
		expect(sent).toHaveLength(1);
		expect(sent[0]?.text).toContain("#token=t");
	});

	// #570: si el destinatario ya tiene cuenta, la invitación va en su idioma.
	test("usa el idioma de la cuenta del destinatario y cae al español", () => {
		const params = {
			email: "ana@ejemplo.test",
			communityTitle: "Docentes de Física",
			url: "https://procomun.example/comunidades/invitacion#token=secreto",
			expiresAt: new Date("2026-12-23T10:00:00Z"),
		};
		const english = buildCommunityInvitationEmail({
			...params,
			language: "en",
		});
		expect(english.subject).toContain("You've been invited");
		expect(english.text).toContain("valid until");

		expect(
			buildCommunityInvitationEmail({ ...params, language: "fr" }).subject,
		).toContain("Te han invitado");
	});
});
