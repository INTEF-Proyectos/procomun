import { getFrontendUrl } from "../auth/urls.ts";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Hono } from "hono";
import { createElpxPreviewToken } from "../elpx/preview-token.ts";
import { MAX_CONTENT_XML_BYTES } from "../services/elpx-safe-extract.ts";
import { seedPublishedElpxHash } from "../test-fixtures/published-elpx.ts";
import {
	AUTHOR_ASSET_CSP,
	elpxContentRoutes,
	remainingPathAfter,
} from "./elpx-content.ts";

// Hash de 40 hex (estilo SHA-1) que satisface /^[a-f0-9-]{8,64}$/i.
const HASH = "0123456789abcdef0123456789abcdef01234567";
const SVG_BODY =
	'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';

const originalStorageDir = process.env.UPLOAD_STORAGE_DIR;
let tmpRoot = "";

const app = new Hono();
app.route("/api/v1/elpx", elpxContentRoutes);

function expectStrictAssetSandbox(csp: string | null) {
	expect(csp).not.toBeNull();
	// Valor canónico: sandbox sin tokens + default-src none.
	expect(csp).toBe(AUTHOR_ASSET_CSP);
	expect(csp).toContain("sandbox");
	// Sin allow-scripts/allow-same-origin: documento de origen opaco.
	expect(csp).not.toContain("allow-scripts");
	expect(csp).not.toContain("allow-same-origin");
}

beforeAll(async () => {
	// `getUploadConfig` lee UPLOAD_STORAGE_DIR en cada llamada, así que basta con
	// fijarlo antes de las peticiones.
	tmpRoot = await mkdtemp(path.join(tmpdir(), "elpx-content-test-"));
	process.env.UPLOAD_STORAGE_DIR = tmpRoot;

	const elpxDir = path.join(tmpRoot, "elpx", HASH);
	await mkdir(elpxDir, { recursive: true });
	// Issue #466: la ruta pública solo sirve hashes de recursos publicados.
	await seedPublishedElpxHash(HASH, elpxDir);
	await writeFile(path.join(elpxDir, "evil.svg"), SVG_BODY, "utf8");
	await writeFile(path.join(elpxDir, "styles.css"), "body{color:red}", "utf8");
	await writeFile(path.join(elpxDir, "data.bin"), "binario", "utf8");
	// XML también puede interpretarse como documento activo en algunos contextos.
	await writeFile(
		path.join(elpxDir, "payload.xml"),
		'<?xml version="1.0"?><x><script>alert(1)</script></x>',
		"utf8",
	);
});

afterAll(async () => {
	if (originalStorageDir === undefined) {
		delete process.env.UPLOAD_STORAGE_DIR;
	} else {
		process.env.UPLOAD_STORAGE_DIR = originalStorageDir;
	}
	if (tmpRoot) {
		await rm(tmpRoot, { recursive: true, force: true });
	}
});

describe("elpx-content CSP (XSS almacenado vía SVG)", () => {
	test("un .svg subido se sirve con CSP sandbox (origen opaco, sin scripts)", async () => {
		const res = await app.request(`/api/v1/elpx/${HASH}/evil.svg`);

		expect(res.status).toBe(200);
		expect(res.headers.get("content-type")).toBe("image/svg+xml");
		expectStrictAssetSandbox(res.headers.get("content-security-policy"));
	});

	test("un .css subido se sirve con CSP sandbox", async () => {
		const res = await app.request(`/api/v1/elpx/${HASH}/styles.css`);

		expect(res.status).toBe(200);
		expect(res.headers.get("content-type")).toBe("text/css");
		expectStrictAssetSandbox(res.headers.get("content-security-policy"));
	});

	test("un activo genérico se sirve con CSP sandbox", async () => {
		const res = await app.request(`/api/v1/elpx/${HASH}/data.bin`);

		expect(res.status).toBe(200);
		expectStrictAssetSandbox(res.headers.get("content-security-policy"));
		// No debe romperse el resto de cabeceras de servido de activos.
		expect(res.headers.get("x-content-type-options")).toBe("nosniff");
		expect(res.headers.get("access-control-allow-origin")).toBe("*");
	});

	test("un .xml subido también recibe CSP sandbox (no solo SVG/CSS)", async () => {
		const res = await app.request(`/api/v1/elpx/${HASH}/payload.xml`);

		expect(res.status).toBe(200);
		expect(res.headers.get("content-type")).toBe("application/xml");
		expectStrictAssetSandbox(res.headers.get("content-security-policy"));
	});
});

