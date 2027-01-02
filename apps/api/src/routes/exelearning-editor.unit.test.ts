import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Hono } from "hono";
import {
	buildEditorConfigScript,
	createEditorRoutes,
	hasIsolatedEditor,
	toInlineScriptJson,
} from "./exelearning-editor.ts";

const editorDir = mkdtempSync(path.join(tmpdir(), "procomun-editor-"));
const app = new Hono();
app.route("/api/v1/exelearning-editor", createEditorRoutes(editorDir));

beforeAll(() => {
	for (const file of [
		"app/app.bundle.js",
		"app/preview.html",
		"app/embedding/manifest.json",
		"app/common/exe_external_media/dist/exe-external-media-child.min.js",
		"app/common/exe_external_media/dist/exe-external-media-host.min.js",
	]) {
		mkdirSync(path.dirname(path.join(editorDir, file)), { recursive: true });
		writeFileSync(path.join(editorDir, file), "// mock");
	}
	writeFileSync(
		path.join(editorDir, "index.html"),
		'<html><head><script src="arranque.js"></script></head><body>mock editor</body></html>',
	);
});

afterAll(() => {
	rmSync(editorDir, { recursive: true, force: true });
});

test("un manifiesto de integración vacío desactiva la edición", () => {
	const file = path.join(editorDir, "app/embedding/manifest.json");
	writeFileSync(file, "");
	try {
		expect(hasIsolatedEditor(editorDir)).toBe(false);
	} finally {
		writeFileSync(file, "// mock");
	}
});

test("el editor anterior no se activa aunque exista el antiguo worker", async () => {
	const old = path.join(editorDir, "old");
	mkdirSync(old);
	writeFileSync(path.join(old, "index.html"), "Editor antiguo");
	writeFileSync(path.join(old, "preview-sw.js"), "// worker antiguo");
	const legacy = new Hono();
	legacy.route("/api/v1/exelearning-editor", createEditorRoutes(old));
	expect(hasIsolatedEditor(old)).toBe(false);
	expect(
		(await legacy.request("/api/v1/exelearning-editor/index.html")).status,
	).toBe(503);
	expect(
		(await legacy.request("/api/v1/exelearning-editor/preview-sw.js")).status,
	).toBe(404);
});

describe("GET /api/v1/exelearning-editor/index.html", () => {
	test("inyecta config de embedding", async () => {
		const res = await app.request(
			"/api/v1/exelearning-editor/index.html?elpxUrl=/test.elpx&resourceId=r1",
		);
		expect(res.status).toBe(200);
		const html = await res.text();
		expect(html).toContain("__EXE_EMBEDDING_CONFIG__");
		expect(html).toContain("/test.elpx");
		expect(html).toContain("r1");
		expect(html).toContain("<base");
		expect(html).toContain("__PROCOMUN_CONFIG__");
		expect(res.headers.get("content-type")).toContain("text/html");
		expect(res.headers.get("cache-control")).toBe("no-cache");
	});

	test("el editor usa su protocolo nativo y la pestaña local antes de cargar el proyecto", async () => {
		const res = await app.request(
			"/api/v1/exelearning-editor/index.html?elpxUrl=archivo%24%26.elpx",
		);
		const html = await res.text();
		expect(hasIsolatedEditor(editorDir)).toBe(true);
		expect(html.indexOf("__EXE_EMBEDDING_CONFIG__")).toBeLessThan(
			html.indexOf("arranque.js"),
		);
		expect(html).toContain("parentOrigin: window.location.origin");
		expect(html).toContain("trustedOrigins: [window.location.origin]");
		expect(html).toContain("archivo$\\u0026.elpx");
		expect(html).not.toContain("WP_REQUEST_SAVE");
		expect(html).not.toContain("previewSnapshot");
		expect(html).not.toContain("serviceWorker.register");
		const tab = await app.request(
			"/api/v1/exelearning-editor/app/preview.html",
		);
		expect(tab.status).toBe(200);
		expect(tab.headers.get("content-type")).toBe("text/html");
	});

	test("sin elpxUrl pasa null como initialProjectUrl", async () => {
		const res = await app.request("/api/v1/exelearning-editor/index.html");
		expect(res.status).toBe(200);
		const html = await res.text();
		expect(html).toContain("initialProjectUrl: null");
		expect(html).toContain("usePackageTheme: false");
	});

	test("escapa payload XSS reflejado en la respuesta HTTP del bootstrap", async () => {
		const payload = "</script><img src=x onerror=alert(1)>";
		const qs = new URLSearchParams({
			elpxUrl: payload,
			resourceId: payload,
		});
		const res = await app.request(
			`/api/v1/exelearning-editor/index.html?${qs.toString()}`,
		);
		expect(res.status).toBe(200);
		const html = await res.text();
		// El markup inyectado no debe aparecer crudo en el HTML.
		expect(html).not.toContain("<img src=x onerror");
		expect(html).not.toContain("<img src=x");
		// El cierre de script del atacante queda como escape unicode JSON.
		expect(html).toContain("\\u003c/script\\u003e");
		// Defensa en profundidad: CSP + nosniff del bootstrap presentes. El
		// editor usa <embed src="blob:..."> para mostrar PDFs durante la edición;
		// la política permite solo ese esquema, no objetos de red.
		const csp = res.headers.get("content-security-policy");
		expect(csp).not.toBeNull();
		expect(csp).toContain("frame-ancestors");
		expect(csp).toContain("object-src blob:");
		expect(csp).not.toContain("object-src 'self'");
		expect(res.headers.get("x-content-type-options")).toBe("nosniff");
	});
});

