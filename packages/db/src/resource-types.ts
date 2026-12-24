export interface ResourceTypeDefinition {
	value: string;
	label: string;
}

/**
 * Concepts of the DCMI LRMI Learning Resource Type vocabulary
 * (https://www.dublincore.org/vocabs/learningResourceType/), keyed by their
 * original preferred label, with the Spanish label approved in #594 (section
 * 7 of the decision). The URIs use the concept anchors of the published page
 * (`activityPlan`; the page table also shows the typo `actvityPlan`).
 * `physical learning resource` is kept for completeness: no Procomún type
 * maps to it (#594, section 2).
 */
export const LRMI_LEARNING_RESOURCE_TYPES = {
	"activity plan": {
		uri: "http://purl.org/dcx/lrmi-vocabs/learningResourceType/activityPlan",
		labelEs: "Planificación de una actividad de aprendizaje",
	},
	assessment: {
		uri: "http://purl.org/dcx/lrmi-vocabs/learningResourceType/assessment",
		labelEs: "Prueba de evaluación",
	},
	"assessment item": {
		uri: "http://purl.org/dcx/lrmi-vocabs/learningResourceType/assessmentItem",
		labelEs: "Ítem de evaluación",
	},
	"educator curriculum guide": {
		uri: "http://purl.org/dcx/lrmi-vocabs/learningResourceType/educatorCurriculumGuide",
		labelEs: "Guía curricular para el profesorado",
	},
	"lesson plan": {
		uri: "http://purl.org/dcx/lrmi-vocabs/learningResourceType/lessonPlan",
		labelEs: "Planificación de una sesión",
	},
	"physical learning resource": {
		uri: "http://purl.org/dcx/lrmi-vocabs/learningResourceType/physicalLearningResource",
		labelEs: "Recurso físico de aprendizaje",
	},
	"recorded lesson": {
		uri: "http://purl.org/dcx/lrmi-vocabs/learningResourceType/recordedLesson",
		labelEs: "Registro de una clase",
	},
	"supporting document": {
		uri: "http://purl.org/dcx/lrmi-vocabs/learningResourceType/supportingDocument",
		labelEs: "Material didáctico de apoyo",
	},
	textbook: {
		uri: "http://purl.org/dcx/lrmi-vocabs/learningResourceType/textbook",
		labelEs: "Libro de texto",
	},
	"unit plan": {
		uri: "http://purl.org/dcx/lrmi-vocabs/learningResourceType/unitPlan",
		labelEs:
			"Planificación de una unidad didáctica o situación de aprendizaje (SdA)",
	},
} as const;

export type LrmiLearningResourceType =
	keyof typeof LRMI_LEARNING_RESOURCE_TYPES;

export interface CatalogueResourceType extends ResourceTypeDefinition {
	definition: string;
	/**
	 * Approximate, conditional LRMI correspondences (#594, section 1): the
	 * concept that applies depends on each resource. Never a 1:1 mapping, so
	 * it is documentation and interoperability data, not shown in the UI.
	 */
	lrmi: readonly LrmiLearningResourceType[];
}

/**
 * Catalogue of resource types approved in #594 (implemented in #793): the
 * only types offered when creating or editing a resource. Single source of
 * truth for forms, API, filters, importer and reports; `resources.resource_type`
 * is a varchar(100) without an enum (see validation.ts).
 *
 * «Pendiente de clasificación» is an internal curation mark, not an eighth
 * type: it never appears here.
 */
