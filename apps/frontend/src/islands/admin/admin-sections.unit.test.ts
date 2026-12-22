import { describe, expect, test } from "bun:test";
import { ROLE_LEVELS } from "../../lib/shared-utils.ts";
import { resolveAdminSection, SECTION_MIN_ROLE } from "./admin-sections.ts";

describe("resolveAdminSection (DEF-021)", () => {
	test("un curator que pide ?section=users es redirigido al dashboard", () => {
		expect(resolveAdminSection("users", ROLE_LEVELS.curator)).toBe("dashboard");
	});

	test("un admin sí puede acceder a la sección de usuarios", () => {
		expect(resolveAdminSection("users", ROLE_LEVELS.admin)).toBe("users");
	});

	test("las secciones permitidas para curator se respetan", () => {
		expect(resolveAdminSection("collections", ROLE_LEVELS.curator)).toBe(
			"collections",
		);
		expect(resolveAdminSection("reports", ROLE_LEVELS.curator)).toBe("reports");
		expect(resolveAdminSection("categories", ROLE_LEVELS.curator)).toBe(
			"categories",
		);
		expect(resolveAdminSection("tags", ROLE_LEVELS.curator)).toBe("tags");
		expect(resolveAdminSection("knowledge-areas", ROLE_LEVELS.curator)).toBe(
			"knowledge-areas",
		);
		expect(resolveAdminSection("keywords", ROLE_LEVELS.curator)).toBe(
			"keywords",
		);
	});

	test("comunidades solo es accesible para admin (#493)", () => {
		expect(resolveAdminSection("communities", ROLE_LEVELS.curator)).toBe(
			"dashboard",
		);
		expect(resolveAdminSection("communities", ROLE_LEVELS.admin)).toBe(
			"communities",
		);
	});

	test("api-tokens solo es accesible para admin", () => {
		expect(resolveAdminSection("api-tokens", ROLE_LEVELS.curator)).toBe(
			"dashboard",
		);
		expect(resolveAdminSection("api-tokens", ROLE_LEVELS.admin)).toBe(
			"api-tokens",
		);
	});

	test("los avisos de portada solo son accesibles para admin (#720)", () => {
		expect(resolveAdminSection("announcements", ROLE_LEVELS.curator)).toBe(
			"dashboard",
		);
		expect(resolveAdminSection("announcements", ROLE_LEVELS.admin)).toBe(
			"announcements",
		);
		expect(SECTION_MIN_ROLE.announcements).toBe(ROLE_LEVELS.admin);
	});

	test("las preguntas frecuentes solo son accesibles para admin (#807)", () => {
		expect(resolveAdminSection("faq", ROLE_LEVELS.curator)).toBe("dashboard");
		expect(resolveAdminSection("faq", ROLE_LEVELS.admin)).toBe("faq");
	});

	test("secciones desconocidas o vacías caen en el dashboard", () => {
		expect(resolveAdminSection("loquesea", ROLE_LEVELS.admin)).toBe(
			"dashboard",
		);
		expect(resolveAdminSection(null, ROLE_LEVELS.admin)).toBe("dashboard");
		expect(resolveAdminSection(undefined, ROLE_LEVELS.admin)).toBe("dashboard");
	});

	test("el mapa de roles mínimos exige admin para users y api-tokens", () => {
		expect(SECTION_MIN_ROLE.users).toBe(ROLE_LEVELS.admin);
		expect(SECTION_MIN_ROLE["api-tokens"]).toBe(ROLE_LEVELS.admin);
		expect(SECTION_MIN_ROLE.dashboard).toBe(ROLE_LEVELS.curator);
		expect(SECTION_MIN_ROLE.keywords).toBe(ROLE_LEVELS.curator);
		expect(SECTION_MIN_ROLE.tags).toBe(ROLE_LEVELS.curator);
	});

	test("Informes solo es accesible para admin (#717)", () => {
		expect(SECTION_MIN_ROLE.analytics).toBe(ROLE_LEVELS.admin);
		expect(resolveAdminSection("analytics", ROLE_LEVELS.curator)).toBe(
			"dashboard",
		);
		expect(resolveAdminSection("analytics", ROLE_LEVELS.admin)).toBe(
			"analytics",
		);
	});
});
