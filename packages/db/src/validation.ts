import { validateEducationalAssignments } from "./educational-areas.ts";
import {
	educationalCategoryIdsOf,
	KNOWLEDGE_AREA_FIELD,
	KNOWLEDGE_AREA_MESSAGES,
	PROFESSIONAL_FAMILY_FIELD,
	validateKnowledgeAreaSelection,
	validateProfessionalFamilyList,
	validateProfessionalFamilySelection,
} from "./knowledge-areas.ts";

export const VALID_TAXONOMY_TYPES = [
	"category",
	"tag",
	"subject",
	"level",
	"resource-type",
	"language",
	"license",
] as const;
export type TaxonomyType = (typeof VALID_TAXONOMY_TYPES)[number];

export const VALID_STATUSES = [
	"draft",
	"review",
	"changes_requested",
	"rejected",
	"published",
	"archived",
] as const;
export type EditorialStatus = (typeof VALID_STATUSES)[number];

export const VALID_LANGUAGES = [
	"es",
	"en",
	"ca",
	"eu",
	"gl",
	"fr",
	"pt",
	"de",
	"it",
] as const;

export const VALID_LICENSES = [
	"cc-by",
	"cc-by-sa",
	"cc-by-nc",
	"cc-by-nc-sa",
	"cc-by-nc-nd",
	"cc-by-nd",
	"cc0",
] as const;

/**
 * Licencia por defecto de la plataforma: la que preseleccionan el alta y la
 * edición de recursos (NuevoPage, ResourceFormIsland, EditarPageBase) y la
 * del borrador vacío de `POST /admin/resources/draft`.
 * El importador legacy la asigna a los artículos, que no traen licencia (#446).
 */
export const DEFAULT_LICENSE: (typeof VALID_LICENSES)[number] = "cc-by";

export interface ValidationError {
	field: string;
	message: string;
}

export interface ValidationResult {
	valid: boolean;
	errors: ValidationError[];
}

function isNonEmptyString(v: unknown): v is string {
	return typeof v === "string" && v.trim().length > 0;
}

function isStringArray(v: unknown): v is string[] {
	return Array.isArray(v) && v.every((i) => typeof i === "string");
}

export const MAX_OTHER_AUTHORS_LENGTH = 1000;

// «Otros autores» (issue #417): texto libre opcional; vacío equivale a no tenerlo.
function validateOtherAuthors(value: unknown): ValidationError[] {
	if (value === undefined || value === null) return [];
	if (typeof value !== "string") {
		return [
			{ field: "otherAuthors", message: "Los otros autores deben ser texto" },
		];
	}
	if (value.length > MAX_OTHER_AUTHORS_LENGTH) {
		return [
			{
				field: "otherAuthors",
				message: `Los otros autores no pueden superar ${MAX_OTHER_AUTHORS_LENGTH} caracteres`,
			},
		];
	}
	return [];
}

/**
 * Áreas de conocimiento y familias profesionales (issue #448): la forma de la
 * selección. Que existan y estén activas lo comprueba el repositorio. En la
 * edición, si el cuerpo no trae la categorización, el cruce de las familias
 * con FP también lo hace el repositorio con la guardada.
 */
function validateKnowledgeClassification(
	b: Record<string, unknown>,
	creating: boolean,
): ValidationError[] {
	const errors: ValidationError[] = [];
	if (b.knowledgeAreaIds !== undefined) {
		const areas = validateKnowledgeAreaSelection(b.knowledgeAreaIds);
		if (!areas.ok) {
			errors.push({ field: KNOWLEDGE_AREA_FIELD, message: areas.message });
		}
	}
	if (b.professionalFamilyIds !== undefined) {
		const families =
			b.educationalAreas === undefined && !creating
				? validateProfessionalFamilyList(b.professionalFamilyIds)
				: validateProfessionalFamilySelection(
						b.professionalFamilyIds,
						educationalCategoryIdsOf(b.educationalAreas),
					);
		if (!families.ok) {
			errors.push({
				field: PROFESSIONAL_FAMILY_FIELD,
				message: families.message,
			});
		}
	}
	return errors;
}

