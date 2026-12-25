import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import * as repo from "@procomun/db/repository";
import { resources } from "@procomun/db/schema";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import type { AuthEnv } from "../../auth/middleware.ts";
import { getDb } from "../../db.ts";
import { apiResourceRoutes } from "../api-resources.ts";
import { publicRoutes } from "../public.ts";
import { uploadRoutes } from "../uploads.ts";
import { adminRoutes } from "./index.ts";

// Sello «Validado» (issue #420, ADR-0049 y su adenda 2026-11-16): lo pone
// «Aprobar y publicar» (review → published) de un curator o un admin, no la
// publicación directa de un editor; lo conservan las ediciones de un curator
// o un admin y lo quitan las del autor.

const ELPX_FIXTURE = path.resolve(
	import.meta.dir,
	"../../test-fixtures/elpx/really-simple-test-project.elpx",
);

let storageDir: string;
let previousStorageDir: string | undefined;

beforeAll(async () => {
	previousStorageDir = process.env.UPLOAD_STORAGE_DIR;
	storageDir = await mkdtemp(path.join(tmpdir(), "procomun-validation-seal-"));
	process.env.UPLOAD_STORAGE_DIR = storageDir;
});

afterAll(async () => {
	if (previousStorageDir === undefined) delete process.env.UPLOAD_STORAGE_DIR;
	else process.env.UPLOAD_STORAGE_DIR = previousStorageDir;
	await rm(storageDir, { recursive: true, force: true });
});

const completeResource = {
	title: "Recurso para el sello",
	description: "Descripción completa para poder cambiar de estado",
	language: "es",
	license: "cc-by",
	resourceType: "documento",
	author: "Autora de prueba",
	knowledgeAreaIds: ["matematicas"],
};

type App = Hono<AuthEnv>;
type SessionUser = { id: string; role: string; email: string; name: string };

async function sessionUser(role: string): Promise<SessionUser> {
	const id = `${role}-${crypto.randomUUID()}`;
	const user = { id, role, email: `${id}@local.invalid`, name: `User ${id}` };
	await repo.ensureUser(getDb().db, user);
	return user;
}

function appFor(user: SessionUser): App {
	const app = new Hono<AuthEnv>();
	app.use("*", async (c, next) => {
		c.set("user", user as AuthEnv["Variables"]["user"]);
		c.set("session", { id: "s" } as AuthEnv["Variables"]["session"]);
		await next();
	});
	app.route("/api/admin", adminRoutes);
	app.route("/api/v1/publish/resources", apiResourceRoutes);
	app.route("/api/uploads", uploadRoutes);
	return app;
}

async function adminAppFor(role: string) {
	const user = await sessionUser(role);
	return { app: appFor(user), user };
}

function publicApp(): App {
	const app = new Hono<AuthEnv>();
	app.route("/api/v1", publicRoutes);
	return app;
}

async function createComplete(app: App): Promise<string> {
	const res = await app.request("/api/admin/resources", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(completeResource),
	});
	expect(res.status).toBe(201);
	return ((await res.json()) as { id: string }).id;
}

function changeStatus(app: App, id: string, status: string) {
	// #496: aprobar desde revisión exige la lista de comprobación editorial y
	// archivar exige motivo (RF-2, ADR-0049 punto 2).
	const body: Record<string, unknown> = { status };
	if (status === "published") {
		body.checklist = {
			metadata: true,
			license: true,
			accessibility: true,
		};
	}
	// #496: restoring an archived resource and withdrawing need a reason too.
	if (status === "archived" || status === "draft")
		body.reason = "Retirada del catálogo";
	return app.request(`/api/admin/resources/${id}/status`, {
		method: "PATCH",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});
}

function editMetadata(app: App, id: string, title: string) {
	return app.request(`/api/admin/resources/${id}`, {
		method: "PATCH",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ title }),
	});
}

function uploadElpx(app: App, id: string) {
	const form = new FormData();
	form.append(
		"file",
		new File([readFileSync(ELPX_FIXTURE)], "entrega.elpx", {
			type: "application/zip",
		}),
	);
	return app.request(`/api/admin/elpx/upload/${id}`, {
		method: "POST",
		body: form,
	});
}

