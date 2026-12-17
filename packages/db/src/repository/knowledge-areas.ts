import {
	and,
	asc,
	eq,
	gt,
	ilike,
	inArray,
	isNotNull,
	isNull,
	or,
	sql,
} from "drizzle-orm";
import {
	KEYWORD_AREA_REVIEW_CANDIDATES,
	KNOWLEDGE_AREA_BLOCKS,
	KNOWLEDGE_AREA_FIELD,
	KNOWLEDGE_AREA_MESSAGES,
	KNOWLEDGE_AREA_SEED,
	type KnowledgeAreaInput,
	MAX_KNOWLEDGE_AREAS,
	normalizeKnowledgeAreaKey,
	PROFESSIONAL_FAMILIES,
	PROFESSIONAL_FAMILY_CATEGORY_ID,
	PROFESSIONAL_FAMILY_FIELD,
	type ProfessionalFamily,
	validateKnowledgeAreaInput,
	validateKnowledgeAreaSelection,
	validateProfessionalFamilySelection,
} from "../knowledge-areas.ts";
import {
	knowledgeAreas,
	resourceKnowledgeAreas,
	resourceProfessionalFamilies,
	legacyAreaReviews as reviews,
} from "../schema/knowledge-areas.ts";
import {
	resourceEducationalAreas,
	resourceSubjects,
	resources,
} from "../schema/resources.ts";
import { resourceTags, tags } from "../schema/tags.ts";
import { tagSlugFromLabel } from "../tags/normalize.ts";
import { validateResourceUpdateForStatus } from "../validation.ts";
import type { DrizzleDB } from "./shared.ts";

export interface KnowledgeAreaRecord {
	id: string;
	label: string;
	description: string | null;
	blockId: string;
	position: number;
	active: boolean;
	/** Recursos asociados, también los no publicados. */
	usageCount: number;
}

export type ResourceKnowledgeArea = Pick<
	KnowledgeAreaRecord,
	"id" | "label" | "blockId" | "active"
>;

type AreaResult =
	| { status: "invalid"; message: string }
	| { status: "not_found" }
	| { status: "duplicate"; area: KnowledgeAreaRecord }
	| { status: "created" | "updated"; area: KnowledgeAreaRecord };

const BLOCK_ORDER = new Map(
	KNOWLEDGE_AREA_BLOCKS.map((block, index) => [block.id, index]),
);

/** Error que las rutas CRUD devuelven como 400 con el campo afectado. */
function badRequest(message: string, field?: string): Error {
	return Object.assign(new Error(message), { status: 400, field });
}

const usageCountSql = sql<number>`(select count(*)::int from resource_knowledge_areas rka where rka.area_id = ${knowledgeAreas.id})`;

/**
 * Catálogo de áreas en el orden de los bloques y, dentro de cada uno, por
 * posición y denominación. Sin `includeInactive` solo devuelve las activas
 * (las que se ofrecen para nuevas selecciones).
 */
export async function listKnowledgeAreas(
	db: DrizzleDB,
	opts: { includeInactive?: boolean } = {},
): Promise<KnowledgeAreaRecord[]> {
	const rows = await db
		.select({
			id: knowledgeAreas.id,
			label: knowledgeAreas.label,
			description: knowledgeAreas.description,
			blockId: knowledgeAreas.blockId,
			position: knowledgeAreas.position,
			active: knowledgeAreas.active,
			usageCount: usageCountSql,
		})
		.from(knowledgeAreas)
		.where(opts.includeInactive ? undefined : eq(knowledgeAreas.active, true))
		.orderBy(asc(knowledgeAreas.position), asc(knowledgeAreas.label));
	return rows
		.map((row) => ({ ...row, usageCount: Number(row.usageCount) }))
		.sort(
			(a, b) =>
				(BLOCK_ORDER.get(a.blockId) ?? 99) - (BLOCK_ORDER.get(b.blockId) ?? 99),
		);
}

