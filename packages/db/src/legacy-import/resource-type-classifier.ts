import type { SelectableResourceTypeValue } from "../resource-types.ts";
import { normalizeKey } from "./resource-type-map.ts";

/**
 * Deterministic classification of a legacy Procomún resource into the #594
 * catalogue (#793). Pure: no I/O, no AI, no generic fallback. Shared by the
 * read-only simulation and, once its results are reviewed, by the importer.
 *
 * `resourceType` is the main field and `educationalLearningResourceTypeStr`
 * the complementary one; every value of both counts.
 */

type Rule =
	/** One type: unconditional. Several: depends on the other values. */
	| { kind: "types"; types: readonly SelectableResourceTypeValue[] }
	/** Teaching approach. Narrows like a conditional value, never decides alone. */
	| { kind: "methodology"; types: readonly SelectableResourceTypeValue[] }
	/** Format or composition: says nothing about the pedagogical purpose. */
	| { kind: "format" }
	/** Tool, service or environment: says nothing about the purpose either. */
	| { kind: "technology" };

const SDA = "situacion-de-aprendizaje";
const PROPUESTA = "propuesta-didactica";
const ACTIVIDAD = "actividad-didactica";
const EVALUACION = "evaluacion";
const GUIA = "guia-docente";
const CONSULTA = "material-de-consulta";

const only = (
	...types: SelectableResourceTypeValue[]
): Extract<Rule, { kind: "types" }> => ({ kind: "types", types });
const METHODOLOGY: Rule = {
	kind: "methodology",
	types: [PROPUESTA, SDA, ACTIVIDAD],
};
const FORMAT: Rule = { kind: "format" };
const TECHNOLOGY: Rule = { kind: "technology" };

/**
 * Rule table of #594 (section 2), keyed by normalized value (lowercase, no
 * accents, single spaces). It lists every value of both fields in the
 * production counts (#594, comment of 2026-12) plus the Spanish names the
 * decision cites. `navigation map` is not in the decision table, so it is
 * deliberately absent and ends as an unknown value.
 */
export const LEGACY_RESOURCE_TYPE_RULES: Readonly<Record<string, Rule>> = {
	// Methodology: never sufficient alone (#594, 4.1).
	"basado en proyectos": METHODOLOGY,
	"aprendizaje basado en problemas": METHODOLOGY,
	"real project": METHODOLOGY,
	"proyecto real": METHODOLOGY,

	// Conditional (#594, 4.3 and section 2).
	webquest: only(ACTIVIDAD, PROPUESTA),
	"ejercicio o problema cerrado": only(ACTIVIDAD, EVALUACION),
	"closed exercise or problem": only(ACTIVIDAD, EVALUACION),
	cuestionario: only(EVALUACION, ACTIVIDAD),
	questionnaire: only(EVALUACION, ACTIVIDAD),
	"texto narrativo": only(CONSULTA, ACTIVIDAD),
	"narrative text": only(CONSULTA, ACTIVIDAD),
	"lectura guiada": only(CONSULTA, ACTIVIDAD),
	"guided reading": only(CONSULTA, ACTIVIDAD),

	// Actividad didáctica.
	"problema abierto": only(ACTIVIDAD),
	"open problem": only(ACTIVIDAD),
	"caso contextualizado": only(ACTIVIDAD),
	"contextualized case problem": only(ACTIVIDAD),
	experimento: only(ACTIVIDAD),
	experiment: only(ACTIVIDAD),
	debate: only(ACTIVIDAD),
	"discussion activity": only(ACTIVIDAD),
	"comentario de texto o imagen": only(ACTIVIDAD),
	"textual-image analysis": only(ACTIVIDAD),
	"juego didactico": only(ACTIVIDAD),
	"didactic game": only(ACTIVIDAD),
	simulacion: only(ACTIVIDAD),
	simulation: only(ACTIVIDAD),

	// Recurso de evaluación.
	evaluacion: only(EVALUACION),
	examen: only(EVALUACION),
	exam: only(EVALUACION),
	autoevaluacion: only(EVALUACION),
	"self assessment": only(EVALUACION),

	// Material de consulta.
	"leccion magistral": only(CONSULTA),
	"master class": only(CONSULTA),
	"presentacion multimedia": only(CONSULTA),
	"multimedia presentation": only(CONSULTA),
	infografia: only(CONSULTA),
	"mapa conceptual": only(CONSULTA),
	"conceptual map": only(CONSULTA),
	grafica: only(CONSULTA),
	graph: only(CONSULTA),
	tutorial: only(CONSULTA),
	hipertexto: only(CONSULTA),
	hypertext: only(CONSULTA),
	texto: only(CONSULTA),
	"enciclopedia digital": only(CONSULTA),
	"digital encyclopaedia": only(CONSULTA),
	"diccionario digital": only(CONSULTA),
	"digital dictionary": only(CONSULTA),
	"libro de texto": only(CONSULTA),
	textbook: only(CONSULTA),

	// Only from explicit values (#594, 4.2).
	"guia docente": only(GUIA),
	"secuencia didactica": only(PROPUESTA),
	"unidad didactica": only(PROPUESTA),
	"situacion de aprendizaje": only(SDA),

	// Format (#594, 4.4).
	video: FORMAT,
	audio: FORMAT,
	musica: FORMAT,
	music: FORMAT,
	locucion: FORMAT,
	"voice-over": FORMAT,
	"efecto sonoro": FORMAT,
	"sound effect": FORMAT,
	animacion: FORMAT,
	animation: FORMAT,
	web: FORMAT,
	"thematic or corporate webs/web portals": FORMAT,
	"integrated media": FORMAT,
	"contenido multimedia integrado": FORMAT,
	"compound audio": FORMAT,

	// Technology (#594, section 2).
	"real or virtual learning environment": TECHNOLOGY,
	"information/knowledge analysis/organization tool": TECHNOLOGY,
	"information/knowledge analysis/organization service": TECHNOLOGY,
	"learning/working management tool": TECHNOLOGY,
	"learning/working management service": TECHNOLOGY,
	"process/procedure supporting tools": TECHNOLOGY,
	"process/procedure supporting service": TECHNOLOGY,
	"multimedia creation/edition tool": TECHNOLOGY,
	"multimedia creation/edition service": TECHNOLOGY,
	database: TECHNOLOGY,
	weblog: TECHNOLOGY,
	"office tool": TECHNOLOGY,
	"web design tool": TECHNOLOGY,
	wiki: TECHNOLOGY,
};

