import { afterEach, describe, expect, mock, test } from "bun:test";
import { HttpApiClient } from "./http-api-client.ts";

type FetchCall = { url: string; init?: RequestInit };

function captureFetch(response: Response): { calls: FetchCall[] } {
	const calls: FetchCall[] = [];
	globalThis.fetch = mock(
		async (url: string | URL | Request, init?: RequestInit) => {
			calls.push({ url: String(url), init });
			return response;
		},
	) as unknown as typeof fetch;
	return { calls };
}

function getCall(calls: FetchCall[], index: number): FetchCall {
	const call = calls[index];
	if (!call) throw new Error(`Expected fetch call at index ${index}`);
	return call;
}

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json" },
	});
}

describe("HttpApiClient.createUser (DEF-019)", () => {
	const originalFetch = globalThis.fetch;
	afterEach(() => {
		mock.restore();
		globalThis.fetch = originalFetch;
	});

	test("crea el usuario contra /api/admin/users SIN usar el registro público", async () => {
		const { calls } = captureFetch(
			jsonResponse({ id: "u-new", created: true }, 201),
		);
		const client = new HttpApiClient();

		const result = await client.createUser({
			name: "Nueva",
			email: "nueva@test.com",
			password: "supersecret8",
			role: "editor",
		});

		expect(result).toEqual({ ok: true, id: "u-new" });
		expect(calls).toHaveLength(1);
		// Regresión DEF-019: jamás debe llamar al endpoint público de Better Auth.
		expect(getCall(calls, 0).url).toBe("/api/admin/users");
		expect(getCall(calls, 0).url).not.toContain("/api/auth/sign-up");
		expect(getCall(calls, 0).init?.method).toBe("POST");
		expect(getCall(calls, 0).init?.credentials).toBe("include");
		expect(JSON.parse(getCall(calls, 0).init?.body as string)).toEqual({
			name: "Nueva",
			email: "nueva@test.com",
			password: "supersecret8",
			role: "editor",
		});
	});

	test("propaga errores de validación", async () => {
		captureFetch(
			jsonResponse(
				{
					error: "Datos inválidos",
					details: [{ field: "email", message: "Correo electrónico inválido" }],
				},
				400,
			),
		);
		const client = new HttpApiClient();

		const result = await client.createUser({ email: "malo", password: "x" });
		expect(result.ok).toBe(false);
		expect(result.error).toBe("Datos inválidos");
		expect(result.details?.[0]?.field).toBe("email");
	});
});

describe("HttpApiClient.updateUser (DEF-004)", () => {
	const originalFetch = globalThis.fetch;
	afterEach(() => {
		mock.restore();
		globalThis.fetch = originalFetch;
	});

	test("envía nombre y bio en el PATCH a /api/admin/users/:id", async () => {
		const { calls } = captureFetch(jsonResponse({ id: "u-1", updated: true }));
		const client = new HttpApiClient();

		const result = await client.updateUser("u-1", {
			name: "Nuevo Nombre",
			bio: "Mi nueva bio",
		});

		expect(result).toEqual({ ok: true });
		expect(calls).toHaveLength(1);
		expect(getCall(calls, 0).url).toBe("/api/admin/users/u-1");
		expect(getCall(calls, 0).init?.method).toBe("PATCH");
		expect(getCall(calls, 0).init?.credentials).toBe("include");
		// Regresión DEF-004: la bio debe viajar en el cuerpo del PATCH.
		const body = JSON.parse(getCall(calls, 0).init?.body as string);
		expect(body.name).toBe("Nuevo Nombre");
		expect(body.bio).toBe("Mi nueva bio");
	});
});

describe("HttpApiClient.updateMyProfile (PR-234)", () => {
	const originalFetch = globalThis.fetch;
	afterEach(() => {
		mock.restore();
		globalThis.fetch = originalFetch;
	});

	test("usa el endpoint público autenticado del perfil propio", async () => {
		const { calls } = captureFetch(jsonResponse({ id: "u-1", updated: true }));
		const client = new HttpApiClient();

		const result = await client.updateMyProfile({
			name: "Nuevo Nombre",
			bio: "Mi nueva bio",
		});

		expect(result).toEqual({ ok: true });
		expect(calls).toHaveLength(1);
		expect(getCall(calls, 0).url).toBe("/api/v1/users/me/profile");
		expect(getCall(calls, 0).init?.method).toBe("PATCH");
		expect(getCall(calls, 0).init?.credentials).toBe("include");
		expect(JSON.parse(getCall(calls, 0).init?.body as string)).toEqual({
			name: "Nuevo Nombre",
			bio: "Mi nueva bio",
		});
	});

	test("expone el error cuando el guardado falla", async () => {
		captureFetch(jsonResponse({ error: "Permisos insuficientes" }, 403));
		const client = new HttpApiClient();

		const result = await client.updateMyProfile({ name: "Nope" });
		expect(result).toEqual({ ok: false, error: "Permisos insuficientes" });
	});

	test("envía los datos ampliados y devuelve los errores por campo (#533)", async () => {
		const details = [
			{ field: "profile.website", code: "invalid_url", message: "x" },
		];
		const { calls } = captureFetch(
			jsonResponse({ error: "Datos inválidos", details }, 400),
		);
		const client = new HttpApiClient();

		const result = await client.updateMyProfile({
			name: "Ana",
			profile: { website: "javascript:alert(1)", locality: "Burgos" },
		});

		expect(JSON.parse(getCall(calls, 0).init?.body as string)).toEqual({
			name: "Ana",
			profile: { website: "javascript:alert(1)", locality: "Burgos" },
		});
		expect(result).toEqual({
			ok: false,
			error: "Datos inválidos",
			fieldErrors: [{ field: "profile.website", code: "invalid_url" }],
		});
	});
});

