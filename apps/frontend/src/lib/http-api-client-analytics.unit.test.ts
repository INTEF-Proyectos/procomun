import { afterEach, describe, expect, mock, test } from "bun:test";
import { HttpApiClient } from "./http-api-client.ts";

type FetchCall = { url: string; init?: RequestInit };

function mockFetchQueue(responses: Response[]): FetchCall[] {
	const calls: FetchCall[] = [];
	globalThis.fetch = mock(
		async (url: string | URL | Request, init?: RequestInit) => {
			calls.push({ url: String(url), init });
			const response = responses.shift();
			if (!response) throw new Error(`Unexpected fetch call: ${String(url)}`);
			return response;
		},
	) as unknown as typeof fetch;
	return calls;
}

describe("HttpApiClient analytics (#717)", () => {
	const originalFetch = globalThis.fetch;

	afterEach(() => {
		mock.restore();
		globalThis.fetch = originalFetch;
	});

	test("el informe de recursos envía todos los filtros y pagina", async () => {
		const calls = mockFetchQueue([
			new Response(
				JSON.stringify({ data: [], total: 0, limit: 20, offset: 40 }),
				{ headers: { "Content-Type": "application/json" } },
			),
		]);
		const client = new HttpApiClient();

		await client.listResourceReport({
			from: "2026-01-01",
			to: "2026-01-31",
			license: "cc-by",
			tag: "fracciones",
			collectionId: "col-1",
			resourceType: "video",
			limit: 20,
			offset: 40,
		});

		const url = new URL(calls[0]?.url ?? "", "http://localhost");
		expect(url.pathname).toBe("/api/admin/analytics/resources");
		expect(url.searchParams.get("from")).toBe("2026-01-01");
		expect(url.searchParams.get("license")).toBe("cc-by");
		expect(url.searchParams.get("tag")).toBe("fracciones");
		expect(url.searchParams.get("collectionId")).toBe("col-1");
		expect(url.searchParams.get("resourceType")).toBe("video");
		expect(url.searchParams.get("offset")).toBe("40");
	});

	test("cada informe de usuarios llama a su ruta", async () => {
		const calls = mockFetchQueue([
			new Response(JSON.stringify({ data: [], total: 0 }), { status: 200 }),
			new Response(JSON.stringify({ data: [], total: 0 }), { status: 200 }),
			new Response(JSON.stringify({ data: [], total: 0 }), { status: 200 }),
			new Response(JSON.stringify({ data: [], total: 0 }), { status: 200 }),
		]);
		const client = new HttpApiClient();

		await client.listUserRegistrationsReport();
		await client.listUserLastAccessReport();
		await client.listMostActiveUsersReport();
		await client.listAccountRemovalsReport();

		expect(
			calls.map((call) => new URL(call.url, "http://localhost").pathname),
		).toEqual([
			"/api/admin/analytics/users/registrations",
			"/api/admin/analytics/users/last-access",
			"/api/admin/analytics/users/most-active",
			"/api/admin/analytics/users/removals",
		]);
	});

	test("la exportación devuelve el nombre del servidor y el CSV", async () => {
		mockFetchQueue([
			new Response("id,titulo\r\n1,Uno\r\n", {
				status: 200,
				headers: {
					"Content-Type": "text/csv; charset=utf-8",
					"Content-Disposition":
						'attachment; filename="informe-recursos-2026-12-14.csv"',
				},
			}),
		]);
		const client = new HttpApiClient();

		expect(await client.exportAnalyticsReport("resources")).toEqual({
			filename: "informe-recursos-2026-12-14.csv",
			csv: "id,titulo\r\n1,Uno\r\n",
		});
	});
});
