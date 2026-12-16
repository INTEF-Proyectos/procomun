import { expect, type Page, test } from "@playwright/test";
import { loginAs } from "../../utils/auth";

const COLLECTION_URL = "**/api/admin/collections/legacy-itinerary";
const RESOURCES_URL = "**/api/admin/collections/legacy-itinerary/resources";
const REORDER_URL =
	"**/api/admin/collections/legacy-itinerary/resources/reorder";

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

const linkedResources = [
	{
		resourceId: "res-1",
		position: 1,
		title: "Fracciones",
		slug: "fracciones",
		description: "Introducción a las fracciones",
		resourceType: "documento",
		language: "es",
		license: "cc-by",
		author: "Ana Curadora",
		editorialStatus: "published",
	},
	{
		resourceId: "res-2",
		position: 2,
		title: "Decimales",
		slug: "decimales",
		description: "Introducción a los decimales",
		resourceType: "documento",
		language: "es",
		license: "cc-by",
		author: "Ana Curadora",
		editorialStatus: "published",
	},
];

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

async function mockCollectionsList(page: Page, curatorId: string) {
	await page.route(/\/api\/admin\/collections(?:\?|$)/, (route) =>
		route.fulfill({
			json: { data: [collection(curatorId)], total: 1, offset: 0 },
		}),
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

test("un fallo temporal al cargar la colección se puede reintentar (#646)", async ({
	page,
}) => {
	const curatorId = await openEditor(page);
	let collectionDown = true;
	await page.route(COLLECTION_URL, (route) =>
		collectionDown
			? route.fulfill({
					status: 503,
					contentType: "application/json",
					body: JSON.stringify({ error: "No disponible" }),
				})
			: route.fulfill({ json: collection(curatorId) }),
	);
	await page.route(RESOURCES_URL, (route) => route.fulfill({ json: [] }));

	await page.goto("/editar-coleccion?id=legacy-itinerary");
	const notice = page.getByRole("alert");
	await expect(notice).toContainText("No se ha podido cargar la colección.");
	// Un 503 no es «no encontrada o sin permiso».
	await expect(
		page.getByText("Colección no encontrada o sin permiso para editarla."),
	).toHaveCount(0);

	collectionDown = false;
	await notice.getByRole("button", { name: "Reintentar" }).click();
	await expect(
		page.getByRole("heading", { name: "Editar colección", level: 1 }),
	).toBeVisible();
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

test("«Volver» en pestaña nueva abierta desde Procomún va al listado (#646)", async ({
	page,
}) => {
	const curatorId = await openEditor(page);
	await mockCollectionsList(page, curatorId);
	await page.goto("/perfil?tab=collections");
	const edit = page.getByRole("link", {
		name: "Editar Itinerario importado",
	});

	// Clic central: el navegador abre el enlace en otra pestaña, cuyo
	// historial empieza y acaba en el editor aunque el referente sea Procomún.
	const [tab] = await Promise.all([
		page.context().waitForEvent("page"),
		edit.click({ button: "middle" }),
	]);
	await mockCollection(tab, curatorId);
	await tab.route(RESOURCES_URL, (route) => route.fulfill({ json: [] }));
	await expect(
		tab.getByRole("heading", { name: "Editar colección", level: 1 }),
	).toBeVisible();

	await tab.getByRole("button", { name: "Volver" }).click();
	await expect(tab).toHaveURL(/\/colecciones$/);
});

test("«Volver» en la misma pestaña regresa a la página anterior (#646)", async ({
	page,
}) => {
	const curatorId = await openEditor(page);
	await mockCollectionsList(page, curatorId);
	await mockCollection(page, curatorId);
	await page.route(RESOURCES_URL, (route) => route.fulfill({ json: [] }));
	await page.goto("/perfil?tab=collections");

	await page.getByRole("link", { name: "Editar Itinerario importado" }).click();
	await expect(page).toHaveURL(/\/editar-coleccion\?id=legacy-itinerary$/);

	await page.getByRole("button", { name: "Volver" }).click();
	await expect(page).toHaveURL(/\/perfil\?tab=collections$/);
});

test("un fallo al refrescar tras reordenar conserva la lista de recursos (#646)", async ({
	page,
}) => {
	const curatorId = await openEditor(page);
	await mockCollection(page, curatorId);
	let resourcesDown = false;
	await page.route(RESOURCES_URL, (route) =>
		resourcesDown
			? route.fulfill({
					status: 503,
					contentType: "application/json",
					body: JSON.stringify({ error: "No disponible" }),
				})
			: route.fulfill({ json: linkedResources }),
	);
	await page.route(REORDER_URL, (route) =>
		route.fulfill({ json: { ok: true } }),
	);

	await page.goto("/editar-coleccion?id=legacy-itinerary");
	const resources = page.getByRole("region", {
		name: "Recursos de la colección",
	});
	await expect(
		resources.getByText("Fracciones", { exact: true }),
	).toBeVisible();
	await expect(resources.getByText("Decimales", { exact: true })).toBeVisible();

	// El reordenamiento se guarda, pero la recarga posterior falla.
	resourcesDown = true;
	await resources
		.getByRole("row", { name: /Fracciones/ })
		.getByRole("button", { name: "Bajar" })
		.click();

	const notice = resources.getByRole("alert");
	await expect(notice).toContainText(
		"No se ha podido actualizar la lista de recursos. Se muestran los datos anteriores.",
	);
	// Los datos anteriores siguen visibles junto al aviso.
	await expect(
		resources.getByText("Fracciones", { exact: true }),
	).toBeVisible();
	await expect(resources.getByText("Decimales", { exact: true })).toBeVisible();

	resourcesDown = false;
	await notice.getByRole("button", { name: "Reintentar" }).click();
	await expect(resources.getByRole("alert")).toHaveCount(0);
	await expect(
		resources.getByText("Fracciones", { exact: true }),
	).toBeVisible();
});
