import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import * as repo from "@procomun/db/repository";
import { resources } from "@procomun/db/schema";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import type { AuthEnv } from "../../auth/middleware.ts";
import { getDb } from "../../db.ts";
import { elpxAdminRoutes } from "./elpx.ts";

const FIXTURE = path.resolve(
	import.meta.dir,
	"../../test-fixtures/elpx/really-simple-test-project.elpx",
);

let storageDir: string;
let previousStorageDir: string | undefined;

beforeAll(async () => {
	previousStorageDir = process.env.UPLOAD_STORAGE_DIR;
	storageDir = await mkdtemp(path.join(tmpdir(), "procomun-elpx-versions-"));
	process.env.UPLOAD_STORAGE_DIR = storageDir;
});

afterAll(async () => {
	if (previousStorageDir === undefined) delete process.env.UPLOAD_STORAGE_DIR;
	else process.env.UPLOAD_STORAGE_DIR = previousStorageDir;
	await rm(storageDir, { recursive: true, force: true });
});

function createApp() {
	const app = new Hono<AuthEnv>();
	app.use("*", async (c, next) => {
		c.set("user", {
			id: "1",
			role: "author",
			name: "Autora",
		} as AuthEnv["Variables"]["user"]);
		c.set("session", { id: "s" } as AuthEnv["Variables"]["session"]);
		await next();
	});
	app.route("/api/admin/elpx", elpxAdminRoutes);
	return app;
}

async function seedResource() {
	return repo.createResource(getDb().db, {
		title: "Recurso versionado",
		description: "Historial automático",
		language: "es",
		license: "cc-by",
		resourceType: "documento",
		createdBy: "1",
	});
}

async function uploadFixture(
	app: ReturnType<typeof createApp>,
	resourceId: string,
	filename = "nueva-entrega.elpx",
	route = "upload",
) {
	const form = new FormData();
	form.append(
		"file",
		new File([readFileSync(FIXTURE)], filename, {
			type: "application/zip",
		}),
	);
	return app.request(`/api/admin/elpx/${route}/${resourceId}`, {
		method: "POST",
		body: form,
	});
}

async function seedWorkingProject(resourceId: string) {
	const extractPath = await mkdtemp(path.join(tmpdir(), "procomun-working-"));
	await writeFile(path.join(extractPath, "index.html"), "working copy");
	const project = await repo.createElpxProject(getDb().db, {
		resourceId,
		hash: crypto.randomUUID(),
		extractPath,
		originalFilename: "working.elpx",
	});
	return { ...project, extractPath };
}

