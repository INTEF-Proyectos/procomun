import { statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Hono } from "hono";

const EDITOR_STATIC_DIR = path.resolve(
	import.meta.dir,
	"../../static/exelearning-editor/static",
);

/**
 * Serializes a value as JSON that is safe to embed inside an inline <script>.
 *
 * `JSON.stringify` alone does NOT escape the literal sequence `</script>`
 * (nor `<`, `>`, the line separators U+2028/U+2029), so reflecting
 * user-controlled values straight into an inline script lets an attacker break
 * out of the <script> element and inject arbitrary markup (reflected XSS).
 * We escape `<`, `>`, `&`, U+2028 and U+2029 to unicode escape sequences, which
 * keeps the value JSON-parseable while preventing script breakout.
 */
export function toInlineScriptJson(value: unknown): string {
	return JSON.stringify(value ?? null)
		.replace(/</g, "\\u003c")
		.replace(/>/g, "\\u003e")
		.replace(/&/g, "\\u0026")
		.replace(/\u2028/g, "\\u2028")
		.replace(/\u2029/g, "\\u2029");
}

/**
 * Builds the Procomun embedding config <script> block injected into the editor.
 *
 * Pure function so it can be unit-tested without the static editor file.
 * User-controlled values (`elpxUrl`, `resourceId`) are encoded with
 * {@link toInlineScriptJson} to prevent reflected XSS.
 */
export function buildEditorConfigScript(
	elpxUrl: string,
	resourceId: string,
	editorBaseUrl: string,
): string {
	return `
<script>
window.__EXE_EMBEDDING_CONFIG__ = {
	basePath: ${toInlineScriptJson(editorBaseUrl)},
	initialProjectUrl: ${toInlineScriptJson(elpxUrl || null)},
	usePackageTheme: ${Boolean(elpxUrl && !resourceId)},
	parentOrigin: window.location.origin,
	trustedOrigins: [window.location.origin],
	hideUI: {
		fileMenu: true,
		saveButton: true,
		userMenu: true,
	},
};
window.__PROCOMUN_CONFIG__ = {
	resourceId: ${toInlineScriptJson(resourceId)},
	editorBaseUrl: ${toInlineScriptJson(editorBaseUrl)},
};
</script>`;
}

// Sin la vista previa local no se abre el editor heredado sobre el origen
// de Procomún. La publicación y el visor no dependen de esta instalación.
export function hasIsolatedEditor(dir = EDITOR_STATIC_DIR): boolean {
	return [
		"index.html",
		"app/preview.html",
		"app/embedding/manifest.json",
		"app/common/exe_external_media/dist/exe-external-media-host.min.js",
		"app/common/exe_external_media/dist/exe-external-media-child.min.js",
	].every((file) => {
		const info = statSync(path.join(dir, file), { throwIfNoEntry: false });
		return info?.isFile() && info.size > 0;
	});
}

export function createEditorRoutes(dir = EDITOR_STATIC_DIR) {
	const routes = new Hono();

	routes.get("/index.html", async (c) => {
		if (!hasIsolatedEditor(dir)) {
			return c.text(
				"Se necesita un editor eXeLearning con vista previa aislada.",
				503,
			);
		}
		const elpxUrl = c.req.query("elpxUrl") || "";
		const resourceId = c.req.query("resourceId") || "";

		const indexPath = path.join(dir, "index.html");
		let html: string;
		try {
			html = await readFile(indexPath, "utf-8");
		} catch {
			return c.text(
				"Editor no disponible. Ejecuta: make download-exelearning-editor",
				404,
			);
		}

		// Determine editor base URL for asset resolution
		const editorBaseUrl = "/api/v1/exelearning-editor";

		// El editor necesita la configuración antes de ejecutar su primer script.
		// La sustitución por función conserva los caracteres $ de la URL.
		const configScript = buildEditorConfigScript(
			elpxUrl,
			resourceId,
			editorBaseUrl,
		);
		html = html.replace(
			"<head>",
			() => `<head>\n<base href="${editorBaseUrl}/">\n${configScript}`,
		);

		return new Response(html, {
			headers: {
				"Content-Type": "text/html; charset=utf-8",
				"Cache-Control": "no-cache",
				// Evita que el navegador reinterpretar el bootstrap como otro MIME.
				"X-Content-Type-Options": "nosniff",
				// Defense-in-depth: el escape de buildEditorConfigScript es el fix
				// principal de XSS; solo se permiten objetos PDF temporales creados por
				// eXeLearning (blob:), nunca recursos de red ni plugins externos.
				"Content-Security-Policy":
					"object-src blob:; base-uri 'self'; frame-ancestors 'self'",
			},
		});
	});

	routes.get("/*", async (c) => {
		const urlPath = new URL(c.req.url).pathname;
		// Strip the route prefix to get the relative file path
		const prefix = "/api/v1/exelearning-editor/";
		const relativePath = urlPath.startsWith(prefix)
			? urlPath.slice(prefix.length)
			: urlPath.replace(/^\/+/, "");

		if (
			!relativePath ||
			relativePath.includes("..") ||
			path.basename(relativePath) === "preview-sw.js"
		) {
			return c.text("Not found", 404);
		}

		const filePath = path.join(dir, relativePath);
		const file = Bun.file(filePath);

		if (!(await file.exists())) {
			return c.text("Not found", 404);
		}

		// Determine MIME type from extension
		const ext = path.extname(relativePath).slice(1).toLowerCase();
		const mimeTypes: Record<string, string> = {
			html: "text/html",
			js: "application/javascript",
			mjs: "application/javascript",
			css: "text/css",
			json: "application/json",
			xml: "application/xml",
			png: "image/png",
			jpg: "image/jpeg",
			jpeg: "image/jpeg",
			gif: "image/gif",
			svg: "image/svg+xml",
			webp: "image/webp",
			ico: "image/x-icon",
			woff: "font/woff",
			woff2: "font/woff2",
			ttf: "font/ttf",
			otf: "font/otf",
			mp3: "audio/mpeg",
			mp4: "video/mp4",
			webm: "video/webm",
			wav: "audio/wav",
			pdf: "application/pdf",
			zip: "application/zip",
			txt: "text/plain",
		};
		const contentType = mimeTypes[ext] || "application/octet-stream";

		return new Response(file, {
			headers: {
				"Content-Type": contentType,
				"Cache-Control": "public, max-age=3600",
			},
		});
	});
	return routes;
}

export const exelearningEditorRoutes = createEditorRoutes();
