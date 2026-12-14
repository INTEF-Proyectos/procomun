import type {
	CommunityDetail,
	CommunityViewerInfo,
} from "../../lib/community-api.ts";

/** Ficha de prueba; `viewer` y los campos se sobrescriben por caso. */
export function communityDetail(
	overrides: Partial<Omit<CommunityDetail, "viewer">> = {},
	viewer: Partial<CommunityViewerInfo> = {},
): CommunityDetail {
	return {
		id: "c1",
		slug: "docentes-fp",
		title: "Docentes de FP",
		description: "Compartimos recursos de formación profesional.",
		coverImageUrl: null,
		visibility: "public",
		status: "published",
		createdAt: "2026-11-01T10:00:00.000Z",
		publishedAt: "2026-11-02T10:00:00.000Z",
		memberCount: 3,
		resourceCount: 1,
		admins: [{ id: "u-admin", name: "Ana Admin" }],
		educationalAreas: [],
		createdBy: "u-admin",
		createdByName: "Ana Admin",
		viewCount: 7,
		tags: [{ id: "t1", slug: "fp", label: "FP" }],
		knowledgeAreas: [{ id: "a1", label: "Matemáticas", blockId: "b1" }],
		...overrides,
		viewer: {
			role: null,
			canManage: false,
			canViewContent: true,
			canViewMembers: false,
			canEditRequest: false,
			pendingJoinRequest: false,
			canInvite: false,
			canDecideJoinRequests: false,
			...viewer,
		},
	};
}
