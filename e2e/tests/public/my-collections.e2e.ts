import { expect, type Page, test } from "@playwright/test";
import { loginAs } from "../../utils/auth";

async function collectionsForOwner(
	page: Page,
	role: "author" | "editor",
	hasCollection = true,
) {
	await loginAs(page, role);
	const session = await (
		await page.request.get("/api/auth/get-session")
	).json();

	// El seed público no contiene itinerarios importados de la cuenta autora.
	// Se representa aquí la respuesta correspondiente al propietario importado.
	let collection = {
		id: "legacy-itinerary",
		slug: "itinerario-importado",
		title: "Itinerario importado",
		description: "Descripción original",
		editorialStatus: "draft",
		// #613: los itinerarios importados son públicos.
		visibility: "public",
		curatorId: session.user.id,
		isOrdered: 1,
		language: "es",
	};
	await page.route(/\/api\/admin\/collections(?:\?|$)/, (route) =>
		route.fulfill({
			json: {
				data: hasCollection ? [collection] : [],
				total: hasCollection ? 1 : 0,
				offset: 0,
			},
		}),
	);
	let linked: { resourceId: string; title: string; editorialStatus: string }[] =
		[];
	await page.route(
		"**/api/admin/collections/legacy-itinerary/resources",
		async (route) => {
			if (route.request().method() === "POST") {
				linked = [
					{
						resourceId: route.request().postDataJSON().resourceId,
						title: "Introducción a la Programación con Scratch",
						editorialStatus: "published",
					},
				];
				await route.fulfill({ status: 201, json: { ok: true } });
				return;
			}
			await route.fulfill({ json: linked });
		},
	);
	await page.route(
		"**/api/admin/collections/legacy-itinerary/resources/*",
		async (route) => {
			linked = [];
			await route.fulfill({ json: { ok: true } });
		},
	);

	await page.route(
		"**/api/admin/collections/legacy-itinerary",
		async (route) => {
			if (route.request().method() === "PATCH") {
				collection = { ...collection, ...route.request().postDataJSON() };
				await route.fulfill({ json: { ok: true } });
				return;
			}
			await route.fulfill({ json: collection });
		},
	);
}

for (const role of ["author", "editor"] as const) {
	test(`el propietario ${role} puede editar y enviar a revisión desde su perfil`, async ({
		page,
	}) => {
		await collectionsForOwner(page, role);
		await page.goto("/perfil?tab=collections");

		await expect(
			page.getByRole("tab", { name: "Mis colecciones" }),
		).toHaveAttribute("aria-selected", "true");
		// #613: cualquiera crea colecciones, pero una pública (como este
		// itinerario importado) solo la borra el equipo editorial.
		await expect(
			page.getByRole("button", { name: /crear colecci[oó]n/i }),
		).toHaveCount(1);
		await expect(page.getByRole("button", { name: /eliminar/i })).toHaveCount(
			0,
		);
		await page
			.getByRole("link", { name: "Editar Itinerario importado" })
			.click();

		// #646: la edición ya no es un modal, es una página propia con secciones.
		await expect(page).toHaveURL(/\/editar-coleccion\?id=legacy-itinerary$/);
		await expect(
			page.getByRole("heading", { name: "Editar colección", level: 1 }),
		).toBeVisible();
		await expect(
			page.getByRole("heading", { name: "Datos de la colección" }),
		).toBeVisible();
		await expect(
			page.getByRole("heading", { name: "Clasificación" }),
		).toBeVisible();
		await expect(
			page.getByRole("heading", { name: "Recursos de la colección" }),
		).toBeVisible();
		// Por nombre accesible: la página puede tener otros selectores (#623).
		await expect(page.getByRole("combobox", { name: "Estado" })).toHaveCount(0);
		await page
			.getByLabel("Título", { exact: true })
			.fill("Itinerario actualizado");
		await page.getByLabel("Idioma", { exact: true }).selectOption("ca");
		const save = page.waitForRequest(
			(request) =>
				request.method() === "PATCH" &&
				request.url().endsWith("/legacy-itinerary"),
		);
		await page.getByRole("button", { name: "Guardar", exact: true }).click();
		expect((await save).postDataJSON()).toEqual({
			title: "Itinerario actualizado",
			language: "ca",
		});
		await expect(
			page.getByText("Cambios guardados correctamente"),
		).toBeVisible();

		await page.getByRole("button", { name: "Volver" }).click();
		const edit = page.getByRole("link", {
			name: "Editar Itinerario actualizado",
		});
		await expect(edit).toBeVisible();

		await edit.click();
		await expect(page.getByLabel("Idioma", { exact: true })).toHaveValue("ca");
		const patch = page.waitForRequest(
			(request) =>
				request.method() === "PATCH" &&
				request.url().endsWith("/legacy-itinerary"),
		);
		await page.getByRole("button", { name: "Enviar a revisión" }).click();
		expect((await patch).postDataJSON()).toEqual({
			editorialStatus: "review",
		});
		await expect(
			page.getByRole("button", { name: "Enviar a revisión" }),
		).toHaveCount(0);
	});
}

