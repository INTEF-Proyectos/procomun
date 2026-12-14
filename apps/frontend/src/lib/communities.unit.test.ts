import { describe, expect, test } from "bun:test";
import {
	activeCommunityFilters,
	communityActions,
	communityFormErrors,
	communityListQuery,
	communityListSearch,
	communityPayload,
	EMPTY_COMMUNITY_FORM,
	invitationTokenFromHash,
	readCommunityListState,
	safeReturnPath,
	totalPages,
} from "./communities.ts";
import type { CommunityViewerInfo } from "./community-api.ts";

const NO_VIEWER: CommunityViewerInfo = {
	role: null,
	canManage: false,
	canViewContent: true,
	canViewMembers: false,
	canEditRequest: false,
	pendingJoinRequest: false,
	canInvite: false,
	canDecideJoinRequests: false,
};

function actions(
	viewer: Partial<CommunityViewerInfo>,
	signedIn = true,
	status: "published" | "draft" | "pending" | "rejected" = "published",
) {
	return communityActions(
		{ status, viewer: { ...NO_VIEWER, ...viewer } },
		signedIn,
	);
}

describe("estado del listado de comunidades en la URL", () => {
	test("lee búsqueda, filtros y página, y descarta valores no válidos", () => {
		expect(
			readCommunityListState(
				"?q=%20docentes%20&visibility=private&tag=fp&admin=u1&from=2026-01-01&to=2026-02-30x&page=3",
			),
		).toEqual({
			query: "docentes",
			visibility: "private",
			tag: "fp",
			admin: "u1",
			from: "2026-01-01",
			to: "",
			page: 3,
		});
		expect(readCommunityListState("?visibility=otra&page=-2")).toMatchObject({
			visibility: "",
			page: 1,
		});
	});

	test("escribe solo lo que no está vacío y vuelve a leer lo mismo", () => {
		const state = readCommunityListState("?q=arte&tag=musica&page=2");
		expect(communityListSearch(state)).toBe("?q=arte&tag=musica&page=2");
		expect(readCommunityListState(communityListSearch(state))).toEqual(state);
		expect(communityListSearch(readCommunityListState(""))).toBe("");
	});

	test("cuenta los filtros sin el texto", () => {
		expect(activeCommunityFilters(readCommunityListState("?q=x"))).toBe(0);
		expect(
			activeCommunityFilters(
				readCommunityListState("?visibility=public&tag=a&from=2026-01-01"),
			),
		).toBe(3);
	});

	test("«hasta» incluye el día entero y la página da el desplazamiento", () => {
		const query = communityListQuery(
			readCommunityListState("?to=2026-02-28&page=2"),
		);
		expect(query.to).toBe("2026-03-01");
		expect(query.offset).toBe(9);
		expect(query.limit).toBe(9);
		expect(query.visibility).toBeUndefined();
	});

	test("al menos una página aunque no haya resultados", () => {
		expect(totalPages(0, 9)).toBe(1);
		expect(totalPages(10, 9)).toBe(2);
	});
});

