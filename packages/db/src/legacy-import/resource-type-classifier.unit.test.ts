import { describe, expect, test } from "bun:test";
import { RESOURCE_TYPES } from "../resource-types.ts";
import {
	classifyLegacyResourceType,
	LEGACY_RESOURCE_TYPE_RULES,
	normalizeLegacyResourceTypeValue,
	repairMojibake,
} from "./resource-type-classifier.ts";

// Values taken from the production counts in #594 (issue comment with the
// mapping table): the 24 resourceType values and the 55
// educationalLearningResourceTypeStr values, as written in the export.
const RESOURCE_TYPE_VALUES = [
	"Basado en proyectos",
	"Basado en proyectos ",
	"Lección magistral",
	"LecciÃ³n magistral",
	"Presentación multimedia",
	"Aprendizaje basado en problemas",
	"Juego didáctico",
	"Ejercicio o problema cerrado",
	"Efecto sonoro",
	"Texto narrativo",
	"Mapa conceptual",
	"Cuestionario",
	"Simulación",
	"Problema abierto",
	"Música",
	"Webquest",
	"Animación",
	"Video",
	"Locución",
	"Web",
	"Gráfica",
	"Evaluación",
	"Texto",
];
const EDUCATIONAL_VALUES = [
	"Basado en proyectos",
	"real project",
	"open problem",
	"Juego didáctico",
	"Ejercicio o problema cerrado",
	"closed exercise or problem",
	"didactic game",
	"Problema abierto",
	"Simulación",
	"webquest",
	"contextualized case problem",
	"simulation",
	"Webquest",
	"textual-image analysis",
	"experiment",
	"discussion activity",
	"questionnaire",
	"Cuestionario",
	"self assessment",
	"exam",
	"guided reading",
	"narrative text",
	"Lección magistral",
	"master class",
	"hypertext",
	"multimedia presentation",
	"Mapa conceptual",
	"conceptual map",
	"tutorial",
	"graph",
	"digital encyclopaedia",
	"digital dictionary",
	"integrated media",
	"thematic or corporate webs/web portals",
	"sound effect",
	"real or virtual learning environment",
	"music",
	"animation",
	"video",
	"voice-over",
	"compound audio",
	"information/knowledge analysis/organization tool",
	"information/knowledge analysis/organization service",
	"learning/working management tool",
	"learning/working management service",
	"process/procedure supporting tools",
	"process/procedure supporting service",
	"multimedia creation/edition tool",
	"multimedia creation/edition service",
	"database",
	"weblog",
	"office tool",
	"web design tool",
	"wiki",
];

const classify = (
	resourceType: string[] | null | undefined,
	educationalLearningResourceTypeStr?: string[] | null,
	isArticle = false,
) =>
	classifyLegacyResourceType({
		resourceType,
		educationalLearningResourceTypeStr,
		isArticle,
	});

describe("normalization", () => {
	test("repairs UTF-8 read as Latin-1 and leaves valid text alone", () => {
		expect(repairMojibake("LecciÃ³n magistral")).toBe("Lección magistral");
		expect(repairMojibake("SimulaciÃ³n")).toBe("Simulación");
		expect(repairMojibake("Lección magistral")).toBe("Lección magistral");
		// Looks broken but is not a valid UTF-8 round trip: kept as is.
		expect(repairMojibake("Ã")).toBe("Ã");
		// Characters outside Latin-1 cannot come from that error.
		expect(repairMojibake("Ã€ — x")).toBe("Ã€ — x");
		// Only the Ã/Â pattern of Spanish text is repaired, not other scripts.
		expect(repairMojibake("Ð°")).toBe("Ð°");
	});

	test("removes accents, case and extra spaces", () => {
		expect(normalizeLegacyResourceTypeValue("  Basado   en proyectos ")).toBe(
			"basado en proyectos",
		);
		expect(normalizeLegacyResourceTypeValue("LecciÃ³n Magistral")).toBe(
			"leccion magistral",
		);
	});

	test("every value of the production counts has an explicit rule, except navigation map", () => {
		for (const value of [...RESOURCE_TYPE_VALUES, ...EDUCATIONAL_VALUES]) {
			expect(
				Object.hasOwn(
					LEGACY_RESOURCE_TYPE_RULES,
					normalizeLegacyResourceTypeValue(value),
				),
			).toBe(true);
		}
		expect(Object.hasOwn(LEGACY_RESOURCE_TYPE_RULES, "navigation map")).toBe(
			false,
		);
	});

	test("rules only point to catalogue types", () => {
		const catalogue = new Set<string>(RESOURCE_TYPES.map((t) => t.value));
		for (const rule of Object.values(LEGACY_RESOURCE_TYPE_RULES)) {
			if (rule.kind === "types") {
				for (const type of rule.types) expect(catalogue.has(type)).toBe(true);
			}
		}
	});
});

