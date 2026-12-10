import { and, asc, eq, inArray } from "drizzle-orm";
import {
	MAX_KNOWLEDGE_AREAS,
	normalizeKnowledgeAreaKey,
} from "../knowledge-areas.ts";
import { mapLegacyEducationalCategories } from "../legacy-import/educational-category-map.ts";
import type {
	LegacyItineraryMetadata,
	LegacyItineraryResourceRef,
	MappedLegacyItinerary,
} from "../legacy-import/itinerary.ts";
import { LEGACY_IMPORT_SYSTEM_USER_ID } from "../legacy-import/system-user.ts";
import {
	collectionKeywords,
	collectionKnowledgeAreas,
	collectionResources,
	collections,
	type LegacyImportedCollectionMetadata,
} from "../schema/collections.ts";
import { resources } from "../schema/resources.ts";
import {
	keywordIndex,
	MAX_KEYWORD_SELECTIONS,
	matchLegacyLabels,
	normalizeKeywordKey,
} from "../tags/keyword-catalog.ts";
import { getCollectionById } from "./collections.ts";
import { listKeywordCatalog } from "./keyword-catalog.ts";
import { listKnowledgeAreas } from "./knowledge-areas.ts";
import type { DrizzleDB } from "./shared.ts";

export interface MissingLegacyCollectionResource
	extends LegacyItineraryResourceRef {
	/** `not_imported`: no hay recurso con ese external_id; `deleted`: está dado de baja. */
	reason: "not_imported" | "deleted";
}

export type LegacyCollectionOwnerOutcome =
	/** A nombre de la cuenta del autor. */
	| "owner"
	/** Sin cuenta: a nombre del usuario de sistema, en borrador. */
	| "system"
	/** Estaba a nombre del sistema y ahora tiene cuenta: pasa a su nombre. */
	| "linked"
	/** Alguien la reasignó a mano: no se toca. */
	| "kept_owner";

export type LegacyCollectionMetadataIssues = Partial<
	Record<
		keyof LegacyItineraryMetadata,
		{
			unmatched?: number;
			ambiguous?: number;
			overLimit?: boolean;
			eleOutsideSpanish?: number;
		}
	>
>;

export async function loadLegacyCollectionMetadataCatalog(db: DrizzleDB) {
	const [terms, activeAreas] = await Promise.all([
		listKeywordCatalog(db),
		listKnowledgeAreas(db),
	]);
	const areas = new Map(
		activeAreas.map(({ id, label }) => [normalizeKnowledgeAreaKey(label), id]),
	);
	// Única equivalencia adicional: el plural del exportador (#615) y el
	// área vigente de Tecnología representan la misma denominación curricular.
	if (
		activeAreas.some(({ id }) => id === "tecnologia") &&
		!areas.has("tecnologias")
	) {
		areas.set("tecnologias", "tecnologia");
	}
	return { keywords: keywordIndex(terms), areas };
}

type MetadataCatalog = Awaited<
	ReturnType<typeof loadLegacyCollectionMetadataCatalog>
>;

/**
 * Lo que el origen trae por primera vez y la colección aún no tiene. Lo que
 * el importador ya ofreció (`offered`) no vuelve: si falta, es que se quitó a
 * mano (#628). `offered` sale ampliado salvo que no cupiera, para reintentarlo.
 */
function addCatalogMatches(
	current: string[],
	incoming: string[],
	offered: string[],
	max: number,
) {
	const fresh = [...new Set(incoming)].filter((id) => !offered.includes(id));
	const added = fresh.filter((id) => !current.includes(id));
	const overLimit = added.length > 0 && current.length + added.length > max;
	return {
		added: overLimit ? [] : added,
		overLimit,
		offered: overLimit ? offered : [...new Set([...offered, ...fresh])].sort(),
	};
}

/** Para comparar: jsonb no conserva el orden de las claves. */
function offeredKey(offered: LegacyImportedCollectionMetadata) {
	return JSON.stringify([
		offered.knowledgeAreaIds,
		offered.keywordIds,
		offered.educationalAreas,
	]);
}

const NOTHING_OFFERED: LegacyImportedCollectionMetadata = {
	knowledgeAreaIds: [],
	keywordIds: [],
	educationalAreas: false,
};