export function validateCreateResource(body: unknown): ValidationResult {
	const errors: ValidationError[] = [];
	if (!body || typeof body !== "object") {
		return {
			valid: false,
			errors: [
				{ field: "body", message: "El cuerpo de la petición es obligatorio" },
			],
		};
	}
	const b = body as Record<string, unknown>;

	if (!isNonEmptyString(b.title)) {
		errors.push({ field: "title", message: "El título es obligatorio" });
	} else if (b.title.length > 500) {
		errors.push({
			field: "title",
			message: "El título no puede superar 500 caracteres",
		});
	}

	if (!isNonEmptyString(b.description)) {
		errors.push({
			field: "description",
			message: "La descripción es obligatoria",
		});
	} else if (b.description.length > 5000) {
		errors.push({
			field: "description",
			message: "La descripción no puede superar 5000 caracteres",
		});
	}

	if (!isNonEmptyString(b.language)) {
		errors.push({ field: "language", message: "El idioma es obligatorio" });
	} else if (
		!VALID_LANGUAGES.includes(b.language as (typeof VALID_LANGUAGES)[number])
	) {
		errors.push({
			field: "language",
			message: `Idioma no válido. Valores permitidos: ${VALID_LANGUAGES.join(", ")}`,
		});
	}

	if (!isNonEmptyString(b.license)) {
		errors.push({ field: "license", message: "La licencia es obligatoria" });
	} else if (
		!VALID_LICENSES.includes(b.license as (typeof VALID_LICENSES)[number])
	) {
		errors.push({
			field: "license",
			message: `Licencia no válida. Valores permitidos: ${VALID_LICENSES.join(", ")}`,
		});
	}

	if (!isNonEmptyString(b.resourceType)) {
		errors.push({
			field: "resourceType",
			message: "El tipo de recurso es obligatorio",
		});
	}

	if (b.author !== undefined && typeof b.author !== "string") {
		errors.push({ field: "author", message: "El autor debe ser texto" });
	} else if (!isNonEmptyString(b.author)) {
		errors.push({ field: "author", message: "El autor es obligatorio" });
	} else if (b.author.length > 500) {
		errors.push({
			field: "author",
			message: "El autor no puede superar 500 caracteres",
		});
	}

	errors.push(...validateOtherAuthors(b.otherAuthors));

	if (b.keywords !== undefined && typeof b.keywords !== "string") {
		errors.push({
			field: "keywords",
			message: "Las palabras clave deben ser texto",
		});
	} else if (typeof b.keywords === "string" && b.keywords.length > 1000) {
		errors.push({
			field: "keywords",
			message: "Las palabras clave no pueden superar 1000 caracteres",
		});
	}

	if (b.publisher !== undefined && typeof b.publisher !== "string") {
		errors.push({ field: "publisher", message: "El editor debe ser texto" });
	}

	if (b.subjects !== undefined && !isStringArray(b.subjects)) {
		errors.push({
			field: "subjects",
			message: "Las materias deben ser un array de texto",
		});
	}

	if (b.levels !== undefined && !isStringArray(b.levels)) {
		errors.push({
			field: "levels",
			message: "Los niveles deben ser un array de texto",
		});
	}

	if (b.educationalAreas !== undefined) {
		errors.push(...validateEducationalAssignments(b.educationalAreas));
	}

	errors.push(...validateKnowledgeClassification(b, true));

	return { valid: errors.length === 0, errors };
}

/** Estados que exigen el recurso completo (issue #408). */
export const STATUSES_REQUIRING_COMPLETE_RESOURCE: readonly string[] = [
	"review",
	"published",
];

/** Campos que el alta exige y que se vuelven a comprobar al cambiar de estado. */
const REQUIRED_RESOURCE_FIELDS = [
	"title",
	"description",
	"language",
	"license",
	"resourceType",
	"author",
] as const;

/**
 * Comprueba un recurso guardado antes de pasarlo a `status` (issue #408).
 * `review` y `published` exigen lo mismo que el alta y, además, al menos un
 * área de conocimiento (#448); `draft` y `archived`, nada. Lo importado no
 * pasa por aquí mientras no cambie de estado.
 */
