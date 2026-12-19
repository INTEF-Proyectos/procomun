import { expect, type Page, test } from "@playwright/test";
import { loginAs } from "../../utils/auth";

// #729: el hilo de revisión vive dentro de la página de edición. Enviar un
// comentario no puede guardar los cambios que el formulario del recurso tenga
// sin guardar.
async function createDraft(page: Page, title: string): Promise<string> {
	return page.evaluate(async (resourceTitle) => {
		const res = await fetch("/api/admin/resources", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			credentials: "include",
			body: JSON.stringify({
				title: resourceTitle,
				description: "Recurso temporal del e2e del hilo de revisión",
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

test.describe("Author - Hilo de revisión en la edición (#729)", () => {
	test.beforeEach(async ({ page }) => {
		await loginAs(page, "author");
	});

	test("enviar un comentario no guarda el título sin guardar", async ({
		page,
	}) => {
		const title = `Título original ${Date.now()}`;
		const id = await createDraft(page, title);

		try {
			// Peticiones que persisten el recurso: la regresión es que el envío
			// del comentario dispare alguna.
			const updates: string[] = [];
			page.on("request", (request) => {
				if (
					request.method() === "PATCH" &&
					new URL(request.url()).pathname === `/api/admin/resources/${id}`
				) {
					updates.push(request.url());
				}
			});

			await page.goto(`/editar?id=${id}`);
			const titleInput = page.locator("#ed-title");
			await expect(titleInput).toHaveValue(title);

			// Cambio sin guardar en el formulario del recurso.
			const unsavedTitle = `${title} (sin guardar)`;
			await titleInput.fill(unsavedTitle);

			const comment = page.locator("#review-comment-body");
			await expect(comment).toBeVisible();
			await comment.fill("Comentario que no debe guardar el recurso");
			await page.getByRole("button", { name: "Enviar comentario" }).click();
			await expect(
				page.getByRole("status").filter({ hasText: "Comentario enviado." }),
			).toBeVisible();

			expect(updates).toEqual([]);
			const persistedTitle = await page.evaluate(async (resourceId) => {
				const res = await fetch(`/api/admin/resources/${resourceId}`, {
					credentials: "include",
				});
				if (!res.ok) throw new Error(`getResource: ${res.status}`);
				return ((await res.json()) as { title: string }).title;
			}, id);
			expect(persistedTitle).toBe(title);
		} finally {
			await page.request.delete(`/api/admin/resources/${id}`);
		}
	});
});