function resolveCollectionMetadata(
	metadata: LegacyItineraryMetadata,
	catalog: MetadataCatalog,
	current: Awaited<ReturnType<typeof getCollectionById>>,
	offered: LegacyImportedCollectionMetadata,
) {
	const issues: LegacyCollectionMetadataIssues = {};
	const areaKeys = [
		...new Set(metadata.knowledgeArea.map(normalizeKnowledgeAreaKey)),
	].filter(Boolean);
	const areaIds = areaKeys.flatMap((key) => catalog.areas.get(key) ?? []);
	const areas = addCatalogMatches(
		current?.knowledgeAreas.map(({ id }) => id) ?? [],
		areaIds,
		offered.knowledgeAreaIds,
		MAX_KNOWLEDGE_AREAS,
	);
	const unmatchedAreas = areaKeys.length - areaIds.length;
	if (unmatchedAreas || areas.overLimit) {
		issues.knowledgeArea = {
			...(unmatchedAreas ? { unmatched: unmatchedAreas } : {}),
			...(areas.overLimit ? { overLimit: true } : {}),
		};
	}

	const labels = matchLegacyLabels(metadata.labelsStr, catalog.keywords);
	const unmatchedLabels = new Set(labels.unmatched.map(normalizeKeywordKey))
		.size;
	const ambiguousLabels = new Set(labels.ambiguous.map(normalizeKeywordKey))
		.size;
	const keywords = addCatalogMatches(
		current?.catalogKeywords.map(({ id }) => id) ?? [],
		labels.ids,
		offered.keywordIds,
		MAX_KEYWORD_SELECTIONS,
	);
	if (unmatchedLabels || ambiguousLabels || keywords.overLimit) {
		issues.labelsStr = {
			...(unmatchedLabels ? { unmatched: unmatchedLabels } : {}),
			...(ambiguousLabels ? { ambiguous: ambiguousLabels } : {}),
			...(keywords.overLimit ? { overLimit: true } : {}),
		};
	}

	const contexts = mapLegacyEducationalCategories(
		metadata.learningContext,
		current?.language,
	);
	if (contexts.unrecognized.length || contexts.eleOutsideSpanish.length) {
		issues.learningContext = {
			...(contexts.unrecognized.length
				? { unmatched: contexts.unrecognized.length }
				: {}),
			...(contexts.eleOutsideSpanish.length
				? { eleOutsideSpanish: contexts.eleOutsideSpanish.length }
				: {}),
		};
	}
	const educationalAreas =
		!offered.educationalAreas &&
		!current?.educationalAreas.length &&
		contexts.assignments.length
			? contexts.assignments
			: undefined;
	return {
		issues,
		fields: {
			knowledgeAreaIds: areas.added,
			keywordIds: keywords.added,
			educationalAreas,
		},
		offered: {
			knowledgeAreaIds: areas.offered,
			keywordIds: keywords.offered,
			educationalAreas:
				offered.educationalAreas || contexts.assignments.length > 0,
		},
	};
}

type ResolvedMetadata = ReturnType<typeof resolveCollectionMetadata>;

function metadataFieldsChanged(fields: ResolvedMetadata["fields"]) {
	return (
		fields.knowledgeAreaIds.length > 0 ||
		fields.keywordIds.length > 0 ||
		!!fields.educationalAreas
	);
}

/**
 * Escribe los metadatos importados. Las áreas y las palabras clave se
 * insertan, no se sustituye el conjunto: lo calculado sale de una lectura
 * anterior a la transacción y reemplazar pisaría una edición simultánea.
 */
async function applyImportedMetadata(
	tx: DrizzleDB,
	collectionId: string,
	{ fields, offered }: ResolvedMetadata,
) {
	if (fields.keywordIds.length)
		await tx
			.insert(collectionKeywords)
			.values(fields.keywordIds.map((tagId) => ({ collectionId, tagId })))
			.onConflictDoNothing();
	if (fields.knowledgeAreaIds.length)
		await tx
			.insert(collectionKnowledgeAreas)
			.values(
				fields.knowledgeAreaIds.map((areaId) => ({ collectionId, areaId })),
			)
			.onConflictDoNothing();
	await tx
		.update(collections)
		.set({
			legacyImportedMetadata: offered,
			...(fields.educationalAreas
				? { educationalAreas: fields.educationalAreas }
				: {}),
			...(metadataFieldsChanged(fields) ? { updatedAt: new Date() } : {}),
		})
		.where(eq(collections.id, collectionId));
}

export interface ImportLegacyCollectionResult {
	outcome:
		| "created"
		| "updated"
		| "unchanged"
		| "would_create"
		| "would_update";
	/** null en seco cuando la colección aún no existe. */
	collectionId: string | null;
	owner: LegacyCollectionOwnerOutcome;
	linkedResources: number;
	missingResources: MissingLegacyCollectionResource[];
	metadataIssues?: LegacyCollectionMetadataIssues;
}