export async function getKnowledgeArea(
	db: DrizzleDB,
	id: string,
): Promise<KnowledgeAreaRecord | null> {
	const [row] = await db
		.select({
			id: knowledgeAreas.id,
			label: knowledgeAreas.label,
			description: knowledgeAreas.description,
			blockId: knowledgeAreas.blockId,
			position: knowledgeAreas.position,
			active: knowledgeAreas.active,
			usageCount: usageCountSql,
		})
		.from(knowledgeAreas)
		.where(eq(knowledgeAreas.id, id));
	return row ? { ...row, usageCount: Number(row.usageCount) } : null;
}

/** Área con la misma denominación normalizada, activa o no, salvo `exceptId`. */
async function findAreaByLabel(
	db: DrizzleDB,
	label: string,
	exceptId?: string,
): Promise<KnowledgeAreaRecord | null> {
	const key = normalizeKnowledgeAreaKey(label);
	const match = (await listKnowledgeAreas(db, { includeInactive: true })).find(
		(area) =>
			area.id !== exceptId && normalizeKnowledgeAreaKey(area.label) === key,
	);
	return match ?? null;
}

async function allocateAreaId(db: DrizzleDB, label: string): Promise<string> {
	const base = tagSlugFromLabel(label);
	for (let suffix = 1; ; suffix++) {
		const candidate = suffix === 1 ? base : `${base}-${suffix}`;
		const [taken] = await db
			.select({ id: knowledgeAreas.id })
			.from(knowledgeAreas)
			.where(eq(knowledgeAreas.id, candidate));
		if (!taken) return candidate;
	}
}

/**
 * Alta de un área (admin/curator). El id sale de la denominación y no cambia
 * después. Rechaza una denominación normalizada repetida, también frente a
 * áreas desactivadas; el índice único cubre dos altas simultáneas.
 */
export async function createKnowledgeArea(
	db: DrizzleDB,
	input: KnowledgeAreaInput & { createdBy: string },
): Promise<AreaResult> {
	const parsed = validateKnowledgeAreaInput(input);
	if (!parsed.ok) return { status: "invalid", message: parsed.message };
	const {
		label,
		description = null,
		blockId,
	} = parsed.value as {
		label: string;
		description?: string | null;
		blockId: string;
	};

	const existing = await findAreaByLabel(db, label);
	if (existing) return { status: "duplicate", area: existing };

	const [last] = await db
		.select({
			position: sql<number>`coalesce(max(${knowledgeAreas.position}), -1)`,
		})
		.from(knowledgeAreas);
	const id = await allocateAreaId(db, label);
	const inserted = await db
		.insert(knowledgeAreas)
		.values({
			id,
			label,
			description,
			blockId,
			position: Number(last?.position ?? -1) + 1,
			createdBy: input.createdBy,
		})
		.onConflictDoNothing()
		.returning({ id: knowledgeAreas.id });
	if (inserted.length === 0) {
		const raced = await findAreaByLabel(db, label);
		if (!raced) throw new Error("No se pudo crear el área de conocimiento");
		return { status: "duplicate", area: raced };
	}
	const area = await getKnowledgeArea(db, id);
	if (!area) throw new Error("No se pudo crear el área de conocimiento");
	return { status: "created", area };
}

/**
 * Edita denominación, descripción, bloque o estado. El id se conserva, así
 * que las asociaciones con recursos no cambian. Desactivar no borra nada.
 */
export async function updateKnowledgeArea(
	db: DrizzleDB,
	id: string,
	input: KnowledgeAreaInput & { active?: unknown },
): Promise<AreaResult> {
	const current = await getKnowledgeArea(db, id);
	if (!current) return { status: "not_found" };
	const parsed = validateKnowledgeAreaInput(input, true);
	if (!parsed.ok) return { status: "invalid", message: parsed.message };
	if (input.active !== undefined && typeof input.active !== "boolean") {
		return {
			status: "invalid",
			message: "El estado debe ser verdadero o falso",
		};
	}

	if (parsed.value.label !== undefined) {
		const existing = await findAreaByLabel(db, parsed.value.label, id);
		if (existing) return { status: "duplicate", area: existing };
	}

	const changes = {
		...parsed.value,
		...(input.active === undefined ? {} : { active: input.active as boolean }),
	};
	if (Object.keys(changes).length > 0) {
		await db
			.update(knowledgeAreas)
			.set({ ...changes, updatedAt: new Date() })
			.where(eq(knowledgeAreas.id, id));
	}
	const area = await getKnowledgeArea(db, id);
	if (!area) return { status: "not_found" };
	return { status: "updated", area };
}

