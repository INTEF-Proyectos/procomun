import { afterEach, describe, expect, mock, test } from "bun:test";
import { HttpApiClient } from "./http-api-client.ts";

function mockFetch(body: unknown, status = 200) {
	const fetchMock = mock(
		async (_url: string, _init?: RequestInit) =>
			new Response(JSON.stringify(body), { status }),
	);
	globalThis.fetch = fetchMock as unknown as typeof fetch;
	return fetchMock;
}

describe("HttpApiClient: preguntas frecuentes (#807)", () => {
	const originalFetch = globalThis.fetch;
	const client = new HttpApiClient();

	afterEach(() => {
		globalThis.fetch = originalFetch;
	});

	test("la Ayuda lee las publicadas del endpoint público", async () => {
		const data = [{ id: "a", question: "A", answer: "Sí" }];
		const fetchMock = mockFetch({ data });
		expect(await client.listFaq()).toEqual(data);
		expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/v1/faq");
	});

	test("cada acción del panel llama a su ruta", async () => {
		const fetchMock = mockFetch({ data: [] });
		await client.listAdminFaq();
		await client.createFaqEntry({
			question: "A",
			answer: "B",
			published: true,
		});
		await client.updateFaqEntry("a/b", { published: false });
		await client.reorderFaq(["b", "a"]);
		await client.deleteFaqEntry("a");
		expect(
			fetchMock.mock.calls.map(([url, init]) => [
				init?.method ?? "GET",
				url,
				init?.body,
			]),
		).toEqual([
			["GET", "/api/admin/faq", undefined],
			[
				"POST",
				"/api/admin/faq",
				'{"question":"A","answer":"B","published":true}',
			],
			["PATCH", "/api/admin/faq/a%2Fb", '{"published":false}'],
			["PUT", "/api/admin/faq/order", '{"ids":["b","a"]}'],
			["DELETE", "/api/admin/faq/a", undefined],
		]);
	});

	test("un error de la API rechaza con su mensaje", async () => {
		mockFetch({ error: "No disponible" }, 503);
		const failure = { error: "No disponible" };
		await expect(client.listFaq()).rejects.toEqual(failure);
		await expect(client.listAdminFaq()).rejects.toEqual(failure);
		await expect(client.reorderFaq([])).rejects.toEqual(failure);
		await expect(client.deleteFaqEntry("a")).rejects.toEqual(failure);
	});
});