describe("automatic ELPX versioning", () => {
	test("uploading an ELPX creates v1 and makes it current", async () => {
		const app = createApp();
		const { id } = await seedResource();

		const res = await uploadFixture(app, id);
		expect(res.status).toBe(200);

		const history = await repo.listResourceVersions(getDb().db, id);
		expect(history).toHaveLength(1);
		expect(history[0]?.versionNumber).toBe(1);
		expect(history[0]?.isCurrent).toBe(true);
	});

	test("a new upload creates the next version and preserves the previous ELPX", async () => {
		const app = createApp();
		const { id } = await seedResource();
		const previous = await seedWorkingProject(id);
		const first = await repo.publishResourceVersion(getDb().db, {
			resourceId: id,
			elpxProjectId: previous.id,
			createdBy: "1",
		});

		const res = await uploadFixture(app, id);
		expect(res.status).toBe(200);

		const history = await repo.listResourceVersions(getDb().db, id);
		expect(history).toHaveLength(2);
		expect(history[0]?.versionNumber).toBe(2);
		expect(history[0]?.isCurrent).toBe(true);
		expect(history[1]?.id).toBe(first.id);
		expect(history[1]?.elpxProjectId).toBe(previous.id);
		expect(existsSync(previous.extractPath)).toBe(true);
	});

	for (const action of ["upload", "save"]) {
		test(
			action + " conserva la copia anterior si falla la extracción",
			async () => {
				const app = createApp();
				const { id } = await seedResource();
				const previous = await seedWorkingProject(id);
				const form = new FormData();
				form.append("file", new File(["incompleto"], "prueba.elpx"));
				const res = await app.request("/api/admin/elpx/" + action + "/" + id, {
					method: "POST",
					body: form,
				});
				expect(res.status).toBe(400);
				const db = getDb().db;
				expect((await repo.getElpxProjectByResourceId(db, id))?.id).toBe(
					previous.id,
				);
				expect(existsSync(previous.extractPath)).toBe(true);
				expect(await repo.listMediaItemsForResource(db, id)).toHaveLength(0);
				expect(
					(await repo.listUploadSessionsForResource(db, id))[0]?.status,
				).toBe("cancelled");
				await rm(previous.extractPath, { recursive: true });
			},
		);
	}

	test("al guardar solo se admiten nombres con interrogación ya presentes en esa ruta", async () => {
		const app = createApp();
		const { id } = await seedResource();
		const name = "content/resources/¿Qué es?.pdf";
		const zipPath = path.join(storageDir, "interrogacion.elpx");
		const built = Bun.spawnSync([
			"python3",
			"-c",
			`import sys, zipfile
with zipfile.ZipFile(sys.argv[1], "w") as z:
    for name in sys.argv[2:]:
        z.writestr(name, "<ode/>")`,
			zipPath,
			"content.xml",
			"index.html",
			name,
		]);
		expect(built.success).toBe(true);
		const zip = readFileSync(zipPath);
		const send = (action: string) => {
			const form = new FormData();
			form.append("file", new File([zip], "prueba.elpx"));
			return app.request(`/api/admin/elpx/${action}/${id}`, {
				method: "POST",
				body: form,
			});
		};

		for (const action of ["upload", "save"]) {
			const rejected = await send(action);
			expect(rejected.status).toBe(400);
			expect((await rejected.json()).error).toContain(name);
		}

		expect((await uploadFixture(app, id)).status).toBe(200);
		const previous = await repo.getElpxProjectByResourceId(getDb().db, id);
		if (!previous) throw new Error("Falta la copia de trabajo");
		await writeFile(
			path.join(previous.extractPath, path.basename(name)),
			"otro",
		);
		expect((await send("save")).status).toBe(400);
		expect(await repo.listResourceVersions(getDb().db, id)).toHaveLength(1);
		const original = path.join(previous.extractPath, name);
		await mkdir(path.dirname(original), { recursive: true });
		await writeFile(original, "anterior");
		expect((await send("upload")).status).toBe(400);
		const saved = await send("save");
		expect(saved.status).toBe(200);
		const { hash } = await saved.json();
		expect(existsSync(path.join(storageDir, "elpx", hash, name))).toBe(true);
	});

	test("un fallo al registrar la versión no sustituye la descarga anterior", async () => {
		const app = createApp();
		const { id } = await seedResource();
		const first = await uploadFixture(app, id);
		expect(first.status).toBe(200);
		const db = getDb().db;
		const original = await repo.getElpxProjectByResourceId(db, id);
		const spy = spyOn(repo, "publishResourceVersion").mockRejectedValueOnce(
			new Error("No disponible"),
		);
		app.onError((_error, c) => c.text("Error", 500));
		try {
			const failed = await uploadFixture(app, id, "nuevo.elpx");
			expect(failed.status).toBe(500);
		} finally {
			spy.mockRestore();
		}
		expect((await repo.getElpxProjectByResourceId(db, id))?.id).toBe(
			original?.id,
		);
		expect(
			(await repo.listMediaItemsForResource(db, id)).map((m) => m.filename),
		).toEqual(["nueva-entrega.elpx"]);
		expect(await repo.listResourceVersions(db, id)).toHaveLength(1);
	});

	test.each(["upload", "save"])(
		"an unversioned working copy is retired when the ELPX sent to /%s becomes v1",
		async (route) => {
			const app = createApp();
			const { id } = await seedResource();
			const previous = await seedWorkingProject(id);

			const res = await uploadFixture(app, id, undefined, route);
			expect(res.status).toBe(200);

			const history = await repo.listResourceVersions(getDb().db, id);
			expect(history).toHaveLength(1);
			expect(history[0]?.versionNumber).toBe(1);
			expect(history[0]?.elpxProjectId).not.toBe(previous.id);
			expect(existsSync(previous.extractPath)).toBe(false);
		},
	);

	const unsafe = [
		"index.html",
		"../ex.html",
		"Entrada de ZIP no segura: ../ex.html",
	];
	const other = [
		"content.xml",
		"contenu.xml",
		"El archivo no es un .elpx válido (no contiene content.xml)",
	];
	test.each([
		["upload", ...unsafe],
		["save", ...unsafe],
		["upload", ...other],
		["save", ...other],
	] as [string, string, string, string][])(
		"a package refused by /%s leaves the previous one as it was (%s)",
		async (route, name, renamed, error) => {
			const app = createApp();
			const { id } = await seedResource();
			const previous = await seedWorkingProject(id);
			const attachment = await repo.createMediaItem(getDb().db, {
				resourceId: id,
				type: "file",
				mimeType: "application/zip",
				url: "/anterior.elpx",
				filename: "anterior.elpx",
			});

			const form = new FormData();
			const zip = readFileSync(FIXTURE, "latin1").replaceAll(name, renamed);
			form.append("file", new File([Buffer.from(zip, "latin1")], "x.elpx"));
			const res = await app.request(`/api/admin/elpx/${route}/${id}`, {
				method: "POST",
				body: form,
			});

			expect(res.status).toBe(400);
			expect(await res.json()).toEqual({ error });
			const project = await repo.getElpxProjectByResourceId(getDb().db, id);
			expect(project?.id).toBe(previous.id);
			expect(existsSync(previous.extractPath)).toBe(true);
			const media = await repo.listMediaItemsForResource(getDb().db, id);
			expect(media.map((item) => item.id)).toEqual([attachment.id]);
		},
	);
});

