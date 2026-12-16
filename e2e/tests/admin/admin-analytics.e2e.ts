import { expect, type Page, test } from "@playwright/test";

/**
 * Regresiones de la revisión de la PR #727 sobre la sección de Informes.
 * La API va simulada: la isla es la que se prueba, no el backend.
 */

const ADMIN_SESSION = {
	user: {
		id: "u-admin",
		email: "admin@test.com",
		name: "Admin",
		role: "admin",
	},
};

async function mockSession(page: Page) {
	await page.route("**/api/auth/get-session", (route) =>
		route.fulfill({ json: ADMIN_SESSION }),
	);
}

function tag(index: number) {
	return {
		id: `tag-${index}`,
		slug: `tag-${index}`,
		label: `Etiqueta ${index}`,
	};
}

function collection(index: number) {
	return { id: `collection-${index}`, title: `Colección ${index}` };
}

function resourceRow(title: string, license: string) {
	return {
		id: `resource-${license}`,
		title,
		license,
		resourceType: "documento",
		editorialStatus: "published",
		createdAt: "2026-01-01T00:00:00.000Z",
		viewCount: 1,
		lastViewedAt: "2026-01-02T00:00:00.000Z",
		visitsInRange: 1,
	};
}

test("descarta la respuesta de un filtro anterior y exporta el vigente (#727)", async ({
	page,
}) => {
	await mockSession(page);

	const reportRequests: string[] = [];
	const exportQueries: string[] = [];
	let releaseCcBy: () => void = () => {};
	const ccByGate = new Promise<void>((resolve) => {
		releaseCcBy = resolve;
	});

	await page.route("**/api/admin/tags**", (route) =>
		route.fulfill({ json: { data: [], total: 0, limit: 50, offset: 0 } }),
	);
	await page.route("**/api/admin/collections**", (route) =>
		route.fulfill({ json: { data: [], total: 0, limit: 50, offset: 0 } }),
	);
	await page.route("**/api/admin/analytics/**", async (route) => {
		const url = new URL(route.request().url());
		if (url.pathname.endsWith("/export")) {
			exportQueries.push(url.search);
			await route.fulfill({
				status: 200,
				headers: {
					"content-disposition": 'attachment; filename="recursos.csv"',
					"content-type": "text/csv",
				},
				body: "titulo\nRecurso CC-BY-SA\n",
			});
			return;
		}

		const license = url.searchParams.get("license") ?? "";
		reportRequests.push(license);
		if (license === "cc-by") {
			// La respuesta del filtro antiguo se queda en espera.
			await ccByGate;
			await route.fulfill({
				json: {
					data: [resourceRow("Recurso CC-BY", "cc-by")],
					total: 1,
					limit: 20,
					offset: 0,
				},
			});
			return;
		}
		await route.fulfill({
			json: {
				data:
					license === "cc-by-sa"
						? [resourceRow("Recurso CC-BY-SA", "cc-by-sa")]
						: [],
				total: license === "cc-by-sa" ? 1 : 0,
				limit: 20,
				offset: 0,
			},
		});
	});

	await page.goto("/admin?section=analytics");
	await expect(page.getByRole("heading", { name: "Informes" })).toBeVisible();

	const license = page.getByLabel("Licencia", { exact: true });
	await license.selectOption("cc-by");
	await expect.poll(() => reportRequests).toContain("cc-by");

	await license.selectOption("cc-by-sa");
	await expect(
		page.getByText("Recurso CC-BY-SA", { exact: true }),
	).toBeVisible();

	// Llega la respuesta vieja: la tabla debe seguir mostrando el filtro vigente.
	releaseCcBy();
	await expect(page.getByText("Recurso CC-BY", { exact: true })).toHaveCount(0);
	await expect(
		page.getByText("Recurso CC-BY-SA", { exact: true }),
	).toBeVisible();

	await page.getByRole("button", { name: "Exportar CSV" }).click();
	await expect.poll(() => exportQueries.length).toBe(1);
	expect(new URLSearchParams(exportQueries[0]).get("license")).toBe("cc-by-sa");
});

test("permite elegir etiquetas y colecciones más allá de las 100 primeras (#727)", async ({
	page,
}) => {
	await mockSession(page);

	const allTags = Array.from({ length: 101 }, (_, i) => tag(i + 1));
	const allCollections = Array.from({ length: 101 }, (_, i) =>
		collection(i + 1),
	);
	const tagQueries: string[] = [];
	const collectionQueries: string[] = [];

	await page.route("**/api/admin/tags**", (route) => {
		const url = new URL(route.request().url());
		const q = url.searchParams.get("q") ?? "";
		tagQueries.push(q);
		const limit = Number(url.searchParams.get("limit") ?? 50);
		const offset = Number(url.searchParams.get("offset") ?? 0);
		const matches = allTags.filter((item) =>
			item.label.toLowerCase().includes(q.toLowerCase()),
		);
		return route.fulfill({
			json: {
				data: matches.slice(offset, offset + limit),
				total: matches.length,
				limit,
				offset,
			},
		});
	});
	await page.route("**/api/admin/collections**", (route) => {
		const url = new URL(route.request().url());
		const q = url.searchParams.get("q") ?? "";
		collectionQueries.push(q);
		const limit = Number(url.searchParams.get("limit") ?? 50);
		const offset = Number(url.searchParams.get("offset") ?? 0);
		const matches = allCollections.filter((item) =>
			item.title.toLowerCase().includes(q.toLowerCase()),
		);
		return route.fulfill({
			json: {
				data: matches.slice(offset, offset + limit),
				total: matches.length,
				limit,
				offset,
			},
		});
	});
	await page.route("**/api/admin/analytics/**", (route) =>
		route.fulfill({
			json: { data: [], total: 0, limit: 20, offset: 0 },
		}),
	);

	await page.goto("/admin?section=analytics");
	await expect(page.getByRole("heading", { name: "Informes" })).toBeVisible();

	const tagSearch = page.getByLabel("Buscar etiqueta", { exact: true });
	await tagSearch.fill("Etiqueta 101");
	await tagSearch.press("Enter");
	await page.getByLabel("Etiqueta", { exact: true }).selectOption("tag-101");
	await expect(page.getByLabel("Etiqueta", { exact: true })).toHaveValue(
		"tag-101",
	);
	expect(tagQueries).toContain("Etiqueta 101");

	const collectionSearch = page.getByLabel("Buscar colección", {
		exact: true,
	});
	await collectionSearch.fill("Colección 101");
	await collectionSearch.press("Enter");
	await page
		.getByLabel("Colección", { exact: true })
		.selectOption("collection-101");
	await expect(page.getByLabel("Colección", { exact: true })).toHaveValue(
		"collection-101",
	);
	expect(collectionQueries).toContain("Colección 101");
});
