import { expect, test } from "@playwright/test";

const ANNOUNCEMENT = {
	enabled: true,
	title: "Aviso de prueba",
	message: "La portada sigue en pie aunque falle el catálogo.",
	variant: "warning",
};

test("la portada muestra el aviso aunque falle el listado de recursos (#724)", async ({
	page,
}) => {
	await page.route("**/api/v1/config/announcement", (route) =>
		route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify(ANNOUNCEMENT),
		}),
	);
	await page.route(/\/api\/v1\/resources(\?.*)?$/, (route) =>
		route.fulfill({
			status: 503,
			contentType: "application/json",
			body: JSON.stringify({ error: "No disponible" }),
		}),
	);

	await page.goto("/");

	await expect(
		page.getByRole("heading", { name: ANNOUNCEMENT.title }),
	).toBeVisible();
	await expect(page.getByText(ANNOUNCEMENT.message)).toBeVisible();
});
