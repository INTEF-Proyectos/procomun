import { expect, type Page, test } from "@playwright/test";
import { loginAs } from "../../utils/auth";

const COLLECTION_URL = "**/api/admin/collections/legacy-itinerary";
const RESOURCES_URL = "**/api/admin/collections/legacy-itinerary/resources";

function collection(curatorId: string) {
	return {
		id: "legacy-itinerary",
		slug: "itinerario-importado",
		title: "Itinerario importado",
		description: "Descripción original",
		editorialStatus: "draft",
		visibility: "public",
		curatorId,
		isOrdered: 1,
		language: "es",
	};
}

/**
 * Inicia sesión como autora, como en `my-collections`, y devuelve el id de la
 * cuenta: el seed no tiene itinerarios importados que se puedan editar.
 */
async function openEditor(page: Page) {
	await loginAs(page, "author");
	const session = await (
		await page.request.get("/api/auth/get-session")
	).json();
	return session.user.id as string;
}

async function mockCollection(page: Page, curatorId: string) {
	await page.route(COLLECTION_URL, (route) =>
		route.fulfill({ json: collection(curatorId) }),
	);
}

test("un fallo al cargar los recursos se avisa y se puede reintentar (#646)", async ({
	page,
}) => {
	const curatorId = await openEditor(page);
	await mockCollection(page, curatorId);
	let resourcesDown = true;
	await page.route(RESOURCES_URL, (route) =>
		resourcesDown
			? route.fulfill({
					status: 503,
					contentType: "application/json",
					body: JSON.stringify({ error: "No disponible" }),
				})
			: route.fulfill({ json: [] }),
	);

	await page.goto("/editar-coleccion?id=legacy-itinerary");
	await expect(
		page.getByRole("heading", { name: "Editar colección", level: 1 }),
	).toBeVisible();

	const resources = page.getByRole("region", {
		name: "Recursos de la colección",
	});
	// Un error de carga no es una colección vacía.
	const notice = resources.getByRole("alert");
	await expect(notice).toContainText(
		"No se han podido cargar los recursos de la colección.",
	);
	await expect(
		resources.getByText("La colección todavía no tiene recursos asociados."),
	).toHaveCount(0);

	resourcesDown = false;
	await notice.getByRole("button", { name: "Reintentar" }).click();
	await expect(
		resources.getByText("La colección todavía no tiene recursos asociados."),
	).toBeVisible();
	await expect(resources.getByRole("alert")).toHaveCount(0);
});

test("«Volver» sin página anterior vuelve al listado de colecciones (#646)", async ({
	page,
}) => {
	const curatorId = await openEditor(page);
	// Pestaña nueva: equivale a abrir el enlace directamente, sin historial
	// previo de la aplicación (la entrada inicial es about:blank).
	const tab = await page.context().newPage();
	await mockCollection(tab, curatorId);
	await tab.route(RESOURCES_URL, (route) => route.fulfill({ json: [] }));

	await tab.goto("/editar-coleccion?id=legacy-itinerary");
	await expect(
		tab.getByRole("heading", { name: "Editar colección", level: 1 }),
	).toBeVisible();

	await tab.getByRole("button", { name: "Volver" }).click();
	await expect(tab).toHaveURL(/\/colecciones$/);
	await expect(
		tab.getByRole("heading", { name: "Colecciones publicadas", level: 1 }),
	).toBeVisible();
});
