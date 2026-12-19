import { expect, type Page, test } from "@playwright/test";
import { loginAs } from "../../utils/auth";

const USER_ROW = "table.admin-table tbody tr";
const ACTIVITY_URL = "**/api/admin/users/*/activity*";
const RESOURCES_URL = "**/api/admin/users/*/resources*";

/**
 * Espera a que la tabla muestre exactamente `count` filas y todas con `text`.
 * Contar solo filas confunde la fila «Cargando...» o las de la consulta
 * anterior con el resultado esperado.
 */
async function expectRows(page: Page, text: string, count: number) {
	const rows = page.locator(USER_ROW);
	await expect(rows.filter({ hasNotText: text })).toHaveCount(0);
	await expect(rows).toHaveCount(count);
}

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
		await expectRows(page, "admin@example.com", 1);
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
		await expectRows(page, "admin@example.com", 1);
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
	test("una respuesta tardía de otro filtro no pide páginas ni pisa el filtro vigente", async ({
		page,
	}) => {
		// Registra en la página cada petición del listado y avisa cuando la app
		// ya ha procesado una respuesta: el setTimeout corre después de las
		// microtareas que siguen al json(), donde nacería la petición correctora.
		await page.addInitScript(() => {
			const w = window as unknown as {
				__listRequests: string[];
				__processed: string[];
			};
			w.__listRequests = [];
			w.__processed = [];
			const originalFetch = window.fetch.bind(window);
			window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
				const url = new URL(
					input instanceof Request ? input.url : String(input),
					location.href,
				);
				const isList = url.pathname === "/api/admin/users";
				if (isList) w.__listRequests.push(url.href);
				const res = await originalFetch(input, init);
				if (isList) {
					const json = res.json.bind(res);
					res.json = () =>
						json().then((body: unknown) => {
							setTimeout(() => w.__processed.push(url.href));
							return body;
						});
				}
				return res;
			}) as typeof fetch;
		});

		await loginAs(page, "admin");
		const prefix = `review735b-${Date.now()}`;
		const created: string[] = [];
		for (let i = 0; i < 12; i++) {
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
		// Una cuenta bloqueada: es lo único que debe ver el filtro B.
		const blockedEmail = `${prefix}-0@example.test`;
		const blocked = await page.request.patch(`/api/admin/users/${created[0]}`, {
			data: { isActive: false },
		});
		expect(blocked.ok()).toBeTruthy();

		try {
			await page.goto("/admin?section=users");
			const search = page.getByPlaceholder("Nombre o email...");
			await search.fill(prefix);
			await search.press("Enter");
			// Filtro A: once activas, dos páginas.
			await page.getByRole("button", { name: "Activos", exact: true }).click();
			await expectRows(page, prefix, 10);

			// La página 2 de A se retiene hasta que B haya terminado, y entonces
			// responde con un total que deja esa página fuera de rango.
			let releaseA: () => void = () => {};
			const aReleased = new Promise<void>((resolve) => {
				releaseA = resolve;
			});
			let markAHeld: (url: string) => void = () => {};
			const aHeld = new Promise<string>((resolve) => {
				markAHeld = resolve;
			});
			await page.route(
				(url) =>
					url.pathname === "/api/admin/users" &&
					url.searchParams.get("status") === "active" &&
					url.searchParams.get("offset") === "10",
				async (route) => {
					markAHeld(route.request().url());
					await aReleased;
					await route.fulfill({
						status: 200,
						contentType: "application/json",
						body: JSON.stringify({ data: [], total: 3, limit: 10, offset: 10 }),
					});
				},
			);
			await page.getByRole("button", { name: "Pagina 2" }).click();
			const staleUrl = await aHeld;

			// Filtro B: termina antes que A.
			await page
				.getByRole("button", { name: "Bloqueados", exact: true })
				.click();
			await expectRows(page, blockedEmail, 1);
			const requestsBeforeStale = await page.evaluate(
				() =>
					(window as unknown as { __listRequests: string[] }).__listRequests
						.length,
			);

			releaseA();
			await page.waitForFunction(
				(url) =>
					(window as unknown as { __processed: string[] }).__processed.includes(
						url,
					),
				staleUrl,
			);

			// La respuesta obsoleta no lanza ninguna petición correctora...
			const requestsAfterStale = await page.evaluate(
				() =>
					(window as unknown as { __listRequests: string[] }).__listRequests,
			);
			expect(requestsAfterStale.slice(requestsBeforeStale)).toEqual([]);
			// ...y B sigue mandando en filas, filtro y búsqueda.
			await expectRows(page, blockedEmail, 1);
			await expect(
				page.getByRole("button", { name: "Bloqueados", exact: true }),
			).toHaveClass(/admin-status-pill-active/);
			await expect(search).toHaveValue(prefix);
		} finally {
			for (const id of created) {
				await page.request.delete(`/api/admin/users/${id}`);
			}
		}
	});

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
			await expectRows(page, prefix, 10);
			await page.getByRole("button", { name: "Pagina 2" }).click();
			await expectRows(page, prefix, 1);

			await page.getByRole("button", { name: "Bloquear" }).click();

			// Al quedar diez, la página 2 desaparece: se vuelve a la 1 sin perder
			// el filtro ni la búsqueda.
			await expectRows(page, prefix, 10);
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