test("el vídeo admite rangos HTTP en la ruta pública y en la vista previa firmada", async () => {
	const video = Uint8Array.from({ length: 1024 * 1024 }, (_, i) => i % 251);
	await writeFile(path.join(tmpRoot, "elpx", HASH, "video.mp4"), video);
	// Bun aplica Range al enviar el archivo por HTTP. app.request no pasa por esa capa.
	const server = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		fetch: app.fetch,
	});
	try {
		const preview = `preview/${HASH}/${createElpxPreviewToken(HASH)}`;
		for (const route of [HASH, preview]) {
			const url = new URL(`/api/v1/elpx/${route}/video.mp4`, server.url);
			for (const [range, start, end] of [
				["", 0, video.length],
				["bytes=500000-500099", 500000, 500100],
				["bytes=1000000-", 1000000, video.length],
				["bytes=-512", video.length - 512, video.length],
			] as const) {
				const res = await fetch(url, { headers: range ? { range } : {} });
				expect(res.status).toBe(range ? 206 : 200);
				expect(res.headers.get("content-type")).toContain("video/mp4");
				expectStrictAssetSandbox(res.headers.get("content-security-policy"));
				expect(res.headers.get("content-range")).toBe(
					range ? `bytes ${start}-${end - 1}/${video.length}` : null,
				);
				const bytes = new Uint8Array(await res.arrayBuffer());
				expect(Buffer.compare(bytes, video.subarray(start, end))).toBe(0);
			}
		}
	} finally {
		server.stop(true);
	}
});

describe("reproductor compartido de eXeLearning", () => {
	test("verifica los bytes publicados en el PR 55 del editor", async () => {
		const dir = path.join(
			import.meta.dir,
			"../../static/elpx/exe_external_media",
		);
		const check = Bun.spawn([
			process.execPath,
			path.join(dir, "verify.mjs"),
			dir,
			"--build-hash",
			"797e815cd079971364f6abc810fac7025c7245cd9bf35432b5a7e53b072dc231",
		]);
		expect(await check.exited).toBe(0);
		for (const [url, part] of [
			["embed-shim.js", "child"],
			["media-host.js", "host"],
		]) {
			const res = await app.request(`/api/v1/elpx/${url}`);
			expect(res.status).toBe(200);
			expect(await res.text()).toBe(
				await Bun.file(
					path.join(dir, `exe-external-media-${part}.min.js`),
				).text(),
			);
		}
	});

	test("prepara el almacenamiento de las actividades antes del primer script, sin tocar el original", async () => {
		const file = path.join(tmpRoot, "elpx", HASH, "temprano.html");
		const html =
			'<!doctype html><HTML lang="es"><HEAD><script>window.localStorage.getItem("test")</script></HEAD></HTML>';
		await writeFile(file, html);
		const res = await app.request(`/api/v1/elpx/${HASH}/temprano.html`);
		const body = await res.text();
		expect(body).toStartWith(
			'<!doctype html><HTML lang="es"><HEAD><script src="/api/v1/elpx/embed-shim.js"',
		);
		expect(await Bun.file(file).text()).toBe(html);
		expect(res.headers.get("content-security-policy")).toContain(
			`connect-src 'self' ${new URL("/api/v1/elpx/", getFrontendUrl()).href};`,
		);
	});
});

