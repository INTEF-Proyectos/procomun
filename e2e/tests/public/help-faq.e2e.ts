import { expect, test } from "@playwright/test";

const FAQ_URL = "**/api/v1/faq";

const json = (body: unknown, status = 200) => ({
	status,
	contentType: "application/json",
	body: JSON.stringify(body),
});

test.describe("Preguntas frecuentes de la Ayuda (#807)", () => {
	for (const [name, response, message] of [
		["sin publicadas", json({ data: [] }), "no hay preguntas frecuentes"],
		["si falla la carga", json({}, 503), "No se han podido cargar"],
	] as const) {
		test(`el apartado y su ancla siguen ahí ${name}`, async ({ page }) => {
			await page.route(FAQ_URL, (route) => route.fulfill(response));
			await page.goto("/ayuda#faq");
			await expect(page.locator("#faq").getByRole("status")).toContainText(
				message,
			);
			await expect(page.locator("#faq h2")).toBeInViewport();
		});
	}

	test("el enlace del pie lleva al apartado desde otra página", async ({
		page,
	}) => {
		await page.goto("/login");
		await page
			.getByRole("contentinfo")
			.getByRole("link", { name: "Preguntas Frecuentes" })
			.click();
		await expect(page).toHaveURL(/\/ayuda#faq$/);
		await expect(page.locator("#faq h2")).toBeInViewport();
	});

	test("un ancla posterior no se desplaza cuando llegan las preguntas", async ({
		page,
	}) => {
		let release = () => {};
		const held = new Promise<void>((resolve) => {
			release = resolve;
		});
		await page.route(FAQ_URL, async (route) => {
			await held;
			const data = Array.from({ length: 30 }, (_, index) => ({
				id: String(index),
				question: `Pregunta ${index}`,
				answer: "Respuesta",
			}));
			await route.fulfill(json({ data }));
		});
		await page.goto("/ayuda#roles-permisos");
		await expect(page.locator("#faq").getByRole("status")).toContainText(
			"Cargando",
		);
		await expect(page.locator("#roles-permisos h2")).toBeInViewport();
		release();
		await expect(page.getByText("Pregunta 29")).toBeAttached();
		await expect(page.locator("#roles-permisos h2")).toBeInViewport();
	});
});
