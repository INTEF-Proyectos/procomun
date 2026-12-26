import { afterEach, expect, mock, test } from "bun:test";
import { postElpx } from "./http-api-client.ts";

const originalFetch = globalThis.fetch;
const file = new File(["contenido"], "proyecto.elpx");

afterEach(() => {
	globalThis.fetch = originalFetch;
});

test("el guardado envía el archivo al recurso con su nombre", async () => {
	const request = mock(async (_url: string, _init: RequestInit) =>
		Response.json({ ok: true }),
	);
	globalThis.fetch = request as unknown as typeof fetch;
	const response = await postElpx("save/42", file);
	expect(response.ok).toBe(true);
	const [url, init] = request.mock.calls[0]!;
	expect(url).toBe("/api/admin/elpx/save/42");
	expect(init).toMatchObject({ method: "POST", credentials: "include" });
	const uploaded = (init.body as FormData).get("file") as File;
	expect(uploaded.name).toBe(file.name);
	expect(await uploaded.text()).toBe(await file.text());
});

test.each([
	[
		Response.json(
			{ error: "Cuota de almacenamiento superada" },
			{ status: 413 },
		),
		"Cuota de almacenamiento superada",
	],
	[new Response(null, { status: 413 }), "supera el límite"],
	[new Response(null, { status: 503 }), "Error al guardar"],
] as const)(
	"distingue los errores del servidor y los de la API (%#)",
	async (response, message) => {
		globalThis.fetch = mock(async () => response) as unknown as typeof fetch;
		await expect(postElpx("upload/42", file)).rejects.toThrow(message);
	},
);
