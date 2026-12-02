import { beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import * as repo from "@procomun/db/repository";
import { Hono } from "hono";
import type { AuthEnv } from "../auth/middleware.ts";
import { getDb } from "../db.ts";
import { adminRoutes } from "./admin/index.ts";
import { readUploadContent, uploadRoutes } from "./uploads.ts";

function createUploadApp(mockUser: Record<string, unknown> | null = null) {
	const app = new Hono<AuthEnv>();
	app.use("*", async (c, next) => {
		c.set("user", mockUser as AuthEnv["Variables"]["user"]);
		c.set(
			"session",
			mockUser ? ({ id: "s" } as AuthEnv["Variables"]["session"]) : null,
		);
		await next();
	});
	app.route("/api/uploads", uploadRoutes);
	app.route("/api/admin", adminRoutes);
	return app;
}

function encodeMetadata(entries: Record<string, string>) {
	return Object.entries(entries)
		.map(([key, value]) => `${key} ${Buffer.from(value).toString("base64")}`)
		.join(",");
}

describe("Rutas uploads — tus resumable", () => {
	beforeAll(async () => {
		process.env.UPLOAD_STORAGE_DIR = await mkdtemp(
			path.join(tmpdir(), "procomun-uploads-"),
		);
	});

	test("POST + PATCH crean sesión de upload y media item final", async () => {
		const app = createUploadApp({
			id: "upload-author",
			role: "author",
			email: "author@example.com",
			name: "Author",
		});
		const adminApp = createUploadApp({
			id: "upload-admin",
			role: "admin",
			email: "admin-upload@example.com",
			name: "Admin",
		});
		const db = getDb().db;

		await repo.ensureUser(db, {
			id: "upload-author",
			email: "author@example.com",
			name: "Author",
			role: "author",
		});
		await repo.ensureUser(db, {
			id: "upload-admin",
			email: "admin-upload@example.com",
			name: "Admin",
			role: "admin",
		});
		const resource = await repo.createResource(db, {
			title: `Recurso upload ${crypto.randomUUID()}`,
			description: "desc",
			language: "es",
			license: "cc-by",
			resourceType: "video",
			createdBy: "upload-author",
		});

		const createRes = await app.request("/api/uploads", {
			method: "POST",
			headers: {
				"Tus-Resumable": "1.0.0",
				"Upload-Length": "11",
				"Upload-Metadata": encodeMetadata({
					resourceId: resource.id,
					filename: "video-demo.mp4",
					mimeType: "video/mp4",
				}),
			},
		});
		expect(createRes.status).toBe(201);
		const location = createRes.headers.get("location");
		expect(location).toBeTruthy();
		if (!location) return; // la aserción previa ya ha fallado el test; solo estrecha el tipo

		const patchRes = await app.request(location, {
			method: "PATCH",
			headers: {
				"Tus-Resumable": "1.0.0",
				"Upload-Offset": "0",
				"Content-Type": "application/offset+octet-stream",
			},
			body: "hola mundo!",
		});
		expect(patchRes.status).toBe(204);

		const uploadsRes = await adminApp.request(
			`/api/admin/resources/${resource.id}/uploads`,
		);
		expect(uploadsRes.status).toBe(200);
		const uploads = await uploadsRes.json();
		expect(uploads.length).toBe(1);
		expect(uploads[0].status).toBe("completed");

		const mediaRes = await adminApp.request(
			`/api/admin/resources/${resource.id}/media`,
		);
		expect(mediaRes.status).toBe(200);
		const media = await mediaRes.json();
		expect(media.length).toBe(1);
		expect(media[0].filename).toBe("video-demo.mp4");
	});

	// Revisión de #587: un fichero de test que cambia UPLOAD_STORAGE_DIR dejaba
	// el servidor tus escribiendo en la carpeta anterior.
	test("si cambia la carpeta de subidas, tus escribe en la nueva", async () => {
		const app = createUploadApp({
			id: "upload-author",
			role: "author",
			email: "author@example.com",
			name: "Author",
		});
		const db = getDb().db;
		await repo.ensureUser(db, {
			id: "upload-author",
			email: "author@example.com",
			name: "Author",
			role: "author",
		});
		const resource = await repo.createResource(db, {
			title: `Recurso carpeta ${crypto.randomUUID()}`,
			description: "desc",
			language: "es",
			license: "cc-by",
			resourceType: "video",
			createdBy: "upload-author",
		});

		async function uploadOnce(body: string) {
			const created = await app.request("/api/uploads", {
				method: "POST",
				headers: {
					"Tus-Resumable": "1.0.0",
					"Upload-Length": String(body.length),
					"Upload-Metadata": encodeMetadata({
						resourceId: resource.id,
						filename: "nota.mp4",
						mimeType: "video/mp4",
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
				body,
			});
			expect(patched.status).toBe(204);
			return location.split("/").pop() ?? "";
		}

		await uploadOnce("primera");
		const previousDir = process.env.UPLOAD_STORAGE_DIR;
		process.env.UPLOAD_STORAGE_DIR = await mkdtemp(
			path.join(tmpdir(), "procomun-uploads-otra-"),
		);
		try {
			const uploadId = await uploadOnce("segunda");
			expect((await readUploadContent(uploadId)).toString()).toBe("segunda");
		} finally {
			process.env.UPLOAD_STORAGE_DIR = previousDir;
		}
	});

	test("DELETE cancela una subida incompleta", async () => {
		const app = createUploadApp({
			id: "upload-curator",
			role: "curator",
			email: "curator@example.com",
			name: "Curator",
		});
		const db = getDb().db;

		await repo.ensureUser(db, {
			id: "upload-curator",
			email: "curator@example.com",
			name: "Curator",
			role: "curator",
		});
		const resource = await repo.createResource(db, {
			title: `Recurso cancel ${crypto.randomUUID()}`,
			description: "desc",
			language: "es",
			license: "cc-by",
			resourceType: "documento",
			createdBy: "upload-curator",
		});

		const createRes = await app.request("/api/uploads", {
			method: "POST",
			headers: {
				"Tus-Resumable": "1.0.0",
				"Upload-Length": "5",
				"Upload-Metadata": encodeMetadata({
					resourceId: resource.id,
					filename: "dataset.csv",
					mimeType: "text/csv",
				}),
			},
		});
		const location = createRes.headers.get("location");
		expect(location).toBeTruthy();
		if (!location) return; // la aserción previa ya ha fallado el test; solo estrecha el tipo

		const deleteRes = await app.request(location, {
			method: "DELETE",
			headers: {
				"Tus-Resumable": "1.0.0",
			},
		});
		expect(deleteRes.status).toBe(204);

		const uploads = await repo.listUploadSessionsForResource(db, resource.id);
		expect(uploads[0]?.status).toBe("cancelled");
	});

	test("editor puede crear un upload para recursos creados manualmente por el mismo", async () => {
		const app = createUploadApp({
			id: "upload-editor",
			role: "editor",
			email: "editor@example.com",
			name: "Editor",
		});
		const db = getDb().db;

		await repo.ensureUser(db, {
			id: "upload-editor",
			email: "editor@example.com",
			name: "Editor",
			role: "editor",
		});
		const resource = await repo.createResource(db, {
			title: `Recurso editor ${crypto.randomUUID()}`,
			description: "desc",
			language: "es",
			license: "cc-by",
			resourceType: "documento",
			createdBy: "upload-editor",
		});

		const createRes = await app.request("/api/uploads", {
			method: "POST",
			headers: {
				"Tus-Resumable": "1.0.0",
				"Upload-Length": "8",
				"Upload-Metadata": encodeMetadata({
					resourceId: resource.id,
					filename: "manual.pdf",
					mimeType: "application/pdf",
				}),
			},
		});

		expect(createRes.status).toBe(201);
		expect(createRes.headers.get("location")).toBeTruthy();
	});
});
