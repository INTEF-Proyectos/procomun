import { expect, type Page, test } from "@playwright/test";

/**
 * Regresiones de la revisión de la PR #728 (#570): el selector guarda el
 * idioma de los correos en la cuenta. La API se simula con page.route, como en
 * el resto de la suite, para no depender del seed ni de la red.
 */

async function mockSession(page: Page, language: string) {
	await page.route("**/api/auth/get-session", (route) =>
		route.fulfill({
			json: {
				user: {
					id: "u-1",
					name: "Ana",
					email: "ana@example.test",
					role: "author",
					language,
				},
			},
		}),
	);
}

async function openLanguageMenu(page: Page) {
	// El selector solo guarda con la sesión cargada: espera al menú de usuario.
	await page.locator(".pnav-avatar-btn").waitFor();
	await page
		.getByRole("button", { name: /cambiar idioma|change language/i })
		.click();
}

test("sin sesión cambia de idioma sin guardar en ninguna cuenta", async ({
	page,
}) => {
	await page.route("**/api/auth/get-session", (route) =>
		route.fulfill({ json: {} }),
	);
	const saved: string[] = [];
	await page.route("**/api/auth/update-user", (route) => {
		saved.push(route.request().postDataJSON().language);
		return route.fulfill({ json: {} });
	});

	await page.goto("/");
	await page.getByRole("button", { name: /cambiar idioma/i }).click();
	await page.getByRole("menuitem", { name: "English" }).click();

	await expect(page).toHaveURL(/\/en\/?$/);
	expect(saved).toEqual([]);
});

test("gana la última elección aunque la actualización anterior siga pendiente", async ({
	page,
}) => {
	await mockSession(page, "es");

	const saved: string[] = [];
	let releaseFirst: () => void = () => {};
	const firstHeld = new Promise<void>((resolve) => {
		releaseFirst = resolve;
	});
	await page.route("**/api/auth/update-user", async (route) => {
		saved.push(route.request().postDataJSON().language);
		// La primera petición se queda en espera mientras se elige otra vez.
		if (saved.length === 1) await firstHeld;
		await route.fulfill({ json: {} });
	});

	await page.goto("/");
	await openLanguageMenu(page);
	await page.getByRole("menuitem", { name: "English" }).click();

	await expect.poll(() => saved.length).toBe(1);
	await openLanguageMenu(page);
	await page.getByRole("menuitem", { name: "Español" }).click();

	// La segunda elección no se pierde ni se adelanta a la primera.
	releaseFirst();
	await expect.poll(() => saved).toEqual(["en", "es"]);
	await expect(page).toHaveURL(/\/$/);
});

test("un 503 al guardar avisa y permite reintentar", async ({ page }) => {
	await mockSession(page, "en");

	const saved: string[] = [];
	await page.route("**/api/auth/update-user", async (route) => {
		saved.push(route.request().postDataJSON().language);
		if (saved.length === 1) {
			return route.fulfill({
				status: 503,
				json: { message: "Service unavailable" },
			});
		}
		return route.fulfill({ json: {} });
	});

	await page.goto("/en");
	await openLanguageMenu(page);
	await page.getByRole("menuitem", { name: "Català" }).click();

	// El fallo no pasa desapercibido: aviso y botón para reintentar.
	const alert = page.locator(".pnav-lang-switcher").getByRole("alert");
	await expect(alert).toContainText(/no se pudo|no s'ha pogut|could not/i);
	await alert.getByRole("button", { name: /reintentar|retry/i }).click();

	await expect(page).toHaveURL(/\/ca\/?/);
	expect(saved).toEqual(["ca", "ca"]);
});

/**
 * Regresiones de #758. Se controla a mano cuándo responde la sesión y qué le
 * pasa a la respuesta del guardado, sin esperas por tiempo.
 */
function deferred() {
	let resolve: () => void = () => {};
	const promise = new Promise<void>((r) => {
		resolve = r;
	});
	return { promise, resolve };
}

/** Cuenta simulada: el idioma guardado cambia con cada update-user aceptado. */
function fakeAccount(initial: string) {
	return { language: initial, saved: [] as string[] };
}

test("con la sesión aún cargando, la elección se guarda en la cuenta", async ({
	page,
}) => {
	const account = fakeAccount("es");
	const sessionRequested = deferred();
	const releaseSession = deferred();
	await page.route("**/api/auth/get-session", async (route) => {
		sessionRequested.resolve();
		await releaseSession.promise;
		await route.fulfill({
			json: {
				user: {
					id: "u-1",
					name: "Ana",
					email: "ana@example.test",
					role: "author",
					language: account.language,
				},
			},
		});
	});
	await page.route("**/api/auth/update-user", (route) => {
		const { language } = route.request().postDataJSON();
		account.saved.push(language);
		account.language = language;
		return route.fulfill({ json: {} });
	});

	await page.goto("/");
	await sessionRequested.promise;
	// La sesión sigue sin responder: el menú de usuario aún no está.
	await expect(page.locator(".pnav-avatar-btn")).toHaveCount(0);
	await page.getByRole("button", { name: /cambiar idioma/i }).click();
	await page.getByRole("menuitem", { name: "English" }).click();

	// Hasta saber si hay cuenta no se da el cambio por concluido.
	await expect(
		page.getByRole("button", { name: /cambiar idioma/i }),
	).toHaveAttribute("aria-busy", "true");
	await expect(page).toHaveURL(/\/$/);
	expect(account.saved).toEqual([]);
	releaseSession.resolve();

	await expect(page).toHaveURL(/\/en\/?$/);
	expect(account.saved).toEqual(["en"]);
	expect(account.language).toBe("en");
});

test("si se pierde la respuesta de un guardado, la siguiente elección se guarda", async ({
	page,
}) => {
	const account = fakeAccount("es");
	await mockSession(page, account.language);
	await page.route("**/api/auth/update-user", async (route) => {
		const { language } = route.request().postDataJSON();
		account.saved.push(language);
		// El servidor guarda siempre; la primera respuesta se pierde por el camino.
		account.language = language;
		if (account.saved.length === 1) return route.abort("connectionreset");
		return route.fulfill({ json: {} });
	});

	await page.goto("/");
	await openLanguageMenu(page);
	await page.getByRole("menuitem", { name: "English" }).click();

	const alert = page.locator(".pnav-lang-switcher").getByRole("alert");
	await expect(alert).toBeVisible();
	expect(account.language).toBe("en");

	await openLanguageMenu(page);
	await page.getByRole("menuitem", { name: "Español" }).click();

	await expect.poll(() => account.saved).toEqual(["en", "es"]);
	await expect(page).toHaveURL(/\/$/);
	await expect(alert).toHaveCount(0);
	expect(account.language).toBe("es");
	await expect(page.locator("html")).toHaveAttribute("lang", "es");
});

test("sin sesión, elegir mientras carga solo cambia de idioma", async ({
	page,
}) => {
	const sessionRequested = deferred();
	const releaseSession = deferred();
	await page.route("**/api/auth/get-session", async (route) => {
		sessionRequested.resolve();
		await releaseSession.promise;
		await route.fulfill({ json: {} });
	});
	const saved: string[] = [];
	await page.route("**/api/auth/update-user", (route) => {
		saved.push(route.request().postDataJSON().language);
		return route.fulfill({ json: {} });
	});

	await page.goto("/");
	await sessionRequested.promise;
	await page.getByRole("button", { name: /cambiar idioma/i }).click();
	await page.getByRole("menuitem", { name: "Galego" }).click();
	releaseSession.resolve();

	await expect(page).toHaveURL(/\/gl\/?$/);
	expect(saved).toEqual([]);
});
