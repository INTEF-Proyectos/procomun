import { randomUUID } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { realpath } from "node:fs/promises";
import path from "node:path";
import * as repo from "@procomun/db/repository";
import { type Context, Hono } from "hono";
import { getFrontendUrl } from "../auth/urls.ts";
import { getDb } from "../db.ts";
import {
	ELPX_PREVIEW_PREFIX,
	verifyElpxPreviewToken,
} from "../elpx/preview-token.ts";
import { MAX_CONTENT_XML_BYTES } from "../services/elpx-safe-extract.ts";
import { getUploadConfig } from "../uploads/config.ts";

const MIME_TYPES: Record<string, string> = {
	html: "text/html",
	htm: "text/html",
	css: "text/css",
	js: "application/javascript",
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
	eot: "application/vnd.ms-fontobject",
	otf: "font/otf",
	mp3: "audio/mpeg",
	mp4: "video/mp4",
	webm: "video/webm",
	ogg: "audio/ogg",
	ogv: "video/ogg",
	wav: "audio/wav",
	pdf: "application/pdf",
	zip: "application/zip",
	txt: "text/plain",
};

// Acepta UUIDs (36 caracteres, generación normal vía crypto.randomUUID()),
// hashes SHA-1 (40 caracteres) y hashes SHA-256 (64 caracteres, usados por el
// importador legacy Procomún para dedupe por contenido — ver ADR-0029). El
// límite superior coincide con elpx_projects.hash varchar(64).
const HASH_PATTERN = /^[a-f0-9-]{8,64}$/i;

const SANDBOX = "allow-scripts allow-forms allow-downloads";
const VIEWER_SCRIPT = "/api/v1/elpx/visor.js";

// La dirección del curso se conserva, incluido el prefijo firmado. El src="?"
// quita la consulta del visor sin interpolar datos del recurso en el padre.
function standaloneViewer(): Response {
	return new Response(
		`<!doctype html>
<html lang="es"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Visor de eXeLearning · Procomún</title>
<style>body{margin:0}iframe[data-elpx]{display:block;border:0;width:100%;height:100dvh}</style>
<script type="module" src="${VIEWER_SCRIPT}"></script>
<iframe data-elpx title="Contenido eXeLearning" sandbox="${SANDBOX}" referrerpolicy="no-referrer" allowfullscreen src="?"></iframe></html>`,
		{
			headers: {
				"Content-Type": "text/html; charset=utf-8",
				"Content-Security-Policy":
					"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src 'self'; frame-src 'self' https:; base-uri 'none'; form-action 'none'",
				"X-Content-Type-Options": "nosniff",
				"Referrer-Policy": "no-referrer",
				"Cache-Control": "private, no-store",
			},
		},
	);
}

// Las expresiones que leen etiquetas o url() se detienen en el siguiente «<» o
// «(», y las que leen una etiqueta entera comprueban antes que termina: el tiempo
// crece solo con el tamaño de la página, también si algo queda sin cerrar.

// Una página o un CSS mayor se sirve como está, sin leerlo entero en memoria. El
// mayor de los cursos reales medidos ocupa 0,6 MB.
const MAX_REWRITTEN_BYTES = 4 * 1024 * 1024; // 4 MiB

// Lo máximo que suman en una página sus direcciones, y aparte los datos de sus
// iDevices, en caracteres. En los cursos reales no pasan de 0,2 millones.
const MAX_ADDED = 2 * 1024 * 1024;

// Añade crossorigin="anonymous" a los <script src="/api/v1/elpx/..."> propios
// del paquete para que se carguen en modo CORS bajo el origen opaco.
export function addCrossOriginToLocalScripts(html: string): string {
	return html.replace(
		/<script\b(?=[^<>]*>)([^<>]*\bsrc\s*=\s*["']\/api\/v1\/elpx\/[^"']*["'][^<>]*)>/gi,
		(match, attrs) =>
			/\bcrossorigin\b/i.test(attrs)
				? match
				: `<script${attrs} crossorigin="anonymous">`,
	);
}