async function resolveResources(
	db: DrizzleDB,
	importSource: string,
	refs: LegacyItineraryResourceRef[],
) {
	const rows =
		refs.length === 0
			? []
			: await db
					.select({
						id: resources.id,
						externalId: resources.externalId,
						deletedAt: resources.deletedAt,
					})
					.from(resources)
					.where(
						and(
							eq(resources.importSource, importSource),
							inArray(
								resources.externalId,
								refs.map((ref) => ref.externalId),
							),
						),
					);
	const byExternalId = new Map(rows.map((row) => [row.externalId, row]));
	const resourceIds: string[] = [];
	const missing: MissingLegacyCollectionResource[] = [];
	for (const ref of refs) {
		const row = byExternalId.get(ref.externalId);
		if (!row) missing.push({ ...ref, reason: "not_imported" });
		else if (row.deletedAt) missing.push({ ...ref, reason: "deleted" });
		else resourceIds.push(row.id);
	}
	return { resourceIds, missing };
}

async function currentResourceIds(db: DrizzleDB, collectionId: string) {
	const rows = await db
		.select({ resourceId: collectionResources.resourceId })
		.from(collectionResources)
		.where(eq(collectionResources.collectionId, collectionId))
		.orderBy(asc(collectionResources.position));
	return rows.map((row) => row.resourceId);
}

async function replaceResources(
	tx: DrizzleDB,
	collectionId: string,
	resourceIds: string[],
) {
	await tx
		.delete(collectionResources)
		.where(eq(collectionResources.collectionId, collectionId));
	if (resourceIds.length === 0) return;
	await tx.insert(collectionResources).values(
		resourceIds.map((resourceId, position) => ({
			collectionId,
			resourceId,
			position,
		})),
	);
}

function sameList(a: string[], b: string[]) {
	return a.length === b.length && a.every((value, i) => value === b[i]);
}

/**
 * Crea o actualiza la colección de un itinerario legacy (#432), en una
 * transacción. La clave es (import_source, external_id), con índice único.
 *
 * - Propietario: la cuenta del autor (`ownerId`). Sin cuenta, el usuario de
 *   sistema y en borrador. Al reimportar solo se cambia el propietario si
 *   sigue a nombre del sistema; uno reasignado a mano se respeta (como
 *   `linkLegacyResourceAuthor` de #508), con la condición en el propio UPDATE.
 * - Estado: el de origen al crear. Al reimportar no se toca (es trabajo
 *   editorial), salvo el borrador forzado por falta de cuenta cuando aparece.
 * - Contenido: título, descripción, fecha y recursos salen del origen en cada
 *   pasada. El slug y `isOrdered` se fijan al crear.
 * - Recursos: los que no estén importados (o estén dados de baja) se omiten y
 *   se devuelven para el informe.
 * - Visitas (#574): las de origen van a `legacy_view_count` y se actualizan
 *   si el origen cambia; las contadas aquí (`view_count`) no se tocan. Sin el
 *   campo en el JSON se conservan las ya importadas.
 */
