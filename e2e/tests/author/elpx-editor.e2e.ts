import { createReadStream } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { PUBLISHED_RESOURCE } from "../../fixtures/test-data";
import { loginAs } from "../../utils/auth";

const projectFile =
	"apps/api/src/test-fixtures/elpx/really-simple-test-project.elpx";
const editorPath = "**/api/v1/exelearning-editor/index.html*";
const elpxFileUrl = "/api/admin/uploads/prueba/content";

// CI no instala el editor. Solo reproducimos sus mensajes, en un iframe del mismo origen.
test.beforeEach(async ({ page }) => {
	await page.route("**/api/v1/config", async (route) => {
		const response = await route.fetch();
		await route.fulfill({
			response,
			json: { ...(await response.json()), exelearningEditorAvailable: true },
		});
	});
	await page.route(editorPath, (route) =>
		route.fulfill({
			contentType: "text/html",
			body: `<script>
			window.addEventListener("message", async ({data}) => {
				if (!["REQUEST_SAVE","REQUEST_EXPORT"].includes(data.type)) return;
				const type = data.type === "REQUEST_SAVE" ? "SAVE_FILE" : "EXPORT_FILE";
				const filename = data.data?.filename || "proyecto.elpx";
				const bytes = type === "SAVE_FILE"
					? await (await fetch(new URLSearchParams(location.search).get("elpxUrl"))).arrayBuffer()
					: new TextEncoder().encode("contenido de prueba").buffer;
				parent.postMessage({type, filename, bytes, requestId:data.requestId}, location.origin);
			});
			parent.postMessage({type:"DOCUMENT_LOADED",projectImported:true}, location.origin);
		</script>`,
		}),
	);
});

// A successful save reloads the page while the config route may still be fetching.
test.afterEach(async ({ page }) => {
	await page.unrouteAll({ behavior: "wait" });
});

async function openResource(page: Page) {
	const slug = PUBLISHED_RESOURCE.slug;
	await page.route(`**/api/v1/resources/${slug}`, async (route) => {
		const response = await route.fetch();
		await route.fulfill({
			response,
			json: { ...(await response.json()), elpxFileUrl },
		});
	});
	await page.goto(`/recurso?slug=${slug}`);
	const exportButton = page.getByRole("button", { name: /^Web\b/ });
	await expect(exportButton).toBeEnabled();
	return exportButton;
}

test("un editor anterior sin confirmación no exporta un documento vacío", async ({
	page,
}) => {
	await page.route(editorPath, (route) =>
		route.fulfill({
			contentType: "text/html",
			body: '<script>parent.postMessage({type:"DOCUMENT_LOADED"}, location.origin)</script>',
		}),
	);
	const exportButton = await openResource(page);
	await exportButton.click();
	await expect(page.getByRole("alert")).toContainText("Actualiza el editor");
	await expect(page.getByTitle("Exportador eXeLearning")).toHaveCount(0);
	await expect(exportButton).toBeEnabled();
});

for (const scenario of [
	"vacío",
	"formato distinto",
	"sin importar",
	"sin exportar",
	"cancelado",
]) {
	test(`el exportador ${scenario} deja libre la ficha sin registrar descargas`, async ({
		page,
	}) => {
		const downloads: string[] = [];
		page.on("download", (file) => downloads.push(file.suggestedFilename()));
		await page.route("**/api/v1/resources/*/download", (route) => {
			downloads.push(route.request().url());
			return route.fulfill({ json: { count: 1 } });
		});
		await page.route(editorPath, (route) =>
			route.fulfill({
				contentType: "text/html",
				body: `<script>
				const scenario = ${JSON.stringify(scenario)};
				if (scenario !== "sin importar") {
					parent.postMessage({type:"DOCUMENT_LOADED",projectImported:true}, location.origin);
				}
				addEventListener("message", ({data}) => {
					if (data.type !== "REQUEST_EXPORT") return;
					document.body.textContent = "solicitado";
					if (scenario === "sin exportar" || scenario === "cancelado") return;
					const bytes = new ArrayBuffer(scenario === "vacío" ? 0 : 4);
					const format = scenario === "formato distinto" ? "epub3" : data.data.format;
					parent.postMessage({type:"EXPORT_FILE",requestId:data.requestId,format,bytes},location.origin);
				});
				</script><body></body>`,
			}),
		);
		await page.clock.install();
		const button = await openResource(page);
		await button.click();
		const editor = page.getByTitle("Exportador eXeLearning");
		if (scenario === "sin exportar" || scenario === "cancelado") {
			await expect(editor.contentFrame().locator("body")).toHaveText(
				"solicitado",
			);
		}
		if (scenario === "cancelado") {
			await expect(editor).toBeHidden();
			expect(
				await editor.evaluate((frame) => frame.clientWidth),
			).toBeGreaterThan(0);
			await page
				.getByRole("button", { name: /Cancelar exportación Web/ })
				.click();
		} else {
			if (scenario.startsWith("sin ")) {
				await expect(editor).toHaveCount(1);
				await page.clock.fastForward(61000);
			}
			await expect(page.getByRole("alert")).toContainText(
				"No se pudo exportar",
			);
		}
		await expect(editor).toHaveCount(0);
		await expect(button).toBeEnabled();
		expect(downloads).toEqual([]);
	});
}

