import { describe, expect, test } from "bun:test";
import { VALID_LICENSES } from "@procomun/db/validation";
import {
	getResourceTypeOptions,
	LICENSE_OPTIONS,
	RESOURCE_TYPE_OPTIONS,
} from "./resource-form-options.ts";

describe("getResourceTypeOptions", () => {
	test("offers only the seven catalogue types for a new choice (#793)", () => {
		expect(RESOURCE_TYPE_OPTIONS.map((option) => option.value)).toEqual([
			"situacion-de-aprendizaje",
			"propuesta-didactica",
			"actividad-didactica",
			"evaluacion",
			"guia-docente",
			"material-de-consulta",
			"articulo",
		]);
	});

	test("returns the catalogue options without duplicating a catalogue current value", () => {
		const options = getResourceTypeOptions("material-de-consulta");

		expect(options).toBe(RESOURCE_TYPE_OPTIONS);
		expect(
			options.filter((option) => option.value === "material-de-consulta"),
		).toHaveLength(1);
	});

	test("keeps a pre-catalogue type with its label so editing does not force a change", () => {
		const options = getResourceTypeOptions("mapa-conceptual");

		expect(options[0]).toEqual({
			value: "mapa-conceptual",
			label: "Mapa conceptual (tipo anterior)",
		});
		expect(options.slice(1)).toEqual([...RESOURCE_TYPE_OPTIONS]);
	});

	test("prepends an unknown current value so edit forms preserve it", () => {
		const currentValue = "ficha-tecnica-legacy";
		const options = getResourceTypeOptions(currentValue);

		expect(options[0]).toEqual({
			value: currentValue,
			label: `${currentValue} (valor existente)`,
		});
		expect(
			options.filter((option) => option.value === currentValue),
		).toHaveLength(1);
		expect(options.slice(1)).toEqual([...RESOURCE_TYPE_OPTIONS]);
	});

	test("returns only canonical options when the current value is empty", () => {
		expect(getResourceTypeOptions(null)).toBe(RESOURCE_TYPE_OPTIONS);
		expect(getResourceTypeOptions("   ")).toBe(RESOURCE_TYPE_OPTIONS);
	});
});

test("las opciones incluyen todas las licencias válidas", () => {
	expect(LICENSE_OPTIONS.map(({ value }) => value)).toEqual([
		...VALID_LICENSES,
	]);
});
