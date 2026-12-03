import { expect, type Page, test } from "@playwright/test";
import { loginAs } from "../../utils/auth";

// #448 (PR 2): áreas de conocimiento y familia profesional en la edición.
async function createDraft(page: Page, title: string): Promise<string> {
	return page.evaluate(async (resourceTitle) => {
		const res = await fetch("/api/admin/resources", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			credentials: "include",
			body: JSON.stringify({
				title: resourceTitle,
				description: "Recurso temporal del e2e de áreas de conocimiento",
				language: "es",
				license: "cc-by",
				resourceType: "documento",
				author: "Yanira Mateos",
			}),
		});
		if (!res.ok) throw new Error(`createResource: ${res.status}`);
		return ((await res.json()) as { id: string }).id;
	}, title);
}

test.describe("Author - Áreas de conocimiento (#448)", () => {
	test.beforeEach(async ({ page }) => {
		await loginAs(page, "author");
	});

	test("hace falta un área para enviar a revisión", async ({ page }) => {
		const id = await createDraft(page, `Áreas e2e ${Date.now()}`);
		await page.goto(`/editar?id=${id}`);

		await page.getByRole("button", { name: "Enviar a revisión" }).click();
		await expect(page.getByRole("alert").first()).toContainText(
			"Selecciona al menos un área de conocimiento",
		);

		// Búsqueda sin tildes y elección con el teclado.
		const search = page.getByRole("combobox", { name: "Buscar un área" });
		await search.fill("quimi");
		await expect(page.getByRole("option", { name: "Química" })).toBeVisible();
		await search.press("ArrowDown");
		await search.press("Enter");
		await expect(
			page.getByRole("button", { name: "Quitar Química" }),
		).toBeVisible();
		await expect(search).toBeFocused();

		await page.getByRole("button", { name: "Guardar cambios" }).click();
		await expect(page.getByRole("status").first()).toContainText(
			"Cambios guardados",
		);
		await page.getByRole("button", { name: "Enviar a revisión" }).click();
		await expect(page.getByText(/Estado actualizado/)).toBeVisible();
	});

	test("la familia profesional aparece con FP y avisa al quitarla", async ({
		page,
	}) => {
		const id = await createDraft(page, `Familias e2e ${Date.now()}`);
		await page.goto(`/editar?id=${id}`);

		await expect(
			page.getByRole("group", { name: "Familia profesional" }),
		).toHaveCount(0);
		await page
			.getByLabel("Etapa, programa o ámbito educativo")
			.selectOption({ label: "Formación Profesional" });
		const family = page.getByRole("combobox", { name: "Buscar una familia" });
		await family.fill("hostel");
		await page.getByRole("option", { name: "Hostelería y Turismo" }).click();
		await expect(
			page.getByRole("button", { name: "Quitar Hostelería y Turismo" }),
		).toBeVisible();

		await page
			.getByRole("button", { name: "Quitar Formación Profesional" })
			.click();
		await expect(
			page.getByText(
				"al guardar se eliminarán estas familias profesionales: Hostelería y Turismo",
			),
		).toBeVisible();
	});
});

// #644: publicar actúa sobre lo que se ve en el formulario, no sobre lo último
// guardado. Antes pedía un área que ya estaba elegida.
test("publicar directamente guarda antes las áreas elegidas (#644)", async ({
	page,
}) => {
	await loginAs(page, "editor");
	const id = await createDraft(page, `Publicar e2e ${Date.now()}`);
	await page.goto(`/editar?id=${id}`);

	const search = page.getByRole("combobox", { name: "Buscar un área" });
	await search.fill("quimi");
	await page.getByRole("option", { name: "Química" }).click();
	await expect(
		page.getByRole("button", { name: "Quitar Química" }),
	).toBeVisible();

	await page.getByRole("button", { name: "Publicar directamente" }).click();

	await expect(page.getByText(/Estado actualizado/)).toBeVisible();
	const saved = await page.request.get(`/api/admin/resources/${id}`);
	const resource = (await saved.json()) as {
		editorialStatus: string;
		knowledgeAreas: { label: string }[];
	};
	expect(resource.editorialStatus).toBe("published");
	expect(resource.knowledgeAreas.map((area) => area.label)).toEqual([
		"Química",
	]);
});

// #657: el guardado previo a publicar solo envía lo editado en esta pestaña.
test("publicar conserva el título guardado desde otra pestaña (#657)", async ({
	page,
}) => {
	await loginAs(page, "editor");
	const id = await createDraft(page, `Título original ${Date.now()}`);
	await page.goto(`/editar?id=${id}`);
	await expect(page.locator("#ed-title")).toHaveValue(/^Título original/);

	// Otra pestaña corrige el título y guarda.
	const other = await page.context().newPage();
	await other.goto(`/editar?id=${id}`);
	await other.locator("#ed-title").fill("Título actualizado");
	await other.getByRole("button", { name: "Guardar cambios" }).click();
	await expect(other.getByRole("status").first()).toContainText(
		"Cambios guardados",
	);
	await other.close();

	const search = page.getByRole("combobox", { name: "Buscar un área" });
	await search.fill("quimi");
	await page.getByRole("option", { name: "Química" }).click();
	await page.getByRole("button", { name: "Publicar directamente" }).click();
	await expect(page.getByText(/Estado actualizado/)).toBeVisible();

	const saved = await page.request.get(`/api/admin/resources/${id}`);
	const resource = (await saved.json()) as {
		title: string;
		editorialStatus: string;
	};
	expect(resource.editorialStatus).toBe("published");
	expect(resource.title).toBe("Título actualizado");
});

// #657: un doble clic en «Publicar» lanzaba dos guardados y dos transiciones.
test("pulsar dos veces «Publicar» solo lanza una secuencia (#657)", async ({
	page,
}) => {
	await loginAs(page, "editor");
	const id = await createDraft(page, `Doble clic e2e ${Date.now()}`);
	await page.goto(`/editar?id=${id}`);

	const search = page.getByRole("combobox", { name: "Buscar un área" });
	await search.fill("quimi");
	await page.getByRole("option", { name: "Química" }).click();
	await expect(
		page.getByRole("button", { name: "Quitar Química" }),
	).toBeVisible();

	let saves = 0;
	let transitions = 0;
	let releaseSave = () => {};
	const saveHeld = new Promise<void>((resolve) => {
		releaseSave = resolve;
	});
	await page.route(`**/api/admin/resources/${id}`, async (route) => {
		if (route.request().method() !== "PATCH") return route.continue();
		saves++;
		await saveHeld;
		await route.continue();
	});
	await page.route(`**/api/admin/resources/${id}/status`, (route) => {
		transitions++;
		return route.continue();
	});

	const publish = page.getByRole("button", { name: "Publicar directamente" });
	// Dos clics en la misma tarea, antes de que React repinte los botones.
	await publish.evaluate((button: HTMLButtonElement) => {
		button.click();
		button.click();
	});
	await expect.poll(() => saves).toBe(1);
	await expect(publish).toBeDisabled();
	await expect(page.locator(".edit-save-btn")).toBeDisabled();

	releaseSave();
	await expect(page.getByText(/Estado actualizado/)).toBeVisible();
	expect(saves).toBe(1);
	expect(transitions).toBe(1);
});