test("el editor solo se carga al exportar y se libera tras la descarga", async ({
	page,
}) => {
	const exportButton = await openResource(page);
	const editor = page.getByTitle("Exportador eXeLearning");
	await expect(editor).toHaveCount(0);
	const download = page.waitForEvent("download");
	await exportButton.click();
	expect((await download).suggestedFilename()).toMatch(/\.zip$/);
	await expect(editor).toHaveCount(0);
	await expect(exportButton).toBeEnabled();
});

test("una subida rechazada conserva un enlace al borrador sin volver a crearlo", async ({
	page,
}) => {
	await loginAs(page, "author");
	await page.route("**/api/admin/elpx/upload/*", (route) =>
		route.fulfill({
			status: 413,
			json: { error: "Cuota de almacenamiento superada" },
		}),
	);
	await page.goto("/nuevo");
	await page
		.locator('input[type="file"][accept*=".elpx"]')
		.setInputFiles(projectFile);
	await page.locator("#title").fill("Borrador eXeLearning");
	await page.locator("#description").fill("Recurso de prueba");
	await page.locator("#submit-btn").click();
	const alert = page.locator(".new-resource-error");
	await expect(alert).toContainText("Cuota de almacenamiento superada");
	await expect(page.locator("#submit-btn")).toHaveCount(0);
	await alert.getByRole("link").click();
	await expect(page).toHaveURL(/\/editar\?id=.+/);
	await expect(page.locator("#ed-title")).toHaveValue("Borrador eXeLearning");
});

async function createProject(page: Page) {
	await loginAs(page, "author");
	const resource = await page.request.post("/api/admin/resources", {
		data: {
			title: "Guardar en eXeLearning",
			description: "Recurso de prueba",
			language: "es",
			license: "cc-by",
			resourceType: "documento",
			author: "Autora de prueba",
		},
	});
	expect(resource.ok()).toBe(true);
	const { id } = await resource.json();
	const uploaded = await page.request.post(`/api/admin/elpx/upload/${id}`, {
		multipart: {
			file: createReadStream(projectFile),
		},
	});
	expect(uploaded.ok()).toBe(true);
	return id;
}

test("un error de importación impide guardar el documento vacío", async ({
	page,
}) => {
	const id = await createProject(page);
	await page.route(editorPath, (route) =>
		route.fulfill({
			contentType: "text/html",
			body: `<script>
				parent.postMessage({type:"DOCUMENT_LOAD_ERROR"}, location.origin);
				parent.postMessage({type:"EXELEARNING_EVENT",event:"PROJECT_DIRTY"}, location.origin);
			</script>`,
		}),
	);
	await page.goto(`/editar?id=${id}`);
	await page.getByRole("button", { name: /Editar en eXeLearning/ }).click();
	await expect(page.locator(".exe-modal-status")).toContainText(
		"El archivo original se conserva",
	);
	await expect(page.locator(".exe-save-btn")).toBeDisabled();
	await page.getByRole("button", { name: "Cerrar editor" }).click();
	await expect(page.locator("#exe-editor-modal")).toBeHidden();
});