/** Lee la fila tal cual: `validated_by` no sale en las selecciones públicas. */
async function stored(id: string) {
	const [resource] = await getDb()
		.db.select()
		.from(resources)
		.where(eq(resources.id, id));
	if (!resource) throw new Error("recurso no encontrado");
	return resource;
}

/** Un author envía su recurso y un curator lo aprueba: queda con sello. */
async function approvedByCurator() {
	const author = await adminAppFor("author");
	const curator = await adminAppFor("curator");
	const id = await createComplete(author.app);
	expect((await changeStatus(author.app, id, "review")).status).toBe(200);
	expect((await changeStatus(curator.app, id, "published")).status).toBe(200);
	return { id, author, curator };
}

describe("cuándo se pone el sello (#420)", () => {
	test("«Aprobar y publicar» de un curator lo pone, con quién y cuándo", async () => {
		const { id, curator } = await approvedByCurator();

		const resource = await stored(id);
		expect(resource.editorialStatus).toBe("published");
		expect(resource.validatedAt).toBeInstanceOf(Date);
		expect(resource.validatedBy).toBe(curator.user.id);
		expect(resource.validationSource).toBe("review");
	});

	test("un admin cuenta como curator", async () => {
		const author = await adminAppFor("author");
		const admin = await adminAppFor("admin");
		const id = await createComplete(author.app);
		await changeStatus(author.app, id, "review");

		expect((await changeStatus(admin.app, id, "published")).status).toBe(200);

		const resource = await stored(id);
		expect(resource.validatedBy).toBe(admin.user.id);
		expect(resource.validationSource).toBe("review");
	});

	// Decisión de 2026-11-25 en #420: el sello lo da siempre otra persona.
	for (const role of ["curator", "admin"]) {
		test(`un ${role} que aprueba su propio recurso lo publica sin sello`, async () => {
			const own = await adminAppFor(role);
			const id = await createComplete(own.app);
			// #496: el flujo de revisión es del author, así que un curator o un
			// admin no puede enviar su propio recurso. Se coloca en revisión
			// directamente para probar la regla del sello.
			await repo.updateEditorialStatus(getDb().db, id, "review", own.user.id);

			expect((await changeStatus(own.app, id, "published")).status).toBe(200);

			const resource = await stored(id);
			expect(resource.editorialStatus).toBe("published");
			expect(resource.validatedAt).toBeNull();
			expect(resource.validatedBy).toBeNull();
		});
	}

	test("lo que publica directamente un editor queda sin sello", async () => {
		const editor = await adminAppFor("editor");
		const id = await createComplete(editor.app);

		expect((await changeStatus(editor.app, id, "published")).status).toBe(200);

		const resource = await stored(id);
		expect(resource.editorialStatus).toBe("published");
		expect(resource.validatedAt).toBeNull();
		expect(resource.validatedBy).toBeNull();
	});

	test("archivar lo conserva y restaurar a borrador lo quita", async () => {
		const { id, curator } = await approvedByCurator();

		// RF-2: archivar es una decisión y exige motivo.
		const withoutReason = await curator.app.request(
			`/api/admin/resources/${id}/status`,
			{
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ status: "archived" }),
			},
		);
		expect(withoutReason.status).toBe(400);
		expect((await stored(id)).editorialStatus).toBe("published");

		expect((await changeStatus(curator.app, id, "archived")).status).toBe(200);
		expect((await stored(id)).validatedAt).toBeInstanceOf(Date);

		expect((await changeStatus(curator.app, id, "draft")).status).toBe(200);
		const resource = await stored(id);
		expect(resource.validatedAt).toBeNull();
		expect(resource.validatedBy).toBeNull();
		expect(resource.validationSource).toBeNull();
	});
});

