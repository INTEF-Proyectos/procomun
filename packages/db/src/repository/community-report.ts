/**
 * Community report for the admin panel (#773, part of #655).
 *
 * One row per community with the number of published resources linked to it
 * within the date range. The date is `community_resources.added_at`, i.e. when
 * the resource was linked to the community. Articles are resources of type
 * «Artículo» (#517), so they are counted too; communities have no other
 * content (ADR-0050).
 */
import {
	and,
	asc,
	desc,
	eq,
	gte,
	inArray,
	isNull,
	lte,
	sql,
} from "drizzle-orm";
import { communities, communityResources } from "../schema/communities.ts";
import { resources } from "../schema/resources.ts";
import type { DateRange } from "./analytics.ts";
import { type DrizzleDB, normalizePagination } from "./shared.ts";

/**
 * Pending and rejected entries are creation requests: only a community that
 * has been approved (draft or published) is part of the report.
 */
const REPORTED_STATUSES = ["draft", "published"];

export type CommunityReportRow = {
	id: string;
	slug: string;
	title: string;
	visibility: string;
	status: string;
	/** Distinct published, non-deleted resources linked within the range. */
	publishedResources: number;
};

export async function listCommunityReport(
	db: DrizzleDB,
	opts: DateRange & { limit?: number; offset?: number } = {},
) {
	const { limit, offset } = normalizePagination(opts.limit, opts.offset);
	const linkConditions = [
		eq(communityResources.communityId, communities.id),
		eq(resources.editorialStatus, "published"),
		isNull(resources.deletedAt),
	];
	if (opts.from)
		linkConditions.push(gte(communityResources.addedAt, opts.from));
	if (opts.to) linkConditions.push(lte(communityResources.addedAt, opts.to));

	const publishedResources = sql<number>`(
		select count(distinct ${communityResources.resourceId})::int
		from ${communityResources}
		inner join ${resources} on ${resources.id} = ${communityResources.resourceId}
		where ${and(...linkConditions)}
	)`.mapWith(Number);
	const where = inArray(communities.status, REPORTED_STATUSES);

	const data = await db
		.select({
			id: communities.id,
			slug: communities.slug,
			title: communities.title,
			visibility: communities.visibility,
			status: communities.status,
			publishedResources,
		})
		.from(communities)
		.where(where)
		.orderBy(
			desc(publishedResources),
			asc(communities.title),
			asc(communities.id),
		)
		.limit(limit)
		.offset(offset);

	const [totalRow] = await db
		.select({ count: sql<number>`count(*)::int` })
		.from(communities)
		.where(where);

	return { data, total: Number(totalRow?.count ?? 0), limit, offset };
}