export async function importLegacyCollection(
	db: DrizzleDB,
	input: { itinerary: MappedLegacyItinerary; ownerId: string | null },
	options: { dryRun: boolean; metadataCatalog?: MetadataCatalog },
): Promise<ImportLegacyCollectionResult> {
	const { itinerary, ownerId } = input;
	const { resourceIds, missing } = await resolveResources(
		db,
		itinerary.importSource,
		itinerary.resources,
	);
	const [existing] = await db
		.select({
			id: collections.id,
			title: collections.title,
			description: collections.description,
			publishedAt: collections.publishedAt,
			curatorId: collections.curatorId,
			editorialStatus: collections.editorialStatus,
			legacyImportedMetadata: collections.legacyImportedMetadata,
			legacyViewCount: collections.legacyViewCount,
		})
		.from(collections)
		.where(
			and(
				eq(collections.importSource, itinerary.importSource),
				eq(collections.externalId, itinerary.externalId),
			),
		)
		.limit(1);

	const hasMetadata = Object.values(itinerary.metadata).some(
		(values) => values.length,
	);
	const metadata = hasMetadata
		? resolveCollectionMetadata(
				itinerary.metadata,
				options.metadataCatalog ??
					(await loadLegacyCollectionMetadataCatalog(db)),
				existing ? await getCollectionById(db, existing.id) : null,
				existing?.legacyImportedMetadata ?? NOTHING_OFFERED,
			)
		: undefined;
	const metadataChanged = !!metadata && metadataFieldsChanged(metadata.fields);
	// Apuntar lo ofrecido no cambia nada visible: no cuenta como actualización.
	const offeredChanged =
		!!metadata &&
		offeredKey(metadata.offered) !==
			offeredKey(existing?.legacyImportedMetadata ?? NOTHING_OFFERED);
	const base = {
		linkedResources: resourceIds.length,
		missingResources: missing,
		...(metadata && Object.keys(metadata.issues).length > 0
			? { metadataIssues: metadata.issues }
			: {}),
	};

	if (!existing) {
		const owner: LegacyCollectionOwnerOutcome = ownerId ? "owner" : "system";
		if (options.dryRun) {
			return { ...base, outcome: "would_create", collectionId: null, owner };
		}
		const id = crypto.randomUUID();
		const now = new Date();
		await db.transaction(async (tx: DrizzleDB) => {
			await tx.insert(collections).values({
				id,
				slug: `${itinerary.slugBase}-${id.slice(0, 8)}`,
				title: itinerary.title,
				description: itinerary.description,
				isOrdered: itinerary.isOrdered,
				editorialStatus: ownerId ? itinerary.editorialStatus : "draft",
				// #613: los itinerarios del Procomún antiguo eran públicos; siguen
				// a la vista cuando están publicados, como los ya importados.
				visibility: "public",
				curatorId: ownerId ?? LEGACY_IMPORT_SYSTEM_USER_ID,
				importSource: itinerary.importSource,
				externalId: itinerary.externalId,
				publishedAt: itinerary.publishedAt,
				legacyViewCount: itinerary.legacyViewCount,
				createdAt: now,
				updatedAt: now,
			});
			await replaceResources(tx, id, resourceIds);
			if (metadata) await applyImportedMetadata(tx, id, metadata);
		});
		return { ...base, outcome: "created", collectionId: id, owner };
	}

	const owner: LegacyCollectionOwnerOutcome =
		existing.curatorId === LEGACY_IMPORT_SYSTEM_USER_ID
			? ownerId
				? "linked"
				: "system"
			: existing.curatorId === ownerId
				? "owner"
				: "kept_owner";
	const contentChanged =
		existing.title !== itinerary.title ||
		existing.description !== itinerary.description ||
		(existing.publishedAt?.getTime() ?? null) !==
			(itinerary.publishedAt?.getTime() ?? null);
	const resourcesChanged = !sameList(
		await currentResourceIds(db, existing.id),
		resourceIds,
	);
	const visitsChanged =
		itinerary.legacyViewCount !== null &&
		itinerary.legacyViewCount !== existing.legacyViewCount;

	if (
		!contentChanged &&
		!resourcesChanged &&
		!metadataChanged &&
		!visitsChanged &&
		owner !== "linked"
	) {
		if (metadata && offeredChanged && !options.dryRun)
			await applyImportedMetadata(db, existing.id, metadata);
		return { ...base, outcome: "unchanged", collectionId: existing.id, owner };
	}
	if (options.dryRun) {
		return {
			...base,
			outcome: "would_update",
			collectionId: existing.id,
			owner,
		};
	}

	let finalOwner = owner;
	await db.transaction(async (tx: DrizzleDB) => {
		if (owner === "linked" && ownerId) {
			const linked = await tx
				.update(collections)
				.set({
					curatorId: ownerId,
					// El borrador lo forzó la falta de cuenta: ahora vale el de origen.
					...(existing.editorialStatus === "draft"
						? { editorialStatus: itinerary.editorialStatus }
						: {}),
				})
				.where(
					and(
						eq(collections.id, existing.id),
						eq(collections.curatorId, LEGACY_IMPORT_SYSTEM_USER_ID),
					),
				)
				.returning({ id: collections.id });
			// Otro proceso la reasignó entre la lectura y el UPDATE.
			if (linked.length === 0) finalOwner = "kept_owner";
		}
		if (contentChanged || resourcesChanged) {
			await tx
				.update(collections)
				.set({
					title: itinerary.title,
					description: itinerary.description,
					publishedAt: itinerary.publishedAt,
					updatedAt: new Date(),
				})
				.where(eq(collections.id, existing.id));
		}
		if (resourcesChanged) {
			await replaceResources(tx, existing.id, resourceIds);
		}
		// No mueve updatedAt: las visitas no son una edición del contenido.
		if (visitsChanged) {
			await tx
				.update(collections)
				.set({ legacyViewCount: itinerary.legacyViewCount })
				.where(eq(collections.id, existing.id));
		}
		if (metadata && (metadataChanged || offeredChanged))
			await applyImportedMetadata(tx, existing.id, metadata);
	});
	return {
		...base,
		outcome: "updated",
		collectionId: existing.id,
		owner: finalOwner,
	};
}