/** Áreas de un recurso, también las desactivadas (se marcan en edición). */
export async function listResourceKnowledgeAreas(
	db: DrizzleDB,
	resourceId: string,
): Promise<ResourceKnowledgeArea[]> {
	return db
		.select({
			id: knowledgeAreas.id,
			label: knowledgeAreas.label,
			blockId: knowledgeAreas.blockId,
			active: knowledgeAreas.active,
		})
		.from(resourceKnowledgeAreas)
		.innerJoin(
			knowledgeAreas,
			eq(resourceKnowledgeAreas.areaId, knowledgeAreas.id),
		)
		.where(eq(resourceKnowledgeAreas.resourceId, resourceId))
		.orderBy(asc(knowledgeAreas.label));
}

async function currentResourceAreaIds(
	db: DrizzleDB,
	resourceId: string | null,
): Promise<string[]> {
	if (!resourceId) return [];
	return (await listResourceKnowledgeAreas(db, resourceId)).map(
		(area) => area.id,
	);
}

/**
 * Valida una selección de áreas sin escribir nada: como máximo 3, del
 * catálogo y activas, salvo las desactivadas que el recurso ya tenía (en un
 * alta, `resourceId` es null y no vale ninguna). Lanza un Error con
 * `status: 400` y `field`.
 */
export async function assertResourceKnowledgeAreaIds(
	db: DrizzleDB,
	resourceId: string | null,
	areaIds: unknown,
	keep?: readonly string[],
): Promise<string[]> {
	const selection = validateKnowledgeAreaSelection(areaIds);
	if (!selection.ok) throw badRequest(selection.message, KNOWLEDGE_AREA_FIELD);
	if (selection.ids.length === 0) return [];
	const current = keep ?? (await currentResourceAreaIds(db, resourceId));
	const found = await db
		.select({ id: knowledgeAreas.id, active: knowledgeAreas.active })
		.from(knowledgeAreas)
		.where(inArray(knowledgeAreas.id, selection.ids));
	if (found.length !== selection.ids.length) {
		throw badRequest(KNOWLEDGE_AREA_MESSAGES.unknownArea, KNOWLEDGE_AREA_FIELD);
	}
	if (found.some((area) => !area.active && !current.includes(area.id))) {
		throw badRequest(
			KNOWLEDGE_AREA_MESSAGES.inactiveArea,
			KNOWLEDGE_AREA_FIELD,
		);
	}
	return selection.ids;
}

/**
 * Sustituye las áreas del recurso (máximo 3). Un área desactivada solo se
 * acepta si el recurso ya la tenía. Lanza un Error con `status: 400`.
 */
export async function setResourceKnowledgeAreas(
	db: DrizzleDB,
	resourceId: string,
	areaIds: unknown,
): Promise<void> {
	const ids = await assertResourceKnowledgeAreaIds(db, resourceId, areaIds);
	await writeResourceKnowledgeAreas(db, resourceId, ids);
}

/** Escribe una selección ya validada con {@link assertResourceKnowledgeAreaIds}. */
export async function writeResourceKnowledgeAreas(
	db: DrizzleDB,
	resourceId: string,
	areaIds: readonly string[],
): Promise<void> {
	const current = await currentResourceAreaIds(db, resourceId);
	const toRemove = current.filter((id) => !areaIds.includes(id));
	const toAdd = areaIds.filter((id) => !current.includes(id));
	if (toRemove.length > 0) {
		await db
			.delete(resourceKnowledgeAreas)
			.where(
				and(
					eq(resourceKnowledgeAreas.resourceId, resourceId),
					inArray(resourceKnowledgeAreas.areaId, toRemove),
				),
			);
	}
	if (toAdd.length > 0) {
		await db
			.insert(resourceKnowledgeAreas)
			.values(toAdd.map((areaId) => ({ resourceId, areaId })))
			.onConflictDoNothing();
	}
}