test("el autor puede reintentar si la API falla tras exportar el archivo", async ({
	page,
}) => {
	const id = await createProject(page);
	const endpoint = `/api/admin/elpx/save/${id}`;
	await page.route(`**${endpoint}`, (route) => route.fulfill({ status: 413 }), {
		times: 1,
	});
	await page.goto(`/editar?id=${id}`);
	await page.getByRole("button", { name: /Editar en eXeLearning/ }).click();
	const save = page.locator(".exe-save-btn");
	await save.click();
	await expect(page.locator(".exe-modal-status")).toContainText(
		"El archivo supera el límite de guardado del servidor.",
	);
	await expect(save).toBeEnabled();
	const saved = page.waitForResponse((response) =>
		response.url().endsWith(endpoint),
	);
	await save.click();
	const response = await saved;
	expect(response.status()).toBe(200);
	expect(await response.json()).toMatchObject({
		ok: true,
		versionNumber: 2,
		hasPreview: true,
	});
	await expect(page.locator("#exe-editor-modal")).toBeHidden();
});

test("a late save keeps newer edits open and only acknowledges stored bytes", async ({
	page,
}) => {
	const id = await createProject(page);
	const endpoint = "/api/admin/elpx/save/" + id;
	const writes: number[] = [];
	page.on("response", (response) => {
		if (response.url().endsWith(endpoint)) writes.push(response.status());
	});
	await page.route(editorPath, (route) =>
		route.fulfill({
			contentType: "text/html",
			body: `<body tabindex="0">Editing<script>
				let revision = 0;
				addEventListener('message', async ({data}) => {
					const requestId = data.requestId;
					if (data.type === 'REQUEST_SAVE' && data.data?.confirmSave) {
						const bytes = await (await fetch(new URLSearchParams(location.search).get("elpxUrl"))).arrayBuffer();
						const file = {type:'SAVE_FILE', requestId, bytes};
						parent.postMessage({...file,requestId:'old'},location.origin);
						parent.postMessage(file,location.origin);
						parent.postMessage(file,location.origin);
					}
					if (data.type === 'CONFIRM_SAVE') {
						document.body.dataset.stored = String(++revision);
						parent.postMessage({type:'STATE',requestId:'old',isDirty:false},location.origin);
						parent.postMessage({type:'STATE',requestId,isDirty:revision===1},location.origin);
					}
				});
				parent.postMessage({type:'EXELEARNING_READY',capabilities:['CONFIRM_SAVE']},location.origin);
				parent.postMessage({type:'DOCUMENT_LOADED',projectImported:true},location.origin);
			</script>`,
		}),
	);
	await page.route("**" + endpoint, (route) => route.fulfill({ status: 413 }), {
		times: 1,
	});
	await page.goto("/editar?id=" + id);
	await page.getByRole("button", { name: /Editar en eXeLearning/ }).click();
	const save = page.locator(".exe-save-btn");
	const body = page.frameLocator("#exe-iframe").locator("body");
	await expect(save).toBeEnabled();
	await body.press("Control+s");
	await expect(page.locator(".exe-modal-status")).toContainText(
		"supera el límite",
	);
	await expect(body).not.toHaveAttribute("data-stored");
	await save.click();
	await expect(body).toHaveAttribute("data-stored", "1");
	await expect(page.locator(".exe-modal-status")).toContainText(
		"Cambios sin guardar",
	);
	await expect(save).toBeEnabled();
	const response = page.waitForResponse((r) => r.url().endsWith(endpoint));
	await save.click();
	expect(await (await response).json()).toMatchObject({ versionNumber: 3 });
	await expect(page.locator("#exe-editor-modal")).toBeHidden();
	expect(writes).toEqual([413, 200, 200]);
});

test("an empty export leaves the editor open for retry without writing", async ({
	page,
}) => {
	const id = await createProject(page);
	await page.route(editorPath, (route) =>
		route.fulfill({
			contentType: "text/html",
			body: `<script>
			addEventListener('message', ({data}) => parent.postMessage({type:'SAVE_FILE',requestId:data.requestId,bytes:new ArrayBuffer(0)},location.origin));
			parent.postMessage({type:'DOCUMENT_LOADED',projectImported:true},location.origin);
		</script>`,
		}),
	);
	let writes = 0;
	page.on("request", (r) => {
		if (r.url().includes("/api/admin/elpx/save/")) writes++;
	});
	await page.goto("/editar?id=" + id);
	await page.getByRole("button", { name: /Editar en eXeLearning/ }).click();
	await page.locator(".exe-save-btn").click();
	await expect(page.locator(".exe-modal-status")).toContainText(
		"archivo vacío",
	);
	await expect(page.locator(".exe-save-btn")).toBeEnabled();
	expect(writes).toBe(0);
});

