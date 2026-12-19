import {
	type APIRequestContext,
	type Browser,
	expect,
	type Locator,
	type Page,
	test,
} from "@playwright/test";
import { loginAs } from "../../utils/auth";

/**
 * #757: dos administradores con el formulario de avisos abierto a la vez. Usa
 * la API real, así que los tests de este fichero van en serie y dejan el aviso
 * como estaba al terminar.
 */
test.describe.configure({ mode: "serial" });

const SETTINGS_API = "/api/admin/settings";
const PUBLIC_ANNOUNCEMENT_API = "/api/v1/config/announcement";
const ANNOUNCEMENT_KEYS = [
	"announcement_enabled",
	"announcement_title",
	"announcement_message",
	"announcement_variant",
] as const;
const EMPTY: Record<(typeof ANNOUNCEMENT_KEYS)[number], string> = {
	announcement_enabled: "false",
	announcement_title: "",
	announcement_message: "",
	announcement_variant: "info",
};

async function adminPage(browser: Browser): Promise<Page> {
	const context = await browser.newContext();
	const page = await context.newPage();
	await loginAs(page, "admin");
	return page;
}

async function readSettings(
	request: APIRequestContext,
): Promise<Record<string, string>> {
	const res = await request.get(SETTINGS_API);
	expect(res.ok()).toBe(true);
	return res.json();
}

async function writeSettings(
	request: APIRequestContext,
	settings: Record<string, string>,
): Promise<void> {
	const res = await request.put(SETTINGS_API, { data: settings });
	expect(res.ok()).toBe(true);
}

/** Abre el formulario y espera a que haya leído el aviso guardado. */
async function openAnnouncementForm(page: Page, expectedMessage: string) {
	await page.goto("/admin?section=announcements");
	const form = page.locator("form.admin-announcements");
	await expect(form.getByLabel("Mensaje", { exact: true })).toHaveValue(
		expectedMessage,
	);
	await expect(
		form.getByRole("button", { name: "Guardar avisos" }),
	).toBeEnabled();
	return form;
}

/** Pulsa «Guardar avisos» y espera a la respuesta del PUT. */
async function save(page: Page, form: Locator) {
	const response = page.waitForResponse(
		(res) =>
			res.request().method() === "PUT" && res.url().endsWith(SETTINGS_API),
	);
	await form.getByRole("button", { name: "Guardar avisos" }).click();
	expect((await response).ok()).toBe(true);
	await expect(form.getByRole("status")).toHaveText("Avisos guardados");
	return (await response).request().postDataJSON() as Record<string, string>;
}

/** Abre la portada con una sesión anónima y espera a que pida el aviso. */
async function openHome(browser: Browser): Promise<Page> {
	const context = await browser.newContext();
	const page = await context.newPage();
	const announcement = page.waitForResponse((response) =>
		response.url().endsWith(PUBLIC_ANNOUNCEMENT_API),
	);
	await page.goto("/");
	await announcement;
	return page;
}

test.describe("Aviso de portada con formularios desactualizados (#757)", () => {
	let admin: Page;
	let original: Record<string, string>;

	test.beforeEach(async ({ browser }) => {
		admin = await adminPage(browser);
		const settings = await readSettings(admin.request);
		original = Object.fromEntries(
			ANNOUNCEMENT_KEYS.map((key) => [key, settings[key] ?? EMPTY[key]]),
		);
	});

	test.afterEach(async () => {
		// El orden importa: se desactiva antes de vaciar los textos, porque un
		// aviso activo sin título ni mensaje no pasa la validación.
		await writeSettings(admin.request, { announcement_enabled: "false" });
		await writeSettings(admin.request, original);
		await admin.context().close();
	});

	test("editar solo el mensaje desde un formulario abierto antes de desactivar no reactiva el aviso", async ({
		browser,
	}) => {
		const title = `Aviso e2e ${crypto.randomUUID().slice(0, 8)}`;
		await writeSettings(admin.request, {
			announcement_enabled: "true",
			announcement_title: title,
			announcement_message: "Mensaje original",
			announcement_variant: "warning",
		});

		// 1. Dos administradores con sesiones independientes abren el aviso activo.
		const pageA = admin;
		const pageB = await adminPage(browser);
		const formA = await openAnnouncementForm(pageA, "Mensaje original");
		const formB = await openAnnouncementForm(pageB, "Mensaje original");
		const enabledLabel = "Mostrar el aviso en la página principal";
		await expect(formB.getByLabel(enabledLabel)).toBeChecked();

		// 2. A lo desactiva y guarda.
		await formA.getByLabel(enabledLabel).uncheck();
		expect(await save(pageA, formA)).toEqual({
			announcement_enabled: "false",
		});

		// 3. B, sin recargar, cambia solo el mensaje y 4. guarda.
		await formB
			.getByLabel("Mensaje", { exact: true })
			.fill("Mensaje editado por B");
		expect(await save(pageB, formB)).toEqual({
			announcement_message: "Mensaje editado por B",
		});

		// 5. El mensaje queda guardado y el aviso sigue desactivado.
		const saved = await readSettings(admin.request);
		expect(saved.announcement_enabled).toBe("false");
		expect(saved.announcement_message).toBe("Mensaje editado por B");
		expect(saved.announcement_title).toBe(title);
		expect(saved.announcement_variant).toBe("warning");
		// B ve ahora el estado real, no el que tenía al abrir el formulario.
		await expect(formB.getByLabel(enabledLabel)).not.toBeChecked();

		const home = await openHome(browser);
		await expect(home.getByRole("heading", { name: title })).toHaveCount(0);
		await expect(home.getByText("Mensaje editado por B")).toHaveCount(0);

		await home.context().close();
		await pageB.context().close();
	});

	test("activar y desactivar el aviso de forma explícita sigue funcionando", async ({
		browser,
	}) => {
		const title = `Aviso e2e ${crypto.randomUUID().slice(0, 8)}`;
		await writeSettings(admin.request, {
			announcement_enabled: "false",
			announcement_title: title,
			announcement_message: "Mensaje listo para publicar",
			announcement_variant: "info",
		});

		const form = await openAnnouncementForm(
			admin,
			"Mensaje listo para publicar",
		);
		const enabled = form.getByLabel("Mostrar el aviso en la página principal");

		await enabled.check();
		expect(await save(admin, form)).toEqual({ announcement_enabled: "true" });
		expect((await readSettings(admin.request)).announcement_enabled).toBe(
			"true",
		);
		const shown = await openHome(browser);
		await expect(shown.getByRole("heading", { name: title })).toBeVisible();
		await shown.context().close();

		await enabled.uncheck();
		expect(await save(admin, form)).toEqual({ announcement_enabled: "false" });
		expect((await readSettings(admin.request)).announcement_enabled).toBe(
			"false",
		);
		const hidden = await openHome(browser);
		await expect(hidden.getByRole("heading", { name: title })).toHaveCount(0);
		await hidden.context().close();
	});
});
