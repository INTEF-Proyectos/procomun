import { describe, expect, test } from "bun:test";
import { changedResourceFields } from "./resource-form-changes.ts";

// #657: al publicar desde una pestaña antigua, el guardado previo no debe
// devolver al servidor campos que esta pestaña no ha tocado.
const loaded = {
	title: "Título original",
	description: "Descripción",
	license: "cc-by",
	otherAuthors: "",
	keywordIds: ["k1"],
	educationalAreas: [{ categoryId: "fp", optionId: null }],
	knowledgeAreaIds: ["quimica"],
	professionalFamilyIds: ["sanidad"],
};

describe("changedResourceFields (#657)", () => {
	test("sin cambios no hay nada que guardar", () => {
		expect(changedResourceFields(loaded, structuredClone(loaded))).toEqual({});
	});

	test("solo envía los campos editados, no el título que no se tocó", () => {
		const current = { ...loaded, knowledgeAreaIds: ["quimica", "fisica"] };
		expect(changedResourceFields(loaded, current)).toEqual({
			knowledgeAreaIds: ["quimica", "fisica"],
		});
	});

	test("compara listas por contenido y orden", () => {
		const current = { ...loaded, keywordIds: ["k2", "k1"] };
		expect(changedResourceFields(loaded, current)).toEqual({
			keywordIds: ["k2", "k1"],
		});
	});

	test("un campo que se vacía también cuenta", () => {
		const current = { ...loaded, otherAuthors: "Ana", description: "" };
		expect(changedResourceFields(loaded, current)).toEqual({
			otherAuthors: "Ana",
			description: "",
		});
	});

	test("las familias profesionales viajan con los niveles educativos", () => {
		// El servidor valida las familias contra los niveles del mismo envío.
		const onlyFamilies = { ...loaded, professionalFamilyIds: ["hosteleria"] };
		expect(changedResourceFields(loaded, onlyFamilies)).toEqual({
			educationalAreas: loaded.educationalAreas,
			professionalFamilyIds: ["hosteleria"],
		});
		const onlyLevels = { ...loaded, educationalAreas: [] };
		expect(changedResourceFields(loaded, onlyLevels)).toEqual({
			educationalAreas: [],
			professionalFamilyIds: ["sanidad"],
		});
	});
});
