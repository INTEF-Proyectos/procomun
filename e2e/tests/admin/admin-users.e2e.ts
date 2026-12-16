import { expect, test } from "@playwright/test";
import { loginAs } from "../../utils/auth";

const USER_ROW = "table.admin-table tbody tr";
const ACTIVITY_URL = "**/api/admin/users/*/activity*";
const RESOURCES_URL = "**/api/admin/users/*/resources*";

test.describe("Admin - Ficha de usuario (#719)", () => {
	test("si falla la actividad, los recursos siguen visibles y se puede reintentar", async ({
		page,
	}) => {
		await loginAs(page, "admin");
		let activityFails = true;
		await page.route(ACTIVITY_URL, async (route) => {
			if (!activityFails) {
				await route.fallback();
				return;
			}
			await route.fulfill({
				status: 500,
				contentType: "application/json",
				body: JSON.stringify({ error: "Error interno" }),
			});
		});

		await page.goto("/admin?section=users");
		const search = page.getByPlaceholder("Nombre o email...");
		await search.fill("admin@example.com");
		await search.press("Enter");
		await page.getByRole("button", { name: "Ver ficha" }).click();

		const dialog = page.getByRole("dialog");
		await expect(dialog).toBeVisible();
		// La sección que falla avisa y ofrece reintento...
		const alert = dialog.getByRole("alert");
		await expect(alert).toContainText("No se pudo cargar la actividad");
		// ...y no se lleva por delante la que sí ha cargado.
		await expect(
			dialog.getByRole("heading", { name: /Recursos asociados/ }),
		).toBeVisible();
		await expect(
			dialog.getByRole("heading", { name: /Actividad disponible/ }),
		).toBeVisible();

		activityFails = false;
		await alert.getByRole("button", { name: "Reintentar" }).click();
		await expect(dialog.getByRole("alert")).toHaveCount(0);
		const activitySection = dialog.locator("section").filter({
			has: page.getByRole("heading", { name: /Actividad disponible/ }),
		});
		await expect(activitySection.locator("li").first()).toBeVisible();
	});

	test("una caída de red en una sección no rompe la ficha ni la otra sección", async ({
		page,
	}) => {
		await loginAs(page, "admin");
		let resourcesDown = true;
		await page.route(RESOURCES_URL, async (route) => {
			if (!resourcesDown) {
				await route.fallback();
				return;
			}
			await route.abort("failed");
		});

		await page.goto("/admin?section=users");
		const search = page.getByPlaceholder("Nombre o email...");
		await search.fill("admin@example.com");
		await search.press("Enter");
		await page.getByRole("button", { name: "Ver ficha" }).click();

		const dialog = page.getByRole("dialog");
		await expect(dialog).toBeVisible();
		const alert = dialog.getByRole("alert");
		await expect(alert).toContainText("No se pudieron cargar los recursos");
		// La actividad sí ha cargado.
		const activitySection = dialog.locator("section").filter({
			has: page.getByRole("heading", { name: /Actividad disponible/ }),
		});
		await expect(activitySection.locator("li").first()).toBeVisible();

		resourcesDown = false;
		await alert.getByRole("button", { name: "Reintentar" }).click();
		await expect(dialog.getByRole("alert")).toHaveCount(0);
		await expect(
			dialog.getByRole("heading", { name: /Recursos asociados \(\d+\)/ }),
		).toBeVisible();
	});
});

test.describe("Admin - Listado de usuarios (#719)", () => {
	test("bloquear la última cuenta de una página vuelve a la página anterior y conserva filtros", async ({
		page,
	}) => {
		await loginAs(page, "admin");
		const prefix = `review735-${Date.now()}`;
		const created: string[] = [];
		for (let i = 0; i < 11; i++) {
			const response = await page.request.post("/api/admin/users", {
				data: {
					email: `${prefix}-${i}@example.test`,
					password: "password123",
					name: `${prefix} ${i}`,
				},
			});
			expect(response.ok()).toBeTruthy();
			created.push(((await response.json()) as { id: string }).id);
		}

		try {
			await page.goto("/admin?section=users");
			const search = page.getByPlaceholder("Nombre o email...");
			await search.fill(prefix);
			await search.press("Enter");
			await page.getByRole("button", { name: "Activos", exact: true }).click();

			// Once cuentas activas: diez en la primera página y una en la segunda.
			await expect(page.locator(USER_ROW)).toHaveCount(10);
			await page.getByRole("button", { name: "Pagina 2" }).click();
			await expect(page.locator(USER_ROW)).toHaveCount(1);

			await page.getByRole("button", { name: "Bloquear" }).click();

			// Al quedar diez, la página 2 desaparece: se vuelve a la 1 sin perder
			// el filtro ni la búsqueda.
			await expect(page.locator(USER_ROW)).toHaveCount(10);
			await expect(
				page.getByRole("button", { name: "Activos", exact: true }),
			).toHaveClass(/admin-status-pill-active/);
			await expect(search).toHaveValue(prefix);
			await expect(page.getByRole("button", { name: "Pagina 2" })).toHaveCount(
				0,
			);
		} finally {
			for (const id of created) {
				await page.request.delete(`/api/admin/users/${id}`);
			}
		}
	});
});