describe("each catalogue type", () => {
	const cases: [string[], string][] = [
		[["Situación de aprendizaje"], "situacion-de-aprendizaje"],
		[["Secuencia didáctica"], "propuesta-didactica"],
		[["Unidad didáctica"], "propuesta-didactica"],
		[["Juego didáctico"], "actividad-didactica"],
		[["Simulación"], "actividad-didactica"],
		[["Problema abierto"], "actividad-didactica"],
		[["Evaluación"], "evaluacion"],
		[["Guía docente"], "guia-docente"],
		[["Lección magistral"], "material-de-consulta"],
		[["Presentación multimedia"], "material-de-consulta"],
		[["Libro de texto"], "material-de-consulta"],
	];
	for (const [values, type] of cases) {
		test(`${values.join(", ")} → ${type}`, () => {
			const result = classify(values);
			expect(result).toMatchObject({
				status: "classified",
				type,
				reason: "auto",
				rule: "unconditional",
			});
		});
	}

	test("the English values of the second field classify alone", () => {
		expect(classify(null, ["experiment"]).type).toBe("actividad-didactica");
		expect(classify([], ["exam"]).type).toBe("evaluacion");
		expect(classify([], ["self assessment"]).type).toBe("evaluacion");
		expect(classify([], ["master class"]).type).toBe("material-de-consulta");
		expect(classify([], ["digital encyclopaedia"]).type).toBe(
			"material-de-consulta",
		);
	});

	test("articles are always «Artículo», whatever the fields say", () => {
		expect(classify(["Cuestionario"], ["video"], true)).toMatchObject({
			status: "classified",
			type: "articulo",
			reason: "auto",
			rule: "article",
			unknownValues: [],
		});
		expect(classify(null, null, true).type).toBe("articulo");
	});
});

describe("several values", () => {
	test("repeated values and variants count once", () => {
		const result = classify(
			["Juego didáctico", "Juego didáctico ", "JUEGO DIDÁCTICO"],
			["didactic game", "Juego didáctico"],
		);
		expect(result.matchedValues).toEqual(["juego didactico", "didactic game"]);
		expect(result).toMatchObject({
			status: "classified",
			type: "actividad-didactica",
			rule: "unconditional",
		});
	});

	test("broken encoding reaches the same rule", () => {
		expect(classify(["LecciÃ³n magistral"]).type).toBe("material-de-consulta");
	});

	test("values pointing to different types are conflicting", () => {
		const result = classify(["Lección magistral"], ["exam"]);
		expect(result).toMatchObject({
			status: "pending",
			reason: "conflicting",
			rule: "conflicting_values",
		});
		expect(result.type).toBeUndefined();
	});

	test("a conditional value resolved by the other field", () => {
		expect(classify(["Cuestionario"], ["self assessment"])).toMatchObject({
			status: "classified",
			type: "evaluacion",
			rule: "combined",
		});
		expect(classify(["Cuestionario"], ["didactic game"])).toMatchObject({
			status: "classified",
			type: "actividad-didactica",
			rule: "combined",
		});
		expect(classify(["Texto narrativo"], ["tutorial"]).type).toBe(
			"material-de-consulta",
		);
	});

	test("format values do not block a pedagogical value", () => {
		expect(classify(["Juego didáctico"], ["integrated media"])).toMatchObject({
			status: "classified",
			type: "actividad-didactica",
			rule: "unconditional",
		});
	});

	// #594, 4.1: a project can be any type, even an assessment. The
	// methodology neither adds nor removes candidates; the other values decide.
	test("methodology never narrows: the other values decide", () => {
		expect(classify(["Basado en proyectos"], ["questionnaire"])).toMatchObject({
			status: "pending",
			reason: "insufficient",
			rule: "ambiguous_conditional",
		});
		expect(classify(["Basado en proyectos"], ["exam"])).toMatchObject({
			status: "classified",
			type: "evaluacion",
			rule: "unconditional",
		});
		expect(
			classify(["Aprendizaje basado en problemas"], ["open problem"]),
		).toMatchObject({
			status: "classified",
			type: "actividad-didactica",
			rule: "unconditional",
		});
		expect(classify(["Basado en proyectos"], ["Mapa conceptual"]).type).toBe(
			"material-de-consulta",
		);
		expect(
			classify(["Basado en proyectos"], ["Situación de aprendizaje"]),
		).toMatchObject({ status: "classified", type: "situacion-de-aprendizaje" });
		// The methodology stays recorded for curation (#594, 3.6).
		expect(classify(["Basado en proyectos"], ["exam"]).matchedValues).toEqual([
			"basado en proyectos",
			"exam",
		]);
	});
});