export const RESOURCE_TYPES = [
	{
		value: "situacion-de-aprendizaje",
		label: "Situación de aprendizaje",
		definition:
			"Propuesta contextualizada orientada al desarrollo de competencias mediante tareas, actividades y retos significativos vinculados al currículo.",
		lrmi: ["unit plan"],
	},
	{
		value: "propuesta-didactica",
		label: "Propuesta didáctica",
		definition:
			"Conjunto organizado de actividades de enseñanza y aprendizaje. Engloba unidades didácticas, secuencias didácticas y proyectos que no se identifiquen específicamente como SdA.",
		lrmi: ["unit plan", "lesson plan"],
	},
	{
		value: "actividad-didactica",
		label: "Actividad didáctica",
		definition:
			"Recurso autónomo diseñado para trabajar determinados aprendizajes mediante tareas, ejercicios, juegos, simulaciones o actividades interactivas.",
		lrmi: ["activity plan"],
	},
	{
		value: "evaluacion",
		label: "Recurso de evaluación",
		definition:
			"Material cuya finalidad principal sea valorar los aprendizajes. Incluye pruebas, cuestionarios, rúbricas, listas de cotejo y otros instrumentos de evaluación.",
		lrmi: ["assessment", "assessment item"],
	},
	{
		value: "guia-docente",
		label: "Guía docente",
		definition:
			"Material dirigido al profesorado que proporciona orientaciones para la planificación, implementación o mejora de la práctica educativa.",
		lrmi: ["educator curriculum guide", "lesson plan", "unit plan"],
	},
	{
		value: "material-de-consulta",
		label: "Material de consulta",
		definition:
			"Recurso destinado a explicar, ampliar o facilitar la comprensión de determinados contenidos. Incluye materiales explicativos, infografías, tutoriales y mapas conceptuales, entre otros.",
		lrmi: ["supporting document", "recorded lesson", "textbook"],
	},
	{
		// Procomún's own type (#446, #596). No mandatory LRMI equivalent; it may
		// relate to `supporting document` when it has an explicit didactic aim.
		value: "articulo",
		label: "Artículo",
		definition:
			"Publicación de carácter informativo, divulgativo, reflexivo o educativo.",
		lrmi: [],
	},
] as const satisfies readonly CatalogueResourceType[];

/**
 * Types used before the #594 catalogue. Existing resources keep them until
 * the mass reclassification (#793) and they stay valid and displayable
 * (filters, cards, reports), but forms no longer offer them for a new choice.
 * The current importer dictionary still assigns them (resource-type-map.ts).
 */
export const LEGACY_RESOURCE_TYPES = [
	{ value: "documento", label: "Documento" },
	{ value: "presentacion", label: "Presentación" },
	{ value: "video", label: "Vídeo" },
	{ value: "audio", label: "Audio" },
	{ value: "imagen", label: "Imagen" },
	{ value: "actividad-interactiva", label: "Actividad interactiva" },
	{ value: "secuencia-didactica", label: "Secuencia didáctica" },
	{ value: "ejercicio", label: "Ejercicio" },
	{ value: "proyecto", label: "Proyecto" },
	{ value: "infografia", label: "Infografía" },
	{ value: "mapa-conceptual", label: "Mapa conceptual" },
] as const satisfies readonly ResourceTypeDefinition[];

/** Every known type, selectable first: for filters, labels and reports. */
export const ALL_RESOURCE_TYPES: readonly ResourceTypeDefinition[] = [
	...RESOURCE_TYPES,
	...LEGACY_RESOURCE_TYPES,
];

export type SelectableResourceTypeValue =
	(typeof RESOURCE_TYPES)[number]["value"];

export type ResourceTypeValue =
	SelectableResourceTypeValue | (typeof LEGACY_RESOURCE_TYPES)[number]["value"];

/** Values of every known type (catalogue and legacy). */
export const RESOURCE_TYPE_VALUES: readonly ResourceTypeValue[] =
	ALL_RESOURCE_TYPES.map((type) => type.value as ResourceTypeValue);

/** Values offered for a new choice in create and edit forms. */
export const SELECTABLE_RESOURCE_TYPE_VALUES: readonly SelectableResourceTypeValue[] =
	RESOURCE_TYPES.map((type) => type.value);

export function isLegacyResourceType(value: string): boolean {
	return LEGACY_RESOURCE_TYPES.some((type) => type.value === value);
}

/** Label of a known type; an unknown stored value is returned as is. */
export function resourceTypeLabel(value: string): string {
	return (
		ALL_RESOURCE_TYPES.find((type) => type.value === value)?.label ?? value
	);
}

/** Label for the admin panel and its CSV files: a blank type is «Sin tipo». */
export function resourceTypeDisplayName(
	value: string | null | undefined,
): string {
	return value?.trim() ? resourceTypeLabel(value) : "Sin tipo";
}
