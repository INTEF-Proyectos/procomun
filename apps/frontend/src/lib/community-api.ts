/**
 * Cliente de la API de comunidades (#493, F2). Va aparte de `ApiClient`,
 * como `resource-version-api.ts`, para no obligar a cada doble de prueba
 * del cliente general a implementar estas rutas.
 *
 * Cada función lanza un {@link CommunityApiError} con el código y el mensaje
 * de la API cuando la respuesta no es 2xx: la interfaz enseña ese mensaje
 * (p. ej. el 409 del último administrador) tal cual llega.
 */
import type { EducationalAssignment } from "@procomun/db/educational-areas";

export type CommunityVisibility = "public" | "private";
export type CommunityStatus = "pending" | "rejected" | "draft" | "published";
export type CommunityRole = "admin" | "member";

export interface CommunityAdmin {
	id: string;
	name: string | null;
}

export interface CommunitySummary {
	id: string;
	slug: string;
	title: string;
	description: string;
	coverImageUrl: string | null;
	visibility: CommunityVisibility;
	status: CommunityStatus;
	createdAt: string;
	publishedAt: string | null;
	memberCount: number;
	resourceCount: number;
	admins: CommunityAdmin[];
}

export interface CommunityViewerInfo {
	role: CommunityRole | null;
	canManage: boolean;
	canViewContent: boolean;
	canViewMembers: boolean;
	canEditRequest: boolean;
	pendingJoinRequest: boolean;
	canInvite: boolean;
	canDecideJoinRequests: boolean;
}

export interface CommunityDetail extends CommunitySummary {
	educationalAreas: EducationalAssignment[] | null;
	createdBy: string | null;
	createdByName: string | null;
	viewCount: number;
	tags: { id: string; slug: string; label: string }[];
	knowledgeAreas: { id: string; label: string; blockId?: string | null }[];
	rejectionReason?: string | null;
	reviewedAt?: string | null;
	updatedAt?: string | null;
	viewer: CommunityViewerInfo;
}

export interface CommunityResourceItem {
	id: string;
	slug: string;
	title: string;
	description: string | null;
	resourceType: string;
	language: string | null;
	thumbnailUrl: string | null;
	addedAt: string;
	addedBy: string | null;
}

export interface CommunityResourcesPage {
	data: CommunityResourceItem[];
	total: number;
	typeCounts: { resourceType: string; count: number }[];
	limit: number;
	offset: number;
}

export interface CommunityMember {
	id: string;
	name: string | null;
	image: string | null;
	role: CommunityRole;
	joinedAt: string;
}

export interface CommunityJoinRequest {
	id: string;
	userId: string;
	name: string | null;
	image: string | null;
	message: string | null;
	createdAt: string;
}

export interface CommunityInvitation {
	id: string;
	email: string;
	invitedBy: string | null;
	invitedByName: string | null;
	expiresAt: string;
	createdAt: string;
}

export interface AccountInvitation {
	id: string;
	expiresAt: string;
	createdAt: string;
	invitedByName: string | null;
	community: {
		id: string;
		slug: string;
		title: string;
		visibility: CommunityVisibility;
	};
}

export interface MyCommunities {
	memberships: (CommunitySummary & { role: CommunityRole })[];
	requests: {
		id: string;
		slug: string;
		title: string;
		status: "pending" | "rejected";
		rejectionReason: string | null;
		createdAt: string;
	}[];
	joinRequests: {
		communityId: string;
		slug: string;
		title: string;
		createdAt: string;
	}[];
}

export interface ReviewCommunity extends CommunitySummary {
	createdBy: string | null;
	createdByName: string | null;
	rejectionReason: string | null;
}

export interface Paginated<T> {
	data: T[];
	total: number;
	limit: number;
	offset: number;
}

/** Cuerpo de alta y edición; lo que no se envía no cambia. */
export interface CommunityInput {
	title?: string;
	description?: string;
	coverImageUrl?: string | null;
	visibility?: CommunityVisibility;
	slug?: string;
	keywordIds?: string[];
	knowledgeAreaIds?: string[];
	educationalAreas?: EducationalAssignment[];
}

export interface CommunityListQuery {
	q?: string;
	visibility?: string;
	tag?: string;
	admin?: string;
	from?: string;
	to?: string;
	limit?: number;
	offset?: number;
}

