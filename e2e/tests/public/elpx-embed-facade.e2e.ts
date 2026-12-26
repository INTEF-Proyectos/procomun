import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, type Frame, type Page, test } from "@playwright/test";
import { createPublishedElpxPackage } from "../../fixtures/published-elpx";
import { PUBLISHED_RESOURCE } from "../../fixtures/test-data";

// Casos de #378, #427 y #450. Ninguna prueba contacta con el proveedor real.
let packageDir = "";
let packageBase = "";
let packageUrl = "";
const PADLET = "https://padlet.com/embed/ix8ogfabl3vbz7wt/slideshow";
// Código adaptable de Canva (#427): contenedor de alto 0 que reserva el hueco
// con padding-top y el <iframe> posicionado encima.
const CANVA = `<div id="canva" style="position:relative;width:100%;height:0;padding-top:141.4%;overflow:hidden"><iframe style="position:absolute;width:100%;height:100%;top:0;left:0;border:none" src="https://www.canva.com/design/DAG/view?embed"></iframe></div>`;

test.beforeAll(async () => {
	({
		dir: packageDir,
		base: packageBase,
		url: packageUrl,
	} = await createPublishedElpxPackage());
	await mkdir(path.join(packageDir, "content"), { recursive: true });
	await writeFile(
		path.join(packageDir, "index.html"),
		`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Paquete</title>
			<script>localStorage.setItem("actividad", "curso");</script></head><body>
			<div id="video"><iframe width="400" height="225" title="Película" src="https://www.youtube.com/embed/aqz-KE-bpKQ"></iframe></div>
			<a href="otra.html">Siguiente</a><iframe width="400" height="300" src="content/mapa.pdf"></iframe><iframe src="${PADLET}"></iframe>${CANVA}</body></html>`,
	);
	await writeFile(
		path.join(packageDir, "otra.html"),
		'<!doctype html><title>Otra</title><p>Fin</p><a href="?q=curso">Buscar</a><a href="mailto:a@example.org">Correo</a><a href="tel:123">Llamar</a>',
	);
	await writeFile(
		path.join(packageDir, "content", "mapa.pdf"),
		"%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n",
	);
});

test.afterAll(async () => {
	await rm(packageDir, { recursive: true, force: true });
});

test.beforeEach(async ({ context }) => {
	await context.route("https://padlet.com/**", (route) =>
		route.fulfill({ contentType: "text/html", body: "<p>Padlet</p>" }),
	);
});

async function openDetail(page: Page) {
	await page.route(
		`**/api/v1/resources/${PUBLISHED_RESOURCE.slug}`,
		async (route) => {
			const response = await route.fetch();
			const json = await response.json();
			await route.fulfill({
				response,
				json: {
					...json,
					elpxPreview: { ...json.elpxPreview, previewUrl: packageUrl },
					elpxFileUrl: "/api/admin/uploads/prueba/content",
				},
			});
		},
	);

	await page.goto(`/recurso?slug=${PUBLISHED_RESOURCE.slug}`);
	const viewer = page.getByTitle("Vista previa del recurso eXeLearning");
	await viewer.scrollIntoViewIfNeeded();
	return viewer;
}

test("si falla la configuración del editor, la ficha permite leer el curso", async ({
	page,
}) => {
	await page.route("**/api/v1/config", (route) =>
		route.fulfill({ status: 503, body: "Servicio no disponible" }),
	);
	const viewer = await openDetail(page);
	const course = viewer.contentFrame();
	await course.getByRole("link", { name: "Siguiente" }).click();
	await expect(course.getByText("Fin", { exact: true })).toBeVisible();
	await expect(page.locator("a.detail-action-primary")).toHaveAttribute(
		"href",
		packageUrl + "?visor",
	);
	await expect(page.locator(".detail-export-group")).toHaveCount(0);
	await expect(page.getByTitle("Exportador eXeLearning")).toHaveCount(0);
});