describe("POST /api/admin/elpx/generate/:resourceId", () => {
	test("un recurso sin idioma no recibe español en el paquete generado (#473)", async () => {
		const app = createApp();
		const { id } = await seedResource();
		await getDb()
			.db.update(resources)
			.set({ language: null })
			.where(eq(resources.id, id));

		const res = await app.request(`/api/admin/elpx/generate/${id}`, {
			method: "POST",
		});
		expect(res.status).toBe(200);

		const project = await repo.getElpxProjectByResourceId(getDb().db, id);
		const metadata = project?.elpxMetadata as { language?: string } | null;
		expect(metadata?.language).toBe("");
	});
});

describe("estilos del paquete generado (#653)", () => {
	test("GET /themes devuelve la lista de estilos del editor", async () => {
		const res = await createApp().request("/api/admin/elpx/themes");
		expect(res.status).toBe(200);
		expect(Array.isArray(await res.json())).toBe(true);
	});

	test("sin estilo en la petición, el paquete se genera con «base»", async () => {
		const app = createApp();
		const { id } = await seedResource();

		const res = await app.request(`/api/admin/elpx/generate/${id}`, {
			method: "POST",
		});
		expect(res.status).toBe(200);

		const project = await repo.getElpxProjectByResourceId(getDb().db, id);
		const metadata = project?.elpxMetadata as { theme?: string } | null;
		expect(metadata?.theme).toBe("base");
	});

	test("un estilo que no existe se rechaza con 400", async () => {
		const app = createApp();
		const { id } = await seedResource();

		const res = await app.request(`/api/admin/elpx/generate/${id}`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ theme: "../inventado" }),
		});
		expect(res.status).toBe(400);
		expect(await repo.getElpxProjectByResourceId(getDb().db, id)).toBeFalsy();
	});

	test("al regenerar, el paquete nuevo sustituye al anterior en los adjuntos", async () => {
		const app = createApp();
		const { id } = await seedResource();
		const generate = () =>
			app.request(`/api/admin/elpx/generate/${id}`, { method: "POST" });
		const first = (await (await generate()).json()) as { mediaItemId: string };
		const second = (await (await generate()).json()) as {
			mediaItemId: string;
		};

		const media = await repo.listMediaItemsForResource(getDb().db, id);
		expect(media.map((m) => m.id)).toEqual([second.mediaItemId]);
		expect(second.mediaItemId).not.toBe(first.mediaItemId);
	});

	test("si la cuota no alcanza al regenerar, el paquete anterior sigue en los adjuntos", async () => {
		const app = createApp();
		const { id } = await seedResource();
		const first = await app.request(`/api/admin/elpx/generate/${id}`, {
			method: "POST",
		});
		expect(first.status).toBe(200);

		const previousQuota = process.env.UPLOAD_MAX_TOTAL_BYTES_PER_USER;
		process.env.UPLOAD_MAX_TOTAL_BYTES_PER_USER = "1";
		try {
			const res = await app.request(`/api/admin/elpx/generate/${id}`, {
				method: "POST",
			});
			expect(res.status).toBe(413);
		} finally {
			if (previousQuota === undefined) {
				delete process.env.UPLOAD_MAX_TOTAL_BYTES_PER_USER;
			} else {
				process.env.UPLOAD_MAX_TOTAL_BYTES_PER_USER = previousQuota;
			}
		}

		const media = await repo.listMediaItemsForResource(getDb().db, id);
		expect(media.map((m) => m.filename)).toEqual(["recurso-generado.elpx"]);
	});
});

