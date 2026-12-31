import * as repo from "@procomun/db/repository";
import { getDb } from "../db.ts";
import { buildElpxMap, buildElpxPreview } from "../elpx/preview.ts";
import { buildResourceCard } from "../social/resource-card.ts";

export async function listPublishedResources(opts: {
	limit: number;
	offset: number;
	search?: string;
	resourceType?: string;
	language?: string;
	license?: string;
	/** Atomized tag slug (issue #310). */
	tag?: string;
	educationalCategory?: string;
	educationalOption?: string;
	/** Cuenta que publica (#458). */
	createdBy?: string;
	/** Áreas de conocimiento (#448): cualquiera de ellas. */
	knowledgeAreas?: string[];
	/** Familias profesionales (#448): cualquiera de ellas. */
	professionalFamilies?: string[];
	/**
	 * #568: los listados generales solo enseñan lo validado; la ficha pública
	 * del autor pide también sus publicados sin sello.
	 */
	includeUnvalidated?: boolean;
	/** #851: por fecha si no se indica. */
	orderBy?: "relevance";
}) {
	const db = getDb().db;
	const result = await repo.listResources(db, {
		createdBy: opts.createdBy,
		limit: opts.limit,
		offset: opts.offset,
		search: opts.search,
		resourceType: opts.resourceType,
		language: opts.language,
		license: opts.license,
		tagSlug: opts.tag,
		educationalCategory: opts.educationalCategory,
		educationalOption: opts.educationalOption,
		knowledgeAreaIds: opts.knowledgeAreas,
		professionalFamilyIds: opts.professionalFamilies,
		status: "published",
		validatedOnly: !opts.includeUnvalidated,
		orderBy: opts.orderBy,
	});

	const resourceIds = result.data.map(
		(resource: { id: string }) => resource.id,
	);
	const elpxMap = buildElpxMap(
		await repo.listElpxProjectsByResourceIds(db, resourceIds),
	);

	return {
		...result,
		data: result.data.map((resource: Record<string, unknown>) =>
			buildResourceCard(resource as { id: string } & Record<string, unknown>, {
				elpxPreview: buildElpxPreview(elpxMap.get(resource.id as string)),
				favoriteCount: Number(resource.favoriteCount ?? 0),
				rating: {
					average: Number(resource.ratingAvg ?? 0),
					count: Number(resource.ratingCount ?? 0),
				},
			}),
		),
	};
}

export async function listPublishedCollections(opts: {
	limit: number;
	offset: number;
	search?: string;
	language?: string;
	tagSlug?: string;
	knowledgeAreaIds?: string[];
	educationalCategory?: string;
	educationalOption?: string;
	/** Cuenta propietaria (#605): colecciones de la ficha pública de autor. */
	curatorId?: string;
}) {
	const db = getDb().db;
	const result = await repo.listCollections(db, {
		...opts,
		// #613: pública y publicada.
		publicOnly: true,
		resourceStatus: "published",
	});

	const firstResourceByCollection = new Map<string, string>();
	await Promise.all(
		result.data.map(async (collection: { id: string }) => {
			try {
				const collectionResources = await repo.listCollectionResources(
					db,
					collection.id,
					{
						limit: 1,
						status: "published",
					},
				);
				const firstResource = collectionResources[0];
				if (firstResource) {
					firstResourceByCollection.set(
						collection.id,
						firstResource.resourceId,
					);
				}
			} catch {
				// Ignore optional enrichment errors and preserve the collection listing.
			}
		}),
	);

	const firstResourceIds = [...new Set(firstResourceByCollection.values())];
	const elpxMap =
		firstResourceIds.length > 0
			? buildElpxMap(
					await repo.listElpxProjectsByResourceIds(db, firstResourceIds),
				)
			: new Map();

	return {
		...result,
		data: result.data.map((collection: { id: string }) => {
			const resourceId = firstResourceByCollection.get(collection.id);
			return {
				...collection,
				elpxPreview: buildElpxPreview(
					resourceId ? elpxMap.get(resourceId) : null,
				),
			};
		}),
	};
}

type DrizzleDB = ReturnType<typeof getDb>["db"];
type PublicCollection = NonNullable<
	Awaited<ReturnType<typeof repo.getCollectionBySlug>>
>;

/**
 * #686: lee una colección pública y publicada, y lo que dependa de ella, desde
 * una misma instantánea. Si pasa a privada a mitad, la respuesta es la de
 * antes del cambio, nunca una mezcla; las peticiones siguientes dan null.
 */
export async function readPublicCollection<T>(
	slug: string,
	read: (tx: DrizzleDB, collection: PublicCollection) => Promise<T>,
): Promise<T | null> {
	const db = getDb().db;
	return db.transaction(
		async (tx: DrizzleDB) => {
			// #613: una privada no se abre por URL directa aunque esté publicada.
			const collection = await repo.getCollectionBySlug(tx, slug, {
				publicOnly: true,
				resourceStatus: "published",
			});
			return collection ? read(tx, collection) : null;
		},
		{ isolationLevel: "repeatable read", accessMode: "read only" },
	);
}

export async function listPublishedCollectionResources(
	collectionId: string,
	db: DrizzleDB = getDb().db,
) {
	const resources = await repo.listCollectionResources(db, collectionId, {
		limit: 100,
		status: "published",
	});

	const resourceIds = resources
		.map((resource: { resourceId: string }) => resource.resourceId)
		.filter(Boolean);

	if (resourceIds.length === 0) {
		return resources;
	}

	const elpxMap = buildElpxMap(
		await repo.listElpxProjectsByResourceIds(db, resourceIds),
	);
	return resources.map((resource: { resourceId: string }) => ({
		...resource,
		elpxPreview: buildElpxPreview(elpxMap.get(resource.resourceId)),
	}));
}