describe("ediciones posteriores (#420)", () => {
	test("si el autor edita los metadatos, el recurso pierde el sello", async () => {
		const { id, author } = await approvedByCurator();

		expect(
			(await editMetadata(author.app, id, "Título cambiado por la autora"))
				.status,
		).toBe(200);

		const resource = await stored(id);
		expect(resource.title).toBe("Título cambiado por la autora");
		expect(resource.editorialStatus).toBe("published");
		expect(resource.validatedAt).toBeNull();
		expect(resource.validatedBy).toBeNull();
		expect(resource.validationSource).toBeNull();
	});

	test("si un curator edita su propio recurso validado, pierde el sello", async () => {
		const own = await adminAppFor("curator");
		const other = await adminAppFor("curator");
		const id = await createComplete(own.app);
		// #496: el curator no envía su recurso a revisión; se coloca en revisión.
		await repo.updateEditorialStatus(getDb().db, id, "review", own.user.id);
		expect((await changeStatus(other.app, id, "published")).status).toBe(200);
		expect((await stored(id)).validatedAt).toBeInstanceOf(Date);

		expect(
			(await editMetadata(own.app, id, "Retocado por su autora")).status,
		).toBe(200);

		expect((await stored(id)).validatedAt).toBeNull();
	});

	for (const role of ["curator", "admin"]) {
		test(`si edita un ${role}, lo conserva`, async () => {
			const { id, curator } = await approvedByCurator();
			const before = await stored(id);
			const editor = role === "curator" ? curator : await adminAppFor("admin");

			expect(
				(await editMetadata(editor.app, id, `Corregido por ${role}`)).status,
			).toBe(200);

			const resource = await stored(id);
			expect(resource.title).toBe(`Corregido por ${role}`);
			expect(resource.validatedAt?.getTime()).toBe(
				before.validatedAt?.getTime(),
			);
			expect(resource.validatedBy).toBe(curator.user.id);
		});
	}

	test("la edición del autor por la API v1 también lo quita", async () => {
		const { id, author } = await approvedByCurator();

		const res = await author.app.request(`/api/v1/publish/resources/${id}`, {
			method: "PUT",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ description: "Descripción nueva por la API" }),
		});

		expect(res.status).toBe(200);
		expect((await stored(id)).validatedAt).toBeNull();
	});

	test("cambiar las etiquetas del autor lo quita", async () => {
		const { id, author } = await approvedByCurator();

		const res = await author.app.request(`/api/admin/tags/resources/${id}`, {
			method: "PUT",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ labels: ["geometría"] }),
		});

		expect(res.status).toBe(200);
		expect((await stored(id)).validatedAt).toBeNull();
	});

	test("subir un .elpx nuevo del autor lo quita; el de un curator, no", async () => {
		const { id, author, curator } = await approvedByCurator();

		expect((await uploadElpx(curator.app, id)).status).toBe(200);
		expect((await stored(id)).validatedAt).toBeInstanceOf(Date);

		expect((await uploadElpx(author.app, id)).status).toBe(200);
		expect((await stored(id)).validatedAt).toBeNull();
	});

	test("regenerar el .elpx quita el sello del autor solo si hay cuota", async () => {
		const { id, author } = await approvedByCurator();
		const regenerate = () =>
			author.app.request(`/api/admin/elpx/generate/${id}`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ theme: "base" }),
			});

		const previousQuota = process.env.UPLOAD_MAX_TOTAL_BYTES_PER_USER;
		process.env.UPLOAD_MAX_TOTAL_BYTES_PER_USER = "1";
		try {
			expect((await regenerate()).status).toBe(413);
			expect((await stored(id)).validatedAt).toBeInstanceOf(Date);
		} finally {
			if (previousQuota === undefined) {
				delete process.env.UPLOAD_MAX_TOTAL_BYTES_PER_USER;
			} else {
				process.env.UPLOAD_MAX_TOTAL_BYTES_PER_USER = previousQuota;
			}
		}

		expect((await regenerate()).status).toBe(200);
		expect((await stored(id)).validatedAt).toBeNull();
	});

	test.each(["upload", "save"])(
		"un .elpx roto del autor enviado a /%s también lo quita",
		async (route) => {
			const { id, author } = await approvedByCurator();
			const form = new FormData();
			form.append(
				"file",
				new File(["no es un zip"], "roto.elpx", { type: "application/zip" }),
			);

			const res = await author.app.request(`/api/admin/elpx/${route}/${id}`, {
				method: "POST",
				body: form,
			});

			expect(res.status).toBeGreaterThanOrEqual(400);
			expect((await stored(id)).validatedAt).toBeNull();
		},
	);
});