export function validateResourceForStatus(
	resource: Partial<
		Record<(typeof REQUIRED_RESOURCE_FIELDS)[number], unknown>
	> & { knowledgeAreas?: readonly unknown[] },
	status: string,
): ValidationResult {
	if (!STATUSES_REQUIRING_COMPLETE_RESOURCE.includes(status)) {
		return { valid: true, errors: [] };
	}
	const payload: Record<string, unknown> = {};
	for (const field of REQUIRED_RESOURCE_FIELDS) {
		payload[field] = resource[field] ?? undefined;
	}
	const { errors } = validateCreateResource(payload);
	if (!resource.knowledgeAreas?.length) {
		errors.push({
			field: KNOWLEDGE_AREA_FIELD,
			message: KNOWLEDGE_AREA_MESSAGES.required,
		});
	}
	return { valid: errors.length === 0, errors };
}

/**
 * Al editar un recurso en revisión o publicado que ya tiene áreas, no se
 * puede dejar sin ninguna (#448): sería otra forma de saltarse la regla de
 * {@link validateResourceForStatus}. Un borrador sí puede vaciarlas, y un
 * publicado que nunca las tuvo (importado) se sigue editando sin elegirlas.
 */
export function validateResourceUpdateForStatus(
	current: {
		editorialStatus?: string | null;
		knowledgeAreas?: readonly unknown[];
	},
	body: Record<string, unknown>,
): ValidationResult {
	const clearsAreas =
		Array.isArray(body.knowledgeAreaIds) && body.knowledgeAreaIds.length === 0;
	if (
		clearsAreas &&
		STATUSES_REQUIRING_COMPLETE_RESOURCE.includes(
			current.editorialStatus ?? "",
		) &&
		(current.knowledgeAreas?.length ?? 0) > 0
	) {
		return {
			valid: false,
			errors: [
				{
					field: KNOWLEDGE_AREA_FIELD,
					message: KNOWLEDGE_AREA_MESSAGES.requiredWhilePublished,
				},
			],
		};
	}
	return { valid: true, errors: [] };
}

export function validateUpdateResource(body: unknown): ValidationResult {
	const errors: ValidationError[] = [];
	if (!body || typeof body !== "object") {
		return {
			valid: false,
			errors: [
				{ field: "body", message: "El cuerpo de la petición es obligatorio" },
			],
		};
	}
	const b = body as Record<string, unknown>;
	const updatableFields = [
		"title",
		"description",
		"language",
		"license",
		"resourceType",
		"author",
		"otherAuthors",
		"keywords",
		"publisher",
		"keywordIds",
		"educationalAreas",
		KNOWLEDGE_AREA_FIELD,
		PROFESSIONAL_FAMILY_FIELD,
	];
	const hasAtLeastOne = updatableFields.some((f) => b[f] !== undefined);
	if (!hasAtLeastOne) {
		return {
			valid: false,
			errors: [
				{
					field: "body",
					message: "Se requiere al menos un campo para actualizar",
				},
			],
		};
	}

	if (b.title !== undefined) {
		if (!isNonEmptyString(b.title)) {
			errors.push({
				field: "title",
				message: "El título no puede estar vacío",
			});
		} else if (b.title.length > 500) {
			errors.push({
				field: "title",
				message: "El título no puede superar 500 caracteres",
			});
		}
	}

	if (b.description !== undefined) {
		if (!isNonEmptyString(b.description)) {
			errors.push({
				field: "description",
				message: "La descripción no puede estar vacía",
			});
		} else if (b.description.length > 5000) {
			errors.push({
				field: "description",
				message: "La descripción no puede superar 5000 caracteres",
			});
		}
	}

	if (b.language !== undefined) {
		if (!isNonEmptyString(b.language)) {
			errors.push({
				field: "language",
				message: "El idioma no puede estar vacío",
			});
		} else if (
			!VALID_LANGUAGES.includes(b.language as (typeof VALID_LANGUAGES)[number])
		) {
			errors.push({
				field: "language",
				message: `Idioma no válido. Valores permitidos: ${VALID_LANGUAGES.join(", ")}`,
			});
		}
	}

	if (b.license !== undefined) {
		if (!isNonEmptyString(b.license)) {
			errors.push({
				field: "license",
				message: "La licencia no puede estar vacía",
			});
		} else if (
			!VALID_LICENSES.includes(b.license as (typeof VALID_LICENSES)[number])
		) {
			errors.push({
				field: "license",
				message: `Licencia no válida. Valores permitidos: ${VALID_LICENSES.join(", ")}`,
			});
		}
	}

	if (b.resourceType !== undefined && !isNonEmptyString(b.resourceType)) {
		errors.push({
			field: "resourceType",
			message: "El tipo de recurso no puede estar vacío",
		});
	}

	if (b.author !== undefined) {
		if (typeof b.author !== "string") {
			errors.push({ field: "author", message: "El autor debe ser texto" });
		} else if (!isNonEmptyString(b.author)) {
			errors.push({
				field: "author",
				message: "El autor no puede estar vacío",
			});
		} else if (b.author.length > 500) {
			errors.push({
				field: "author",
				message: "El autor no puede superar 500 caracteres",
			});
		}
	}

	errors.push(...validateOtherAuthors(b.otherAuthors));

	if (b.educationalAreas !== undefined) {
		errors.push(...validateEducationalAssignments(b.educationalAreas));
	}

	errors.push(...validateKnowledgeClassification(b, false));

	return { valid: errors.length === 0, errors };
}

