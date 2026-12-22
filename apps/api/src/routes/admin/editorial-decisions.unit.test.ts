import { beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import * as repo from "@procomun/db/repository";
import { RESOURCE_IN_REVIEW_EDIT_MESSAGE } from "@procomun/db/validation";
import { Hono } from "hono";
import type { AuthEnv } from "../../auth/middleware.ts";
import { getDb } from "../../db.ts";
import { apiResourceRoutes } from "../api-resources.ts";
import { uploadRoutes } from "../uploads.ts";
import { adminRoutes } from "./index.ts";

// #496, decisions of 2026-12-19: who withdraws and with which reason,
// restoring an archived resource, archiving from a report and the creator's
// edit lock while the resource is in review.

const completeResource = {
	title: "Recurso de las decisiones editoriales",
	description: "Descripción completa para poder cambiar de estado",
	language: "es",
	license: "cc-by",
	resourceType: "documento",
	author: "Autora de prueba",
	knowledgeAreaIds: ["matematicas"],
};

type App = Hono<AuthEnv>;
type User = { id: string; role: string; email: string; name: string };

async function sessionUser(role: string): Promise<User> {
	const id = `${role}-${crypto.randomUUID()}`;
	const user = { id, role, email: `${id}@local.invalid`, name: `User ${id}` };
	await repo.ensureUser(getDb().db, user);
	return user;
}

function appForUser(user: User): App {
	const app = new Hono<AuthEnv>();
	app.use("*", async (c, next) => {
		c.set("user", user as AuthEnv["Variables"]["user"]);
		c.set("session", { id: "s" } as AuthEnv["Variables"]["session"]);
		await next();
	});
	app.route("/api/admin", adminRoutes);
	app.route("/api/uploads", uploadRoutes);
	app.route("/api/v1/publish/resources", apiResourceRoutes);
	return app;
}

async function appFor(role: string) {
	const user = await sessionUser(role);
	return { user, app: appForUser(user) };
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

function changeStatus(
	app: App,
	id: string,
	body: { status: string; reason?: string; checklist?: unknown },
) {
	return app.request(`/api/admin/resources/${id}/status`, {
		method: "PATCH",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});
}

function json(method: string, body: unknown): RequestInit {
	return {
		method,
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	};
}

async function status(id: string) {
	return (await repo.getResourceById(getDb().db, id))?.editorialStatus;
}

async function lastEvent(id: string) {
	return (await repo.listEditorialEvents(getDb().db, id)).at(-1);
}

async function errorField(res: Response) {
	const body = (await res.json()) as { details?: { field: string }[] };
	return body.details?.[0]?.field;
}

/** Resource created and submitted by an author: status `review`. */
async function inReview() {
	const author = await appFor("author");
	const id = await createComplete(author.app);
	expect(
		(await changeStatus(author.app, id, { status: "review" })).status,
	).toBe(200);
	return { author, id };
}

/** Published after a curator approved it: that curator manages it. */
async function approvedByCurator() {
	const { author, id } = await inReview();
	const curator = await appFor("curator");
	expect(
		(
			await changeStatus(curator.app, id, {
				status: "published",
				checklist: { metadata: true, license: true, accessibility: true },
			})
		).status,
	).toBe(200);
	return { author, curator, id };
}

describe("retirar de revisión (#496, 2026-12-19)", () => {
	test("el creador retira sin motivo; el historial queda sin motivo", async () => {
		const { author, id } = await inReview();

		const res = await changeStatus(author.app, id, { status: "draft" });

		expect(res.status).toBe(200);
		expect(await status(id)).toBe("draft");
		expect(await lastEvent(id)).toMatchObject({
			action: "withdraw",
			actorId: author.user.id,
			reason: null,
		});
	});

	for (const role of ["curator", "admin"]) {
		test(`${role} ajeno necesita motivo: vacío y solo espacios dan 400`, async () => {
			const { id } = await inReview();
			const { user, app } = await appFor(role);

			for (const reason of [undefined, "", "   \n\t"]) {
				const res = await changeStatus(app, id, { status: "draft", reason });
				expect(res.status).toBe(400);
				expect(await errorField(res)).toBe("reason");
			}
			expect(await status(id)).toBe("review");

			const ok = await changeStatus(app, id, {
				status: "draft",
				reason: "  Retirado por duplicado  ",
			});
			expect(ok.status).toBe(200);
			expect(await lastEvent(id)).toMatchObject({
				action: "withdraw",
				actorId: user.id,
				actorRole: role,
				reason: "Retirado por duplicado",
			});
		});
	}

	test("el motivo del curator respeta el límite de 5000 caracteres", async () => {
		const { id } = await inReview();
		const { app } = await appFor("curator");

		const tooLong = await changeStatus(app, id, {
			status: "draft",
			reason: "x".repeat(5001),
		});
		expect(tooLong.status).toBe(400);
		expect(await errorField(tooLong)).toBe("reason");

		const ok = await changeStatus(app, id, {
			status: "draft",
			reason: "x".repeat(5000),
		});
		expect(ok.status).toBe(200);
	});

	test("un editor o un author ajenos no retiran", async () => {
		const { id } = await inReview();
		for (const role of ["editor", "author"]) {
			const { app } = await appFor(role);
			const res = await changeStatus(app, id, {
				status: "draft",
				reason: "No es mío",
			});
			expect(res.status).toBe(403);
		}
		expect(await status(id)).toBe("review");
	});

	// Overlapping roles: whoever created the resource acts as creator, whatever
	// their current role (here, an author later promoted to admin).
	test("el creador ascendido a admin retira su envío sin motivo", async () => {
		const { author, id } = await inReview();
		await repo.updateUser(getDb().db, author.user.id, { role: "admin" });
		const promoted = appForUser({ ...author.user, role: "admin" });

		const res = await changeStatus(promoted, id, { status: "draft" });

		expect(res.status).toBe(200);
		expect(await lastEvent(id)).toMatchObject({
			actorRole: "admin",
			reason: null,
		});
	});

	test("las acciones permitidas dicen si el motivo es opcional u obligatorio", async () => {
		const { author, id } = await inReview();
		const curator = await appFor("curator");

		const reasonFor = async (app: App) => {
			const body = (await (
				await app.request(`/api/admin/resources/${id}/editorial`)
			).json()) as { allowedActions: { to: string; reason: string }[] };
			return body.allowedActions.find((action) => action.to === "draft")
				?.reason;
		};

		expect(await reasonFor(author.app)).toBe("optional");
		expect(await reasonFor(curator.app)).toBe("required");
	});

	test("la operación masiva aplica la misma regla por recurso", async () => {
		const own = await inReview();
		const other = await inReview();
		const curator = await appFor("curator");

		const withoutReason = (await (
			await curator.app.request(
				"/api/admin/resources/bulk-status",
				json("POST", { ids: [other.id], status: "draft" }),
			)
		).json()) as { results: { ok: boolean; details?: { field: string }[] }[] };
		expect(withoutReason.results[0]?.ok).toBe(false);
		expect(withoutReason.results[0]?.details?.[0]?.field).toBe("reason");
		expect(await status(other.id)).toBe("review");

		const byCreator = (await (
			await own.author.app.request(
				"/api/admin/resources/bulk-status",
				json("POST", { ids: [own.id], status: "draft" }),
			)
		).json()) as { succeeded: number };
		expect(byCreator.succeeded).toBe(1);
		expect(await status(own.id)).toBe("draft");
	});
});

describe("retirar desde correcciones solicitadas (#496, 2026-12-19)", () => {
	async function changesRequested() {
		const { author, id } = await inReview();
		const curator = await appFor("curator");
		expect(
			(
				await changeStatus(curator.app, id, {
					status: "changes_requested",
					reason: "Falta la licencia de las imágenes",
				})
			).status,
		).toBe(200);
		return { author, curator, id };
	}

	test("el creador vuelve a borrador sin motivo", async () => {
		const { author, id } = await changesRequested();
		expect(
			(await changeStatus(author.app, id, { status: "draft" })).status,
		).toBe(200);
		expect(await lastEvent(id)).toMatchObject({ reason: null });
	});

	test("el curator que pidió las correcciones y el admin necesitan motivo", async () => {
		for (const who of ["curator", "admin"] as const) {
			const { curator, id } = await changesRequested();
			const app = who === "curator" ? curator.app : (await appFor("admin")).app;

			const blank = await changeStatus(app, id, {
				status: "draft",
				reason: "  ",
			});
			expect(blank.status).toBe(400);
			expect(await errorField(blank)).toBe("reason");

			const ok = await changeStatus(app, id, {
				status: "draft",
				reason: "El autor no responde",
			});
			expect(ok.status).toBe(200);
			expect(await lastEvent(id)).toMatchObject({
				action: "withdraw",
				reason: "El autor no responde",
			});
		}
	});

	// 2026-12-22: any curator withdraws, not only the one who asked for the
	// corrections.
	test("otro curator lo devuelve a borrador con motivo y queda en el historial", async () => {
		const { id } = await changesRequested();
		const other = await appFor("curator");

		const blank = await changeStatus(other.app, id, { status: "draft" });
		expect(blank.status).toBe(400);
		expect(await errorField(blank)).toBe("reason");
		expect(await status(id)).toBe("changes_requested");

		const res = await changeStatus(other.app, id, {
			status: "draft",
			reason: "La persona que lo revisaba está de baja",
		});
		expect(res.status).toBe(200);
		expect(await lastEvent(id)).toMatchObject({
			action: "withdraw",
			fromStatus: "changes_requested",
			toStatus: "draft",
			actorId: other.user.id,
			actorRole: "curator",
			reason: "La persona que lo revisaba está de baja",
		});

		// Back in draft it is the author's private work again (#460).
		for (const path of ["", "/editorial"]) {
			const read = await other.app.request(`/api/admin/resources/${id}${path}`);
			expect(read.status).toBe(403);
		}
	});

	test("otro curator abre el recurso y solo se le ofrece volver a borrador", async () => {
		const { id } = await changesRequested();
		const other = await appFor("curator");

		expect((await other.app.request(`/api/admin/resources/${id}`)).status).toBe(
			200,
		);
		const body = (await (
			await other.app.request(`/api/admin/resources/${id}/editorial`)
		).json()) as { allowedActions: { to: string; reason: string }[] };
		expect(body.allowedActions).toMatchObject([
			{ action: "withdraw", to: "draft", reason: "required" },
		]);
		for (const to of ["review", "published", "rejected", "archived"]) {
			const res = await changeStatus(other.app, id, {
				status: to,
				reason: "Transición no permitida",
				checklist: { metadata: true, license: true, accessibility: true },
			});
			expect(res.status).toBe(403);
		}
		expect(await status(id)).toBe("changes_requested");
	});

	test("otro curator no gana la edición, los archivos ni el borrado", async () => {
		const { id } = await changesRequested();
		const { app } = await appFor("curator");
		const base = `/api/admin/resources/${id}`;

		const responses = await Promise.all([
			app.request(base, json("PATCH", { title: "Cambiado por otro curator" })),
			app.request(
				`/api/v1/publish/resources/${id}`,
				json("PUT", { title: "Cambiado por otro curator" }),
			),
			app.request(`${base}/media`),
			app.request(`${base}/media/cualquiera`, { method: "DELETE" }),
			app.request(base, { method: "DELETE" }),
		]);
		expect(responses.map((res) => res.status)).toEqual([
			403, 403, 403, 403, 403,
		]);
		const bulk = (await (
			await app.request(
				"/api/admin/resources/bulk-delete",
				json("POST", { ids: [id] }),
			)
		).json()) as { failed: number };
		expect(bulk.failed).toBe(1);
		expect(await status(id)).toBe("changes_requested");
	});

	test("otro curator también lo retira en lote", async () => {
		const { id } = await changesRequested();
		const other = await appFor("curator");
		const res = (await (
			await other.app.request(
				"/api/admin/resources/bulk-status",
				json("POST", {
					ids: [id],
					status: "draft",
					reason: "Limpieza de la cola",
				}),
			)
		).json()) as { succeeded: number };
		expect(res.succeeded).toBe(1);
		expect(await lastEvent(id)).toMatchObject({
			actorId: other.user.id,
			reason: "Limpieza de la cola",
		});
	});

	test("un editor o un author ajenos siguen sin verlo ni retirarlo", async () => {
		const { id } = await changesRequested();
		for (const role of ["editor", "author"]) {
			const { app } = await appFor(role);
			const responses = [
				await app.request(`/api/admin/resources/${id}`),
				await app.request(`/api/admin/resources/${id}/editorial`),
				await changeStatus(app, id, { status: "draft", reason: "No es mío" }),
			];
			for (const res of responses) {
				expect(res.status).toBe(403);
				expect(await res.json()).toEqual({ error: "Permisos insuficientes" });
			}
		}
		expect(await status(id)).toBe("changes_requested");
	});

	test("el creador que pasa a editor vuelve a borrador y después publica", async () => {
		const { author, id } = await changesRequested();
		await repo.updateUser(getDb().db, author.user.id, { role: "editor" });
		const editor = appForUser({ ...author.user, role: "editor" });

		// There is no shortcut from the corrections to published.
		expect(
			(await changeStatus(editor, id, { status: "published" })).status,
		).toBe(403);
		expect((await changeStatus(editor, id, { status: "draft" })).status).toBe(
			200,
		);
		expect(
			(await changeStatus(editor, id, { status: "published" })).status,
		).toBe(200);
		expect(await lastEvent(id)).toMatchObject({
			action: "publish_direct",
			fromStatus: "draft",
			toStatus: "published",
			actorId: author.user.id,
			actorRole: "editor",
		});
		const published = await repo.getResourceById(getDb().db, id);
		expect(published?.validatedAt).toBeNull();
	});
});

describe("restaurar un archivado (#496, 2026-12-19)", () => {
	test("exige motivo también al curator que lo curó, y queda en el historial", async () => {
		const { curator, id } = await approvedByCurator();
		expect(
			(
				await changeStatus(curator.app, id, {
					status: "archived",
					reason: "Contenido desactualizado",
				})
			).status,
		).toBe(200);

		for (const reason of [undefined, "", "   ", "x".repeat(5001)]) {
			const res = await changeStatus(curator.app, id, {
				status: "draft",
				reason,
			});
			expect(res.status).toBe(400);
			expect(await errorField(res)).toBe("reason");
		}
		expect(await status(id)).toBe("archived");

		const ok = await changeStatus(curator.app, id, {
			status: "draft",
			reason: "Actualizado por el autor",
		});
		expect(ok.status).toBe(200);
		expect(await lastEvent(id)).toMatchObject({
			action: "restore",
			fromStatus: "archived",
			toStatus: "draft",
			actorId: curator.user.id,
			reason: "Actualizado por el autor",
		});
	});

	test("el admin también necesita motivo, aunque el recurso sea suyo", async () => {
		const admin = await appFor("admin");
		const id = await createComplete(admin.app);
		await changeStatus(admin.app, id, { status: "published" });
		await changeStatus(admin.app, id, {
			status: "archived",
			reason: "Archivado",
		});

		const res = await changeStatus(admin.app, id, { status: "draft" });
		expect(res.status).toBe(400);
		expect(await errorField(res)).toBe("reason");
	});
});

describe("archivar desde una denuncia (#496, 2026-12-19)", () => {
	async function reportedPublished() {
		const { curator, id } = await approvedByCurator();
		const reporter = await sessionUser("reader");
		const report = await repo.createReport(getDb().db, {
			resourceId: id,
			reporterId: reporter.id,
			reason: "inappropriate",
		});
		return { curator, id, reportId: report.id };
	}

	test("sin resolución, o solo con espacios, responde 400 y no toca nada", async () => {
		const { curator, id, reportId } = await reportedPublished();

		for (const resolution of [undefined, "", "   "]) {
			const res = await curator.app.request(
				`/api/admin/reports/${reportId}`,
				json("PATCH", {
					status: "resolved",
					resolution,
					actionTaken: "resource_deactivated",
				}),
			);
			expect(res.status).toBe(400);
			expect(await errorField(res)).toBe("resolution");
		}
		expect(await status(id)).toBe("published");
		expect(await repo.getReportById(getDb().db, reportId)).toMatchObject({
			status: "pending",
			actionTaken: null,
		});
	});

	test("con resolución archiva y la guarda como motivo en el historial", async () => {
		const { curator, id, reportId } = await reportedPublished();

		const res = await curator.app.request(
			`/api/admin/reports/${reportId}`,
			json("PATCH", {
				status: "resolved",
				resolution: "  Infringe la licencia  ",
				actionTaken: "resource_deactivated",
			}),
		);

		expect(res.status).toBe(200);
		expect(await status(id)).toBe("archived");
		expect(await lastEvent(id)).toMatchObject({
			action: "archive",
			fromStatus: "published",
			toStatus: "archived",
			actorId: curator.user.id,
			reason: "Infringe la licencia",
			details: { reportId, actionTaken: "resource_deactivated" },
		});
	});

	test("descartar la denuncia sigue sin pedir resolución", async () => {
		const { curator, id, reportId } = await reportedPublished();

		const res = await curator.app.request(
			`/api/admin/reports/${reportId}`,
			json("PATCH", { status: "dismissed", actionTaken: "dismissed" }),
		);

		expect(res.status).toBe(200);
		expect(await status(id)).toBe("published");
	});
});

describe("edición bloqueada al creador mientras está en revisión (#496, 2026-12-19)", () => {
	beforeAll(async () => {
		process.env.UPLOAD_STORAGE_DIR = await mkdtemp(
			path.join(tmpdir(), "procomun-uploads-"),
		);
	});

	async function expectLocked(res: Response) {
		expect(res.status).toBe(403);
		const text = await res.text();
		expect(text).toContain(RESOURCE_IN_REVIEW_EDIT_MESSAGE);
	}

	test("metadatos, etiquetas, adjuntos, .elpx y API de publicación responden 403", async () => {
		const { author, id } = await inReview();
		const media = await repo.createMediaItem(getDb().db, {
			resourceId: id,
			type: "file",
			mimeType: "text/plain",
			url: "/api/v1/uploads/x/content",
			filename: "adjunto.txt",
		});
		const file = () => {
			const form = new FormData();
			form.set("file", new File(["zip"], "proyecto.elpx"));
			return { method: "POST", body: form };
		};

		await expectLocked(
			await author.app.request(
				`/api/admin/resources/${id}`,
				json("PATCH", { title: "Cambio durante la revisión" }),
			),
		);
		await expectLocked(
			await author.app.request(
				`/api/v1/publish/resources/${id}`,
				json("PUT", { title: "Cambio por la API" }),
			),
		);
		await expectLocked(
			await author.app.request(
				`/api/admin/tags/resources/${id}`,
				json("PUT", { labels: ["nueva"] }),
			),
		);
		await expectLocked(
			await author.app.request(`/api/admin/resources/${id}/media/${media.id}`, {
				method: "DELETE",
			}),
		);
		await expectLocked(
			await author.app.request(`/api/admin/elpx/upload/${id}`, file()),
		);
		await expectLocked(
			await author.app.request(`/api/admin/elpx/save/${id}`, file()),
		);
		await expectLocked(
			await author.app.request(
				`/api/admin/elpx/generate/${id}`,
				json("POST", {}),
			),
		);

		const stored = await repo.getResourceById(getDb().db, id);
		expect(stored?.title).toBe(completeResource.title);
		expect(
			(await repo.listMediaItemsForResource(getDb().db, id)).map(
				(item) => item.id,
			),
		).toEqual([media.id]);
	});

	test("tampoco puede subir archivos con tus", async () => {
		const { author, id } = await inReview();
		const res = await author.app.request("/api/uploads", {
			method: "POST",
			headers: {
				"Tus-Resumable": "1.0.0",
				"Upload-Length": "4",
				"Upload-Metadata": `resourceId ${Buffer.from(id).toString("base64")},filename ${Buffer.from("a.txt").toString("base64")}`,
			},
		});
		await expectLocked(res);
		expect(await repo.listUploadSessionsForResource(getDb().db, id)).toEqual(
			[],
		);
	});

	test("tras retirarlo de la revisión vuelve a poder editarlo", async () => {
		const { author, id } = await inReview();
		await changeStatus(author.app, id, { status: "draft" });

		const res = await author.app.request(
			`/api/admin/resources/${id}`,
			json("PATCH", { title: "Corregido tras retirarlo" }),
		);

		expect(res.status).toBe(200);
		expect((await repo.getResourceById(getDb().db, id))?.title).toBe(
			"Corregido tras retirarlo",
		);
	});

	test("curator y admin siguen editando un recurso ajeno en revisión", async () => {
		const { id } = await inReview();
		for (const role of ["curator", "admin"]) {
			const { app } = await appFor(role);
			const res = await app.request(
				`/api/admin/resources/${id}`,
				json("PATCH", { title: `Ajuste de ${role}` }),
			);
			expect(res.status).toBe(200);
		}
		expect(await status(id)).toBe("review");
	});

	// Current behaviour, not a new rule: Jacobo has not decided yet whether a
	// rejected resource is locked too.
	test("un recurso rechazado sigue siendo editable por su creador", async () => {
		const { author, id } = await inReview();
		const curator = await appFor("curator");
		await changeStatus(curator.app, id, {
			status: "rejected",
			reason: "No cumple los criterios",
		});

		const res = await author.app.request(
			`/api/admin/resources/${id}`,
			json("PATCH", { title: "Editado tras el rechazo" }),
		);

		expect(res.status).toBe(200);
		expect(await status(id)).toBe("rejected");
	});
});
