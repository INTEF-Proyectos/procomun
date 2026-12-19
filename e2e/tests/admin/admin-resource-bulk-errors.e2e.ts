import { expect, type Page, type Route, test } from "@playwright/test";
import { loginAs } from "../../utils/auth";

// Revisión de #736: un lote puede aplicarse a medias. El panel no debe suponer
// lo que pasó: tras un éxito parcial o un fallo de la petición entera (red,
// 500) vuelve a leer la lista del servidor y muestra el estado real.

/** Una sola palabra por prueba: los e2e en paralelo no se ven en la búsqueda. */
function uniqueStamp(prefix: string): string {
	return `${prefix}${crypto.randomUUID().replaceAll("-", "")}`;
}

async function createResource(page: Page, title: string): Promise<string> {
	const areasResponse = await page.request.get("/api/v1/knowledge-areas");
	expect(areasResponse.ok()).toBe(true);
	const { areas } = (await areasResponse.json()) as {
		areas: { id: string; active: boolean }[];
	};
	const area = areas.find((candidate) => candidate.active);
	if (!area) throw new Error("El seed no tiene áreas de conocimiento activas");

	const created = await page.request.post("/api/admin/resources", {
		data: {
			title,
			description: "Recurso temporal del e2e de lotes con fallos",
			language: "es",
			license: "cc-by",
			resourceType: "documento",
			author: "INTEF Oficial",
			knowledgeAreaIds: [area.id],
		},
	});
	const body = await created.text();
	expect(created.ok(), body).toBe(true);
	return (JSON.parse(body) as { id: string }).id;
}

async function publish(page: Page, id: string) {
	const published = await page.request.patch(
		`/api/admin/resources/${id}/status`,
		{ data: { status: "published" } },
	);
	expect(published.ok(), await published.text()).toBe(true);
}

/** Deja la petición llegar al servidor, pero al navegador le contesta un 500. */
async function applyThenFail(route: Route) {
	await route.fetch();
	await route.fulfill({ status: 500, json: { error: "Error interno" } });
}

async function selectAll(page: Page, stamp: string, titles: string[]) {
	await page.goto("/admin?section=resources");
	// La carga inicial (sin filtro) puede llegar después del filtro y vaciar la
	// selección: se espera a que termine antes de filtrar.
	await page.waitForLoadState("networkidle");
	await page
		.getByPlaceholder("Buscar por titulo, autor o palabra clave...")
		.fill(stamp);
	await page.getByRole("button", { name: "Aplicar filtros" }).click();
	for (const title of titles) {
		await page.getByRole("checkbox", { name: `Seleccionar ${title}` }).check();
	}
	await expect(
		page
			.getByRole("region", { name: "Operaciones masivas" })
			.getByText(`${titles.length} seleccionados`),
	).toBeVisible();
}

function bulkButton(page: Page, name: string) {
	return page
		.getByRole("region", { name: "Operaciones masivas" })
		.getByRole("button", { name, exact: true });
}

function dialogButton(page: Page, name: string) {
	return page
		.locator("dialog.admin-modal-overlay")
		.getByRole("button", { name, exact: true });
}

function row(page: Page, title: string) {
	return page.getByRole("row").filter({ hasText: title });
}

test.describe("Admin - Lotes con fallos (#736)", () => {
	test.beforeEach(async ({ page }) => {
		await loginAs(page, "admin");
	});

	test("borrado en lote: si la petición falla tras aplicarse, recarga la lista", async ({
		page,
	}) => {
		const stamp = uniqueStamp("loteborrar");
		const titles = [`${stamp} A`, `${stamp} B`];
		const ids = [
			await createResource(page, titles[0] as string),
			await createResource(page, titles[1] as string),
		];
		try {
			await selectAll(page, stamp, titles);
			await page.route("**/api/admin/resources/bulk-delete", applyThenFail);

			await bulkButton(page, "Eliminar").click();
			await dialogButton(page, "Eliminar").click();

			await expect(
				page.getByText(
					"Error interno. La lista se ha recargado con el estado actual.",
				),
			).toBeVisible();
			for (const title of titles) {
				await expect(row(page, title)).toHaveCount(0);
			}
		} finally {
			for (const id of ids) {
				await page.request.delete(`/api/admin/resources/${id}`);
			}
		}
	});

	test("despublicar en lote: si la petición falla tras aplicarse, muestra el estado real", async ({
		page,
	}) => {
		const stamp = uniqueStamp("lotedespublicar");
		const titles = [`${stamp} A`, `${stamp} B`];
		const ids = [
			await createResource(page, titles[0] as string),
			await createResource(page, titles[1] as string),
		];
		try {
			for (const id of ids) await publish(page, id);
			await selectAll(page, stamp, titles);
			await page.route("**/api/admin/resources/bulk-status", applyThenFail);

			await bulkButton(page, "Despublicar").click();
			await page
				.locator("dialog.admin-modal-overlay")
				.getByLabel("Motivo")
				.fill("Motivo del e2e de lotes con fallos");
			await dialogButton(page, "Despublicar").click();

			await expect(
				page.getByText(
					"Error interno. La lista se ha recargado con el estado actual.",
				),
			).toBeVisible();
			for (const title of titles) {
				await expect(row(page, title)).toContainText("Archivado");
				await expect(
					page.getByRole("checkbox", { name: `Seleccionar ${title}` }),
				).not.toBeChecked();
			}
		} finally {
			for (const id of ids) {
				await page.request.delete(`/api/admin/resources/${id}`);
			}
		}
	});

	test("borrado parcial: el fallo del 2.º no oculta lo borrado del 1.º y el 3.º", async ({
		page,
	}) => {
		const stamp = uniqueStamp("loteparcial");
		const titles = [`${stamp} A`, `${stamp} B`, `${stamp} C`];
		const ids = [
			await createResource(page, titles[0] as string),
			await createResource(page, titles[1] as string),
			await createResource(page, titles[2] as string),
		];
		const [first, second, third] = ids as [string, string, string];
		try {
			await selectAll(page, stamp, titles);
			// El servidor borra el 1.º y el 3.º; el 2.º simula la excepción del
			// repositorio con el resultado por recurso que da la API.
			await page.route("**/api/admin/resources/bulk-delete", async (route) => {
				await route.fetch({
					postData: JSON.stringify({ ids: [first, third] }),
				});
				await route.fulfill({
					json: {
						results: [
							{ id: first, ok: true },
							{ id: second, ok: false, error: "Error interno" },
							{ id: third, ok: true },
						],
						succeeded: 2,
						failed: 1,
					},
				});
			});

			await bulkButton(page, "Eliminar").click();
			await dialogButton(page, "Eliminar").click();

			await expect(
				page.getByText(
					`2 recursos eliminados. 1 recurso no se pudo eliminar: «${titles[1]}» (Error interno).`,
				),
			).toBeVisible();
			await expect(row(page, titles[0] as string)).toHaveCount(0);
			await expect(row(page, titles[1] as string)).toBeVisible();
			await expect(row(page, titles[2] as string)).toHaveCount(0);
		} finally {
			for (const id of ids) {
				await page.request.delete(`/api/admin/resources/${id}`);
			}
		}
	});
});
