import { expect, test } from "@playwright/test";
import { loginAs } from "../../utils/auth";

/**
 * Flujo principal de comunidades (#493 F2) contra la API real: una cuenta
 * solicita una comunidad privada, el admin la aprueba en el panel, aparece en
 * el listado, quien no es miembro ve la explicación en lugar del contenido y
 * solicita el ingreso, y quien la administra lo acepta.
 *
 * Cada ejecución crea su propia comunidad con un título único.
 */
test("solicitar, aprobar, listar y pedir el ingreso en una comunidad privada", async ({
	browser,
}) => {
	const title = `Comunidad e2e ${Date.now().toString(36)}`;

	// 1. La editora solicita la comunidad.
	const requester = await browser.newPage();
	await loginAs(requester, "editor");
	await requester.goto("/comunidades/nueva");
	await requester.getByLabel(/^Título/).fill(title);
	await requester
		.getByLabel(/^Descripción/)
		.fill("Comunidad creada por el e2e.");
	await requester.getByLabel("Privada").check();
	await requester.getByRole("button", { name: "Enviar solicitud" }).click();
	await expect(
		requester.getByRole("heading", { name: "Solicitud enviada" }),
	).toBeFocused();

	// 2. El admin la aprueba desde «Solicitudes de comunidad».
	const admin = await browser.newPage();
	await loginAs(admin, "admin");
	await admin.goto("/admin?section=communities");
	await admin.getByRole("button", { name: `Aprobar «${title}»` }).click();
	await expect(admin.getByRole("status")).toContainText("aprobada y publicada");

	// 3. Sale en el listado público con su modalidad en texto.
	const visitor = await browser.newPage();
	await visitor.goto("/comunidades");
	const search = visitor.getByLabel("Buscar comunidades");
	await search.fill(title);
	await search.press("Enter");
	const card = visitor.getByRole("article").filter({ hasText: title });
	await expect(card).toContainText("Privada");
	await card.getByRole("link", { name: title }).click();
	await expect(visitor.getByRole("heading", { level: 1 })).toHaveText(title);
	await expect(
		visitor.getByText("solo lo ven sus miembros", { exact: false }),
	).toBeVisible();

	// 4. Una lectora pide el ingreso con un mensaje.
	const reader = await browser.newPage();
	await loginAs(reader, "reader");
	await reader.goto(visitor.url());
	await reader.getByRole("button", { name: "Solicitar ingreso" }).click();
	await reader
		.getByLabel(/Mensaje para quien administra/)
		.fill("Doy clase en FP.");
	await reader.getByRole("button", { name: "Enviar solicitud" }).click();
	await expect(
		reader.getByText("Tu solicitud de ingreso está pendiente."),
	).toBeVisible();

	// 5. Quien la pidió ya la administra y acepta la solicitud.
	await requester.goto(`${new URL(visitor.url()).pathname}/gestionar`);
	await requester
		.getByRole("button", { name: /Aceptar la solicitud de/ })
		.click();
	await expect(requester.getByText("ya es miembro").first()).toBeVisible();

	// 6. La lectora ya ve el contenido.
	await reader.reload();
	await expect(reader.getByLabel("Buscar en el contenido")).toBeVisible();
	await expect(
		reader.getByRole("button", { name: "Abandonar la comunidad" }),
	).toBeVisible();
});

test("Colecciones y Comunidades son visibles en la navegación móvil", async ({
	page,
}) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto("/comunidades");
	for (const name of ["Colecciones", "Comunidades"]) {
		await expect(
			page
				.locator("nav.public-nav-bar")
				.getByRole("link", { name, exact: true }),
		).toBeInViewport();
	}
});

test("gestionar un miembro de la segunda página", async ({ page }) => {
	const { communityDetail } = await import(
		"../../../apps/frontend/src/islands/communities/test-fixtures"
	);
	const detail = communityDetail(
		{ memberCount: 101 },
		{ role: "admin", canManage: true },
	);
	await page.route("**/api/auth/get-session", (route) =>
		route.fulfill({
			json: { user: { id: "u-admin", name: "Ana", role: "author" } },
		}),
	);
	let promoted = false;
	await page.route("**/api/v1/communities/docentes-fp**", (route) => {
		const url = new URL(route.request().url());
		if (url.pathname.endsWith("/docentes-fp"))
			return route.fulfill({ json: detail });
		if (
			url.pathname.endsWith("/members/last") &&
			route.request().method() === "PATCH"
		) {
			promoted = route.request().postDataJSON().role === "admin";
			return route.fulfill({ json: { userId: "last", role: "admin" } });
		}
		if (url.pathname.endsWith("/members")) {
			const offset = Number(url.searchParams.get("offset"));
			const data =
				offset === 100
					? [{ id: "last", name: "Bea", role: promoted ? "admin" : "member" }]
					: Array.from({ length: 100 }, (_, i) => ({
							id: String(i),
							name: `Docente ${i}`,
							role: "member",
						}));
			return route.fulfill({ json: { total: 101, limit: 100, offset, data } });
		}
		return route.fulfill({ json: { data: [], typeCounts: [], total: 0 } });
	});
	await page.goto("/comunidades/docentes-fp/gestionar");
	const panel = page.getByRole("region", { name: "Miembros", exact: true });
	await panel.getByRole("button", { name: "Siguiente" }).click();
	await panel
		.getByRole("button", { name: "Nombrar a Bea administrador" })
		.click();
	await expect(panel.getByText("Página 2 de 2")).toBeVisible();
	await expect.poll(() => promoted).toBe(true);
});

