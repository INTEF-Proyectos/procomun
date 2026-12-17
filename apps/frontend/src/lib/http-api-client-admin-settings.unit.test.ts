import { afterEach, describe, expect, mock, test } from "bun:test";
import { HttpApiClient } from "./http-api-client.ts";

const originalFetch = globalThis.fetch;

type Call = { url: string; init?: RequestInit };

function stubFetch(response: Response): Call[] {
	const calls: Call[] = [];
	globalThis.fetch = mock(
		async (url: string | URL | Request, init?: RequestInit) => {
			calls.push({ url: String(url), init });
			return response;
		},
	) as unknown as typeof fetch;
	return calls;
}

describe("HttpApiClient: ajustes de administración (#749)", () => {
	afterEach(() => {
		mock.restore();
		globalThis.fetch = originalFetch;
	});

	test("getSettings lee los ajustes con la sesión", async () => {
		const calls = stubFetch(
			Response.json({ badge_novedad_days: "45", siteName: "Procomun" }),
		);
		const settings = await new HttpApiClient().getSettings();
		expect(settings).toMatchObject({ badge_novedad_days: "45" });
		expect(calls[0]?.url).toBe("/api/admin/settings");
		expect(calls[0]?.init?.credentials).toBe("include");
	});

	test("getSettings lanza si la API no responde con éxito", async () => {
		stubFetch(Response.json({ error: "No disponible" }, { status: 503 }));
		await expect(new HttpApiClient().getSettings()).rejects.toThrow(
			"No disponible",
		);
	});

	test("updateSettings envía el PUT y devuelve los ajustes guardados", async () => {
		const calls = stubFetch(Response.json({ badge_novedad_days: "60" }));
		const saved = await new HttpApiClient().updateSettings({
			badge_novedad_days: "60",
		});
		expect(saved).toEqual({ badge_novedad_days: "60" });
		expect(calls[0]?.url).toBe("/api/admin/settings");
		expect(calls[0]?.init?.method).toBe("PUT");
		expect(calls[0]?.init?.credentials).toBe("include");
		expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
			badge_novedad_days: "60",
		});
	});

	test("updateSettings lanza si la API no responde con éxito", async () => {
		stubFetch(Response.json({ error: "Error al guardar" }, { status: 500 }));
		await expect(
			new HttpApiClient().updateSettings({ badge_novedad_days: "60" }),
		).rejects.toThrow("Error al guardar");
	});
});