export const ROLE_LEVELS: Record<string, number> = {
	reader: 0,
	author: 1,
	editor: 2,
	curator: 3,
	admin: 4,
} as const;

export function hasMinRole(
	role: string | null | undefined,
	minRole: keyof typeof ROLE_LEVELS,
) {
	return (ROLE_LEVELS[role ?? "reader"] ?? 0) >= (ROLE_LEVELS[minRole] ?? 0);
}

type ResourceAccessUser = { id: string; role?: string | null };
type ResourceAccessTarget = {
	createdBy?: string | null;
	assignedCuratorId?: string | null;
	editorialStatus?: string | null;
};

/**
 * Borrador privado de otro usuario (#460): un recurso en `draft` que no ha
 * creado `user`. Es trabajo del autor: solo lo ven él y el admin, no el curator.
 * `listResources({ hideOthersDraftsFor })` aplica la misma regla en SQL.
 */
export function isOthersPrivateDraft(
	user: ResourceAccessUser,
	resource: ResourceAccessTarget,
) {
	return resource.editorialStatus === "draft" && resource.createdBy !== user.id;
}

/**
 * Quién puede LEER un recurso (ficha pública, recomendados). Lo publicado lo
 * ve cualquiera; el resto, su creador, el admin y el curator salvo borradores
 * ajenos (#460).
 */
export function canViewResource(
	user: ResourceAccessUser | null,
	resource: ResourceAccessTarget,
) {
	if (resource.editorialStatus === "published") return true;
	if (!user) return false;
	if (hasMinRole(user.role, "admin")) return true;
	if (resource.createdBy === user.id) return true;
	if (hasMinRole(user.role, "curator")) {
		return !isOthersPrivateDraft(user, resource);
	}
	return false;
}

/** Quién puede GESTIONAR un recurso (backoffice: leer, editar, borrar, versiones). */
export function canManageResource(
	user: ResourceAccessUser,
	resource: ResourceAccessTarget,
) {
	if (hasMinRole(user.role, "admin")) return true;
	// El creador siempre puede gestionar su propio recurso, en cualquier estado
	// (DEF-221: un curator que crea un recurso debe poder ver/editar su borrador).
	if (hasMinRole(user.role, "author") && resource.createdBy === user.id) {
		return true;
	}
	// Un curator gestiona la cola de curación (recursos en revisión) y, además,
	// cualquier recurso que él mismo haya curado. Al cambiar el estado de un recurso
	// desde "review" queda registrado como assignedCuratorId (ver updateEditorialStatus),
	// por lo que debe conservar el acceso aunque el recurso ya no esté en revisión
	// (DEF-009 / #205: antes pasaba a "recurso no encontrado" tras publicarlo).
	// Excepción (#460): si lo devuelve a borrador, vuelve a ser privado del autor.
	if (hasMinRole(user.role, "curator")) {
		if (isOthersPrivateDraft(user, resource)) return false;
		return (
			resource.editorialStatus === "review" ||
			resource.assignedCuratorId === user.id
		);
	}
	return false;
}

/**
 * Who can open a resource in the backoffice and change its editorial status
 * (#496, 2026-12-22): whoever manages it and, while corrections are
 * requested, any curator, not only the one who asked for them. It grants no
 * editing, files or deletion: those stay with `canManageResource`. Which
 * transitions each role has is still decided by TRANSITION_RULES.
 */
