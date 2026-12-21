import { expect, type Page, test } from "@playwright/test";
import { loginAs } from "../../utils/auth";

// #496 (2026-12-19): while the resource is in review its creator cannot edit
// it. The edit page disables the fields and the save button, explains why
// and keeps «Retirar de revisión», which unlocks the form.

async function createInReview(page: Page, title: string): Promise<string> {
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
			description: "Recurso temporal del e2e del bloqueo en revisión",
			language: "es",
			license: "cc-by",
			resourceType: "documento",
			author: "Yanira Mateos",
			knowledgeAreaIds: [area.id],
		},
	});
	const body = await created.text();
	expect(created.ok(), body).toBe(true);
	const { id } = JSON.parse(body) as { id: string };

	const submitted = await page.request.patch(
		`/api/admin/resources/${id}/status`,
		{ data: { status: "review" } },
	);
	expect(submitted.ok(), await submitted.text()).toBe(true);
	return id;
}

test.describe("Author - Edición bloqueada en revisión (#496)", () => {
	test.beforeEach(async ({ page }) => {
		await loginAs(page, "author");
	});

	test("los campos se bloquean hasta retirarlo de la revisión", async ({
		page,
	}) => {
		const id = await createInReview(page, `En revisión ${Date.now()}`);

		try {
			await page.goto(`/editar?id=${id}`);
			await expect(
				page.getByText("El recurso está en revisión. Retíralo"),
			).toBeVisible();
			await expect(page.locator("#ed-title")).toBeDisabled();
			await expect(page.locator(".edit-save-btn")).toBeDisabled();

			const withdraw = page.getByRole("button", {
				name: "Retirar de revisión",
			});
			await expect(withdraw).toBeEnabled();
			await withdraw.click();

			// The page reloads after the transition.
			await expect(page.locator("#ed-title")).toBeEnabled({ timeout: 10_000 });
			await expect(
				page.getByText("El recurso está en revisión. Retíralo"),
			).toHaveCount(0);
		} finally {
			await page.request.delete(`/api/admin/resources/${id}`);
		}
	});
});
