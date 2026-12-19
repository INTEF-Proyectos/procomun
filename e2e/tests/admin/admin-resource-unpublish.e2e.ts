import { expect, type Page, test } from "@playwright/test";
import { loginAs } from "../../utils/auth";

// #736: despublicar exige motivo en la API (RF-2, ADR-0049) y el panel no lo
// pedía, así que la operación fallaba tanto por fila como en lote. Estas
// pruebas comprueban desde el navegador que el motivo se recoge, llega a la API
// y queda registrado en el historial editorial del recurso.

interface EditorialTimelineEntry {
	type: string;
	action?: string;
	fromStatus?: string;
	toStatus?: string;
	reason?: string | null;
}

/** Crea un recurso publicado real, con un área de conocimiento (#448). */
async function createPublishedResource(
	page: Page,
	title: string,
): Promise<string> {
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
			description: "Recurso temporal del e2e de despublicar",
			language: "es",
			license: "cc-by",
			resourceType: "documento",
			author: "INTEF Oficial",
			knowledgeAreaIds: [area.id],
		},
	});
	const createdBody = await created.text();
	expect(created.ok(), createdBody).toBe(true);
	const { id } = JSON.parse(createdBody) as { id: string };

	const published = await page.request.patch(
		`/api/admin/resources/${id}/status`,
		{ data: { status: "published" } },
	);
	expect(published.ok(), await published.text()).toBe(true);
	return id;
}

async function editorialTimeline(
	page: Page,
	id: string,
): Promise<EditorialTimelineEntry[]> {
	const response = await page.request.get(
		`/api/admin/resources/${id}/editorial`,
	);
	expect(response.ok()).toBe(true);
	const { timeline } = (await response.json()) as {
		timeline: EditorialTimelineEntry[];
	};
	return timeline;
}

async function expectArchivedWithReason(
	page: Page,
	id: string,
	reason: string,
) {
	const timeline = await editorialTimeline(page, id);
	const archived = timeline.find((entry) => entry.action === "archive");
	expect(archived, "el historial no tiene el evento de archivar").toBeDefined();
	expect(archived?.fromStatus).toBe("published");
	expect(archived?.toStatus).toBe("archived");
	expect(archived?.reason).toBe(reason);
}

/** Deja el listado del panel mostrando solo los recursos que casan con `query`. */
async function filterResources(page: Page, query: string) {
	await page.goto("/admin?section=resources");
	await page
		.getByPlaceholder("Buscar por titulo, autor o palabra clave...")
		.fill(query);
	await page.getByRole("button", { name: "Aplicar filtros" }).click();
}

test.describe("Admin - Despublicar recursos (#736)", () => {
	test.beforeEach(async ({ page }) => {
		await loginAs(page, "admin");
	});

	test("por fila: pide motivo, lo envía y queda en el historial", async ({
		page,
	}) => {
		const title = `Despublicar fila ${Date.now()}`;
		const id = await createPublishedResource(page, title);
		try {
			await filterResources(page, title);
			const row = page.getByRole("row").filter({ hasText: title });
			await expect(row).toBeVisible();
			await row.getByRole("button", { name: `Despublicar ${title}` }).click();

			const dialog = page.locator("dialog.admin-modal-overlay");
			const reason = dialog.getByLabel("Motivo");
			await expect(reason).toBeVisible();
			await reason.fill("Motivo individual del e2e");
			await dialog
				.getByRole("button", { name: "Despublicar", exact: true })
				.click();

			await expect(
				page.getByText("1 recurso despublicado correctamente."),
			).toBeVisible();
			await expectArchivedWithReason(page, id, "Motivo individual del e2e");
		} finally {
			await page.request.delete(`/api/admin/resources/${id}`);
		}
	});

	test("en lote: pide motivo una vez y queda en el historial de cada recurso", async ({
		page,
	}) => {
		const stamp = Date.now();
		const titles = [
			`Lote despublicar A ${stamp}`,
			`Lote despublicar B ${stamp}`,
		];
		const ids = [
			await createPublishedResource(page, titles[0] as string),
			await createPublishedResource(page, titles[1] as string),
		];
		try {
			await filterResources(page, String(stamp));
			for (const title of titles) {
				await page
					.getByRole("checkbox", { name: `Seleccionar ${title}` })
					.check();
			}

			const bulkBar = page.getByRole("region", {
				name: "Operaciones masivas",
			});
			await bulkBar
				.getByRole("button", { name: "Despublicar", exact: true })
				.click();

			const dialog = page.locator("dialog.admin-modal-overlay");
			const reason = dialog.getByLabel("Motivo");
			await expect(reason).toBeVisible();
			await reason.fill("Motivo masivo del e2e");
			await dialog
				.getByRole("button", { name: "Despublicar", exact: true })
				.click();

			await expect(
				page.getByText("2 recursos despublicados correctamente."),
			).toBeVisible();
			for (const id of ids) {
				await expectArchivedWithReason(page, id, "Motivo masivo del e2e");
			}
		} finally {
			for (const id of ids) {
				await page.request.delete(`/api/admin/resources/${id}`);
			}
		}
	});
});
