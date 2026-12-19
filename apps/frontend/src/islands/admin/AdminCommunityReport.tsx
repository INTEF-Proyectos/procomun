/**
 * Columns of the community report (#773): one row per approved community
 * (draft or published) with the published resources linked in the period.
 */
import type { CommunityReportRow } from "../../lib/api-client.ts";
import type { Column } from "./AdminTable.tsx";
import "../../lib/paraglide-client.ts";
import * as m from "../../paraglide/messages.js";

export function communityVisibilityLabel(visibility: string): string {
	if (visibility === "public") return m.community_visibility_public();
	if (visibility === "private") return m.community_visibility_private();
	return visibility;
}

export function communityStatusLabel(status: string): string {
	if (status === "draft") return m.community_status_draft();
	if (status === "published") return m.community_status_published();
	return status;
}

export function communityReportColumns(): Column<CommunityReportRow>[] {
	return [
		{
			key: "title",
			label: "Comunidad",
			render: (row) => <strong>{row.title}</strong>,
		},
		{
			key: "visibility",
			label: "Modalidad",
			render: (row) => communityVisibilityLabel(row.visibility),
		},
		{
			key: "status",
			label: "Estado",
			render: (row) => communityStatusLabel(row.status),
		},
		{
			key: "publishedResources",
			label: "Recursos publicados en el periodo",
			render: (row) => row.publishedResources.toLocaleString("es-ES"),
		},
	];
}
