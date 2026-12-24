import { expect, type Page, test } from "@playwright/test";
import { loginAs } from "../../utils/auth";

type Entry = {
	id: string;
	question: string;
	answer: string;
	published: boolean;
};

const json = (body: unknown, status = 200) => ({
	status,
	contentType: "application/json",
	body: JSON.stringify(body),
});

/** Mocked admin list, so as not to touch the order of the shared database. */
async function mockFaq(page: Page, entries: Entry[]) {
	await page.route("**/api/admin/faq", (route) =>
		route.fulfill(json({ data: entries })),
	);
}

const ENTRIES: Entry[] = ["Uno", "Dos", "Tres"].map((question, index) => ({
	id: `q${index + 1}`,
	question,
	answer: "Respuesta",
	published: true,
}));

test.describe("Preguntas frecuentes en el panel (#807)", () => {
	test("lo que se crea, edita, oculta y borra se refleja en la Ayuda", async ({
		page,
	}) => {
		const question = `¿Pregunta de prueba ${crypto.randomUUID()}?`;
		await loginAs(page, "admin");

		const openAdmin = () => page.goto("/admin?section=faq");
		const expectInHelp = async (text: string, count: number) => {
			await page.goto("/ayuda#faq");
			const faq = page.locator("#faq");
			await expect(
				faq.getByRole("heading", { level: 3 }).first(),
			).toBeVisible();
			await expect(faq.getByRole("heading", { name: text })).toHaveCount(count);
		};

		await openAdmin();
		await page.getByRole("button", { name: "Nueva pregunta" }).click();
		const dialog = page.getByRole("dialog");
		await expect(dialog.getByLabel("Pregunta", { exact: true })).toBeFocused();
		await dialog.getByLabel("Pregunta", { exact: true }).fill(question);
		await dialog.getByLabel("Respuesta").fill("   ");
		await dialog.getByRole("button", { name: "Guardar" }).click();
		await expect(dialog.getByRole("alert")).toHaveText(
			"La respuesta es obligatoria",
		);
		await dialog.getByLabel("Respuesta").fill("Primera\n<b>segunda</b>");
		await dialog.getByRole("button", { name: "Guardar" }).click();
		await expect(page.getByRole("status")).toHaveText(`«${question}» creada.`);
		await expectInHelp(question, 1);
		await expect(page.getByText("<b>segunda</b>")).toBeVisible();

		await openAdmin();
		await page.getByRole("button", { name: `Editar «${question}»` }).click();
		const edited = question.replace("prueba", "prueba editada");
		await dialog.getByLabel("Pregunta", { exact: true }).fill(edited);
		const patch = page.waitForRequest(
			(request) => request.method() === "PATCH",
		);
		await dialog.getByRole("button", { name: "Guardar" }).click();
		// Only the changed field is sent.
		expect((await patch).postDataJSON()).toEqual({ question: edited });
		await page.getByRole("button", { name: `Ocultar «${edited}»` }).click();
		await expect(page.getByRole("status")).toContainText("ya no se ve");
		await expectInHelp(edited, 0);

		await openAdmin();
		await page.getByRole("button", { name: `Publicar «${edited}»` }).click();
		await expect(page.getByRole("status")).toContainText("ya se ve");
		await expectInHelp(edited, 1);

		await openAdmin();
		await page.getByRole("button", { name: `Eliminar «${edited}»` }).click();
		await dialog.getByRole("button", { name: "Eliminar" }).click();
		await expect(page.getByRole("status")).toHaveText(`«${edited}» eliminada.`);
		await expect(
			page.getByRole("button", { name: "Nueva pregunta" }),
		).toBeFocused();
		await expectInHelp(edited, 0);
	});

	test("se ordena con el teclado sin perder el foco", async ({ page }) => {
		await loginAs(page, "admin");
		await mockFaq(page, ENTRIES);
		await page.route("**/api/admin/faq/order", (route) => {
			const { ids } = route.request().postDataJSON() as { ids: string[] };
			return route.fulfill(
				json({ data: ids.map((id) => ENTRIES.find((e) => e.id === id)) }),
			);
		});
		await page.goto("/admin?section=faq");

		const up = page.getByRole("button", { name: "Subir «Tres»" });
		await up.focus();
		await page.keyboard.press("Enter");
		await expect(page.getByRole("status")).toHaveText(
			"«Tres» está ahora en el puesto 2 de 3.",
		);
		await expect(up).toBeFocused();
		await page.keyboard.press("Enter");
		await expect(page.getByRole("status")).toHaveText(
			"«Tres» está ahora en el puesto 1 de 3.",
		);
		// At the top it cannot go up any more: the focus moves to «Bajar».
		await expect(up).toBeDisabled();
		await expect(
			page.getByRole("button", { name: "Bajar «Tres»" }),
		).toBeFocused();
		await expect(page.locator(".admin-faq-item h2")).toHaveText([
			"Tres",
			"Uno",
			"Dos",
		]);
	});

	test("si la lista ha cambiado en otra sesión lo dice y muestra la actual", async ({
		page,
	}) => {
		await loginAs(page, "admin");
		const entries = [...ENTRIES];
		await mockFaq(page, entries);
		const error = "La lista de preguntas ha cambiado mientras la ordenabas.";
		await page.route("**/api/admin/faq/order", (route) =>
			route.fulfill(json({ error }, 409)),
		);
		await page.goto("/admin?section=faq");
		await expect(page.locator(".admin-faq-item")).toHaveCount(3);

		entries.pop();
		await page.getByRole("button", { name: "Bajar «Uno»" }).click();
		await expect(page.getByRole("alert")).toHaveText(error);
		await expect(page.locator(".admin-faq-item")).toHaveCount(2);
	});

	test("si falla la carga permite reintentar, y sin preguntas lo explica", async ({
		page,
	}) => {
		await loginAs(page, "admin");
		let fails = true;
		await page.route("**/api/admin/faq", (route) =>
			route.fulfill(fails ? json({}, 503) : json({ data: [] })),
		);
		await page.goto("/admin?section=faq");

		const alert = page.getByRole("alert");
		await expect(alert).toContainText("No se pudieron cargar");
		await expect(
			page.getByRole("button", { name: "Nueva pregunta" }),
		).toBeDisabled();
		fails = false;
		await alert.getByRole("button", { name: "Reintentar" }).click();
		await expect(
			page.getByText("Todavía no hay preguntas frecuentes."),
		).toBeVisible();
	});
});