export function canReviewResource(
	user: ResourceAccessUser,
	resource: ResourceAccessTarget,
) {
	if (canManageResource(user, resource)) return true;
	return (
		resource.editorialStatus === "changes_requested" &&
		hasMinRole(user.role, "curator")
	);
}

export const RESOURCE_IN_REVIEW_EDIT_MESSAGE =
	"El recurso está en revisión. Retíralo de la revisión para poder editarlo.";

export const RESOURCE_REVIEW_ONLY_MESSAGE =
	"Otra persona del equipo editorial pidió correcciones en este recurso. Puedes devolverlo a borrador, pero no editarlo.";

/**
 * #496 (2026-12-19): while a resource is in review its creator cannot change
 * it (metadata, files, .elpx, tags); they must withdraw it first. The
 * editorial team keeps editing as before: curator and admin manage any
 * resource in review regardless of who created it, so the lock only applies
 * to a creator below curator. A curator who can only review the resource
 * (`canReviewResource`, 2026-12-22) does not edit it either. Returns the
 * reason, or null if editing is allowed (permission to manage the resource is
 * checked separately).
 */
export function resourceEditLockError(
	user: ResourceAccessUser,
	resource: ResourceAccessTarget,
): string | null {
	if (canReviewResource(user, resource) && !canManageResource(user, resource)) {
		return RESOURCE_REVIEW_ONLY_MESSAGE;
	}
	if (resource.editorialStatus !== "review") return null;
	if (resource.createdBy !== user.id) return null;
	if (hasMinRole(user.role, "curator")) return null;
	return RESOURCE_IN_REVIEW_EDIT_MESSAGE;
}

export interface TransitionRule {
	to: EditorialStatus;
	/** Rol mínimo cuando no hay lista explícita de `roles`. */
	minRole?: string;
	/**
	 * Roles que pueden hacer la transición, sin jerarquía (#506: el editor no
	 * envía a revisión aunque esté por encima del author). Si está, manda sobre
	 * `minRole`.
	 */
	roles?: readonly string[];
	/** Roles que, aun llegando a `minRole`, no pueden hacer la transición. */
	excludedRoles?: readonly string[];
	/** Solo el creador del recurso (#496: el flujo de revisión es del author). */
	creatorOnly?: boolean;
	/** Si la decisión exige un motivo escrito (#496). */
	reason?: "required" | "optional";
	/**
	 * #496 (2026-12-19): requirement that replaces `reason` when the actor is
	 * the resource's creator, whatever their role. Withdrawing one's own
	 * submission needs no reason; the editorial team must give one.
	 */
	creatorReason?: "optional";
	/** Si la aprobación exige la lista de comprobación editorial. */
	reviewChecklist?: boolean;
}

export const TRANSITION_RULES: Record<string, TransitionRule[]> = {
	draft: [
		// Solo el author creador envía a revisión (#496, 2026-12-14). El editor
		// publica directamente y no envía a revisión (#506); curator y admin
		// tampoco inician la revisión.
		{
			to: "review",
			roles: ["author"],
			creatorOnly: true,
			excludedRoles: ["editor"],
		},
		{ to: "published", minRole: "editor" },
	],
	review: [
		// #496 (2026-12-19): the creator, the curator and the admin withdraw;
		// the reason is mandatory unless the creator withdraws their own.
		{
			to: "draft",
			roles: ["author", "curator", "admin"],
			reason: "required",
			creatorReason: "optional",
		},
		{
			to: "changes_requested",
			roles: ["curator", "admin"],
			reason: "required",
		},
		{ to: "rejected", roles: ["curator", "admin"], reason: "required" },
		{
			to: "published",
			roles: ["curator", "admin"],
			reviewChecklist: true,
		},
	],
	changes_requested: [
		{ to: "review", roles: ["author"], creatorOnly: true },
		// Review de #729: si el rol del creador cambia (p. ej. author → editor),
		// el recurso no puede quedarse atrapado. Volver a borrador sigue
		// disponible, pero no concede el reenvío a revisión, que es solo del
		// author creador (#496, #506).
		{
			to: "draft",
			roles: ["author", "editor", "curator", "admin"],
			reason: "required",
			creatorReason: "optional",
		},
	],
	// Rechazado es definitivo (#496, 2026-12-14): sin salidas.
	rejected: [],
	// Archivar es una decisión editorial con motivo (RF-2 y ADR-0049 punto 2).
	published: [{ to: "archived", minRole: "curator", reason: "required" }],
	// #496 (2026-12-19): restoring needs a reason from everyone.
	archived: [{ to: "draft", minRole: "curator", reason: "required" }],
};

