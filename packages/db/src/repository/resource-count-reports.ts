/**
 * Resource counts for the admin reports (#774, part of #655).
 *
 * Every report counts resources in all editorial states (decided in #774):
 * a total plus one count per state of `VALID_STATUSES`. Soft-deleted
 * resources are not a state and are left out, as in the resource report. The
 * date range filters the resource creation date (`resources.created_at`), the
 * same date as the resource report.
 *
 * Counts are `count(distinct)` so a resource linked twice to the same row
 * (a tag and its synonym, a repeated collection link) is counted once.
 */
import {
	type AnyColumn,
	and,
	asc,
	desc,
	eq,
	gte,
	isNull,
	lte,
	type SQL,
	sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { collectionResources, collections } from "../schema/collections.ts";
import { resources } from "../schema/resources.ts";
import { resourceTags, tags } from "../schema/tags.ts";
import { type EditorialStatus, VALID_STATUSES } from "../validation.ts";
import type { DateRange } from "./analytics.ts";
import {
	type DrizzleDB,
	normalizePagination,
	normalizeSearch,
} from "./shared.ts";

export type StatusCounts = Record<EditorialStatus, number>;

export type ResourceCounts = {
	/** Distinct non-deleted resources, whatever their editorial status. */
	total: number;
	byStatus: StatusCounts;
};

export const RESOURCE_COUNT_SORTS = ["total", "published", "name"] as const;
export type ResourceCountSort = (typeof RESOURCE_COUNT_SORTS)[number];

export type ResourceCountReportOptions = DateRange & {
	sort?: ResourceCountSort;
	limit?: number;
	offset?: number;
};

export type TagResourceCountRow = ResourceCounts & {
	id: string;
	slug: string;
	label: string;
};

export type CollectionResourceCountRow = ResourceCounts & {
	id: string;
	slug: string;
	title: string;
	visibility: string;
	editorialStatus: string;
};

export type ResourceTypeCountRow = ResourceCounts & {
	/** Stored `resources.resource_type`; `null` when it is empty. */
	resourceType: string | null;
};

const total = sql<number>`count(distinct ${resources.id})::int`;

function countSelection() {
	return {
		total,
		byStatus: Object.fromEntries(
			VALID_STATUSES.map((status) => [
				status,
				sql<number>`count(distinct ${resources.id}) filter (where ${resources.editorialStatus} = ${status})::int`,
			]),
		) as Record<EditorialStatus, SQL<number>>,
	};
}

/** Counted resources: not deleted and created within the range. */
function countedResources(range: DateRange) {
	return [
		isNull(resources.deletedAt),
		...(range.from ? [gte(resources.createdAt, range.from)] : []),
		...(range.to ? [lte(resources.createdAt, range.to)] : []),
	];
}

function orderBy(
	sort: ResourceCountSort | undefined,
	name: AnyColumn,
	id: AnyColumn,
) {
	// Accent- and case-insensitive, so «Álgebra» sorts before «Biología».
	const byName = asc(normalizeSearch(name));
	if (sort === "name") return [byName, asc(id)];
	const key =
		sort === "published" ? countSelection().byStatus.published : total;
	return [desc(key), byName, asc(id)];
}

/**
 * One row per canonical tag, including tags with no resources. Synonyms are
 * folded into their canonical tag, as the tag filter of the resource report.
 */
export async function listTagResourceCountReport(
	db: DrizzleDB,
	opts: ResourceCountReportOptions = {},
) {
	const { limit, offset } = normalizePagination(opts.limit, opts.offset);
	const linked = alias(tags, "linked_tag");
	const data: TagResourceCountRow[] = await db
		.select({
			id: tags.id,
			slug: tags.slug,
			label: tags.label,
			...countSelection(),
		})
		.from(tags)
		.leftJoin(
			linked,
			sql`coalesce(${linked.canonicalTagId}, ${linked.id}) = ${tags.id}`,
		)
		.leftJoin(resourceTags, eq(resourceTags.tagId, linked.id))
		.leftJoin(
			resources,
			and(eq(resources.id, resourceTags.resourceId), ...countedResources(opts)),
		)
		.where(isNull(tags.canonicalTagId))
		.groupBy(tags.id)
		.orderBy(...orderBy(opts.sort, tags.label, tags.id))
		.limit(limit)
		.offset(offset);
	const [count] = await db
		.select({ count: sql<number>`count(*)::int` })
		.from(tags)
		.where(isNull(tags.canonicalTagId));
	return { data, total: Number(count?.count ?? 0), limit, offset };
}

/**
 * One row per collection, including empty ones. Collections have no soft
 * deletion; the report is admin-only, so private and draft collections are
 * listed too, with their visibility and status.
 */
export async function listCollectionResourceCountReport(
	db: DrizzleDB,
	opts: ResourceCountReportOptions = {},
) {
	const { limit, offset } = normalizePagination(opts.limit, opts.offset);
	const data: CollectionResourceCountRow[] = await db
		.select({
			id: collections.id,
			slug: collections.slug,
			title: collections.title,
			visibility: collections.visibility,
			editorialStatus: collections.editorialStatus,
			...countSelection(),
		})
		.from(collections)
		.leftJoin(
			collectionResources,
			eq(collectionResources.collectionId, collections.id),
		)
		.leftJoin(
			resources,
			and(
				eq(resources.id, collectionResources.resourceId),
				...countedResources(opts),
			),
		)
		.groupBy(collections.id)
		.orderBy(...orderBy(opts.sort, collections.title, collections.id))
		.limit(limit)
		.offset(offset);
	const [count] = await db
		.select({ count: sql<number>`count(*)::int` })
		.from(collections);
	return { data, total: Number(count?.count ?? 0), limit, offset };
}

/**
 * Platform totals by resource type. Groups by the stored value, so it follows
 * the type catalogue as it changes (#594) without a mapping here. `totals`
 * is the global row: each resource has one type, so it is the column sum.
 */
export async function getResourceTypeCountReport(
	db: DrizzleDB,
	range: DateRange = {},
) {
	const type = sql<string | null>`nullif(btrim(${resources.resourceType}), '')`;
	const data: ResourceTypeCountRow[] = await db
		.select({ resourceType: type, ...countSelection() })
		.from(resources)
		.where(and(...countedResources(range)))
		.groupBy(sql`1`)
		.orderBy(desc(total), sql`1 asc nulls last`);
	const totals: ResourceCounts = {
		total: 0,
		byStatus: Object.fromEntries(
			VALID_STATUSES.map((status) => [status, 0]),
		) as StatusCounts,
	};
	for (const row of data) {
		totals.total += row.total;
		for (const status of VALID_STATUSES) {
			totals.byStatus[status] += row.byStatus[status];
		}
	}
	return { data, totals };
}
