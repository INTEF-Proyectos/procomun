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
