import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import * as repo from "@procomun/db/repository";
import {
	resourceEditorialEvents,
	resources,
	resourceVersions,
} from "@procomun/db/schema";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import type { AuthEnv } from "../../auth/middleware.ts";
import { getDb } from "../../db.ts";
import { apiResourceRoutes } from "../api-resources.ts";
import { adminRoutes } from "./index.ts";

// #793 (decision of #594, section 5): changing the type of a validated
// resource is a metadata update. It keeps the «Validado» seal, the
// publication status, the versions, the authorship, the content and the
// import trace, and it does not open a new review.

const ELPX_FIXTURE = path.resolve(
	import.meta.dir,
	"../../test-fixtures/elpx/really-simple-test-project.elpx",
);

let storageDir: string;
let previousStorageDir: string | undefined;

beforeAll(async () => {
	previousStorageDir = process.env.UPLOAD_STORAGE_DIR;
	storageDir = await mkdtemp(path.join(tmpdir(), "procomun-type-change-"));
	process.env.UPLOAD_STORAGE_DIR = storageDir;
});

afterAll(async () => {
	if (previousStorageDir === undefined) delete process.env.UPLOAD_STORAGE_DIR;
	else process.env.UPLOAD_STORAGE_DIR = previousStorageDir;
	await rm(storageDir, { recursive: true, force: true });
});

type App = Hono<AuthEnv>;
type SessionUser = { id: string; role: string; email: string; name: string };

async function sessionUser(role: string): Promise<SessionUser> {
	const id = `${role}-${crypto.randomUUID()}`;
	const user = { id, role, email: `${id}@local.invalid`, name: `User ${id}` };
	await repo.ensureUser(getDb().db, user);
	return user;
}

async function appFor(role: string) {
	const user = await sessionUser(role);
	const app = new Hono<AuthEnv>();
	app.use("*", async (c, next) => {
		c.set("user", user as AuthEnv["Variables"]["user"]);
		c.set("session", { id: "s" } as AuthEnv["Variables"]["session"]);
		await next();
	});
	app.route("/api/admin", adminRoutes);
	app.route("/api/v1/publish/resources", apiResourceRoutes);
	return { app, user };
}

function patch(app: App, id: string, body: Record<string, unknown>) {
	return app.request(`/api/admin/resources/${id}`, {
		method: "PATCH",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});
}

function changeStatus(app: App, id: string, status: string) {
	const body: Record<string, unknown> = { status };
	if (status === "published") {
		body.checklist = { metadata: true, license: true, accessibility: true };
	}
	return app.request(`/api/admin/resources/${id}/status`, {
		method: "PATCH",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});
}

async function stored(id: string) {
	const db = getDb().db;
	const [resource] = await db
		.select()
		.from(resources)
		.where(eq(resources.id, id));
	if (!resource) throw new Error("recurso no encontrado");
	const versions = await db
		.select({ id: resourceVersions.id })
		.from(resourceVersions)
		.where(eq(resourceVersions.resourceId, id));
	const events = await db
		.select({ id: resourceEditorialEvents.id })
		.from(resourceEditorialEvents)
		.where(eq(resourceEditorialEvents.resourceId, id));
	return { resource, versions: versions.length, events: events.length };
}

/** Everything the type change must not touch. */
function invariant(state: Awaited<ReturnType<typeof stored>>) {
	const { resource } = state;
	return {
		editorialStatus: resource.editorialStatus,
		validatedAt: resource.validatedAt?.getTime() ?? null,
		validatedBy: resource.validatedBy,
		validationSource: resource.validationSource,
		createdBy: resource.createdBy,
		author: resource.author,
		title: resource.title,
		description: resource.description,
		currentVersionId: resource.currentVersionId,
		importSource: resource.importSource,
		externalId: resource.externalId,
		importedAt: resource.importedAt?.getTime() ?? null,
		publishedAt: resource.publishedAt?.getTime() ?? null,
		assignedCuratorId: resource.assignedCuratorId,
		versions: state.versions,
		editorialEvents: state.events,
	};
}