test("el plazo de exportación no cancela ni duplica una escritura en curso", async ({
	page,
}) => {
	const id = await createProject(page);
	const endpoint = "/api/admin/elpx/save/" + id;
	await page.clock.install();
	await page.route(editorPath, (route) =>
		route.fulfill({
			contentType: "text/html",
			body: `<body><script>
				let first;
				addEventListener('message', ({data}) => {
					if (data.type !== 'REQUEST_SAVE') return;
					if (!first) {
						first = data.requestId;
						document.body.dataset.pending = "true";
						return;
					}
					const send = (requestId, name) => parent.postMessage({
						type:'SAVE_FILE', requestId, filename:name+'.elpx', bytes:new TextEncoder().encode(name).buffer,
					},location.origin);
					send(first, "discarded");
					send(data.requestId, "latest");
				});
				parent.postMessage({type:'DOCUMENT_LOADED',projectImported:true},location.origin);
			</script>`,
		}),
	);
	let release!: () => void;
	const pending = new Promise<void>((resolve) => {
		release = resolve;
	});
	let writes = 0;
	await page.route("**" + endpoint, async (route) => {
		writes++;
		await pending;
		await route.abort();
	});
	await page.goto("/editar?id=" + id);
	await page.getByRole("button", { name: /Editar en eXeLearning/ }).click();
	const save = page.locator(".exe-save-btn");
	const status = page.locator(".exe-modal-status");
	await save.click();
	await expect(
		page.frameLocator("#exe-iframe").locator("body"),
	).toHaveAttribute("data-pending", "true");
	await page.clock.fastForward(60001);
	await expect(status).toContainText("No se ha enviado");
	await expect(save).toBeEnabled();
	expect(writes).toBe(0);
	try {
		const next = page.waitForRequest((r) => r.url().endsWith(endpoint));
		await save.click();
		// WebKit includes the part headers but omits file bytes from intercepted requests.
		expect((await next).postDataBuffer()?.toString()).toContain(
			'filename="latest.elpx"',
		);
		await page.clock.fastForward(120000);
		await expect(save).toBeDisabled();
		await expect(status).toContainText("Guardando");
	} finally {
		release();
	}
	await expect(status).toContainText("Comprueba la versión");
	await expect(save).toBeEnabled();
	await expect(page.locator("#exe-editor-modal")).toBeVisible();
	expect(writes).toBe(1);
});

test("una confirmación perdida no repite una versión ya creada", async ({
	page,
}) => {
	const id = await createProject(page);
	const endpoint = "/api/admin/elpx/save/" + id;
	await page.clock.install();
	await page.route(editorPath, (route) =>
		route.fulfill({
			contentType: "text/html",
			body: `<body><script>
				addEventListener('message', async ({data}) => {
					if (data.type === 'REQUEST_SAVE') {
						const bytes = await (await fetch(new URLSearchParams(location.search).get("elpxUrl"))).arrayBuffer();
						parent.postMessage({type:'SAVE_FILE', requestId:data.requestId, bytes},location.origin);
					}
					if (data.type === 'CONFIRM_SAVE') document.body.dataset.saved = 'true';
				});
				parent.postMessage({type:'EXELEARNING_READY',capabilities:['CONFIRM_SAVE']},location.origin);
				parent.postMessage({type:'DOCUMENT_LOADED',projectImported:true},location.origin);
			</script>`,
		}),
	);
	let writes = 0;
	page.on("request", (r) => {
		if (r.url().endsWith(endpoint)) writes++;
	});
	await page.goto("/editar?id=" + id);
	await page.getByRole("button", { name: /Editar en eXeLearning/ }).click();
	const response = page.waitForResponse((r) => r.url().endsWith(endpoint));
	await page.locator(".exe-save-btn").click();
	expect(await (await response).json()).toMatchObject({ versionNumber: 2 });
	await expect(
		page.frameLocator("#exe-iframe").locator("body"),
	).toHaveAttribute("data-saved", "true");
	await page.clock.fastForward(15001);
	await expect(page.locator(".exe-modal-status")).toContainText(
		"Versión guardada",
	);
	await expect(page.locator(".exe-save-btn")).toBeEnabled();
	expect(writes).toBe(1);
});