test("el editor añade y quita un recurso publicado desde la colección", async ({
	page,
}) => {
	await collectionsForOwner(page, "editor");
	await page.goto("/perfil?tab=collections");
	await page.getByRole("link", { name: "Editar Itinerario importado" }).click();
	await expect(page).toHaveURL(/\/editar-coleccion\?id=legacy-itinerary$/);
	const search = page.getByRole("searchbox", { name: "Buscar recursos" });
	await search.fill("Scratch");
	await search.press("Enter");
	const rows = page.getByRole("row", {
		name: /Introducción a la Programación con Scratch/i,
	});
	await rows.getByRole("button", { name: "Añadir" }).click();
	await expect(rows.getByRole("button", { name: "Añadir" })).toHaveCount(0);
	await rows.getByRole("button", { name: "Quitar" }).click();
	await expect(rows.getByRole("button", { name: "Quitar" })).toHaveCount(0);
	await expect(rows.getByRole("button", { name: "Añadir" })).toBeVisible();
});

test("un editor sin colecciones ve la pestaña con un aviso", async ({
	page,
}) => {
	await collectionsForOwner(page, "editor", false);
	await page.goto("/perfil?tab=collections");
	await expect(
		page.getByRole("tab", { name: "Mis colecciones" }),
	).toHaveAttribute("aria-selected", "true");
	await expect(
		page.getByText("Todavía no tienes colecciones.", { exact: false }),
	).toBeVisible();
});

// #613: cualquier usuario crea colecciones, que nacen privadas.
test("un lector ve «Mis colecciones» y crea con la visibilidad fija en «Privada»", async ({
	page,
}) => {
	await loginAs(page, "reader");
	await page.goto("/perfil?tab=collections");
	await expect(
		page.getByRole("tab", { name: "Mis colecciones" }),
	).toHaveAttribute("aria-selected", "true");
	await expect(
		page.getByRole("button", { name: /Crear coleccion/i }),
	).toBeVisible();
	const visibility = page.getByRole("group", { name: "Visibilidad" }).first();
	await expect(
		visibility.getByRole("radio", { name: "Privada" }),
	).toBeChecked();
	await expect(
		visibility.getByRole("radio", { name: "Pública" }),
	).toBeDisabled();
	await expect(visibility).toHaveAccessibleDescription(
		"Solo el equipo editorial puede hacer pública una colección.",
	);
});

for (const role of ["curator", "admin"] as const) {
	test(`${role} conserva la creación en el backoffice`, async ({ page }) => {
		await loginAs(page, role);
		await page.goto("/admin?section=collections");
		await expect(
			page.getByRole("button", { name: /Crear coleccion/i }),
		).toBeVisible();
	});
}