describe("acciones de la ficha según el bloque viewer", () => {
	test("sin sesión solo se invita a iniciar sesión en una publicada", () => {
		expect(actions({}, false)).toEqual({
			signInToJoin: true,
			requestJoin: false,
			withdrawRequest: false,
			leave: false,
			manage: false,
			editRequest: false,
			invite: false,
		});
	});

	test("con sesión y sin pertenencia, solicitar ingreso", () => {
		expect(actions({})).toMatchObject({
			requestJoin: true,
			withdrawRequest: false,
			leave: false,
		});
	});

	test("con una solicitud pendiente, retirarla y no pedir otra", () => {
		expect(actions({ pendingJoinRequest: true })).toMatchObject({
			requestJoin: false,
			withdrawRequest: true,
		});
	});

	test("un miembro puede abandonar e invitar si la API lo permite", () => {
		expect(actions({ role: "member", canInvite: true })).toMatchObject({
			requestJoin: false,
			leave: true,
			invite: true,
			manage: false,
		});
	});

	test("«Gestionar» solo para quien gestiona una publicada o en borrador", () => {
		expect(actions({ role: "admin", canManage: true }).manage).toBe(true);
		expect(
			actions({ role: "admin", canManage: true }, true, "draft").manage,
		).toBe(true);
		// Un admin de la plataforma ve una solicitud pendiente, pero no se gestiona.
		expect(actions({ canManage: true }, true, "pending").manage).toBe(false);
	});

	test("en un borrador no se ofrece solicitar el ingreso", () => {
		expect(actions({}, true, "draft").requestJoin).toBe(false);
		expect(actions({}, false, "draft").signInToJoin).toBe(false);
	});

	test("quien pidió una rechazada puede corregirla", () => {
		expect(
			actions({ canEditRequest: true }, true, "rejected").editRequest,
		).toBe(true);
	});
});

describe("formulario de comunidad", () => {
	const valid = {
		...EMPTY_COMMUNITY_FORM,
		title: "Docentes de FP",
		description: "Compartimos recursos.",
	};

	test("título y descripción obligatorios", () => {
		expect(communityFormErrors(EMPTY_COMMUNITY_FORM)).toEqual([
			"title",
			"description",
		]);
		expect(communityFormErrors(valid)).toEqual([]);
	});

	test("alias e imagen con el mismo criterio que la API", () => {
		expect(
			communityFormErrors({
				...valid,
				slug: "Con Tildes á",
				coverImageUrl: "javascript:alert(1)",
			}),
		).toEqual(["coverImageUrl", "slug"]);
		expect(communityFormErrors({ ...valid, slug: "mine" })).toEqual(["slug"]);
		// Las rutas de la interfaz tampoco valen como alias.
		expect(communityFormErrors({ ...valid, slug: "nueva" })).toEqual(["slug"]);
		expect(communityFormErrors({ ...valid, slug: "invitacion" })).toEqual([
			"slug",
		]);
		expect(
			communityFormErrors(
				{ ...valid, slug: "No Vale" },
				{ slugEditable: false },
			),
		).toEqual([]);
	});

	test("el cuerpo recorta, manda la imagen vacía como null y omite el alias vacío", () => {
		const payload = communityPayload(
			{ ...valid, title: "  Título  ", coverImageUrl: " " },
			{ keywordIds: ["k1"], knowledgeAreaIds: [], educationalAreas: [] },
		);
		expect(payload).toEqual({
			title: "Título",
			description: "Compartimos recursos.",
			coverImageUrl: null,
			visibility: "public",
			keywordIds: ["k1"],
			knowledgeAreaIds: [],
			educationalAreas: [],
		});
		expect(
			communityPayload(
				{ ...valid, slug: "docentes-fp" },
				{ keywordIds: [], knowledgeAreaIds: [], educationalAreas: [] },
				{ slugEditable: false },
			).slug,
		).toBeUndefined();
	});
});

describe("enlace de invitación", () => {
	test("lee el token del fragmento", () => {
		expect(invitationTokenFromHash("#token=abc_DEF-1")).toBe("abc_DEF-1");
		expect(invitationTokenFromHash("#token=")).toBeNull();
		expect(invitationTokenFromHash("")).toBeNull();
	});

	test("solo vuelve a rutas internas tras iniciar sesión", () => {
		expect(safeReturnPath("/comunidades/invitacion")).toBe(
			"/comunidades/invitacion",
		);
		expect(safeReturnPath("//evil.example")).toBeNull();
		expect(safeReturnPath("https://evil.example")).toBeNull();
		expect(safeReturnPath("/\\evil.example")).toBeNull();
		expect(safeReturnPath("/a\nb")).toBeNull();
		expect(safeReturnPath(null)).toBeNull();
	});
});