// El reproductor hijo debe instalar el almacenamiento efímero antes que los
// scripts del tema. Mantener el doctype evita activar el modo de compatibilidad.
function injectPlayer(html: string): string {
	const prologue =
		/^\s*(?:<!doctype\b[^>]*>\s*)?(?:<html\b[^>]*>\s*)?(?:<head\b[^>]*>)?/i;
	return html.replace(
		prologue,
		'$&<script src="/api/v1/elpx/embed-shim.js" crossorigin="anonymous"></script>',
	);
}

function sanitizePath(raw: string): string | null {
	let decoded: string;
	try {
		decoded = decodeURIComponent(raw);
	} catch {
		return null;
	}

	decoded = decoded.replace(/\0/g, "");
	decoded = decoded.replace(/\\/g, "/");

	const segments = decoded.split("/");
	const clean: string[] = [];

	for (const seg of segments) {
		if (seg === "" || seg === ".") continue;
		if (seg === "..") return null;
		clean.push(seg);
	}

	return clean.length === 0 ? "index.html" : clean.join("/");
}

function resolveRelativePath(baseDir: string, relativePath: string): string {
	if (!baseDir) return relativePath.replace(/^\.\//, "");
	const parts = `${baseDir}/${relativePath}`.split("/");
	const result: string[] = [];
	for (const part of parts) {
		if (part === "" || part === ".") continue;
		if (part === "..") {
			result.pop();
		} else {
			result.push(part);
		}
	}
	return result.join("/");
}

// Para las direcciones de un archivo del paquete: da la absoluta, o null si se queda
// como está porque ya parte de la raíz o porque las anteriores suman el máximo.
function absoluteUrls(baseUrl: string, currentFile: string) {
	const currentDir = path.dirname(currentFile);
	const dir = currentDir === "." ? "" : currentDir;
	let available = MAX_ADDED;
	return (url: string): string | null => {
		if (!url || url.startsWith("/") || available <= 0) return null;
		const absolute = baseUrl + resolveRelativePath(dir, url);
		available -= absolute.length;
		return absolute;
	};
}

// Valores de atributos data-*. eXe guarda ahí los datos de sus iDevices JSON
// (data-idevice-json-data) escapados como atributo; el navegador los resuelve
// igual que sin conexión, así que no se tocan (#431).
const DATA_ATTRIBUTE_VALUE = /(\sdata-[\w:.-]+\s*=\s*)("[^"]*"|'[^']*')/gi;

// url() con o sin comillas. Dentro de un style="…" las comillas van como
// &quot; o &#39;, y hay que conservarlas para no cerrar el atributo.
const CSS_URL =
	/url\s*\(\s*(&quot;|&#0?39;|&apos;|["']?)(?!https?:\/\/|data:|\/\/|#)((?:(?!&quot;|&#0?39;|&apos;)[^"'()\s])+)\1\s*\)/gi;

function rewriteRelativeUrls(
	html: string,
	baseUrl: string,
	currentFile: string,
): string {
	const absoluteUrl = absoluteUrls(baseUrl, currentFile);

	// Se apartan con una marca única por petición y se devuelven al final.
	const mark = `procomun-data-${randomUUID()}`;
	const dataValues: string[] = [];
	html = html.replace(DATA_ATTRIBUTE_VALUE, (_match, prefix, value) => {
		dataValues.push(value);
		return `${prefix}"${mark}:${dataValues.length - 1}"`;
	});

	const attrPattern =
		/(<[^<>]+\s)(src|href|poster|background)(\s*=\s*["'])(?!https?:\/\/|data:|\/\/|[?#]|mailto:|tel:|javascript:)([^"']+)(["'])/gi;
	html = html.replace(attrPattern, (match, prefix, attr, eq, url, quote) => {
		const absolute = absoluteUrl(url);
		return absolute ? `${prefix}${attr}${eq}${absolute}${quote}` : match;
	});

	html = html.replace(CSS_URL, (match, quote, url) => {
		const absolute = absoluteUrl(url);
		return absolute ? `url(${quote}${absolute}${quote})` : match;
	});

	return decodeDoubleEscapedEntities(html).replace(
		new RegExp(`"${mark}:(\\d+)"`, "g"),
		(_match, index) => dataValues[Number(index)] ?? '""',
	);
}

// iDevices con <component-type>json en su config.xml de eXe (salvo text, que
// se ve bien sin datos). Solo estos leen data-idevice-json-data.
const JSON_IDEVICE_TYPES = new Set([
	"adaptative-quiz",
	"casestudy",
	"digcompedu",
	"example",
	"file-attachment",
	"form",
	"image-gallery",
	"lomloe",
	"magnifier",
	"markdown-text",
	"scrambled-list",
	"slide",
	"three-d-viewer",
	"three-sixty-viewer",
	"trueorfalse",
]);

const IDEVICE_OPEN_TAG =
	/<div\b(?=[^<>]*>)[^<>]*\bclass="idevice_node\b[^<>]*>/g;

function escapeAttr(value: string): string {
	return value
		.replace(/&/g, "&amp;")
		.replace(/"/g, "&quot;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;");
}

const XML_ENTITIES: Record<string, string> = {
	"&amp;": "&",
	"&lt;": "<",
	"&gt;": ">",
	"&quot;": '"',
	"&apos;": "'",
};

function decodeXmlEntities(text: string): string {
	return text.replace(
		/&(?:amp|lt|gt|quot|apos|#\d+|#x[\da-fA-F]+);/g,
		(entity) => {
			const char = XML_ENTITIES[entity];
			if (char) return char;
			const code = Number(entity.slice(2, -1).replace("x", "0x"));
			return code > 0x10ffff ? "\uFFFD" : String.fromCodePoint(code);
		},
	);
}

// Los comentarios y los CDATA casan enteros, también sin su cierre: lo que llevan
// dentro no son etiquetas.
const COMPONENT_PART =
	/<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[([\s\S]*?)(?:\]\]>|$)|<(\/?(?:odeComponent|odeIdeviceId|jsonProperties))(?:\s[^<>]*)?>/g;

// Se recorre el texto, sin montar el árbol de content.xml: se hace al servir una
// página y solo hacen falta dos campos. Lee la forma en que los escribe eXe, no
// cualquier XML.
function ideviceJsonById(contentXml: string): Map<string, string> {
	const byId = new Map<string, string>();
	let id = "";
	let json = "";
	let text = "";
	let from = 0;
	for (const match of contentXml.matchAll(COMPONENT_PART)) {
		const [part, cdata = "", tag] = match;
		text += decodeXmlEntities(contentXml.slice(from, match.index)) + cdata;
		from = match.index + part.length;
		if (!tag) continue;
		if (tag === "odeComponent") id = json = "";
		if (tag === "/odeIdeviceId") id = text.trim();
		if (tag === "/jsonProperties") json = text.trim();
		if (tag === "/odeComponent" && id && json) byId.set(id, json);
		text = "";
	}
	return byId;
}

// Los .elpx del Procomún antiguo traen el HTML exportado sin los datos de los
// iDevices JSON (el exportador no tenía su config.xml y los trató como HTML),
// así que eXe no monta, por ejemplo, los huecos de un formulario. Los datos
// siguen en content.xml; se ponen en el div como lo haría eXe (#431).
function restoreIdeviceJsonData(
	html: string,
	readContentXml: () => string | null,
	currentFile: string,
): string {
	let byId: Map<string, string> | null = null;
	// Cada iDevice está una vez en content.xml: los datos que se ponen en una
	// página tampoco pueden sumar más que el archivo.
	let available = 0;
	const depth = currentFile.split("/").length - 1;
	const rootPrefix = "../".repeat(depth);
	return html.replace(IDEVICE_OPEN_TAG, (tag) => {
		if (/\sdata-idevice-component-type\s*=/.test(tag)) return tag;
		const type = tag.match(/\sdata-idevice-type="([^"]*)"/)?.[1];
		const id = tag.match(/\sid="([^"]*)"/)?.[1];
		if (!type || !id || !JSON_IDEVICE_TYPES.has(type)) return tag;
		if (!byId) {
			const contentXml = readContentXml() ?? "";
			byId = ideviceJsonById(contentXml);
			available = Math.min(contentXml.length, MAX_ADDED);
		}
		const raw = byId.get(id) ?? "";
		available -= raw.length;
		if (!raw || available < 0) return tag;
		try {
			const data = JSON.parse(raw);
			if (!data || typeof data !== "object" || Array.isArray(data)) return tag;
		} catch {
			return tag;
		}
		// eXe resuelve {{context_path}} al exportar, relativo a la página.
		const json = raw.replace(
			/\{\{context_path\}\}\/(content\/resources\/)?/g,
			`${rootPrefix}content/resources/`,
		);
		return `${tag.slice(0, -1)} data-idevice-component-type="json" data-idevice-json-data="${escapeAttr(json)}" data-idevice-template="${type}.html">`;
	});
}

// eXe vuelve a escapar un título que ya venía escapado (`&amp;Iacute;` se ve
// como el texto `&Iacute;`). Se quita un solo `amp;` y solo cuando abre una
// entidad completa. Un `&amp;` suelto se queda, y `&amp;lt;` pasa a `&lt;`,
// que el navegador pinta como texto y no como una etiqueta.
const DOUBLE_ESCAPED_ENTITY = /&amp;(#\d+|#x[0-9a-fA-F]+|[a-zA-Z]+);/g;

export function decodeDoubleEscapedEntities(html: string): string {
	return html.replace(DOUBLE_ESCAPED_ENTITY, "&$1;");
}

function rewriteCssUrls(
	css: string,
	baseUrl: string,
	currentFile: string,
): string {
	const absoluteUrl = absoluteUrls(baseUrl, currentFile);

	return css.replace(
		/url\s*\(\s*["']?(?!https?:\/\/|data:|\/\/|#)([^"'()\s]+)["']?\s*\)/gi,
		(match, url) => {
			const absolute = absoluteUrl(url);
			return absolute ? `url("${absolute}")` : match;
		},
	);
}

/**
 * CSP para activos de autor no-HTML (SVG, CSS, binarios…).
 *
 * `sandbox` sin tokens: origen opaco y sin scripts si el recurso se navega
 * como documento de primer nivel. Imprescindible para SVG (image/svg+xml),
 * que puede contener <script> y provocar XSS almacenado (ADR-0026).
 * `default-src 'none'` refuerza el aislamiento si el navegador interpreta el
 * recurso como documento con subrecursos.
 */
export const AUTHOR_ASSET_CSP = "sandbox; default-src 'none'";

function authorAssetHeaders(contentType: string): Record<string, string> {
	return {
		"Content-Type": contentType,
		"X-Content-Type-Options": "nosniff",
		"Cache-Control": "public, max-age=3600",
		"Access-Control-Allow-Origin": "*",
		"Content-Security-Policy": AUTHOR_ASSET_CSP,
	};
}

// Sin `frame-ancestors` a propósito (ADR-0026, adenda 2026-10-14). Este HTML
// es origen opaco y un iframe hijo del propio paquete (el reproductor de audio
// de eXeLearning, una diapositiva…) tiene ese origen como ancestro. Chromium y
// WebKit no lo casan con ninguna fuente, ni con `'self'` ni con `*`, y
// bloquean el hijo. Sin la directiva carga, y «Ponlo en tu web» también.
// En WebKit, 'self' no basta para cargar las plantillas desde un marco opaco.
// Solo añadimos el directorio de paquetes de la URL pública configurada.
const elpxSource = new URL("/api/v1/elpx/", getFrontendUrl()).href;
export const ELPX_HTML_CSP = `default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; media-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self' ${elpxSource}; frame-src 'self'; form-action 'none'; object-src 'none'; base-uri 'none'; sandbox ${SANDBOX}`;

const AUTHOR_HTML_HEADERS = {
	"Content-Type": "text/html",
	"X-Content-Type-Options": "nosniff",
	"Referrer-Policy": "no-referrer",
	"Cache-Control": "no-cache, must-revalidate",
	// El contenido del .elpx es embebible cross-origin y se ejecuta en
	// origen opaco, por lo que sus propios recursos se piden en modo CORS.
	"Access-Control-Allow-Origin": "*",
	// La directiva `sandbox` fuerza un origen opaco para el contenido de
	// autor del .elpx: el JS sigue ejecutándose (interactividad) pero NO
	// con el origen autenticado de la plataforma, aunque se abra en una
	// pestaña nueva. Sin `allow-same-origin` a propósito (ADR-0026).
	"Content-Security-Policy": ELPX_HTML_CSP,
};

export const elpxContentRoutes = new Hono();

export function remainingPathAfter(pathname: string, segment: string): string {
	const parts = pathname.split("/").filter(Boolean);
	const idx = parts.indexOf(segment);
	if (idx === -1) return "index.html";
	return parts.slice(idx + 1).join("/") || "index.html";
}

function elpxJsonError(error: string, status: number): Response {
	return Response.json(
		{ error },
		{
			status,
			headers: { "Access-Control-Allow-Origin": "*" },
		},
	);
}

export async function serveElpxExtractedContent(options: {
	hash: string;
	rawFile: string;
	rewriteBaseUrl: string;
	standalone?: boolean;
}): Promise<Response> {
	const file = sanitizePath(options.rawFile);
	if (!file) return elpxJsonError("Ruta no válida", 404);

	const config = getUploadConfig();
	const basePath = path.join(config.storageDir, "elpx", options.hash);
	const fullPath = path.join(basePath, file);

	const bunFile = Bun.file(fullPath);
	if (!(await bunFile.exists())) {
		return elpxJsonError("Archivo no encontrado", 404);
	}

	try {
		const real = await realpath(fullPath);
		const realBase = await realpath(basePath);
		// Comparación con frontera de separador: evita que un prefijo común
		// (…/elpx/ab vs …/elpx/abc) se confunda con contención real.
		if (real !== realBase && !real.startsWith(realBase + path.sep)) {
			return elpxJsonError("Acceso denegado", 403);
		}
	} catch {
		// realpath may fail for edge cases; file existence already confirmed
	}

	const ext = path.extname(file).slice(1).toLowerCase();
	const mimeType = MIME_TYPES[ext] || "application/octet-stream";

	const isHtml = ext === "html" || ext === "htm";

	if (isHtml && options.standalone) return standaloneViewer();

	if ((isHtml || ext === "css") && bunFile.size > MAX_REWRITTEN_BYTES) {
		return new Response(bunFile, {
			headers: isHtml ? AUTHOR_HTML_HEADERS : authorAssetHeaders("text/css"),
		});
	}

	if (isHtml) {
		// content.xml solo se lee si algún iDevice JSON viene sin sus datos.
		const html = restoreIdeviceJsonData(
			await Bun.file(fullPath).text(),
			() => {
				try {
					const contentPath = path.join(basePath, "content.xml");
					// Paquetes anteriores al límite: la página se sirve sin esos datos.
					if (statSync(contentPath).size > MAX_CONTENT_XML_BYTES) return null;
					return readFileSync(contentPath, "utf8");
				} catch {
					return null;
				}
			},
			file,
		);
		const rewritten = addCrossOriginToLocalScripts(
			injectPlayer(rewriteRelativeUrls(html, options.rewriteBaseUrl, file)),
		);
		return new Response(rewritten, { headers: AUTHOR_HTML_HEADERS });
	}

	if (ext === "css") {
		const css = await Bun.file(fullPath).text();
		const rewritten = rewriteCssUrls(css, options.rewriteBaseUrl, file);
		return new Response(rewritten, {
			headers: authorAssetHeaders("text/css"),
		});
	}

	return new Response(Bun.file(fullPath), {
		headers: authorAssetHeaders(mimeType),
	});
}

async function handleContent(c: Context) {
	const hash = c.req.param("hash");
	if (!hash || !HASH_PATTERN.test(hash)) {
		return c.json({ error: "Identificador no válido" }, 404);
	}

	// RF-008 / issue #323: un hash extraído de una versión histórica no
	// se sirve por la API pública ordinaria.
	if (await repo.isElpxHashHistorical(getDb().db, hash)) {
		return c.json({ error: "Archivo no encontrado" }, 404);
	}

	// Issue #466: por la URL estable solo se sirve lo publicado. Un enlace
	// guardado antes de despublicar o de volver a borrador deja de abrirse.
	// Quien puede ver el recurso recibe un enlace firmado (ver abajo).
	const owner = await repo.getElpxResourceStatusByHash(getDb().db, hash);
	if (owner?.editorialStatus !== "published") {
		return elpxJsonError("Archivo no encontrado", 404);
	}

	const url = new URL(c.req.url);
	const rawFile = remainingPathAfter(url.pathname, hash);
	// Las inserciones antiguas apuntan a la raíz sin ?visor. El marco del visor
	// y los enlaces del curso usan no-referrer y no deben anidar otro visor.
	const legacyEmbed =
		rawFile === "index.html" &&
		c.req.header("Sec-Fetch-Dest") === "iframe" &&
		c.req.header("Sec-Fetch-Site") !== "same-origin" &&
		Boolean(c.req.header("Referer"));

	const response = await serveElpxExtractedContent({
		hash,
		rawFile,
		rewriteBaseUrl: `/api/v1/elpx/${hash}/`,
		standalone: legacyEmbed || c.req.query("visor") !== undefined,
	});
	if (rawFile === "index.html") {
		response.headers.append("Vary", "Sec-Fetch-Dest, Sec-Fetch-Site, Referer");
	}
	return response;
}

// Vista previa de un recurso no publicado (issue #466, ADR-0026 adenda
// 2026-10-27) o de una versión histórica (issue #482). El iframe de origen
// opaco no manda la cookie de sesión en los subrecursos ni en las subpáginas,
// así que el permiso viaja en la URL: un token HMAC de hash + caducidad que
// emiten las rutas que ya comprueban el acceso. Las URL relativas del paquete
// se reescriben con el mismo prefijo. Un hash histórico se sirve aquí porque
// el token lo prueba (#482); por la URL estable sigue sin servirse (#323).
async function handleSignedPreview(c: Context) {
	const hash = c.req.param("hash");
	const token = c.req.param("token");
	if (!hash || !token || !HASH_PATTERN.test(hash)) {
		return elpxJsonError("Archivo no encontrado", 404);
	}
	if (!verifyElpxPreviewToken(hash, token)) {
		return elpxJsonError("Archivo no encontrado", 404);
	}
	if (!(await repo.getElpxResourceStatusByHash(getDb().db, hash))) {
		return elpxJsonError("Archivo no encontrado", 404);
	}

	const base = `${ELPX_PREVIEW_PREFIX}/${hash}/${token}/`;
	const rawFile = remainingPathAfter(new URL(c.req.url).pathname, token);
	const response = await serveElpxExtractedContent({
		hash,
		rawFile,
		rewriteBaseUrl: base,
		standalone: c.req.query("visor") !== undefined,
	});
	// Revisión de #481: la miniatura de un recurso no publicado no se guarda en
	// ninguna caché, igual que la generada. El resto del paquete conserva la
	// caché de #483 para que la vista previa no descargue todo en cada página.
	if (response.ok && isRootScreenshot(rawFile)) {
		response.headers.set("Cache-Control", "private, no-store");
	}
	return response;
}

function isRootScreenshot(rawFile: string): boolean {
	try {
		return decodeURIComponent(rawFile) === "screenshot.png";
	} catch {
		return false;
	}
}

// Solo estos puntos de entrada fijos, nunca una ruta del paquete de autor.
for (const [url, file] of [
	["/embed-shim.js", "exe_external_media/exe-external-media-child.min.js"],
	["/media-host.js", "exe_external_media/exe-external-media-host.min.js"],
	["/visor.js", "visor.js"],
] as const) {
	elpxContentRoutes.get(
		url,
		() =>
			new Response(
				Bun.file(path.join(import.meta.dir, "../../static/elpx", file)),
				{
					headers: {
						"Content-Type": "application/javascript; charset=utf-8",
						"X-Content-Type-Options": "nosniff",
						"Cache-Control": "public, max-age=3600",
						"Access-Control-Allow-Origin": "*",
					},
				},
			),
	);
}

elpxContentRoutes.get("/preview/:hash/:token", handleSignedPreview);
elpxContentRoutes.get("/preview/:hash/:token/*", handleSignedPreview);
elpxContentRoutes.get("/:hash", handleContent);
elpxContentRoutes.get("/:hash/*", handleContent);
