import { describe, expect, it } from "bun:test";
import {
	ALL_RESOURCE_TYPES,
	isLegacyResourceType,
	LEGACY_RESOURCE_TYPES,
	LRMI_LEARNING_RESOURCE_TYPES,
	RESOURCE_TYPE_VALUES,
	RESOURCE_TYPES,
	resourceTypeDisplayName,
	resourceTypeLabel,
	SELECTABLE_RESOURCE_TYPE_VALUES,
} from "./resource-types.ts";
import { DEMO_RESOURCES } from "./seed-data.ts";

describe("RESOURCE_TYPES", () => {
	it("is the seven-type catalogue approved in #594", () => {
		expect(RESOURCE_TYPES.map((t) => [t.value, t.label])).toEqual([
			["situacion-de-aprendizaje", "Situación de aprendizaje"],
			["propuesta-didactica", "Propuesta didáctica"],
			["actividad-didactica", "Actividad didáctica"],
			["evaluacion", "Recurso de evaluación"],
			["guia-docente", "Guía docente"],
			["material-de-consulta", "Material de consulta"],
			["articulo", "Artículo"],
		]);
		expect(SELECTABLE_RESOURCE_TYPE_VALUES).toEqual(
			RESOURCE_TYPES.map((t) => t.value),
		);
	});

	it("gives every type a definition and only known LRMI concepts", () => {
		for (const type of RESOURCE_TYPES) {
			expect(type.definition.trim()).not.toBe("");
			for (const concept of type.lrmi) {
				expect(LRMI_LEARNING_RESOURCE_TYPES[concept]).toBeDefined();
			}
		}
		// «Artículo» is Procomún's own type: no mandatory LRMI equivalent.
		expect(RESOURCE_TYPES.find((t) => t.value === "articulo")?.lrmi).toEqual(
			[],
		);
		expect(
			RESOURCE_TYPES.find((t) => t.value === "situacion-de-aprendizaje")?.lrmi,
		).toEqual(["unit plan"]);
	});

	it("keeps the original LRMI identifiers and the Spanish labels", () => {
		expect(Object.keys(LRMI_LEARNING_RESOURCE_TYPES)).toHaveLength(10);
		expect(LRMI_LEARNING_RESOURCE_TYPES["activity plan"]).toEqual({
			uri: "http://purl.org/dcx/lrmi-vocabs/learningResourceType/activityPlan",
			labelEs: "Planificación de una actividad de aprendizaje",
		});
		expect(LRMI_LEARNING_RESOURCE_TYPES["unit plan"].labelEs).toContain(
			"situación de aprendizaje",
		);
	});

	it("has unique, non-empty values and labels across catalogue and legacy", () => {
		const values = ALL_RESOURCE_TYPES.map((t) => t.value);
		expect(new Set(values).size).toBe(values.length);
		for (const t of ALL_RESOURCE_TYPES) {
			expect(t.value.trim()).not.toBe("");
			expect(t.label.trim()).not.toBe("");
		}
		expect([...RESOURCE_TYPE_VALUES] as string[]).toEqual(values);
	});

	it("keeps the pre-catalogue types valid and labelled, but not selectable", () => {
		for (const legacy of LEGACY_RESOURCE_TYPES) {
			expect(RESOURCE_TYPE_VALUES).toContain(legacy.value);
			expect(
				SELECTABLE_RESOURCE_TYPE_VALUES as readonly string[],
			).not.toContain(legacy.value);
			expect(isLegacyResourceType(legacy.value)).toBe(true);
			expect(resourceTypeLabel(legacy.value)).toBe(legacy.label);
		}
		expect(isLegacyResourceType("evaluacion")).toBe(false);
		expect(resourceTypeLabel("evaluacion")).toBe("Recurso de evaluación");
		expect(resourceTypeLabel("podcast")).toBe("podcast");
	});

	it.each([
		[null, "Sin tipo"],
		[undefined, "Sin tipo"],
		["", "Sin tipo"],
		["   ", "Sin tipo"],
		["\t\n", "Sin tipo"],
		["guia-docente", "Guía docente"],
		["video", "Vídeo"],
		["tipo-antiguo", "tipo-antiguo"],
	])("shows %j as «%s» in the admin panel", (value, label) => {
		expect(resourceTypeDisplayName(value)).toBe(label);
	});

	// Drift guard: seed data may only use known types (see resource-types.ts).
	it("covers every resourceType used in the seed data (DEMO_RESOURCES)", () => {
		const allowed = new Set<string>(RESOURCE_TYPE_VALUES);
		for (const r of DEMO_RESOURCES) {
			expect(allowed.has(r.resourceType)).toBe(true);
		}
	});
});