export async function listResourceProfessionalFamilies(
	db: DrizzleDB,
	resourceId: string,
): Promise<string[]> {
	const rows = await db
		.select({ familyId: resourceProfessionalFamilies.familyId })
		.from(resourceProfessionalFamilies)
		.where(eq(resourceProfessionalFamilies.resourceId, resourceId))
		.orderBy(asc(resourceProfessionalFamilies.familyId));
	return rows.map((row) => row.familyId);
}

/** Familias del recurso con su denominación, en el orden de la lista oficial. */
export async function listResourceProfessionalFamilyRecords(
	db: DrizzleDB,
	resourceId: string,
): Promise<ProfessionalFamily[]> {
	const ids = new Set(await listResourceProfessionalFamilies(db, resourceId));
	return PROFESSIONAL_FAMILIES.filter((family) => ids.has(family.id)).map(
		(family) => ({ ...family }),
	);
}

async function storedCategoryIds(
	db: DrizzleDB,
	resourceId: string,
): Promise<string[]> {
	const rows = await db
		.select({ categoryId: resourceEducationalAreas.categoryId })
		.from(resourceEducationalAreas)
		.where(eq(resourceEducationalAreas.resourceId, resourceId));
	return rows.map((row) => row.categoryId);
}

/**
 * Familias que hay que guardar en un alta o una edición, sin escribir nada.
 * Se cruzan con FP usando la categorización nueva si llega en la misma
 * petición (`categoryIds`) o, si no, con la guardada. Si la categorización
 * nueva quita FP, devuelve `[]` aunque no lleguen familias: un recurso que ya
 * no es de FP no conserva familias (#448). `undefined` = no se tocan.
 */
export async function resolveResourceProfessionalFamilies(
	db: DrizzleDB,
	resourceId: string | null,
	familyIds: unknown,
	categoryIds: readonly string[] | undefined,
): Promise<string[] | undefined> {
	if (familyIds === undefined) {
		if (categoryIds === undefined) return undefined;
		return categoryIds.includes(PROFESSIONAL_FAMILY_CATEGORY_ID)
			? undefined
			: [];
	}
	const categories =
		categoryIds ?? (resourceId ? await storedCategoryIds(db, resourceId) : []);
	const selection = validateProfessionalFamilySelection(familyIds, categories);
	if (!selection.ok) {
		throw badRequest(selection.message, PROFESSIONAL_FAMILY_FIELD);
	}
	return selection.ids;
}

/**
 * Sustituye las familias profesionales del recurso. Solo se admiten si el
 * recurso está clasificado en Formación Profesional (#380). Lanza un Error
 * con `status: 400`.
 */
export async function setResourceProfessionalFamilies(
	db: DrizzleDB,
	resourceId: string,
	familyIds: unknown,
): Promise<void> {
	// `null` en vez de `undefined`: aquí la lista es obligatoria.
	const ids = await resolveResourceProfessionalFamilies(
		db,
		resourceId,
		familyIds ?? null,
		undefined,
	);
	await writeResourceProfessionalFamilies(db, resourceId, ids ?? []);
}

/** Escribe una selección ya resuelta con {@link resolveResourceProfessionalFamilies}. */
export async function writeResourceProfessionalFamilies(
	db: DrizzleDB,
	resourceId: string,
	familyIds: readonly string[],
): Promise<void> {
	await db
		.delete(resourceProfessionalFamilies)
		.where(eq(resourceProfessionalFamilies.resourceId, resourceId));
	if (familyIds.length > 0) {
		await db
			.insert(resourceProfessionalFamilies)
			.values(familyIds.map((familyId) => ({ resourceId, familyId })));
	}
}

export interface KeywordAreaCrossingKeyword {
	id: string;
	label: string;
	retired: boolean;
	/** Recursos que tienen la palabra clave. */
	resources: number;
}

export interface KeywordAreaCrossing {
	/** Misma denominación normalizada que un área: se proponen para retirar. */
	identical: Array<{
		keyword: KeywordAreaCrossingKeyword;
		area: { id: string; label: string };
	}>;
	/** Parecidas a un área: decide producto (KEYWORD_AREA_REVIEW_CANDIDATES). */
	review: Array<{
		keyword: KeywordAreaCrossingKeyword;
		areas: Array<{ id: string; label: string }>;
	}>;
	/** Sin área equivalente: siguen como palabra clave (p. ej. Flamenco). */
	keep: KeywordAreaCrossingKeyword[];
}

