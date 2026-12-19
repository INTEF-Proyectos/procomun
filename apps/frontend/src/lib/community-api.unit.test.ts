import { afterEach, describe, expect, test } from "bun:test";
import {
	CommunityApiError,
	communityApi,
	setCommunityFetcher,
} from "./community-api.ts";

type Call = { url: string; method: string; body: unknown };

function stub(status: number, payload: unknown) {
	const calls: Call[] = [];
	setCommunityFetcher(async (input: string, init?: RequestInit) => {
		calls.push({
			url: String(input),
			method: init?.method ?? "GET",
			body: init?.body ? JSON.parse(String(init.body)) : undefined,
		});
		return new Response(JSON.stringify(payload), {
			status,
			headers: { "Content-Type": "application/json" },
		});
	});
	return calls;
}

afterEach(() => setCommunityFetcher(null));

describe("cliente de la API de comunidades", () => {
	test("el listado manda solo los filtros con valor", async () => {
		const calls = stub(200, { data: [], total: 0, limit: 9, offset: 0 });
		await communityApi.list({ q: "arte", visibility: "", limit: 9, offset: 0 });
		expect(calls[0]?.url).toBe("/api/v1/communities?q=arte&limit=9&offset=0");
	});

	test("una ficha que no existe o no se puede ver es null", async () => {
		stub(404, { error: "Comunidad no encontrada" });
		expect(await communityApi.get("secreta")).toBeNull();
	});

	test("los errores llevan el código y el mensaje de la API", async () => {
		stub(409, {
			error: "No se puede quitar al último administrador",
		});
		const error = await communityApi
			.removeMember("c", "u1")
			.catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(CommunityApiError);
		expect((error as CommunityApiError).status).toBe(409);
		expect((error as CommunityApiError).message).toBe(
			"No se puede quitar al último administrador",
		);
	});

	test("los 400 de validación conservan los detalles por campo", async () => {
		stub(400, {
			error: "Datos inválidos",
			details: [{ field: "slug", message: "alias" }],
		});
		const error = (await communityApi
			.create({ title: "T" })
			.catch((caught: unknown) => caught)) as CommunityApiError;
		expect(error.details).toEqual([{ field: "slug", message: "alias" }]);
	});

	test("sin cuerpo JSON el mensaje es el código HTTP", async () => {
		setCommunityFetcher(async () => new Response("<html>", { status: 502 }));
		const error = (await communityApi
			.mine()
			.catch((caught: unknown) => caught)) as CommunityApiError;
		expect(error.message).toBe("HTTP 502");
	});

	test("el token de la invitación va en el cuerpo, no en la URL", async () => {
		const calls = stub(200, { slug: "c", status: "accepted" });
		await communityApi.respondInvitationByToken("secreto", "accept");
		expect(calls[0]).toEqual({
			url: "/api/v1/communities/invitations/by-token/accept",
			method: "POST",
			body: { token: "secreto" },
		});
	});

	test("la solicitud de ingreso omite el mensaje vacío", async () => {
		const calls = stub(201, { requestId: "r", status: "pending" });
		await communityApi.requestMembership("c", "   ");
		await communityApi.requestMembership("c", " Hola ");
		expect(calls.map((call) => call.body)).toEqual([{}, { message: "Hola" }]);
	});

	test("las rutas del panel van a /api/admin/communities", async () => {
		const calls = stub(200, { data: [], total: 0, limit: 20, offset: 0 });
		await communityApi.admin.list({ withoutAdmin: true, limit: 20 });
		await communityApi.admin.list({
			q: "fp y",
			visibility: "private",
			status: "draft",
			newestFirst: true,
		});
		await communityApi.admin.reject("id 1", "Motivo");
		await communityApi.admin.assignAdmin("id1", "u1");
		await communityApi.admin.approve("id1");
		await communityApi.admin.remove("id1");
		expect(calls.map(({ method, url }) => `${method} ${url}`)).toEqual([
			"GET /api/admin/communities?withoutAdmin=true&limit=20",
			"GET /api/admin/communities?status=draft&visibility=private&q=fp+y&sort=newest",
			"POST /api/admin/communities/id%201/reject",
			"PUT /api/admin/communities/id1/admins",
			"POST /api/admin/communities/id1/approve",
			"DELETE /api/admin/communities/id1",
		]);
		expect(calls[2]?.body).toEqual({ reason: "Motivo" });
	});

	test("cada acción usa su método y su ruta", async () => {
		const calls = stub(200, {});
		await communityApi.resources("c", { q: "x", type: "video" });
		await communityApi.members("c", { limit: 100 });
		await communityApi.trackView("c", "s1");
		await communityApi.update("c", { title: "T" });
		await communityApi.resubmit("c");
		await communityApi.setStatus("c", "draft");
		await communityApi.setMemberRole("c", "u1", "admin");
		await communityApi.linkResource("c", "r1");
		await communityApi.unlinkResource("c", "r1");
		await communityApi.withdrawMembership("c");
		await communityApi.joinRequests("c");
		await communityApi.decideJoinRequest("c", "q1", "reject");
		await communityApi.invite("c", "a@b.es");
		await communityApi.invitations("c");
		await communityApi.revokeInvitation("c", "i1");
		await communityApi.myInvitations();
		await communityApi.respondInvitation("i1", "decline");
		await communityApi.invitationByToken("t");
		await communityApi.forResource("recurso");
		expect(calls.map(({ method, url }) => `${method} ${url}`)).toEqual([
			"GET /api/v1/communities/c/resources?q=x&type=video",
			"GET /api/v1/communities/c/members?limit=100",
			"POST /api/v1/communities/c/view",
			"PATCH /api/v1/communities/c",
			"POST /api/v1/communities/c/resubmit",
			"PATCH /api/v1/communities/c/status",
			"PATCH /api/v1/communities/c/members/u1",
			"PUT /api/v1/communities/c/resources/r1",
			"DELETE /api/v1/communities/c/resources/r1",
			"DELETE /api/v1/communities/c/membership",
			"GET /api/v1/communities/c/join-requests",
			"POST /api/v1/communities/c/join-requests/q1/reject",
			"POST /api/v1/communities/c/invitations",
			"GET /api/v1/communities/c/invitations",
			"DELETE /api/v1/communities/c/invitations/i1",
			"GET /api/v1/communities/mine/invitations",
			"POST /api/v1/communities/invitations/i1/decline",
			"POST /api/v1/communities/invitations/by-token",
			"GET /api/v1/resources/recurso/communities",
		]);
	});

	test("otros errores de la ficha no se tapan como null", async () => {
		stub(500, { error: "Fallo" });
		await expect(communityApi.get("c")).rejects.toBeInstanceOf(
			CommunityApiError,
		);
	});
});