export function validateTransition(
	currentStatus: string,
	newStatus: string,
	userRole: string,
): ValidationResult {
	const rules = TRANSITION_RULES[currentStatus];
	if (!rules) {
		return {
			valid: false,
			errors: [
				{
					field: "status",
					message: `Estado actual no válido: ${currentStatus}`,
				},
			],
		};
	}
	const rule = rules.find((r) => r.to === newStatus);
	if (!rule) {
		return {
			valid: false,
			errors: [
				{
					field: "status",
					message: `Transición no permitida: ${currentStatus} → ${newStatus}`,
				},
			],
		};
	}
	if (rule.roles && !rule.roles.includes(userRole)) {
		return {
			valid: false,
			errors: [
				{
					field: "status",
					message: `El rol ${userRole} no puede hacer esta transición: ${currentStatus} → ${newStatus}`,
				},
			],
		};
	}
	const userLevel = ROLE_LEVELS[userRole] ?? -1;
	const minLevel = ROLE_LEVELS[rule.minRole ?? "reader"] ?? 99;
	if (!rule.roles && userLevel < minLevel) {
		return {
			valid: false,
			errors: [
				{
					field: "status",
					message: `Rol insuficiente para esta transición. Se requiere: ${rule.minRole}`,
				},
			],
		};
	}
	const excluded = transitionExclusionError(currentStatus, newStatus, userRole);
	if (excluded) return { valid: false, errors: [excluded] };
	return { valid: true, errors: [] };
}

/** La regla que permite `currentStatus → newStatus`, si existe. */
export function transitionRule(
	currentStatus: string,
	newStatus: string,
): TransitionRule | undefined {
	return TRANSITION_RULES[currentStatus]?.find((rule) => rule.to === newStatus);
}

/**
 * Como {@link validateTransition}, pero mira también el recurso: la transición
 * con `creatorOnly` (enviar o reenviar a revisión) solo la hace su creador.
 */
export function validateEditorialTransition(
	currentStatus: string,
	newStatus: string,
	userRole: string,
	context: { userId?: string; createdBy?: string | null } = {},
): ValidationResult {
	const result = validateTransition(currentStatus, newStatus, userRole);
	if (!result.valid) return result;
	const rule = transitionRule(currentStatus, newStatus);
	if (rule?.creatorOnly && context.userId !== context.createdBy) {
		return {
			valid: false,
			errors: [
				{
					field: "status",
					message: "Solo el creador del recurso puede hacer esta transición",
				},
			],
		};
	}
	return { valid: true, errors: [] };
}

/**
 * Error si la regla de `currentStatus → newStatus` deja fuera a `userRole`
 * aunque llegue al rol mínimo (#506: el editor no envía a revisión).
 */
export function transitionExclusionError(
	currentStatus: string,
	newStatus: string,
	userRole: string,
): ValidationError | null {
	const rule = TRANSITION_RULES[currentStatus]?.find((r) => r.to === newStatus);
	if (!rule?.excludedRoles?.includes(userRole)) return null;
	return {
		field: "status",
		message: `El rol ${userRole} no puede hacer esta transición: ${currentStatus} → ${newStatus}`,
	};
}

/**
 * Si `userRole` puede llevar un recurso de `currentStatus` a `newStatus`. La
 * interfaz lo usa para no ofrecer transiciones que la API rechaza (#506).
 */
export function canTransition(
	currentStatus: string,
	newStatus: string,
	userRole: string,
): boolean {
	return validateTransition(currentStatus, newStatus, userRole).valid;
}

