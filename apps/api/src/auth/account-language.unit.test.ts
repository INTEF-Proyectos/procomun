import { describe, expect, test } from "bun:test";
import {
	ACCOUNT_LANGUAGES,
	initialUserLanguage,
	normalizeLanguage,
} from "./account-language.ts";

describe("idioma de la cuenta (#570)", () => {
	test("admite los cinco idiomas de la interfaz", () => {
		expect([...ACCOUNT_LANGUAGES]).toEqual(["es", "en", "ca", "gl", "eu"]);
	});

	test("normaliza etiquetas BCP 47 y descarta lo que no soportamos", () => {
		for (const language of ACCOUNT_LANGUAGES) {
			expect(normalizeLanguage(language)).toBe(language);
			expect(normalizeLanguage(` ${language.toUpperCase()} `)).toBe(language);
		}
		expect(normalizeLanguage("en-GB")).toBe("en");
		expect(normalizeLanguage("gl_ES")).toBe("gl");
		expect(normalizeLanguage("eu-PV")).toBe("eu");
		// Español es el respaldo: lo que no se entiende no se guarda tal cual.
		expect(normalizeLanguage("fr")).toBe("es");
		expect(normalizeLanguage("")).toBe("es");
		expect(normalizeLanguage(null)).toBe("es");
		expect(normalizeLanguage(42)).toBe("es");
	});

	test("el alta con contraseña guarda el idioma que pide la interfaz", () => {
		expect(
			initialUserLanguage({
				path: "/sign-up/email",
				requested: "ca",
				oidcHint: null,
			}),
		).toBe("ca");
		expect(
			initialUserLanguage({
				path: "/sign-up/email",
				requested: "fr",
				oidcHint: "eu",
			}),
		).toBe("es");
	});

	test("el acceso institucional usa el idioma de la interfaz al entrar y, si no, español", () => {
		expect(
			initialUserLanguage({
				path: "/callback/oidc",
				requested: "fr",
				oidcHint: "gl",
			}),
		).toBe("gl");
		expect(
			initialUserLanguage({
				path: "/callback/oidc",
				requested: "en",
				oidcHint: null,
			}),
		).toBe("es");
	});
});