describe("remainingPathAfter", () => {
	test("resuelve index.html cuando el segmento es el último", () => {
		expect(remainingPathAfter(`/api/v1/elpx/${HASH}/`, HASH)).toBe(
			"index.html",
		);
		expect(
			remainingPathAfter(
				"/api/admin/resources/r1/versions/v1/preview/",
				"preview",
			),
		).toBe("index.html");
	});

	test("conserva la ruta relativa posterior al segmento", () => {
		expect(remainingPathAfter(`/api/v1/elpx/${HASH}/css/style.css`, HASH)).toBe(
			"css/style.css",
		);
		expect(
			remainingPathAfter(
				"/api/admin/resources/r1/versions/v1/preview/css/style.css",
				"preview",
			),
		).toBe("css/style.css");
	});
});

describe("HTML de Descartes y eXe (issue #406)", () => {
	test("solo antepone la ruta del paquete a los enlaces a archivos", async () => {
		const links =
			'<a href="?q=curso">Buscar</a><a href="mailto:a@example.org">Correo</a><a href="tel:123">Llamar</a>';
		await writeFile(
			path.join(tmpRoot, "elpx", HASH, "enlaces.html"),
			links + '<a href="otra.html?q=curso">Otra</a>',
		);
		const base = `/api/v1/elpx/${HASH}/`;
		const html = await (await app.request(base + "enlaces.html")).text();
		expect(html).toContain(links);
		expect(html).toContain(`href="${base}otra.html?q=curso"`);
	});

	test("deshace un nivel de entidades doblemente escapadas y reescribe background", async () => {
		const dir = path.join(process.env.UPLOAD_STORAGE_DIR ?? "", "elpx", HASH);
		await writeFile(
			path.join(dir, "indice.htm"),
			[
				"<html><head><title>&amp;Iacute;ndice</title></head><body",
				' background="img/fondo.png">',
				"<p>precio &amp; oferta</p>",
				"<p>&amp;lt;script&amp;gt;</p>",
				"</body></html>",
			].join(""),
			"utf8",
		);

		const res = await app.request(`/api/v1/elpx/${HASH}/indice.htm`);
		const body = await res.text();

		expect(res.status).toBe(200);
		expect(body).toContain("&Iacute;ndice");
		expect(body).not.toContain("&amp;Iacute;");
		expect(body).toContain("precio &amp; oferta");
		expect(body).toContain("&lt;script&gt;");
		expect(body).not.toContain("<script>alert");
		expect(body).toContain(`/api/v1/elpx/${HASH}/img/fondo.png`);
		expect(res.headers.get("content-security-policy")).not.toContain(
			"allow-same-origin",
		);
	});

	test("el marco del visor no permite abrir ventanas", async () => {
		await writeFile(path.join(tmpRoot, "elpx", HASH, "curso.html"), "curso");
		const res = await app.request("/api/v1/elpx/" + HASH + "/curso.html?visor");
		expect(await res.text()).toContain(
			'sandbox="allow-scripts allow-forms allow-downloads"',
		);
	});

	test("sigue leyendo rutas antiguas con interrogación escapada", async () => {
		await writeFile(path.join(tmpRoot, "elpx", HASH, "what?.txt"), "anterior");
		const res = await app.request("/api/v1/elpx/" + HASH + "/what%3F.txt");
		expect(await res.text()).toBe("anterior");
	});

	test("un archivo que no está en el paquete responde 404 con CORS", async () => {
		const res = await app.request(
			`/api/v1/elpx/${HASH}/no-esta-en-el-paquete.js`,
		);
		expect(res.status).toBe(404);
		expect(res.headers.get("access-control-allow-origin")).toBe("*");
	});

	test.each([
		["etiquetas", "html", "<".repeat(100_000)],
		["script", "html", '<script src="/api/v1/elpx/a"'.repeat(1_000)],
		["iDevices", "html", '<div class="idevice_node '.repeat(1_500)],
		["url()", "html", `${"url(".repeat(8_000)} `.repeat(60)],
		["url()", "css", "url(".repeat(30_000)],
		["atributos", "html", `<script${' src="/api/v1/elpx/a"'.repeat(20_000)}`],
		["atributos", "html", `<div${' class="idevice_node"'.repeat(20_000)}`],
	])(
		"sirve en poco tiempo un archivo con «%s» sin cerrar (%s)",
		async (_what, ext, content) => {
			const dir = path.join(process.env.UPLOAD_STORAGE_DIR ?? "", "elpx", HASH);
			await writeFile(path.join(dir, `sin-cerrar.${ext}`), content, "utf8");

			const start = performance.now();
			const res = await app.request(`/api/v1/elpx/${HASH}/sin-cerrar.${ext}`);

			expect(await res.text()).toEndWith(content);
			expect(performance.now() - start).toBeLessThan(1000);
		},
	);

	test.each(["html", "css"])(
		"las direcciones de un .%s no suman más de 2 MiB y el resto sigue relativo",
		async (ext) => {
			const dir = path.join(tmpRoot, "elpx", HASH, "a".repeat(200));
			await mkdir(dir, { recursive: true });
			const links = ext === "html" ? '<a href="b">'.repeat(4_000) : "";
			await writeFile(
				path.join(dir, `muchas.${ext}`),
				links + "url(b)".repeat(50_000),
			);

			const res = await app.request(
				`/api/v1/elpx/${HASH}/${"a".repeat(200)}/muchas.${ext}`,
			);
			const body = await res.text();

			const absolute = body.split(`/${"a".repeat(200)}/b`).length - 1;
			const length = `/api/v1/elpx/${HASH}/${"a".repeat(200)}/b`.length;
			expect(absolute).toBe(Math.ceil((2 * 1024 * 1024) / length));
			expect(body).toEndWith("url(b)");
		},
	);

	test.each(["html", "css"])(
		"un .%s de más de 4 MiB se sirve como está, con sus cabeceras",
		async (ext) => {
			const file = path.join(tmpRoot, "elpx", HASH, `grande.${ext}`);
			const url = `/api/v1/elpx/${HASH}/grande.${ext}`;
			const content = "url(b)".padEnd(4 * 1024 * 1024);

			await writeFile(file, content, "utf8");
			const rewritten = await app.request(url);
			expect(await rewritten.text()).toContain(`/api/v1/elpx/${HASH}/b`);

			await writeFile(file, `${content} `, "utf8");
			const large = await app.request(url);
			expect((await large.text()) === `${content} `).toBe(true);
			expect(large.headers.toJSON()).toEqual(rewritten.headers.toJSON());
		},
	);

	test("una página de más de 4 MiB también se abre en el visor", async () => {
		const file = path.join(tmpRoot, "elpx", HASH, "grande.html");
		await writeFile(file, " ".repeat(4 * 1024 * 1024 + 1));
		const res = await app.request(`/api/v1/elpx/${HASH}/grande.html?visor`);
		expect(await res.text()).toContain("<iframe data-elpx");
	});

	test("otro archivo de más de 4 MiB conserva su tipo", async () => {
		const file = path.join(tmpRoot, "elpx", HASH, "grande.js");
		await writeFile(file, " ".repeat(4 * 1024 * 1024 + 1));
		const res = await app.request(`/api/v1/elpx/${HASH}/grande.js`);
		expect(res.headers.get("content-type")).toBe("application/javascript");
	});
});