describe("restaurar una versión (#420)", () => {
	/**
	 * Un curator crea el recurso con dos versiones del .elpx y otro lo aprueba:
	 * queda con sello. Devuelve el id de la primera versión.
	 */
	async function sealedWithTwoVersions() {
		const own = await adminAppFor("curator");
		const reviewer = await adminAppFor("curator");
		const id = await createComplete(own.app);
		expect((await uploadElpx(own.app, id)).status).toBe(200);
		expect((await uploadElpx(own.app, id)).status).toBe(200);
		// #496: el flujo de revisión es del author; se coloca en revisión.
		await repo.updateEditorialStatus(getDb().db, id, "review", own.user.id);
		expect((await changeStatus(reviewer.app, id, "published")).status).toBe(
			200,
		);
		expect((await stored(id)).validatedAt).toBeInstanceOf(Date);

		const versions = (await (
			await own.app.request(`/api/admin/resources/${id}/versions`)
		).json()) as Array<{ id: string; versionNumber: number }>;
		const first = versions.find((version) => version.versionNumber === 1);
		if (!first) throw new Error("sin versión 1");
		return { id, own, reviewer, firstVersionId: first.id };
	}

	function restore(app: App, id: string, versionId: string) {
		return app.request(
			`/api/admin/resources/${id}/versions/${versionId}/restore`,
			{ method: "POST" },
		);
	}

	test("si un curator restaura una versión de su propio recurso, pierde el sello", async () => {
		const { id, own, firstVersionId } = await sealedWithTwoVersions();

		expect((await restore(own.app, id, firstVersionId)).status).toBe(200);

		expect((await stored(id)).validatedAt).toBeNull();
	});

	test("si la restaura otro curator, lo conserva", async () => {
		const { id, reviewer, firstVersionId } = await sealedWithTwoVersions();

		expect((await restore(reviewer.app, id, firstVersionId)).status).toBe(200);

		expect((await stored(id)).validatedAt).toBeInstanceOf(Date);
	});
});

describe("adjuntos (#420)", () => {
	function encodeMetadata(entries: Record<string, string>) {
		return Object.entries(entries)
			.map(([key, value]) => `${key} ${Buffer.from(value).toString("base64")}`)
			.join(",");
	}

	async function attach(app: App, id: string) {
		const created = await app.request("/api/uploads", {
			method: "POST",
			headers: {
				"Tus-Resumable": "1.0.0",
				"Upload-Length": "11",
				"Upload-Metadata": encodeMetadata({
					resourceId: id,
					filename: "anexo.pdf",
					mimeType: "application/pdf",
				}),
			},
		});
		expect(created.status).toBe(201);
		const location = created.headers.get("location") ?? "";
		const patched = await app.request(location, {
			method: "PATCH",
			headers: {
				"Tus-Resumable": "1.0.0",
				"Upload-Offset": "0",
				"Content-Type": "application/offset+octet-stream",
			},
			body: "hola mundo!",
		});
		expect(patched.status).toBe(204);
	}

	test("un adjunto nuevo del autor lo quita; el de un curator, no", async () => {
		const { id, author, curator } = await approvedByCurator();

		await attach(curator.app, id);
		expect((await stored(id)).validatedAt).toBeInstanceOf(Date);

		await attach(author.app, id);
		expect((await stored(id)).validatedAt).toBeNull();
	});

	test("borrar un adjunto como autor lo quita", async () => {
		const { id, author, curator } = await approvedByCurator();
		await attach(curator.app, id);
		const [media] = await repo.listMediaItemsForResource(getDb().db, id);
		if (!media) throw new Error("sin adjunto");

		const res = await author.app.request(
			`/api/admin/resources/${id}/media/${media.id}`,
			{ method: "DELETE" },
		);

		expect(res.status).toBe(200);
		expect((await stored(id)).validatedAt).toBeNull();
	});
});

describe("dónde se ve (#420)", () => {
	test("la ficha pública y el listado exponen el sello, sin quién lo dio", async () => {
		const { id } = await approvedByCurator();
		const { slug } = await stored(id);
		const app = publicApp();

		const detail = (await (
			await app.request(`/api/v1/resources/${slug}`)
		).json()) as Record<string, unknown>;
		expect(detail.validatedAt).toBeTruthy();
		expect(detail.validationSource).toBe("review");
		expect(detail).not.toHaveProperty("validatedBy");

		const list = (await (
			await app.request("/api/v1/resources?limit=100")
		).json()) as { data: Array<Record<string, unknown>> };
		const card = list.data.find((item) => item.id === id);
		expect(card?.validatedAt).toBeTruthy();
		expect(card?.validationSource).toBe("review");
		expect(card).not.toHaveProperty("validatedBy");
	});
});
