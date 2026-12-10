import { describe, expect, test } from "bun:test";
import {
	collectionEducationalLinks,
	collectionKeywordHref,
	collectionKnowledgeAreaHref,
	collectionLanguageHref,
} from "./collection-search-links.ts";
import { readListingState } from "./listing-history.ts";

/** Estado que el listado de colecciones lee de la URL del enlace. */
function stateOf(href: string) {
	return readListingState(new URL(href, "https://procomun.test").search);
}

describe("enlaces de la ficha de colección al buscador de colecciones (#646)", () => {
	test("la palabra clave filtra por su slug con `tag`", () => {
		expect(collectionKeywordHref("ciencias-naturales")).toBe(
			"/colecciones?tag=ciencias-naturales",
		);
		expect(stateOf(collectionKeywordHref("ciencias-naturales")).tag).toBe(
			"ciencias-naturales",
		);
	});

	test("el idioma filtra por su código con `language`", () => {
		expect(collectionLanguageHref("en")).toBe("/colecciones?language=en");
		expect(stateOf(collectionLanguageHref("en")).language).toBe("en");
	});

	test("el área de conocimiento filtra por su id con `knowledgeAreas`", () => {
		expect(collectionKnowledgeAreaHref("musica")).toBe(
			"/colecciones?knowledgeAreas=musica",
		);
		expect(
			stateOf(collectionKnowledgeAreaHref("musica")).knowledgeAreas,
		).toEqual(["musica"]);
	});

	test("codifica los valores y el listado los lee tal cual", () => {
		const href = collectionKeywordHref("año & más/1?#");
		expect(href).toBe("/colecciones?tag=a%C3%B1o%20%26%20m%C3%A1s%2F1%3F%23");
		expect(stateOf(href).tag).toBe("año & más/1?#");
	});

	test("una categoría sin etapas da una píldora que filtra por ella", () => {
		expect(
			collectionEducationalLinks([
				{ categoryId: "formacion-profesorado", optionId: null },
				{ categoryId: "educacion-personas-adultas", optionId: null },
			]).map(({ label, href }) => ({ label, href })),
		).toEqual([
			{
				label: "Educación de Personas Adultas",
				href: "/colecciones?educationalCategory=educacion-personas-adultas",
			},
			{
				label: "Formación del Profesorado",
				href: "/colecciones?educationalCategory=formacion-profesorado",
			},
		]);
	});

	test("cada etapa da una píldora que filtra por categoría y etapa", () => {
		const links = collectionEducationalLinks([
			{ categoryId: "educacion-primaria", optionId: "tercer-ciclo" },
			{ categoryId: "educacion-primaria", optionId: "primer-ciclo" },
			{ categoryId: "bachillerato", optionId: null },
		]);
		expect(links.map(({ label, href }) => ({ label, href }))).toEqual([
			{
				label: "Educación Primaria: Primer ciclo (1.º y 2.º)",
				href: "/colecciones?educationalCategory=educacion-primaria&educationalOption=primer-ciclo",
			},
			{
				label: "Educación Primaria: Tercer ciclo (5.º y 6.º)",
				href: "/colecciones?educationalCategory=educacion-primaria&educationalOption=tercer-ciclo",
			},
			{
				label: "Bachillerato",
				href: "/colecciones?educationalCategory=bachillerato",
			},
		]);
		const state = stateOf(links[0]?.href ?? "");
		expect(state.educationalCategory).toBe("educacion-primaria");
		expect(state.educationalOption).toBe("primer-ciclo");
		expect(new Set(links.map(({ key }) => key)).size).toBe(links.length);
	});

	test("descarta categorías y etapas que no están en el catálogo", () => {
		expect(
			collectionEducationalLinks([
				{ categoryId: "no-existe", optionId: null },
				{ categoryId: "bachillerato", optionId: "no-existe" },
			]).map(({ href }) => href),
		).toEqual(["/colecciones?educationalCategory=bachillerato"]);
		expect(collectionEducationalLinks(undefined)).toEqual([]);
	});
});