// Un iDevice JSON de eXe (formulario de rellenar huecos, #431) guarda su
// contenido en data-idevice-json-data, escapado como atributo. El texto del
// autor lleva entidades propias, como el &quot; que TinyMCE pone en los style.
function ideviceJsonAttr(data: unknown): string {
	return JSON.stringify(data)
		.replace(/&/g, "&amp;")
		.replace(/"/g, "&quot;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;");
}

function readIdeviceJson(html: string): unknown {
	const match = html.match(/data-idevice-json-data="([^"]*)"/);
	if (!match?.[1]) throw new Error("sin data-idevice-json-data");
	const value = match[1]
		.replace(/&quot;/g, '"')
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&amp;/g, "&");
	return JSON.parse(value);
}

describe("iDevice JSON de eXe (issue #431)", () => {
	const fill = (baseText: string) => ({
		eXeFormInstructions: "<p>Completa las palabras que faltan.</p>",
		questionsData: [{ activityType: "fill", baseText }],
	});

	async function serve(file: string, data: unknown): Promise<string> {
		const dir = path.join(process.env.UPLOAD_STORAGE_DIR ?? "", "elpx", HASH);
		await writeFile(
			path.join(dir, file),
			`<html><head><title>Autoevaluación</title></head><body><div id="idevice-1" class="idevice_node form" data-idevice-type="form" data-idevice-component-type="json" data-idevice-json-data="${ideviceJsonAttr(data)}"><p>Completa las palabras que faltan.</p></div></body></html>`,
			"utf8",
		);
		const res = await app.request(`/api/v1/elpx/${HASH}/${file}`);
		expect(res.status).toBe(200);
		return res.text();
	}

	test("conserva el &quot; de un style dentro de los datos del iDevice", async () => {
		const data = fill(
			'<p><span style="font-family: &quot;Open Sans&quot;">La <u>boca</u></span>&nbsp;: digestión.</p>',
		);
		const body = await serve("huecos-comillas.html", data);
		expect(readIdeviceJson(body)).toEqual(data);
	});

	test("no reescribe un url() dentro de los datos del iDevice", async () => {
		const data = fill(
			'<p><span style="background-image: url(&quot;../content/resources/fondo.png&quot;)">La <u>boca</u></span></p>',
		);
		const body = await serve("huecos-url.html", data);
		expect(readIdeviceJson(body)).toEqual(data);
	});

	test("reescribe un url() con &quot; de un style sin romper el atributo", async () => {
		const dir = path.join(process.env.UPLOAD_STORAGE_DIR ?? "", "elpx", HASH);
		await writeFile(
			path.join(dir, "fondo.html"),
			'<html><body><div id="caja" style="background-image: url(&quot;img/fondo.png&quot;)">Hola</div></body></html>',
			"utf8",
		);
		const res = await app.request(`/api/v1/elpx/${HASH}/fondo.html`);
		const body = await res.text();
		expect(body).toContain(
			`style="background-image: url(&quot;/api/v1/elpx/${HASH}/img/fondo.png&quot;)"`,
		);
	});
});

