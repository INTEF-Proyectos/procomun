import { afterEach, describe, expect, mock, test } from "bun:test";
import { HttpApiClient } from "./http-api-client.ts";

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json" },
	});
}

function mockFetch(response: Response): void {
	globalThis.fetch = mock(async () => response) as unknown as typeof fetch;
}

describe("HttpApiClient settings", () => {
	const originalFetch = globalThis.fetch;

	afterEach(() => {
		mock.restore();
		globalThis.fetch = originalFetch;
	});

	// #724: con un 400 el cliente resolvía con el JSON de error y el panel
	// anunciaba «Avisos guardados» aunque la API hubiera rechazado el cambio.
	test("updateSettings rechaza si la API devuelve un error", async () => {
		mockFetch(
			jsonResponse({ error: "El título del aviso es obligatorio" }, 400),
		);
		const client = new HttpApiClient();

		await expect(
			client.updateSettings({ announcement_title: "" }),
		).rejects.toThrow("El título del aviso es obligatorio");
	});

	test("updateSettings usa un mensaje propio si el error no trae texto", async () => {
		mockFetch(jsonResponse({}, 500));
		const client = new HttpApiClient();

		await expect(
			client.updateSettings({ announcement_title: "Aviso" }),
		).rejects.toThrow("Error al guardar la configuración");
	});

	// #724: un 503 al cargar devolvía el JSON de error como si fueran ajustes y
	// el formulario se quedaba con los valores por defecto.
	test("getSettings rechaza si la API no está disponible", async () => {
		mockFetch(jsonResponse({ error: "No disponible" }, 503));
		const client = new HttpApiClient();

		await expect(client.getSettings()).rejects.toThrow("No disponible");
	});

	test("updateSettings devuelve la configuración guardada", async () => {
		mockFetch(jsonResponse({ announcement_enabled: "true" }));
		const client = new HttpApiClient();

		await expect(
			client.updateSettings({ announcement_enabled: "true" }),
		).resolves.toEqual({ announcement_enabled: "true" });
	});
});