export class CommunityApiError extends Error {
	constructor(
		readonly status: number,
		message: string,
		readonly details: { field?: string; message?: string }[] = [],
	) {
		super(message);
		this.name = "CommunityApiError";
	}
}

const BASE = "/api/v1/communities";
const ADMIN_BASE = "/api/admin/communities";

type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

const defaultFetcher: Fetcher = (input, init) => fetch(input, init);
let fetcher: Fetcher = defaultFetcher;

/** Solo para las pruebas: cambia el `fetch` que usan estas funciones. */
export function setCommunityFetcher(next: Fetcher | null) {
	fetcher = next ?? defaultFetcher;
}

async function request<T>(
	method: string,
	path: string,
	body?: unknown,
): Promise<T> {
	const res = await fetcher(path, {
		method,
		headers:
			body === undefined ? undefined : { "Content-Type": "application/json" },
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	const payload = (await res.json().catch(() => null)) as Record<
		string,
		unknown
	> | null;
	if (!res.ok) {
		const message =
			typeof payload?.error === "string" && payload.error
				? payload.error
				: `HTTP ${res.status}`;
		const details = Array.isArray(payload?.details)
			? (payload.details as { field?: string; message?: string }[])
			: [];
		throw new CommunityApiError(res.status, message, details);
	}
	return payload as T;
}

function query(params: Record<string, string | number | undefined>) {
	const search = new URLSearchParams();
	for (const [key, value] of Object.entries(params)) {
		if (value !== undefined && value !== "") search.set(key, String(value));
	}
	const text = search.toString();
	return text ? `?${text}` : "";
}

const slugPath = (slug: string) => `${BASE}/${encodeURIComponent(slug)}`;

export const communityApi = {
	list(opts: CommunityListQuery = {}) {
		return request<Paginated<CommunitySummary>>(
			"GET",
			`${BASE}${query({ ...opts })}`,
		);
	},
	/** La ficha, o null si no existe o no se puede ver (404). */
	async get(slug: string) {
		try {
			return await request<CommunityDetail>("GET", slugPath(slug));
		} catch (error) {
			if (error instanceof CommunityApiError && error.status === 404) {
				return null;
			}
			throw error;
		}
	},
	resources(
		slug: string,
		opts: { q?: string; type?: string; limit?: number; offset?: number } = {},
	) {
		return request<CommunityResourcesPage>(
			"GET",
			`${slugPath(slug)}/resources${query(opts)}`,
		);
	},
	members(slug: string, opts: { limit?: number; offset?: number } = {}) {
		return request<Paginated<CommunityMember>>(
			"GET",
			`${slugPath(slug)}/members${query(opts)}`,
		);
	},
	trackView(slug: string, sessionId: string) {
		return request<{ viewCount: number }>("POST", `${slugPath(slug)}/view`, {
			sessionId,
		});
	},
	create(input: CommunityInput) {
		return request<{ id: string; slug: string; status: "pending" }>(
			"POST",
			BASE,
			input,
		);
	},
	update(slug: string, input: CommunityInput) {
		return request<{ id: string; slug: string }>(
			"PATCH",
			slugPath(slug),
			input,
		);
	},
	resubmit(slug: string) {
		return request<{ id: string; status: "pending" }>(
			"POST",
			`${slugPath(slug)}/resubmit`,
		);
	},
	setStatus(slug: string, status: "draft" | "published") {
		return request<{ id: string; status: string }>(
			"PATCH",
			`${slugPath(slug)}/status`,
			{ status },
		);
	},
	setMemberRole(slug: string, userId: string, role: CommunityRole) {
		return request<{ userId: string; role: CommunityRole }>(
			"PATCH",
			`${slugPath(slug)}/members/${encodeURIComponent(userId)}`,
			{ role },
		);
	},
	/** Expulsar, o abandonar si `userId` es la propia cuenta. */
	removeMember(slug: string, userId: string) {
		return request<{ userId: string; removed: true }>(
			"DELETE",
			`${slugPath(slug)}/members/${encodeURIComponent(userId)}`,
		);
	},
	linkResource(slug: string, resourceId: string) {
		return request<{ resourceId: string; linked: true }>(
			"PUT",
			`${slugPath(slug)}/resources/${encodeURIComponent(resourceId)}`,
		);
	},
	unlinkResource(slug: string, resourceId: string) {
		return request<{ resourceId: string; linked: false }>(
			"DELETE",
			`${slugPath(slug)}/resources/${encodeURIComponent(resourceId)}`,
		);
	},
	mine() {
		return request<MyCommunities>("GET", `${BASE}/mine`);
	},
	requestMembership(slug: string, message?: string) {
		return request<{ requestId: string; status: "pending" }>(
			"POST",
			`${slugPath(slug)}/membership`,
			message?.trim() ? { message: message.trim() } : {},
		);
	},
	withdrawMembership(slug: string) {
		return request<{ withdrawn: true }>(
			"DELETE",
			`${slugPath(slug)}/membership`,
		);
	},
	joinRequests(slug: string) {
		return request<{ data: CommunityJoinRequest[] }>(
			"GET",
			`${slugPath(slug)}/join-requests`,
		);
	},
	decideJoinRequest(
		slug: string,
		requestId: string,
		decision: "accept" | "reject",
	) {
		return request<unknown>(
			"POST",
			`${slugPath(slug)}/join-requests/${encodeURIComponent(requestId)}/${decision}`,
		);
	},
	invite(slug: string, email: string) {
		return request<{ id: string; status: string; expiresAt: string }>(
			"POST",
			`${slugPath(slug)}/invitations`,
			{ email },
		);
	},
	invitations(slug: string) {
		return request<{ data: CommunityInvitation[] }>(
			"GET",
			`${slugPath(slug)}/invitations`,
		);
	},
	revokeInvitation(slug: string, invitationId: string) {
		return request<{ id: string; status: "revoked" }>(
			"DELETE",
			`${slugPath(slug)}/invitations/${encodeURIComponent(invitationId)}`,
		);
	},
	myInvitations() {
		return request<{ data: AccountInvitation[] }>(
			"GET",
			`${BASE}/mine/invitations`,
		);
	},
	respondInvitation(invitationId: string, action: "accept" | "decline") {
		return request<{ communityId: string; slug: string; status: string }>(
			"POST",
			`${BASE}/invitations/${encodeURIComponent(invitationId)}/${action}`,
		);
	},
	/** El token va en el cuerpo, nunca en la URL (#551). */
	invitationByToken(token: string) {
		return request<Omit<AccountInvitation, "id"> & { id: string }>(
			"POST",
			`${BASE}/invitations/by-token`,
			{ token },
		);
	},
	respondInvitationByToken(token: string, action: "accept" | "decline") {
		return request<{ communityId: string; slug: string; status: string }>(
			"POST",
			`${BASE}/invitations/by-token/${action}`,
			{ token },
		);
	},
	/** Comunidades públicas y publicadas que enlazan un recurso (Q-1). */
	forResource(resourceSlug: string) {
		return request<{ data: CommunitySummary[] }>(
			"GET",
			`/api/v1/resources/${encodeURIComponent(resourceSlug)}/communities`,
		);
	},
	admin: {
		list(opts: {
			status?: string;
			visibility?: string;
			q?: string;
			withoutAdmin?: boolean;
			newestFirst?: boolean;
			limit?: number;
			offset?: number;
		}) {
			return request<Paginated<ReviewCommunity>>(
				"GET",
				`${ADMIN_BASE}${query({
					status: opts.status,
					visibility: opts.visibility,
					q: opts.q,
					withoutAdmin: opts.withoutAdmin ? "true" : undefined,
					sort: opts.newestFirst ? "newest" : undefined,
					limit: opts.limit,
					offset: opts.offset,
				})}`,
			);
		},
		approve(id: string) {
			return request<unknown>(
				"POST",
				`${ADMIN_BASE}/${encodeURIComponent(id)}/approve`,
			);
		},
		reject(id: string, reason: string) {
			return request<unknown>(
				"POST",
				`${ADMIN_BASE}/${encodeURIComponent(id)}/reject`,
				{ reason },
			);
		},
		assignAdmin(id: string, userId: string) {
			return request<unknown>(
				"PUT",
				`${ADMIN_BASE}/${encodeURIComponent(id)}/admins`,
				{ userId },
			);
		},
		remove(id: string) {
			return request<unknown>(
				"DELETE",
				`${ADMIN_BASE}/${encodeURIComponent(id)}`,
			);
		},
	},
};