// Los .elpx del Procomún antiguo traen un HTML exportado sin los datos de sus
// iDevices JSON: el div del formulario no lleva data-idevice-json-data ni
// data-idevice-component-type, y eXe no lo monta. Los datos siguen en
// content.xml (jsonProperties), así que se recuperan de ahí al servir (#431).
describe("iDevice JSON de un .elpx legacy sin datos en el HTML (issue #431)", () => {
	const LEGACY_HASH = "fedcba9876543210fedcba9876543210fedcba98";
	beforeAll(async () => {
		await seedPublishedElpxHash(
			LEGACY_HASH,
			path.join(tmpRoot, "elpx", LEGACY_HASH),
		);
	});
	const formData = {
		eXeFormInstructions: '<p>Lee el párrafo y completa "las palabras".</p>',
		questionsData: [
			{ activityType: "fill", baseText: "<p>La <u>boca</u> &amp; más</p>" },
		],
	};
	const contentXml = `<?xml version="1.0" encoding="UTF-8"?>
<ode><odeNavStructures><odeNavStructure><odePagStructures><odePagStructure><odeComponents>
<odeComponent><odeIdeviceId>idevice-form</odeIdeviceId><odeIdeviceTypeName>form</odeIdeviceTypeName>
<htmlView><![CDATA[<p>Lee el párrafo.</p>]]></htmlView>
<jsonProperties><![CDATA[${JSON.stringify(formData)}]]></jsonProperties>
<odeComponentsOrder>1</odeComponentsOrder><odeComponentsProperties/></odeComponent>
<odeComponent><odeIdeviceId>idevice-video</odeIdeviceId><odeIdeviceTypeName>interactive-video</odeIdeviceTypeName>
<htmlView><![CDATA[<p>Vídeo</p>]]></htmlView>
<jsonProperties><![CDATA[{"slides":[]}]]></jsonProperties></odeComponent>
</odeComponents></odePagStructure></odePagStructures></odeNavStructure></odeNavStructures></ode>`;

	// Desde #466 la ruta pública solo sirve hashes de recursos publicados.
	beforeAll(async () => {
		await seedPublishedElpxHash(
			LEGACY_HASH,
			path.join(tmpRoot, "elpx", LEGACY_HASH),
		);
	});

	async function serveLegacy(body: string, xml = contentXml): Promise<string> {
		const dir = path.join(
			process.env.UPLOAD_STORAGE_DIR ?? "",
			"elpx",
			LEGACY_HASH,
		);
		await mkdir(path.join(dir, "html"), { recursive: true });
		await writeFile(path.join(dir, "content.xml"), xml, "utf8");
		await writeFile(
			path.join(dir, "html", "autoevaluacion.html"),
			`<html><head><title>Autoevaluación</title></head><body>${body}</body></html>`,
			"utf8",
		);
		const res = await app.request(
			`/api/v1/elpx/${LEGACY_HASH}/html/autoevaluacion.html`,
		);
		expect(res.status).toBe(200);
		return res.text();
	}

	test("recupera los datos del formulario desde content.xml", async () => {
		const body = await serveLegacy(
			'<div id="idevice-form" class="idevice_node form" data-idevice-path="../idevices/form/" data-idevice-type="form"><p>Lee el párrafo.</p></div>',
		);
		expect(body).toContain('data-idevice-component-type="json"');
		expect(body).toContain('data-idevice-template="form.html"');
		expect(readIdeviceJson(body)).toEqual(formData);
	});

	test("no toca un iDevice que ya trae sus datos", async () => {
		const own = { questionsData: [] };
		const body = await serveLegacy(
			`<div id="idevice-form" class="idevice_node form" data-idevice-type="form" data-idevice-component-type="json" data-idevice-json-data="${ideviceJsonAttr(own)}"></div>`,
		);
		expect(readIdeviceJson(body)).toEqual(own);
		expect(body.match(/data-idevice-component-type/g)).toHaveLength(1);
	});

	test("no convierte en JSON un iDevice que eXe exporta como HTML", async () => {
		const body = await serveLegacy(
			'<div id="idevice-video" class="idevice_node interactive-video" data-idevice-type="interactive-video"><p>Vídeo</p></div>',
		);
		expect(body).not.toContain("data-idevice-json-data");
	});

	const formDiv = (id: string) =>
		`<div id="${id}" class="idevice_node form" data-idevice-type="form"></div>`;

	// Los mismos datos, con texto que podría confundirse con marcado, escritos de
	// las formas que admite XML.
	const tricky = {
		texto: `</jsonProperties></odeComponent> "ñ" & 'x' &amp; ]]> 😀`,
	};
	const json = JSON.stringify(tricky);
	const escaped = ideviceJsonAttr(tricky);
	const references = (prefix: string, radix: number) =>
		Array.from(
			json,
			(char) => `&#${prefix}${char.codePointAt(0)?.toString(radix)};`,
		).join("");
	test.each([
		[
			"en CDATA",
			`<jsonProperties><![CDATA[${json.replace("]]>", "]]]]><![CDATA[>")}]]></jsonProperties>`,
		],
		[
			"con entidades",
			`<jsonProperties>${escaped.replaceAll("'", "&apos;")}</jsonProperties>`,
		],
		[
			"con referencias decimales",
			`<jsonProperties>${references("", 10)}</jsonProperties>`,
		],
		[
			"con referencias hexadecimales",
			`<jsonProperties>${references("x", 16)}</jsonProperties>`,
		],
		[
			"con atributos y un comentario",
			`<jsonProperties\n lang="es" >${escaped}<!-- x --></jsonProperties >`,
		],
	])("lee los datos escritos %s", async (_form, jsonProperties) => {
		const body = await serveLegacy(
			formDiv("idevice-form"),
			`<ode><odeComponent>${jsonProperties}<odeIdeviceId>idevice-form</odeIdeviceId></odeComponent></ode>`,
		);
		expect(readIdeviceJson(body)).toEqual(tricky);
	});

	test("no da a un iDevice sin datos los de otro ni los de un comentario", async () => {
		const body = await serveLegacy(
			formDiv("idevice-vacio"),
			contentXml.replace(
				"</odeComponents>",
				'<odeComponent><odeIdeviceId>idevice-vacio</odeIdeviceId><jsonProperties/><!-- <jsonProperties>{"a":1}</jsonProperties> --></odeComponent></odeComponents>',
			),
		);
		expect(body).not.toContain("data-idevice-json-data");
	});

	test("sirve la página aunque otro iDevice traiga miles de elementos anidados", async () => {
		const nested = "<b>".repeat(30_000) + "</b>".repeat(30_000);
		const body = await serveLegacy(
			formDiv("idevice-form"),
			contentXml.replace(
				"</odeComponents>",
				`<odeComponent><odeIdeviceId>idevice-otro</odeIdeviceId><jsonProperties>${nested}</jsonProperties></odeComponent></odeComponents>`,
			),
		);
		expect(readIdeviceJson(body)).toEqual(formData);
	});

	test.each([
		"<!--",
		"<![CDATA[",
		"<odeComponent ",
		"&#1114112;<odeComponent>",
	])("lee en poco tiempo un content.xml con muchos «%s»", async (text) => {
		const start = performance.now();
		const body = await serveLegacy(
			formDiv("idevice-form"),
			contentXml + text.repeat(50_000),
		);

		expect(readIdeviceJson(body)).toEqual(formData);
		expect(performance.now() - start).toBeLessThan(1000);
	});

	test("los datos puestos en una página no suman más que content.xml", async () => {
		const body = await serveLegacy(formDiv("idevice-form").repeat(50));
		expect(body.match(/data-idevice-json-data=/g)).toHaveLength(
			Math.floor(contentXml.length / JSON.stringify(formData).length),
		);
	});

	test("no pone en una página más de 2 MiB de datos de iDevices", async () => {
		const long = { ...formData, relleno: "x".repeat(900 * 1024) };
		const body = await serveLegacy(
			formDiv("idevice-form").repeat(4),
			contentXml.replace(JSON.stringify(formData), JSON.stringify(long)) +
				" ".repeat(4 * 1024 * 1024),
		);
		expect(body.match(/data-idevice-json-data=/g)).toHaveLength(2);
	});

	test("sirve la página sin leer un content.xml mayor que el máximo", async () => {
		await serveLegacy(formDiv("idevice-form"));
		// Crece sin ocupar disco: lo añadido son huecos.
		await truncate(
			path.join(tmpRoot, "elpx", LEGACY_HASH, "content.xml"),
			MAX_CONTENT_XML_BYTES + 1,
		);
		const res = await app.request(
			`/api/v1/elpx/${LEGACY_HASH}/html/autoevaluacion.html`,
		);
		expect(res.status).toBe(200);
		expect(await res.text()).toContain(formDiv("idevice-form"));
	});
});