// Adenda de ADR-0039: cambiar el estilo de un paquete generado no es una
// entrega nueva. Sustituye el paquete de la versión vigente.
describe("cambio de estilo de un paquete generado", () => {
	function generate(
		app: ReturnType<typeof createApp>,
		resourceId: string,
		theme?: string,
	) {
		return app.request(`/api/admin/elpx/generate/${resourceId}`, {
			method: "POST",
			...(theme && {
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ theme }),
			}),
		});
	}

	test("no crea otra versión y libera el paquete anterior", async () => {
		const app = createApp();
		const { id } = await seedResource();
		const first = (await (await generate(app, id)).json()) as {
			uploadId: string;
			elpxHash: string;
		};

		const res = await generate(app, id, "base");
		expect(res.status).toBe(200);
		const second = (await res.json()) as {
			versionNumber: number;
			elpxHash: string;
		};

		expect(second.versionNumber).toBe(1);
		const history = await repo.listResourceVersions(getDb().db, id);
		expect(history.map((v) => v.elpxHash)).toEqual([second.elpxHash]);
		// El paquete anterior sale del historial: se borra y deja de contar
		// para la cuota de la autora.
		expect(
			await repo.getElpxProjectByHash(getDb().db, first.elpxHash),
		).toBeNull();
		const session = await repo.getUploadSessionById(getDb().db, first.uploadId);
		expect(session?.status).toBe("cancelled");
		expect(existsSync(path.join(storageDir, first.uploadId))).toBe(false);
	});

	test("regenerar sin estilo, como al subir archivos, sigue creando versión", async () => {
		const app = createApp();
		const { id } = await seedResource();
		await generate(app, id);
		await generate(app, id);

		expect(await repo.listResourceVersions(getDb().db, id)).toHaveLength(2);
	});

	test("una entrega subida no se sustituye al pedir un estilo", async () => {
		const app = createApp();
		const { id } = await seedResource();
		await uploadFixture(app, id);

		const res = await generate(app, id, "base");
		expect(res.status).toBe(200);
		expect(await repo.listResourceVersions(getDb().db, id)).toHaveLength(2);
	});

	// #654 (revisión): el nombre del archivo no dice quién lo generó.
	test("una entrega subida con el nombre del paquete generado no se sustituye", async () => {
		const app = createApp();
		const { id } = await seedResource();
		const upload = (await (
			await uploadFixture(app, id, "recurso-generado.elpx")
		).json()) as { uploadId: string; elpxHash: string };

		const res = await generate(app, id, "base");
		expect(res.status).toBe(200);

		const history = await repo.listResourceVersions(getDb().db, id);
		expect(history).toHaveLength(2);
		expect(history[1]?.elpxHash).toBe(upload.elpxHash);
		expect(history[1]?.uploadSessionId).toBe(upload.uploadId);
		expect(existsSync(path.join(storageDir, upload.uploadId))).toBe(true);
	});

	test("una subida que termina mientras se aplica el estilo conserva su versión", async () => {
		const app = createApp();
		const { id } = await seedResource();
		expect((await generate(app, id)).status).toBe(200);

		// La subida termina justo antes de que la regeneración registre su
		// paquete: ya ha leído la versión vigente, que deja de serlo.
		let upload: { uploadId: string; elpxHash: string } | undefined;
		const original = repo.createElpxProject;
		const spy = spyOn(repo, "createElpxProject").mockImplementation(
			async (...args: Parameters<typeof original>) => {
				if (!upload && args[1].originalFilename === "recurso-generado.elpx") {
					spy.mockRestore();
					upload = (await (await uploadFixture(app, id)).json()) as {
						uploadId: string;
						elpxHash: string;
					};
				}
				return original(...args);
			},
		);
		let res: Response;
		try {
			res = await generate(app, id, "base");
		} finally {
			spy.mockRestore();
		}

		expect(upload).toBeDefined();
		expect(res.status).toBe(409);
		const history = await repo.listResourceVersions(getDb().db, id);
		expect(history).toHaveLength(2);
		expect(history[0]?.isCurrent).toBe(true);
		expect(history[0]?.elpxHash).toBe(upload?.elpxHash);
		expect(existsSync(path.join(storageDir, upload?.uploadId ?? ""))).toBe(
			true,
		);
		// El paquete provisional no queda en el recurso ni cuenta para la cuota.
		const media = await repo.listMediaItemsForResource(getDb().db, id);
		expect(media.map((m) => m.filename)).toEqual(["nueva-entrega.elpx"]);
		const latest = await repo.getElpxProjectByResourceId(getDb().db, id);
		expect(latest?.hash).toBe(upload?.elpxHash);
		const sessions = await repo.listUploadSessionsForResource(getDb().db, id);
		const live = sessions.filter(
			(s) =>
				s.originalFilename === "recurso-generado.elpx" &&
				s.status !== "cancelled",
		);
		// Solo la del primer paquete, que sigue en el historial como v1.
		expect(live).toHaveLength(1);
	});
});