/** An author's resource with a published version, approved by a curator. */
async function validatedWithVersion() {
	const author = await appFor("author");
	const curator = await appFor("curator");
	const created = await author.app.request("/api/admin/resources", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({
			title: "Recurso validado",
			description: "Descripción completa del recurso validado",
			language: "es",
			license: "cc-by",
			resourceType: "documento",
			author: "Autora de prueba",
			knowledgeAreaIds: ["matematicas"],
		}),
	});
	expect(created.status).toBe(201);
	const { id } = (await created.json()) as { id: string };
	const form = new FormData();
	form.append(
		"file",
		new File([readFileSync(ELPX_FIXTURE)], "entrega.elpx", {
			type: "application/zip",
		}),
	);
	expect(
		(
			await author.app.request(`/api/admin/elpx/upload/${id}`, {
				method: "POST",
				body: form,
			})
		).status,
	).toBe(200);
	expect((await changeStatus(author.app, id, "review")).status).toBe(200);
	expect((await changeStatus(curator.app, id, "published")).status).toBe(200);
	const state = await stored(id);
	expect(state.resource.validatedAt).toBeInstanceOf(Date);
	expect(state.versions).toBeGreaterThan(0);
	return { id, author, curator };
}

/** A resource imported with `certified: 1`: legacy seal, no validator. */
async function importedCertified() {
	const id = `legacy-${crypto.randomUUID()}`;
	const importedAt = new Date("2026-10-01T10:00:00Z");
	await getDb()
		.db.insert(resources)
		.values({
			id,
			slug: id,
			title: "Recurso importado certificado",
			description: "Descripción del recurso importado",
			license: "cc-by",
			language: "es",
			resourceType: "actividad-interactiva",
			editorialStatus: "published",
			validatedAt: importedAt,
			validationSource: "legacy",
			importSource: "legacy-procomun",
			externalId: `ode-${id}`,
			importedAt,
			publishedAt: importedAt,
		});
	return id;
}

describe("changing only the resource type of a validated resource (#793)", () => {
	for (const role of ["curator", "admin"]) {
		test(`a ${role} reclassifies it and keeps seal, status, versions and content`, async () => {
			// A curator manages the resources it curated (canManageResource).
			const { id, curator } = await validatedWithVersion();
			const editor = role === "curator" ? curator : await appFor("admin");
			const before = await stored(id);

			const res = await patch(editor.app, id, {
				resourceType: "material-de-consulta",
			});
			expect(res.status).toBe(200);

			const after = await stored(id);
			expect(after.resource.resourceType).toBe("material-de-consulta");
			expect(invariant(after)).toEqual(invariant(before));
		});
	}

	test("an imported certified resource keeps its legacy seal and import trace", async () => {
		const id = await importedCertified();
		const admin = await appFor("admin");
		const before = await stored(id);

		expect(
			(await patch(admin.app, id, { resourceType: "actividad-didactica" }))
				.status,
		).toBe(200);

		const after = await stored(id);
		expect(after.resource.resourceType).toBe("actividad-didactica");
		expect(after.resource.validationSource).toBe("legacy");
		expect(after.resource.validatedBy).toBeNull();
		expect(invariant(after)).toEqual(invariant(before));
	});

	test("the repository update used by a reclassification keeps everything else", async () => {
		const id = await importedCertified();
		const before = await stored(id);

		await repo.updateResource(getDb().db, id, {
			resourceType: "material-de-consulta",
		});

		const after = await stored(id);
		expect(after.resource.resourceType).toBe("material-de-consulta");
		expect(invariant(after)).toEqual(invariant(before));
	});

	// Current rule of ADR-0049 (#420): any edit by the author removes the seal
	// until someone else reviews it, including a type-only change. Pinned here
	// so a decision to exempt type changes (#594, section 5) is explicit.
	test("the author's own change still removes the seal (ADR-0049)", async () => {
		const { id, author } = await validatedWithVersion();

		expect(
			(await patch(author.app, id, { resourceType: "actividad-didactica" }))
				.status,
		).toBe(200);

		const after = await stored(id);
		expect(after.resource.editorialStatus).toBe("published");
		expect(after.resource.validatedAt).toBeNull();
	});
});

describe("pre-catalogue types stay valid (#793)", () => {
	test("editing another field keeps a pre-catalogue type untouched", async () => {
		const id = await importedCertified();
		const admin = await appFor("admin");

		expect(
			(await patch(admin.app, id, { title: "Título corregido" })).status,
		).toBe(200);

		expect((await stored(id)).resource.resourceType).toBe(
			"actividad-interactiva",
		);
	});

	test("the API still accepts a pre-catalogue type on update", async () => {
		const id = await importedCertified();
		const admin = await appFor("admin");

		expect(
			(await patch(admin.app, id, { resourceType: "mapa-conceptual" })).status,
		).toBe(200);
		expect((await stored(id)).resource.resourceType).toBe("mapa-conceptual");
	});
});