/**
 * Cruza el catálogo de palabras clave con el de áreas (#384, #448). No
 * escribe nada: es la base del informe en seco y de la retirada.
 */
export async function crossKeywordCatalogWithAreas(
	db: DrizzleDB,
): Promise<KeywordAreaCrossing> {
	const keywords = await db
		.select({
			id: tags.id,
			label: tags.label,
			retiredAt: tags.retiredAt,
			resources: sql<number>`(select count(*)::int from ${resourceTags} rt where rt.tag_id = ${tags.id})`,
		})
		.from(tags)
		.where(and(eq(tags.catalog, true), isNull(tags.canonicalTagId)))
		.orderBy(asc(tags.label));
	const areas = await listKnowledgeAreas(db, { includeInactive: true });
	const areaByKey = new Map(
		areas.map((area) => [normalizeKnowledgeAreaKey(area.label), area]),
	);
	const areaById = new Map(areas.map((area) => [area.id, area]));

	const crossing: KeywordAreaCrossing = { identical: [], review: [], keep: [] };
	for (const row of keywords) {
		const keyword = {
			id: row.id,
			label: row.label,
			retired: row.retiredAt !== null,
			resources: Number(row.resources),
		};
		const area = areaByKey.get(normalizeKnowledgeAreaKey(row.label));
		if (area) {
			crossing.identical.push({
				keyword,
				area: { id: area.id, label: area.label },
			});
			continue;
		}
		const candidates = (KEYWORD_AREA_REVIEW_CANDIDATES[row.id] ?? [])
			.map((id) => areaById.get(id))
			.filter((candidate) => candidate !== undefined)
			.map((candidate) => ({ id: candidate.id, label: candidate.label }));
		if (candidates.length > 0) {
			crossing.review.push({ keyword, areas: candidates });
		} else {
			crossing.keep.push(keyword);
		}
	}
	return crossing;
}

/**
 * Retira términos del catálogo de palabras clave: dejan de ofrecerse, pero
 * los recursos que ya los tienen los conservan. Idempotente. Devuelve los ids
 * que se han retirado en esta llamada.
 */
export async function retireCatalogKeywords(
	db: DrizzleDB,
	keywordIds: readonly string[],
): Promise<string[]> {
	if (keywordIds.length === 0) return [];
	const rows = await db
		.update(tags)
		.set({ retiredAt: new Date(), updatedAt: new Date() })
		.where(
			and(
				inArray(tags.id, [...keywordIds]),
				eq(tags.catalog, true),
				isNull(tags.retiredAt),
			),
		)
		.returning({ id: tags.id });
	return rows.map((row) => row.id);
}

// #448: solo la semilla acordada y estas equivalencias, nunca nombres creados después.
const legacyAreas = new Map(
	KNOWLEDGE_AREA_SEED.map((a) => [normalizeKnowledgeAreaKey(a.label), a.id]),
);
for (const [label, id] of Object.entries({
	"Ciencias Biológicas": "biologia",
	"Artes Gráficas": "diseno-y-artes-graficas",
	Diseño: "diseno-y-artes-graficas",
	Deportes: "educacion-fisica-y-deporte",
	"Educación Física": "educacion-fisica-y-deporte",
	"Educación Cívica": "educacion-civica-y-etica",
	Ética: "educacion-civica-y-etica",
	"Informática y Tecnologías de la Información":
		"informatica-y-pensamiento-computacional",
	Tecnologías: "tecnologia",
	"Formación Empresarial": "empresa-y-emprendimiento",
	"Orientación Académica": "orientacion-academica-y-profesional",
	"Educación Ambiental": "educacion-ambiental-y-sostenibilidad",
	"Educación para el Consumo": "educacion-para-el-consumo-responsable",
	"Educación para la Paz": "educacion-para-la-paz-y-la-convivencia",
	"Ciencias de la Educación": "pedagogia-y-practica-docente",
}))
	legacyAreas.set(normalizeKnowledgeAreaKey(label), id);