describe("pending", () => {
	test("no values at all", () => {
		for (const result of [
			classify(null, null),
			classify([], []),
			classify(["", "  "], [null as unknown as string]),
		]) {
			expect(result).toMatchObject({
				status: "pending",
				reason: "missing",
				rule: "no_values",
				matchedValues: [],
				unknownValues: [],
			});
		}
	});

	test("methodology only", () => {
		for (const values of [
			["Basado en proyectos"],
			["Aprendizaje basado en problemas"],
			["Basado en proyectos ", "real project"],
		]) {
			expect(classify(values)).toMatchObject({
				status: "pending",
				reason: "insufficient",
				rule: "methodology_only",
			});
		}
		expect(classify(["Basado en proyectos"], ["integrated media"]).rule).toBe(
			"methodology_only",
		);
	});

	test("format or technology only, including integrated media", () => {
		for (const [rt, edu] of [
			[[], ["integrated media"]],
			[["Video"], ["video"]],
			[["Efecto sonoro", "Música"], []],
			[["Web"], ["thematic or corporate webs/web portals"]],
			[[], ["real or virtual learning environment", "wiki"]],
		] as [string[], string[]][]) {
			expect(classify(rt, edu)).toMatchObject({
				status: "pending",
				reason: "insufficient",
				rule: "format_or_technology_only",
			});
		}
	});

	test("Webquest and Cuestionario alone stay ambiguous", () => {
		for (const values of [
			["Webquest"],
			["Cuestionario"],
			["Ejercicio o problema cerrado"],
		]) {
			expect(classify(values)).toMatchObject({
				status: "pending",
				reason: "insufficient",
				rule: "ambiguous_conditional",
			});
		}
		expect(classify(["Webquest"], ["webquest", "integrated media"]).rule).toBe(
			"ambiguous_conditional",
		);
		expect(classify(["Texto narrativo"], ["guided reading"]).rule).toBe(
			"ambiguous_conditional",
		);
	});

	test("an unknown value sends the resource to curation and is listed", () => {
		const result = classify(["Juego didáctico"], ["navigation map", "Podcast"]);
		expect(result).toMatchObject({
			status: "pending",
			reason: "unknown_value",
			rule: "unknown_value",
			unknownValues: ["navigation map", "podcast"],
		});
	});
});

test("keeps the original values untouched and is deterministic", () => {
	const input = {
		resourceType: ["LecciÃ³n magistral ", null],
		educationalLearningResourceTypeStr: ["master class"],
	};
	const first = classifyLegacyResourceType(input);
	expect(first.originalValues).toEqual({
		resourceType: ["LecciÃ³n magistral ", null],
		educationalLearningResourceTypeStr: ["master class"],
	});
	expect(first.originalValues.resourceType).not.toBe(input.resourceType);
	expect(classifyLegacyResourceType(input)).toEqual(first);
});
