import { expect, test } from "@playwright/test";
import { loginAs } from "../../utils/auth";

const REAL_SETTINGS = {
	badge_novedad_days: "45",
	badge_destacado_min_ratings: "7",
	badge_destacado_min_avg: "4.7",
	badge_destacado_min_favorites: "9",
};

test("un fallo al cargar los umbrales de badges bloquea el guardado (#749)", async ({
	page,
}) => {
	await loginAs(page, "admin");

	let settingsDown = true;
	const putBodies: Record<string, string>[] = [];

	await page.route("**/api/admin/settings", async (route) => {
		if (route.request().method() === "PUT") {
			putBodies.push(route.request().postDataJSON());
			return route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify(REAL_SETTINGS),
			});
		}
		if (settingsDown) {
			return route.fulfill({
				status: 503,
				contentType: "application/json",
				body: JSON.stringify({ error: "No disponible" }),
			});
		}
		return route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify(REAL_SETTINGS),
		});
	});

	await page.goto("/admin");

	const alert = page
		.getByRole("alert")
		.filter({ hasText: "No se pudo cargar la configuración de badges" });
	await expect(alert).toBeVisible();
	await expect(alert.getByRole("button", { name: "Reintentar" })).toBeVisible();

	const save = page.getByRole("button", { name: "Guardar cambios" });
	await expect(save).toBeDisabled();
	expect(putBodies).toHaveLength(0);

	settingsDown = false;
	await alert.getByRole("button", { name: "Reintentar" }).click();

	await expect(alert).toHaveCount(0);
	const novedad = page.getByLabel("Novedad: dias desde creacion");
	await expect(novedad).toHaveValue("45");
	await expect(page.getByLabel("Destacado: minimo valoraciones")).toHaveValue(
		"7",
	);
	await expect(page.getByLabel("Destacado: media minima")).toHaveValue("4.7");
	await expect(page.getByLabel("Destacado: minimo favoritos")).toHaveValue("9");

	await novedad.fill("60");
	await save.click();

	await expect(page.getByText("Configuracion guardada")).toBeVisible();
	expect(putBodies).toHaveLength(1);
	expect(putBodies[0]).toMatchObject({
		...REAL_SETTINGS,
		badge_novedad_days: "60",
	});
});
