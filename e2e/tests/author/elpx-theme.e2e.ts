import { expect, type Page, test } from "@playwright/test";
import { loginAs } from "../../utils/auth";

const THEMES = [
	{ name: "base", title: "Default" },
	{ name: "neo", title: "Neo" },
];

/** Abre la edición de un recurso recién creado, sin .elpx, con dos estilos. */
async function openResourceWithoutElpx(page: Page) {
	await loginAs(page, "author");
	const created = await page.request.post("/api/admin/resources", {
		data: {
			title: "Estilo e2e",
			description: "Recurso de prueba",
			language: "es",
			license: "cc-by",
			resourceType: "documento",
			author: "Autora de prueba",
		},
	});
	expect(created.ok()).toBe(true);
	const { id } = (await created.json()) as { id: string };
	await page.route("**/api/admin/elpx/themes", (route) =>
		route.fulfill({ json: THEMES }),
	);
	await page.goto(`/editar?id=${id}`);
	return page.getByLabel("Estilo del recurso");
}

test("la primera regeneración muestra la vista previa sin recargar (#653)", async ({
	page,
}) => {
	const select = await openResourceWithoutElpx(page);
	await page.route("**/api/admin/elpx/generate/*", (route) =>
		route.fulfill({
			json: {
				ok: true,
				elpxHash: "hash-e2e",
				hasPreview: true,
				previewUrl: "about:blank",
				elpxFileUrl: null,
			},
		}),
	);
	const preview = page.getByTitle("Vista previa");
	await expect(preview).toHaveCount(0);

	await select.selectOption("neo");

	await expect(preview).toHaveAttribute("src", "about:blank");
});

test("el selector se bloquea al regenerar y vuelve al estilo confirmado si falla (#653)", async ({
	page,
}) => {
	const select = await openResourceWithoutElpx(page);
	let respond!: () => void;
	const released = new Promise<void>((resolve) => {
		respond = resolve;
	});
	await page.route("**/api/admin/elpx/generate/*", async (route) => {
		await released;
		await route.fulfill({ status: 500, json: { error: "No se pudo generar" } });
	});

	await select.selectOption("neo");
	await expect(select).toBeDisabled();

	respond();
	await expect(select).toBeEnabled();
	await expect(select).toHaveValue("base");
});

test("quitar un adjunto regenera el paquete una sola vez (#654)", async ({
	page,
}) => {
	let deleted = false;
	await page.route("**/api/admin/resources/*/media", (route) =>
		route.fulfill({
			json: deleted
				? []
				: [
						{
							id: "media-e2e",
							resourceId: "r",
							type: "file",
							url: "/uploads/media-e2e",
							fileSize: 10,
							filename: "apuntes.pdf",
							isPrimary: 0,
						},
					],
		}),
	);
	await page.route("**/api/admin/resources/*/media/*", (route) => {
		deleted = true;
		return route.fulfill({ json: { id: "media-e2e", deleted: true } });
	});
	let generateCalls = 0;
	await page.route("**/api/admin/elpx/generate/*", (route) => {
		generateCalls += 1;
		return route.fulfill({
			json: {
				ok: true,
				elpxHash: `hash-${generateCalls}`,
				hasPreview: true,
				previewUrl: "about:blank",
				elpxFileUrl: null,
			},
		});
	});
	await openResourceWithoutElpx(page);
	page.on("dialog", (dialog) => dialog.accept());

	await page.getByTitle("Eliminar archivo").click();

	await expect(page.getByTitle("Vista previa")).toHaveAttribute(
		"src",
		"about:blank",
	);
	await expect(page.getByText("Paquete .elpx actualizado.")).toBeVisible();
	// Da tiempo a una segunda petición antes de contar.
	await page.waitForTimeout(500);
	expect(generateCalls).toBe(1);
});