describe("HttpApiClient.deleteUser (DEF-020)", () => {
	const originalFetch = globalThis.fetch;
	afterEach(() => {
		mock.restore();
		globalThis.fetch = originalFetch;
	});

	test("elimina contra /api/admin/users/:id", async () => {
		const { calls } = captureFetch(jsonResponse({ id: "u-1", deleted: true }));
		const client = new HttpApiClient();

		const result = await client.deleteUser("u-1");

		expect(result).toEqual({ ok: true });
		expect(getCall(calls, 0).url).toBe("/api/admin/users/u-1");
		expect(getCall(calls, 0).init?.method).toBe("DELETE");
		expect(getCall(calls, 0).init?.credentials).toBe("include");
	});

	test("devuelve error cuando la baja falla", async () => {
		captureFetch(jsonResponse({ error: "Usuario no encontrado" }, 404));
		const client = new HttpApiClient();

		const result = await client.deleteUser("missing");
		expect(result).toEqual({ ok: false, error: "Usuario no encontrado" });
	});
});

describe("HttpApiClient usuarios del panel (#719)", () => {
	const originalFetch = globalThis.fetch;
	afterEach(() => {
		mock.restore();
		globalThis.fetch = originalFetch;
	});

	test("el listado envía el filtro de cuenta activa o bloqueada", async () => {
		const { calls } = captureFetch(
			jsonResponse({ data: [], total: 0, limit: 10, offset: 20 }),
		);
		const client = new HttpApiClient();

		await client.listUsers({
			q: "ana",
			role: "author",
			status: "blocked",
			limit: 10,
			offset: 20,
		});

		expect(getCall(calls, 0).url).toBe(
			"/api/admin/users?q=ana&role=author&status=blocked&limit=10&offset=20",
		);
	});

	test("pide la actividad de la cuenta paginada", async () => {
		const { calls } = captureFetch(
			jsonResponse({ data: [], total: 0, limit: 20, offset: 0 }),
		);
		const client = new HttpApiClient();

		await client.listUserActivity("u-1", { limit: 20, offset: 0 });

		expect(getCall(calls, 0).url).toBe(
			"/api/admin/users/u-1/activity?limit=20&offset=0",
		);
		expect(getCall(calls, 0).init?.credentials).toBe("include");
	});

	test("pide los recursos asociados a la cuenta", async () => {
		const { calls } = captureFetch(
			jsonResponse({ data: [], total: 0, limit: 10, offset: 0 }),
		);
		const client = new HttpApiClient();

		await client.listUserResources("u-2", { limit: 10, offset: 0 });

		expect(getCall(calls, 0).url).toBe(
			"/api/admin/users/u-2/resources?limit=10&offset=0",
		);
	});

	test("un error HTTP de la actividad no se devuelve como página de datos", async () => {
		captureFetch(jsonResponse({ error: "Permisos insuficientes" }, 403));
		const client = new HttpApiClient();

		await expect(client.listUserActivity("u-1")).rejects.toThrow(
			"Permisos insuficientes",
		);
	});

	test("un error HTTP de los recursos no se devuelve como página de datos", async () => {
		captureFetch(jsonResponse({ error: "Usuario no encontrado" }, 404));
		const client = new HttpApiClient();

		await expect(client.listUserResources("u-2")).rejects.toThrow(
			"Usuario no encontrado",
		);
	});

	test("un error HTTP sin cuerpo JSON conserva el código de estado", async () => {
		captureFetch(new Response("", { status: 500 }));
		const client = new HttpApiClient();

		await expect(client.listUserActivity("u-1")).rejects.toThrow("HTTP 500");
	});

	test("una caída de red se propaga como rechazo", async () => {
		globalThis.fetch = mock(async () => {
			throw new TypeError("Failed to fetch");
		}) as unknown as typeof fetch;
		const client = new HttpApiClient();

		await expect(client.listUserResources("u-2")).rejects.toThrow(
			"Failed to fetch",
		);
	});
});