export function validateCollection(body: unknown): ValidationResult {
	const errors: ValidationError[] = [];
	if (!body || typeof body !== "object") {
		return {
			valid: false,
			errors: [
				{ field: "body", message: "El cuerpo de la petición es obligatorio" },
			],
		};
	}
	const b = body as Record<string, unknown>;
	if (!isNonEmptyString(b.title)) {
		errors.push({ field: "title", message: "El título es obligatorio" });
	} else if (b.title.length > 500) {
		errors.push({
			field: "title",
			message: "El título no puede superar 500 caracteres",
		});
	}
	if (!isNonEmptyString(b.description)) {
		errors.push({
			field: "description",
			message: "La descripción es obligatoria",
		});
	} else if (b.description.length > 5000) {
		errors.push({
			field: "description",
			message: "La descripción no puede superar 5000 caracteres",
		});
	}
	if (
		b.coverImageUrl !== undefined &&
		b.coverImageUrl !== null &&
		typeof b.coverImageUrl !== "string"
	) {
		errors.push({
			field: "coverImageUrl",
			message: "La imagen de portada debe ser una URL en texto",
		});
	} else if (
		typeof b.coverImageUrl === "string" &&
		b.coverImageUrl.length > 2000
	) {
		errors.push({
			field: "coverImageUrl",
			message: "La URL de portada no puede superar 2000 caracteres",
		});
	}
	// #486: sin esta comprobación se guardaba cualquier texto y la colección
	// desaparecía de los listados y de los filtros por estado. Las reglas de
	// transición por rol no se comprueban aquí.
	if (
		b.editorialStatus !== undefined &&
		!VALID_STATUSES.includes(b.editorialStatus as EditorialStatus)
	) {
		errors.push({
			field: "editorialStatus",
			message: `Estado no válido. Valores permitidos: ${VALID_STATUSES.join(", ")}`,
		});
	}
	// #613: quién puede cambiarla se decide en la ruta.
	if (
		b.visibility !== undefined &&
		!COLLECTION_VISIBILITIES.includes(b.visibility as CollectionVisibility)
	) {
		errors.push({
			field: "visibility",
			message: `Visibilidad no válida. Valores permitidos: ${COLLECTION_VISIBILITIES.join(", ")}`,
		});
	}
	return { valid: errors.length === 0, errors };
}

const UUID_RE =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function validateTaxonomy(body: unknown): ValidationResult {
	const errors: ValidationError[] = [];
	if (!body || typeof body !== "object") {
		return {
			valid: false,
			errors: [
				{ field: "body", message: "El cuerpo de la petición es obligatorio" },
			],
		};
	}
	const b = body as Record<string, unknown>;
	if (!isNonEmptyString(b.name)) {
		errors.push({ field: "name", message: "El nombre es obligatorio" });
	}
	if (
		b.type !== undefined &&
		isNonEmptyString(b.type) &&
		!VALID_TAXONOMY_TYPES.includes(b.type as TaxonomyType)
	) {
		errors.push({
			field: "type",
			message: `Tipo no válido. Valores permitidos: ${VALID_TAXONOMY_TYPES.join(", ")}`,
		});
	}
	if (b.parentId !== undefined && b.parentId !== null && b.parentId !== "") {
		if (typeof b.parentId !== "string" || !UUID_RE.test(b.parentId)) {
			errors.push({
				field: "parentId",
				message: "El ID del padre debe ser un UUID válido",
			});
		}
	}
	return { valid: errors.length === 0, errors };
}

export function validateStatus(status: unknown): ValidationResult {
	if (!isNonEmptyString(status)) {
		return {
			valid: false,
			errors: [{ field: "status", message: "El estado es obligatorio" }],
		};
	}
	if (!VALID_STATUSES.includes(status as EditorialStatus)) {
		return {
			valid: false,
			errors: [
				{
					field: "status",
					message: `Estado no válido. Valores permitidos: ${VALID_STATUSES.join(", ")}`,
				},
			],
		};
	}
	return { valid: true, errors: [] };
}

/** #613: visibilidad de una colección, separada del estado editorial. */
export const COLLECTION_VISIBILITIES = ["private", "public"] as const;
export type CollectionVisibility = (typeof COLLECTION_VISIBILITIES)[number];

type CollectionAccessTarget = {
	curatorId?: string | null;
	editorialStatus?: string | null;
	visibility?: string | null;
};

/**
 * #613: una colección sale al público si es pública y está publicada. El SQL
 * equivalente es `publicCollectionWhere()` del repositorio.
 */