export async function migrateLegacyAreas(db: DrizzleDB, apply: boolean) {
	const report = {
		processed: 0,
		missing: 0,
		pending: 0,
		mapped: 0,
		skipped: 0,
	};
	const active = new Set((await listKnowledgeAreas(db)).map((a) => a.id));
	let cursor = "";
	while (true) {
		const batch = await db
			.select({ id: resources.id })
			.from(resources)
			.where(
				and(
					eq(resources.importSource, "legacy-procomun"),
					isNull(resources.deletedAt),
					gt(resources.id, cursor),
				),
			)
			.orderBy(resources.id)
			.limit(200);
		if (!batch.length) return report;
		for (const { id } of batch) {
			cursor = id;
			await db.transaction(async (tx: DrizzleDB) => {
				const [row] = await tx
					.select({ id: resources.id })
					.from(resources)
					.where(and(eq(resources.id, id), isNull(resources.deletedAt)))
					.for("update");
				if (!row) return;
				const [previous] = await tx
					.select()
					.from(reviews)
					.where(eq(reviews.resourceId, id));
				if (previous) {
					report.skipped++;
					return;
				}
				const source = (
					await tx
						.select()
						.from(resourceSubjects)
						.where(eq(resourceSubjects.resourceId, id))
				)
					.map((r) => r.subject)
					.filter((v) => v.trim());
				const ids = new Set<string>();
				const unknown: string[] = [];
				for (const value of source) {
					const area = legacyAreas.get(normalizeKnowledgeAreaKey(value));
					if (area && active.has(area)) ids.add(area);
					else unknown.push(value);
				}
				const current = await currentResourceAreaIds(tx, id);
				const overflow = ids.size > MAX_KNOWLEDGE_AREAS;
				const areaIds = current.length ? current : overflow ? [] : [...ids];
				const reason = overflow
					? "Más de tres áreas"
					: unknown.length
						? "Revisar: " + unknown.join(", ")
						: !source.length && !current.length
							? "Sin dato de origen"
							: null;
				report.processed++;
				if (!source.length) report.missing++;
				if (reason) report.pending++;
				if (!current.length) report.mapped += areaIds.length;
				if (!apply) return;
				if (!current.length) await setResourceKnowledgeAreas(tx, id, areaIds);
				await tx
					.insert(reviews)
					.values({ resourceId: id, source, areaIds, reason });
			});
		}
	}
}
export async function pendingLegacyAreas(
	db: DrizzleDB,
	q: string,
	offset: number,
) {
	return db
		.select({
			resourceId: resources.id,
			title: resources.title,
			slug: resources.slug,
			source: reviews.source,
			reason: reviews.reason,
			reviewedAt: reviews.reviewedAt,
			areaIds: sql<
				string[]
			>`ARRAY(SELECT area_id FROM resource_knowledge_areas WHERE resource_id=${resources.id} ORDER BY area_id)`,
		})
		.from(reviews)
		.innerJoin(resources, eq(resources.id, reviews.resourceId))
		.where(
			and(
				isNull(resources.deletedAt),
				isNotNull(reviews.reason),
				or(
					ilike(resources.title, "%" + q + "%"),
					ilike(reviews.reason, "%" + q + "%"),
				),
			),
		)
		.orderBy(resources.id)
		.limit(21)
		.offset(offset);
}
/** Misma selección de áreas, sin importar el orden en que llegue. */
export function sameKnowledgeAreaIds(
	first: readonly string[],
	second: readonly string[],
): boolean {
	return (
		first.length === second.length &&
		first.every((areaId) => second.includes(areaId))
	);
}

/** Estado vigente de una revisión, para que el formulario pueda recargarla. */
export interface LegacyAreaReviewState {
	areas: string[];
	reason: string | null;
	reviewedAt: Date | null;
}

/** Error que la ruta de curación devuelve como 409 con la revisión vigente. */
function reviewConflict(
	message: string,
	current: LegacyAreaReviewState,
): Error {
	return Object.assign(new Error(message), { status: 409, ...current });
}

/** Misma versión de la revisión: la que se abrió frente a la guardada. */
function sameReviewVersion(expected: unknown, current: Date | null): boolean {
	if (expected === null) return current === null;
	if (typeof expected !== "string" || current === null) return false;
	return Date.parse(expected) === current.getTime();
}

