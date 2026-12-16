import { expect, test } from "@playwright/test";
import { loginAs } from "../../utils/auth";

const SETTINGS_URL = "**/api/admin/settings";

test.describe("Avisos de la portada en el panel (#720)", () => {
	test("no anuncia éxito si la API rechaza el guardado con un 400", async ({
		page,
	}) => {
		await loginAs(page, "admin");
		await page.route(SETTINGS_URL, async (route) => {
			if (route.request().method() === "PUT") {
				await route.fulfill({
					status: 400,
					contentType: "application/json",
					body: JSON.stringify({
						error: "El título del aviso es obligatorio",
					}),
				});
				return;
			}
			await route.fallback();
		});
		await page.goto("/admin?section=announcements");

		const form = page.locator("form.admin-announcements");
		await form.getByLabel("Mostrar el aviso en la página principal").check();
		// Solo espacios: el `required` del navegador lo acepta y el cliente lo
		// envía vacío tras normalizarlo.
		await form.getByLabel("Título", { exact: true }).fill("   ");
		await form.getByLabel("Mensaje", { exact: true }).fill("Mensaje de prueba");
		await form.getByRole("button", { name: "Guardar avisos" }).click();

		await expect(form.getByRole("status")).toHaveText(
			"No se pudieron guardar los avisos",
		);
		await expect(form.getByRole("status")).not.toHaveText("Avisos guardados");
	});

	test("bloquea el guardado si falla la carga y permite reintentar", async ({
		page,
	}) => {
		await loginAs(page, "admin");
		let loadFails = true;
		const puts: string[] = [];
		await page.route(SETTINGS_URL, async (route) => {
			if (route.request().method() === "PUT") {
				puts.push(route.request().postData() ?? "");
				await route.fulfill({
					status: 200,
					contentType: "application/json",
					body: JSON.stringify({}),
				});
				return;
			}
			if (loadFails) {
				await route.fulfill({
					status: 503,
					contentType: "application/json",
					body: JSON.stringify({ error: "No disponible" }),
				});
				return;
			}
			await route.fallback();
		});
		await page.goto("/admin?section=announcements");

		const form = page.locator("form.admin-announcements");
		const alert = form.getByRole("alert");
		await expect(alert).toContainText(
			"No se pudo cargar la configuración de avisos",
		);
		await expect(
			form.getByRole("button", { name: "Guardar avisos" }),
		).toBeDisabled();
		expect(puts).toHaveLength(0);

		loadFails = false;
		await alert.getByRole("button", { name: "Reintentar" }).click();
		await expect(alert).toHaveCount(0);
		await expect(
			form.getByRole("button", { name: "Guardar avisos" }),
		).toBeEnabled();
	});
});