describe("GET /api/v1/exelearning-editor/* — static assets", () => {
	test("sirve archivo JS con MIME correcto", async () => {
		const res = await app.request(
			"/api/v1/exelearning-editor/app/app.bundle.js",
		);
		expect(res.status).toBe(200);
		expect(res.headers.get("content-type")).toBe("application/javascript");
		expect(res.headers.get("cache-control")).toContain("public");
	});

	test("devuelve 404 para path traversal", async () => {
		const res = await app.request(
			"/api/v1/exelearning-editor/../../../etc/passwd",
		);
		expect(res.status).toBe(404);
	});

	test("devuelve 404 para archivo inexistente", async () => {
		const res = await app.request("/api/v1/exelearning-editor/nonexistent.js");
		expect(res.status).toBe(404);
	});
});

describe("buildEditorConfigScript — escape de XSS reflejado", () => {
	const editorBaseUrl = "/api/v1/exelearning-editor";

	test("no permite romper el <script> con un payload en elpxUrl/resourceId", () => {
		const payload = "</script><img src=x onerror=alert(1)>";
		const script = buildEditorConfigScript(payload, "</script>", editorBaseUrl);

		// El cierre legítimo del bloque <script> sigue presente...
		expect(script).toContain("</script>");
		// ...pero el payload del atacante NO debe aparecer crudo.
		expect(script).not.toContain("<img src=x onerror");
		expect(script).not.toContain("<img");
		// El cierre inyectado debe quedar escapado como unicode.
		expect(script).toContain("\\u003c/script\\u003e");
	});

	test("una URL normal sigue siendo un valor JSON parseable y utilizable", () => {
		const script = buildEditorConfigScript(
			"/recursos/proyecto.elpx",
			"abc-123",
			editorBaseUrl,
		);
		// Extrae el valor de initialProjectUrl y verifica que es JSON válido.
		// El grupo capturado se comprueba en vez de afirmarlo con un cast: con
		// noUncheckedIndexedAccess, match[1] es string | undefined, y si el patrón
		// dejara de casar el test debe decirlo, no reventar dentro de JSON.parse.
		const projectUrlRaw = script.match(/initialProjectUrl: (.+),/)?.[1];
		expect(projectUrlRaw).toBeDefined();
		if (!projectUrlRaw)
			throw new Error("initialProjectUrl no está en el script");
		expect(JSON.parse(projectUrlRaw)).toBe("/recursos/proyecto.elpx");

		const resourceIdRaw = script.match(/resourceId: (.+),/)?.[1];
		expect(resourceIdRaw).toBeDefined();
		if (!resourceIdRaw) throw new Error("resourceId no está en el script");
		expect(JSON.parse(resourceIdRaw)).toBe("abc-123");
		expect(script).toContain("usePackageTheme: false");
	});

	test("la exportación de la ficha conserva el estilo sin instalarlo", () => {
		const script = buildEditorConfigScript("/curso.elpx", "", editorBaseUrl);
		expect(script).toContain("usePackageTheme: true");
	});

	test("sin elpxUrl produce initialProjectUrl: null", () => {
		const script = buildEditorConfigScript("", "", editorBaseUrl);
		expect(script).toContain("initialProjectUrl: null");
	});
});

describe("toInlineScriptJson", () => {
	test("escapa <, >, & y separadores de línea U+2028/U+2029", () => {
		const encoded = toInlineScriptJson("</script><a>&  ");
		expect(encoded).not.toContain("<");
		expect(encoded).not.toContain(">");
		expect(encoded).not.toContain("&");
		expect(encoded).not.toContain(" ");
		expect(encoded).not.toContain(" ");
		expect(encoded).toContain("\\u003c");
		expect(encoded).toContain("\\u003e");
		expect(encoded).toContain("\\u0026");
		expect(encoded).toContain("\\u2028");
		expect(encoded).toContain("\\u2029");
		// Sigue siendo JSON parseable hacia el valor original.
		expect(JSON.parse(encoded)).toBe("</script><a>&  ");
	});

	test("nullish se serializa como null", () => {
		expect(toInlineScriptJson(null)).toBe("null");
		expect(toInlineScriptJson(undefined)).toBe("null");
	});
});