export interface LegacyAreaReviewInput {
	reviewer: string;
	/**
	 * Base de la revisión tal como se abrió (#755): las áreas que mostraba y
	 * su `reviewedAt` (`null` si nadie la había guardado). Obligatoria en todo
	 * guardado, también al cerrar o al dejar solo un motivo.
	 */
	expectedAreas?: unknown;
	expectedReviewedAt?: unknown;
	/** `undefined` deja las áreas actuales: guardar solo el motivo no las toca. */
	areas?: unknown;
	reason: string | null;
}

/**
 * Guarda una revisión de curación (#448). Distingue un motivo de un cambio
 * explícito de áreas: sin `areas` conserva la clasificación vigente.
 *
 * Control optimista (#755): con el recurso bloqueado, el guardado solo se
 * aplica si la base enviada (`expectedAreas` y `expectedReviewedAt`) sigue
 * siendo la vigente. Si otra sesión guardó la revisión o cambió las áreas,
 * lanza un error con `status: 409` y el estado vigente para recargarla. Quitar
 * todas las áreas sigue la regla de la edición habitual
 * ({@link validateResourceUpdateForStatus}). Todo se comprueba antes de
 * escribir, así que un error no deja cambios a medias.
 */
export async function reviewLegacyAreas(
	db: DrizzleDB,
	id: string,
	input: LegacyAreaReviewInput,
): Promise<{ changed: boolean } | null> {
	return db.transaction(async (tx: DrizzleDB) => {
		const [resource] = await tx
			.select({ id: resources.id, editorialStatus: resources.editorialStatus })
			.from(resources)
			.where(and(eq(resources.id, id), isNull(resources.deletedAt)))
			.for("update");
		const [pending] = await tx
			.select()
			.from(reviews)
			.where(and(eq(reviews.resourceId, id), isNotNull(reviews.reason)));
		if (!resource || !pending) return null;

		if (
			input.expectedAreas === undefined ||
			input.expectedReviewedAt === undefined
		) {
			throw badRequest(
				KNOWLEDGE_AREA_MESSAGES.reviewReloadRequired,
				KNOWLEDGE_AREA_FIELD,
			);
		}
		const expected = validateKnowledgeAreaSelection(input.expectedAreas);
		if (!expected.ok) throw badRequest(expected.message, KNOWLEDGE_AREA_FIELD);

		const current = await currentResourceAreaIds(tx, id);
		if (
			!sameKnowledgeAreaIds(expected.ids, current) ||
			!sameReviewVersion(input.expectedReviewedAt, pending.reviewedAt)
		) {
			throw reviewConflict(KNOWLEDGE_AREA_MESSAGES.reviewChanged, {
				areas: current,
				reason: pending.reason,
				reviewedAt: pending.reviewedAt,
			});
		}

		let areaIds = current;
		let changed = false;
		if (input.areas !== undefined) {
			const requested = await assertResourceKnowledgeAreaIds(
				tx,
				id,
				input.areas,
			);
			// Enviar la misma selección no es una modificación.
			changed = !sameKnowledgeAreaIds(requested, current);
			if (changed) {
				const forStatus = validateResourceUpdateForStatus(
					{
						editorialStatus: resource.editorialStatus,
						knowledgeAreas: current,
					},
					{ knowledgeAreaIds: requested },
				);
				if (!forStatus.valid) {
					throw badRequest(
						forStatus.errors[0]?.message ??
							KNOWLEDGE_AREA_MESSAGES.requiredWhilePublished,
						KNOWLEDGE_AREA_FIELD,
					);
				}
				areaIds = requested;
			}
		}
		if (!areaIds.length && !input.reason) {
			throw badRequest("Selecciona al menos un área", KNOWLEDGE_AREA_FIELD);
		}
		if (changed) await writeResourceKnowledgeAreas(tx, id, areaIds);
		await tx
			.update(reviews)
			.set({
				reviewer: input.reviewer,
				reviewedAt: new Date(),
				areaIds,
				reason: input.reason,
			})
			.where(eq(reviews.resourceId, id));
		return { changed };
	});
}