export function isPublicCollection(collection: {
	visibility?: string | null;
	editorialStatus?: string | null;
}) {
	return (
		collection.visibility === "public" &&
		collection.editorialStatus === "published"
	);
}

/**
 * Colección privada de otra persona (#613). Sin visibilidad conocida se trata
 * como privada: mejor ocultar de más que enseñar lo que no toca.
 */
export function isOthersPrivateCollection(
	user: { id: string },
	collection: CollectionAccessTarget,
) {
	return collection.visibility !== "public" && collection.curatorId !== user.id;
}

/**
 * Quién gestiona una colección.
 *
 * - El admin, cualquiera.
 * - Su dueño (`curatorId`), la suya, sea cual sea su rol. Desde #613 también
 *   el reader, que crea colecciones privadas. En #432 ya valía para author y
 *   editor (itinerarios importados).
 * - El curator, las ajenas públicas que no estén en borrador: la cola de
 *   curación (revisión), las publicadas y las archivadas. Una privada ajena,
 *   nunca (#613); un borrador ajeno, tampoco (#538, como
 *   `canManageResource`/`isOthersPrivateDraft` en los recursos desde #460).
 *
 * `listCollections({ hideOthersDraftsFor, hidePrivateOf })` aplica lo mismo en
 * SQL para que el listado y esta comprobación no se desalineen. Crear, borrar
 * y cambiar el estado o la visibilidad tienen reglas propias: ver
 * `collectionDeleteError`, `collectionStatusChangeError` y
 * `collectionVisibilityChangeError`.
 */
export function canManageCollection(
	user: { id: string; role?: string },
	collection: CollectionAccessTarget,
) {
	if (hasMinRole(user.role, "admin")) return true;
	if (collection.curatorId === user.id) return true;
	if (hasMinRole(user.role, "curator")) {
		return (
			!isOthersPrivateCollection(user, collection) &&
			!isOthersPrivateCollectionDraft(user, collection)
		);
	}
	return false;
}

/** #613: solo el equipo editorial pone o cambia la visibilidad. */
export function canSetCollectionVisibility(user: { role?: string }) {
	return hasMinRole(user.role, "curator");
}

/**
 * #613: error si quien no es curator intenta cambiar la visibilidad, o null.
 * Mandar el valor que ya tiene no es un cambio.
 */
export function collectionVisibilityChangeError(
	user: { role?: string },
	from: string | null | undefined,
	to: string | undefined,
): string | null {
	if (to === undefined || to === from) return null;
	if (canSetCollectionVisibility(user)) return null;
	return "Solo el equipo editorial puede cambiar la visibilidad de una colección";
}

/**
 * #613: quién borra una colección que ya gestiona. Curator y admin, cualquiera;
 * el resto, solo sus privadas: una pública solo la borra el equipo editorial.
 */
export function collectionDeleteError(
	user: { role?: string },
	collection: { visibility?: string | null },
): string | null {
	if (hasMinRole(user.role, "curator")) return null;
	if (collection.visibility === "private") return null;
	return "Solo el equipo editorial puede borrar una colección pública";
}

/**
 * #432: el propietario que no es curator edita el contenido de su colección,
 * pero el estado editorial es del curator: solo puede mandar su borrador a
 * revisión, igual que el autor de un recurso. Publicar, archivar o devolver a
 * borrador lo hace el curator desde la cola. Devuelve el error, o null.
 *
 * #613: una colección privada no se manda a revisión (el flujo para
 * proponerla queda para otra fase). Si no se pasa la visibilidad, se aplica
 * solo la regla de #432.
 */
export function collectionStatusChangeError(
	user: { role?: string },
	from: string,
	to: string | undefined,
	visibility?: string | null,
): string | null {
	if (to === undefined || to === from) return null;
	if (hasMinRole(user.role, "curator")) return null;
	if (from === "draft" && to === "review") {
		return visibility === "private"
			? "Una colección privada no se puede enviar a revisión"
			: null;
	}
	return `Solo un curator puede cambiar el estado de una colección de ${from} a ${to}`;
}

/** Borrador de colección de otra persona (#538). */
export function isOthersPrivateCollectionDraft(
	user: { id: string },
	collection: { curatorId?: string | null; editorialStatus?: string | null },
) {
	return (
		collection.editorialStatus === "draft" && collection.curatorId !== user.id
	);
}