test("un miembro enlaza recursos propios publicados y solo quita sus enlaces", async ({
	page,
}) => {
	const { communityDetail } = await import(
		"../../../apps/frontend/src/islands/communities/test-fixtures"
	);
	const detail = communityDetail({}, { role: "member" });
	const own = {
		id: "own",
		slug: "own",
		title: "Propio",
		resourceType: "article",
		addedBy: "bea",
	};
	const other = {
		...own,
		id: "other",
		slug: "other",
		title: "Ajeno",
		addedBy: "ana",
	};
	let linked = false;
	await page.route("**/api/auth/get-session", (route) =>
		route.fulfill({
			json: { user: { id: "bea", name: "Bea", role: "author" } },
		}),
	);
	await page.route("**/api/v1/users/me/resources**", (route) =>
		route.fulfill({
			json: {
				data:
					new URL(route.request().url()).searchParams.get("status") ===
					"published"
						? [own]
						: [],
			},
		}),
	);
	await page.route("**/api/v1/communities/docentes-fp**", (route) => {
		const path = new URL(route.request().url()).pathname;
		if (path.endsWith("/docentes-fp")) return route.fulfill({ json: detail });
		if (path.endsWith("/resources/own")) {
			linked = route.request().method() === "PUT";
			return route.fulfill({ json: { linked } });
		}
		const data = linked ? [other, own] : [other];
		return route.fulfill({
			json: { data, total: data.length, typeCounts: [] },
		});
	});
	await page.goto("/comunidades/docentes-fp");
	const search = page.locator("#community-link-search");
	await search.fill("Propio");
	await search.press("Enter");
	await page
		.getByRole("button", { name: "Añadir «Propio» a la comunidad" })
		.click();
	const remove = page.getByRole("button", {
		name: "Quitar «Propio» de la comunidad",
	});
	await expect(remove).toBeVisible();
	await expect(
		page.getByRole("button", { name: "Quitar «Ajeno» de la comunidad" }),
	).toHaveCount(0);
	await remove.click();
	await expect(remove).toHaveCount(0);
	await expect(page.getByText("Ajeno", { exact: true })).toBeVisible();
});

test("el alias nuevo se conserva si falla el reenvío de una solicitud", async ({
	page,
}) => {
	const { communityDetail } = await import(
		"../../../apps/frontend/src/islands/communities/test-fixtures"
	);
	const rejected = communityDetail(
		{ status: "rejected", rejectionReason: "Tema demasiado amplio" },
		{ canEditRequest: true },
	);
	const renamed = { ...rejected, slug: "docentes-fp-2" };
	let aliasCambiado = false;
	let plazas = 1;
	const patches: string[] = [];
	// La ficha recargada no llega hasta que el test la libera: así el reintento
	// ocurre con la recarga todavía pendiente, que es el caso del informe.
	let liberarCarga = () => {};
	const cargaDemorada = new Promise<void>((resolve) => {
		liberarCarga = resolve;
	});
	let cargasDemoradas = 0;
	let cargasResueltas = 0;
	await page.route("**/api/auth/get-session", (route) =>
		route.fulfill({
			json: { user: { id: "bea", name: "Bea", role: "author" } },
		}),
	);
	await page.route("**/api/v1/communities/docentes-fp**", async (route) => {
		const url = new URL(route.request().url());
		const method = route.request().method();
		if (url.pathname.endsWith("/docentes-fp") && method === "GET") {
			// El servidor ya no conoce el alias viejo tras el PATCH.
			return aliasCambiado
				? route.fulfill({ status: 404, json: { message: "No encontrada" } })
				: route.fulfill({ json: rejected });
		}
		if (method === "PATCH") {
			patches.push(url.pathname);
			if (url.pathname.endsWith("/docentes-fp") && aliasCambiado) {
				return route.fulfill({
					status: 404,
					json: { error: "No encontrada" },
				});
			}
			aliasCambiado = true;
			return route.fulfill({
				json: { id: renamed.id, slug: renamed.slug },
			});
		}
		if (url.pathname.endsWith("/docentes-fp-2") && method === "GET") {
			cargasDemoradas += 1;
			await cargaDemorada;
			cargasResueltas += 1;
			return route.fulfill({ json: renamed });
		}
		if (url.pathname.endsWith("/docentes-fp-2/resubmit")) {
			if (plazas > 0) {
				plazas -= 1;
				return route.fulfill({
					status: 409,
					json: { error: "Ya tienes tres solicitudes pendientes." },
				});
			}
			return route.fulfill({ json: { id: renamed.id, status: "pending" } });
		}
		return route.fulfill({ json: renamed });
	});

	await page.goto("/comunidades/nueva?editar=docentes-fp");
	const alias = page.locator("#community-edit-request-slug");
	await alias.fill("docentes-fp-2");
	await page.getByRole("button", { name: "Guardar y reenviar" }).click();
	await expect(
		page.getByText("Ya tienes tres solicitudes pendientes."),
	).toBeVisible();
	// El alias ya está guardado: la URL y el formulario no pueden volver atrás.
	await expect
		.poll(() => new URL(page.url()).searchParams.get("editar"))
		.toBe("docentes-fp-2");
	await expect(alias).toHaveValue("docentes-fp-2");

	// La ficha del alias nuevo aún está cargando cuando se reintenta.
	await expect.poll(() => cargasDemoradas).toBe(1);
	// Al liberarse una plaza se puede reenviar desde el mismo formulario.
	await page.getByRole("button", { name: "Guardar y reenviar" }).click();
	await expect(page.getByText(/Solicitud corregida y reenviada/)).toBeVisible();
	expect(patches).toEqual([
		"/api/v1/communities/docentes-fp",
		"/api/v1/communities/docentes-fp-2",
	]);
	liberarCarga();
	await expect.poll(() => cargasResueltas).toBe(2);
});

