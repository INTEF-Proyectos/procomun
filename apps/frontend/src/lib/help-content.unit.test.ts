import { describe, expect, test } from "bun:test";
import {
	buildHelpHref,
	HELP_FOOTER_LINKS,
	HELP_SECTIONS,
} from "./help-content.ts";

describe("help content", () => {
	test("define las secciones de ayuda clave para la navegacion y soporte", () => {
		const ids = HELP_SECTIONS.map((section) => section.id);
		expect(ids).toEqual([
			"primeros-pasos",
			"explorar-recursos",
			"publicar-recurso",
			"exelearning",
			"colecciones",
			"faq",
			"roles-permisos",
			"contacto",
			"mapa-web",
		]);
	});

	test("construye enlaces con y sin ancla", () => {
		expect(buildHelpHref()).toBe("ayuda");
		expect(buildHelpHref("faq")).toBe("ayuda#faq");
	});

	test("expone los enlaces del footer a secciones reales", () => {
		expect(HELP_FOOTER_LINKS).toEqual([
			{ label: "Contacto", sectionId: "contacto" },
			{ label: "Mapa Web", sectionId: "mapa-web" },
			{ label: "Preguntas Frecuentes", sectionId: "faq" },
			{ label: "Crear con eXeLearning", sectionId: "exelearning" },
		]);
	});

	// #852
	test("explica cómo crear, editar y reutilizar con eXeLearning", () => {
		const section = HELP_SECTIONS.find(({ id }) => id === "exelearning");
		const text = section?.items.join(" ") ?? "";
		for (const word of [".elpx", "Editar en eXeLearning", "SCORM"]) {
			expect(text).toContain(word);
		}
		expect(section?.links?.map(({ href }) => href)).toEqual([
			"https://exelearning.net/",
			"https://exelearning.net/ayuda/",
		]);
	});

	// #807: the questions are managed from the admin panel, not in the code.
	test("el apartado de preguntas frecuentes no lleva preguntas escritas", () => {
		const faq = HELP_SECTIONS.find(({ id }) => id === "faq");
		expect(faq?.items).toEqual([]);
	});

	// #613: cualquier usuario crea colecciones privadas.
	test("explica que cualquiera crea colecciones privadas y quién las hace públicas", () => {
		const collections = HELP_SECTIONS.find(({ id }) => id === "colecciones");
		const text = collections?.items.join(" ") ?? "";
		expect(text).toContain("Mis colecciones");
		expect(text).toContain("privadas");
		expect(text).toContain("equipo editorial");
	});
});