test("el PDF queda como enlace en el curso y Padlet se abre sin ventana de origen", async ({
	page,
}) => {
	const viewer = await openDetail(page);
	const online = page.locator("a.detail-action-primary");
	await expect(online).toHaveAttribute("href", packageUrl + "?visor");
	await expect(page.locator("textarea.embed-textarea")).toHaveValue(/\?visor"/);
	for (const frame of [viewer, page.locator("iframe[data-elpx]")]) {
		if (frame !== viewer) await page.goto(packageUrl + "?visor");
		const course = frame.contentFrame();
		const pdf = course.getByRole("link", { name: "mapa.pdf" });
		await expect(pdf).toHaveAttribute(
			"href",
			new RegExp(packageBase + "content/mapa\\.pdf$"),
		);
		await expect(pdf).toHaveAttribute("target", "_blank");
		await expect(pdf).toHaveAttribute("rel", "noopener noreferrer");
		const popup = page.context().waitForEvent("page");
		await course.locator('a[href^="https://padlet.com/"]').click();
		const tab = await popup;
		await expect(tab).toHaveURL(PADLET);
		expect(await tab.evaluate(() => [window.origin, window.opener])).toEqual([
			"https://padlet.com",
			null,
		]);
		await tab.close();
	}
});

test("la inserción antigua de otro sitio abre una sola vez el visor aislado", async ({
	page,
	baseURL,
}) => {
	const url = new URL("../", new URL(packageBase, baseURL));
	const school = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		fetch: () =>
			new Response(`<iframe title="Curso" src="${url}"></iframe>`, {
				headers: { "Content-Type": "text/html" },
			}),
	});
	try {
		await page.goto(school.url.href);
	} finally {
		await school.stop(true);
	}
	const viewer = page
		.frameLocator('iframe[title="Curso"]')
		.locator("iframe[data-elpx]");
	await expect(viewer).toHaveAttribute(
		"sandbox",
		"allow-scripts allow-forms allow-downloads",
	);
	const course = viewer.contentFrame();
	await expect(course.locator("body")).not.toBeEmpty();
	await expect(course.locator("iframe[data-elpx]")).toHaveCount(0);
	expect(await course.locator("body").evaluate(() => window.origin)).toBe(
		"null",
	);
});

test("la fachada de Canva ocupa el contenedor adaptable", async ({ page }) => {
	await page.goto(packageUrl + "?visor");
	const course = page.frameLocator("iframe[data-elpx]");
	const slot = course.locator("#canva [data-exe-embed-facade]");
	await expect(slot.locator('a[href^="https://www.canva.com/"]')).toBeVisible();
	await slot.scrollIntoViewIfNeeded();
	expect(
		await slot.evaluate((el) => {
			const box = el.getBoundingClientRect();
			const parent = el.parentElement!.getBoundingClientRect();
			return (
				box.width > 0 &&
				box.height > 0 &&
				Math.abs(box.height - parent.height) < 2 &&
				Math.abs(box.top - parent.top) < 2
			);
		}),
	).toBe(true);
});

for (const standalone of [false, true]) {
	test(`vídeo en su hueco y almacenamiento aislado por curso en ${standalone ? "Ver online" : "la ficha"}`, async ({
		page,
	}) => {
		let requests = 0;
		await page.context().route(/https:\/\/[^/]*youtube/, (route) => {
			requests++;
			return route.abort();
		});
		const viewer = standalone
			? page.locator("iframe[data-elpx]")
			: await openDetail(page);
		if (standalone) await page.goto(packageUrl + "?visor");
		await expect(viewer).toHaveAttribute(
			"sandbox",
			"allow-scripts allow-forms allow-downloads",
		);
		await page.evaluate(() => localStorage.setItem("actividad", "portal"));
		const course = viewer.contentFrame();
		const slot = course.locator("#video [data-exe-embed-facade]");
		const player = page.locator(
			'iframe[src*="youtube-nocookie.com/embed/aqz-KE-bpKQ"]',
		);
		await expect(slot).toBeVisible();
		expect(
			await slot.evaluate(() => [
				window.origin,
				localStorage.getItem("actividad"),
			]),
		).toEqual(["null", "curso"]);
		expect(requests).toBe(0);
		await expect(player).toHaveCount(0);
		await slot.getByRole("button", { name: /Película/ }).click();
		await expect(player).toBeVisible();
		await expect
			.poll(async () => {
				const a = await slot.boundingBox(),
					b = await player.boundingBox();
				return (
					a &&
					b &&
					(["x", "y", "width", "height"] as const).every(
						(k) => Math.abs(a[k] - b[k]) < 2,
					)
				);
			})
			.toBe(true);
		await course.getByText("Siguiente").click();
		const end = course.getByText("Fin");
		await expect(end).toBeVisible();
		await expect(player).toHaveCount(0);
		expect(
			await end.evaluate(() => [
				window.origin,
				localStorage.getItem("actividad"),
			]),
		).toEqual(["null", "curso"]);
		await expect(course.getByText("Correo")).toHaveAttribute(
			"href",
			"mailto:a@example.org",
		);
		await expect(course.getByText("Llamar")).toHaveAttribute("href", "tel:123");
		const result = (frame: Frame) => frame.url().endsWith("/otra.html?q=curso");
		await Promise.all([
			page.waitForEvent("framenavigated", result),
			course.getByRole("link", { name: "Buscar" }).click(),
		]);
		expect(await end.evaluate(() => localStorage.getItem("actividad"))).toBe(
			"curso",
		);
		await Promise.all([
			page.waitForEvent("framenavigated", result),
			end.evaluate(() => setTimeout(() => location.reload(), 0)),
		]);
		expect(
			await end.evaluate(() => localStorage.getItem("actividad")),
		).toBeNull();
		expect(await page.evaluate(() => localStorage.getItem("actividad"))).toBe(
			"portal",
		);
	});
}