export type PendingReason =
	"missing" | "insufficient" | "conflicting" | "unknown_value";

export type ClassificationRule =
	| "article"
	| "unconditional"
	| "combined"
	| "no_values"
	| "unknown_value"
	| "format_or_technology_only"
	| "methodology_only"
	| "ambiguous_conditional"
	| "conflicting_values";

export interface LegacyResourceTypeInput {
	resourceType?: readonly (string | null | undefined)[] | null;
	educationalLearningResourceTypeStr?:
		readonly (string | null | undefined)[] | null;
	isArticle?: boolean;
}

export interface LegacyResourceTypeClassification {
	status: "classified" | "pending";
	/** Only when classified. */
	type?: SelectableResourceTypeValue | "articulo";
	/** `auto` when classified; the curation reason when pending. */
	reason: "auto" | PendingReason;
	rule: ClassificationRule;
	/** Distinct normalized values of both fields, `resourceType` first. */
	matchedValues: string[];
	/** Normalized values without a rule (only with `unknown_value`). */
	unknownValues: string[];
	/** The input, untouched, for traceability. */
	originalValues: {
		resourceType: (string | null | undefined)[];
		educationalLearningResourceTypeStr: (string | null | undefined)[];
	};
}

/**
 * Undoes UTF-8 text decoded as Latin-1 (`LecciÃ³n` → `Lección`). Only when
 * the value looks like it and the round trip is valid UTF-8; otherwise the
 * value is returned as is.
 */
export function repairMojibake(value: string): string {
	if (!/[\u00c2\u00c3]/.test(value)) return value;
	const bytes = new Uint8Array(value.length);
	for (let i = 0; i < value.length; i++) {
		const code = value.charCodeAt(i);
		if (code > 0xff) return value;
		bytes[i] = code;
	}
	try {
		return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
	} catch {
		return value;
	}
}

/** Key of a legacy value in the rule table (and in the simulation report). */
export function normalizeLegacyResourceTypeValue(value: string): string {
	return normalizeKey(repairMojibake(value));
}

function normalizedValues(values: readonly unknown[]): string[] {
	const keys: string[] = [];
	for (const value of values) {
		if (typeof value !== "string") continue;
		const key = normalizeLegacyResourceTypeValue(value);
		if (key) keys.push(key);
	}
	return keys;
}

export function classifyLegacyResourceType(
	input: LegacyResourceTypeInput,
): LegacyResourceTypeClassification {
	const originalValues = {
		resourceType: [...(input.resourceType ?? [])],
		educationalLearningResourceTypeStr: [
			...(input.educationalLearningResourceTypeStr ?? []),
		],
	};
	const matchedValues = [
		...new Set([
			...normalizedValues(originalValues.resourceType),
			...normalizedValues(originalValues.educationalLearningResourceTypeStr),
		]),
	];
	const base = { matchedValues, unknownValues: [] as string[], originalValues };
	const pending = (
		reason: PendingReason,
		rule: ClassificationRule,
		unknownValues: string[] = [],
	): LegacyResourceTypeClassification => ({
		...base,
		status: "pending",
		reason,
		rule,
		unknownValues,
	});

	// Articles keep their own type whatever the fields say (#594, 4.5).
	if (input.isArticle) {
		return {
			...base,
			status: "classified",
			type: "articulo",
			reason: "auto",
			rule: "article",
		};
	}
	if (matchedValues.length === 0) return pending("missing", "no_values");

	// Conservative: one unrecognised value is enough to send it to curation.
	const unknownValues = matchedValues.filter(
		(value) => !Object.hasOwn(LEGACY_RESOURCE_TYPE_RULES, value),
	);
	if (unknownValues.length > 0) {
		return pending("unknown_value", "unknown_value", unknownValues);
	}

	const rules = matchedValues.map(
		(value) => LEGACY_RESOURCE_TYPE_RULES[value] as Rule,
	);
	const typed = rules.filter(
		(rule): rule is Extract<Rule, { kind: "types" | "methodology" }> =>
			rule.kind === "types" || rule.kind === "methodology",
	);
	if (typed.length === 0) {
		return pending("insufficient", "format_or_technology_only");
	}
	if (!typed.some((rule) => rule.kind === "types")) {
		return pending("insufficient", "methodology_only");
	}

	let candidates: readonly SelectableResourceTypeValue[] =
		typed[0]?.types ?? [];
	for (const rule of typed.slice(1)) {
		candidates = candidates.filter((type) => rule.types.includes(type));
	}
	if (candidates.length === 0) {
		return pending("conflicting", "conflicting_values");
	}
	const [type] = candidates;
	if (candidates.length > 1 || !type) {
		return pending("insufficient", "ambiguous_conditional");
	}
	return {
		...base,
		status: "classified",
		type,
		reason: "auto",
		rule: typed.every(
			(rule) => rule.kind === "types" && rule.types.length === 1,
		)
			? "unconditional"
			: "combined",
	};
}