test("quitar el último recurso de la página 2 vuelve a la última página válida", async ({
	page,
}) => {
	const { communityDetail } = await import(
		"../../../apps/frontend/src/islands/communities/test-fixtures"
	);
	const detail = communityDetail(
		{ resourceCount: 13 },
		{ role: "admin", canManage: true },
	);
	const resource = (n: number) => ({
		id: `r${n}`,
		slug: `r${n}`,
		title: `Recurso ${n}`,
		resourceType: "article",
		addedBy: "u-admin",
	});
	let quedan = 13;
	let ultimoOffset = 0;
	await page.route("**/api/auth/get-session", (route) =>
		route.fulfill({
			json: { user: { id: "u-admin", name: "Ana", role: "author" } },
		}),
	);
	await page.route("**/api/v1/communities/docentes-fp**", (route) => {
		const url = new URL(route.request().url());
		const path = url.pathname;
		const method = route.request().method();
		if (path.endsWith("/docentes-fp")) return route.fulfill({ json: detail });
		if (path.endsWith("/members")) {
			return route.fulfill({
				json: { total: 0, limit: 100, offset: 0, data: [] },
			});
		}
		if (path.endsWith("/resources/r13") && method === "DELETE") {
			quedan = 12;
			return route.fulfill({ json: { resourceId: "r13", linked: false } });
		}
		if (path.endsWith("/resources")) {
			const offset = Number(url.searchParams.get("offset"));
			ultimoOffset = offset;
			const data =
				offset === 0
					? Array.from({ length: 12 }, (_, i) => resource(i + 1))
					: quedan === 13
						? [resource(13)]
						: [];
			return route.fulfill({
				json: { data, total: quedan, typeCounts: [] },
			});
		}
		return route.fulfill({ json: { data: [], total: 0, typeCounts: [] } });
	});

	await page.goto("/comunidades/docentes-fp/gestionar");
	const paginacion = page.getByRole("navigation", {
		name: "Paginación del contenido",
	});
	await paginacion.getByRole("button", { name: "Siguiente" }).click();
	await expect(paginacion.getByText("Página 2 de 2")).toBeVisible();
	await page
		.getByRole("button", { name: "Quitar «Recurso 13» de la comunidad" })
		.click();
	// Con 12 recursos la paginación desaparece y se vuelve a pedir la página 1.
	await expect.poll(() => ultimoOffset).toBe(0);
	await expect(page.getByText("Recurso 1", { exact: true })).toBeVisible();
	await expect(page.getByText("Recurso 12", { exact: true })).toBeVisible();
	await expect(page.getByText("No hay recursos que mostrar.")).toHaveCount(0);
});

test("el acceso institucional vuelve a la página que pidió iniciar sesión", async ({
	page,
}) => {
	let callbackURL: string | null | undefined;
	await page.route("**/api/auth/get-session", (route) =>
		route.fulfill({ json: null }),
	);
	await page.route("**/api/v1/config", (route) =>
		route.fulfill({ json: { oidcEnabled: true } }),
	);
	await page.route("**/api/auth/sign-in/social", (route) => {
		const body = route.request().postDataJSON() as {
			callbackURL?: string | null;
		};
		callbackURL = body.callbackURL;
		return route.fulfill({ json: { url: "/login" } });
	});

	await page.goto("/login?volver=%2Fcomunidades%2Finvitacion");
	await page
		.getByRole("button", { name: "Acceder con cuenta institucional" })
		.click();
	await expect.poll(() => callbackURL).toBe("/comunidades/invitacion");
});
