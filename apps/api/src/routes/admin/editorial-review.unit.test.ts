import { describe, expect, test } from "bun:test";
import * as repo from "@procomun/db/repository";
import { Hono } from "hono";
import type { AuthEnv } from "../../auth/middleware.ts";
import { getDb } from "../../db.ts";
import { publicRoutes } from "../public.ts";
import { adminRoutes } from "./index.ts";

// Flujo de revisión editorial (#496, ADR-0049 y adenda 2026-12-14): el author
// envía y reenvía; el curator pide correcciones, rechaza o aprueba con motivo
// y lista de comprobación; el hilo de revisión es privado.

const completeResource = {
	title: "Recurso del flujo de revisión",
	description: "Descripción completa para poder cambiar de estado",
	language: "es",
	license: "cc-by",
	resourceType: "documento",
	author: "Autora de prueba",
	knowledgeAreaIds: ["matematicas"],
};

const checklist = { metadata: true, license: true, accessibility: true };

type App = Hono<AuthEnv>;

async function sessionUser(role: string) {
	const id = `${role}-${crypto.randomUUID()}`;
	const user = { id, role, email: `${id}@local.invalid`, name: `User ${id}` };
	await repo.ensureUser(getDb().db, user);
	return user;
}

/** App con la sesión del usuario indicado (permite simular un cambio de rol). */
async function appForUser(user: {
	id: string;
	role: string;
	email?: string;
	name?: string;
}): Promise<App> {
	const sessionUser = {
		id: user.id,
		role: user.role,
		email: user.email ?? `${user.id}@local.invalid`,
		name: user.name ?? `User ${user.id}`,
	};
	const app = new Hono<AuthEnv>();
	app.use("*", async (c, next) => {
		c.set("user", sessionUser as AuthEnv["Variables"]["user"]);
		c.set("session", { id: "s" } as AuthEnv["Variables"]["session"]);
		await next();
	});
	app.route("/api/admin", adminRoutes);
	app.route("/api/v1", publicRoutes);
	return app;
}

async function appFor(role: string): Promise<App> {
	return appForUser(await sessionUser(role));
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

function comment(app: App, id: string, body: unknown) {
	return app.request(`/api/admin/resources/${id}/review-comments`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});
}

function editorial(app: App, id: string) {
	return app.request(`/api/admin/resources/${id}/editorial`);
}

async function storedResource(id: string) {
	const resource = await repo.getResourceById(getDb().db, id);
	if (!resource) throw new Error("Recurso perdido");
	return resource;
}

describe("PATCH /api/admin/resources/:id/status — revisión del author (#496)", () => {
	test("author envía, curator pide correcciones con motivo y el author reenvía", async () => {
		const author = await appFor("author");
		const id = await createComplete(author);

		expect((await changeStatus(author, id, { status: "review" })).status).toBe(
			200,
		);
		expect((await storedResource(id)).editorialStatus).toBe("review");

		const curator = await appFor("curator");
		const withoutReason = await changeStatus(curator, id, {
			status: "changes_requested",
		});
		expect(withoutReason.status).toBe(400);
		const details = (await withoutReason.json()) as {
			details: { field: string }[];
		};
		expect(details.details[0]?.field).toBe("reason");
		expect((await storedResource(id)).editorialStatus).toBe("review");

		const withReason = await changeStatus(curator, id, {
			status: "changes_requested",
			reason: "Falta la licencia de las imágenes",
		});
		expect(withReason.status).toBe(200);
		expect((await storedResource(id)).editorialStatus).toBe(
			"changes_requested",
		);

		expect((await changeStatus(author, id, { status: "review" })).status).toBe(
			200,
		);
		expect((await storedResource(id)).editorialStatus).toBe("review");
	});

	// Review de #729: un cambio de rol no puede dejar el recurso atrapado en
	// «Correcciones solicitadas». Si el creador pasa a editor, conserva la
	// salida a borrador, pero no gana el envío a revisión (#496, #506).
	test("si el creador pasa a editor en correcciones, puede volver a borrador y no reenviar", async () => {
		const authorUser = await sessionUser("author");
		const author = await appForUser(authorUser);
		const id = await createComplete(author);
		expect((await changeStatus(author, id, { status: "review" })).status).toBe(
			200,
		);

		const curator = await appFor("curator");
		expect(
			(
				await changeStatus(curator, id, {
					status: "changes_requested",
					reason: "Falta la licencia de las imágenes",
				})
			).status,
		).toBe(200);

		// Un admin cambia el rol del creador de author a editor.
		await repo.updateUser(getDb().db, authorUser.id, { role: "editor" });
		const editorCreator = await appForUser({ ...authorUser, role: "editor" });

		const seen = (await (await editorial(editorCreator, id)).json()) as {
			allowedActions: { to: string }[];
		};
		const allowed = seen.allowedActions.map((action) => action.to);
		expect(allowed).toContain("draft");
		expect(allowed).not.toContain("review");

		// El admin tampoco se queda sin salida.
		const admin = await appFor("admin");
		const seenByAdmin = (await (await editorial(admin, id)).json()) as {
			allowedActions: { to: string }[];
		};
		expect(seenByAdmin.allowedActions.map((action) => action.to)).toContain(
			"draft",
		);

		// El editor creador no puede reenviar a revisión...
		expect(
			(await changeStatus(editorCreator, id, { status: "review" })).status,
		).toBe(403);
		// ...pero sí volver a borrador, y queda el evento en el historial.
		expect(
			(await changeStatus(editorCreator, id, { status: "draft" })).status,
		).toBe(200);
		expect((await storedResource(id)).editorialStatus).toBe("draft");
		const events = await repo.listEditorialEvents(getDb().db, id);
		expect(events.at(-1)).toMatchObject({
			action: "withdraw",
			fromStatus: "changes_requested",
			toStatus: "draft",
			actorId: authorUser.id,
			actorRole: "editor",
		});
	});

	test("retirar con un motivo demasiado largo responde 400, no 500", async () => {
		const author = await appFor("author");
		const id = await createComplete(author);
		await changeStatus(author, id, { status: "review" });

		const res = await changeStatus(author, id, {
			status: "draft",
			reason: "x".repeat(5001),
		});

		expect(res.status).toBe(400);
		const body = (await res.json()) as { details: { field: string }[] };
		expect(body.details[0]?.field).toBe("reason");
		expect((await storedResource(id)).editorialStatus).toBe("review");
	});

	// #767: enviar a revisión no pide motivo. Antes el motivo se guardaba sin
	// validar y uno de 5001 caracteres rompía el CHECK de la 0045 con un 500.
	test("un motivo que la transición no pide se descarta, sin 500 ni historial incoherente", async () => {
		const authorUser = await sessionUser("author");
		const author = await appForUser(authorUser);
		const id = await createComplete(author);

		const res = await changeStatus(author, id, {
			status: "review",
			reason: "x".repeat(5001),
		});

		expect(res.status).toBe(200);
		expect((await storedResource(id)).editorialStatus).toBe("review");
		const events = await repo.listEditorialEvents(getDb().db, id);
		expect(events).toHaveLength(1);
		expect(events[0]).toMatchObject({
			action: "submit",
			fromStatus: "draft",
			toStatus: "review",
			actorId: authorUser.id,
			reason: null,
		});
	});

	test("el motivo obligatorio admite 5000 caracteres y rechaza 5001 con 400", async () => {
		const author = await appFor("author");
		const tooLongId = await createComplete(author);
		const okId = await createComplete(author);
		await changeStatus(author, tooLongId, { status: "review" });
		await changeStatus(author, okId, { status: "review" });
		const curator = await appFor("curator");

		const tooLong = await changeStatus(curator, tooLongId, {
			status: "changes_requested",
			reason: "x".repeat(5001),
		});
		expect(tooLong.status).toBe(400);
		const body = (await tooLong.json()) as { details: { field: string }[] };
		expect(body.details[0]?.field).toBe("reason");
		expect((await storedResource(tooLongId)).editorialStatus).toBe("review");
		expect(
			(await repo.listEditorialEvents(getDb().db, tooLongId)).map(
				(event) => event.action,
			),
		).toEqual(["submit"]);

		const ok = await changeStatus(curator, okId, {
			status: "changes_requested",
			reason: "x".repeat(5000),
		});
		expect(ok.status).toBe(200);
		const events = await repo.listEditorialEvents(getDb().db, okId);
		expect(events.at(-1)?.action).toBe("request_changes");
		expect(events.at(-1)?.reason).toHaveLength(5000);
	});

	test("el motivo opcional se guarda si viene y no se exige si falta", async () => {
		const author = await appFor("author");
		const withReason = await createComplete(author);
		const withoutReason = await createComplete(author);
		await changeStatus(author, withReason, { status: "review" });
		await changeStatus(author, withoutReason, { status: "review" });

		expect(
			(
				await changeStatus(author, withReason, {
					status: "draft",
					reason: "x".repeat(5000),
				})
			).status,
		).toBe(200);
		expect(
			(await repo.listEditorialEvents(getDb().db, withReason)).at(-1)?.reason,
		).toHaveLength(5000);

		expect(
			(await changeStatus(author, withoutReason, { status: "draft" })).status,
		).toBe(200);
		expect(
			(await repo.listEditorialEvents(getDb().db, withoutReason)).at(-1),
		).toMatchObject({ action: "withdraw", reason: null });
	});

	test("aprobar exige la lista de comprobación y pone el sello", async () => {
		const author = await appFor("author");
		const id = await createComplete(author);
		await changeStatus(author, id, { status: "review" });

		const curator = await appFor("curator");
		const withoutChecklist = await changeStatus(curator, id, {
			status: "published",
		});
		expect(withoutChecklist.status).toBe(400);
		expect((await storedResource(id)).editorialStatus).toBe("review");

		const approved = await changeStatus(curator, id, {
			status: "published",
			checklist,
		});
		expect(approved.status).toBe(200);
		const resource = await storedResource(id);
		expect(resource.editorialStatus).toBe("published");
		expect(resource.validatedAt).not.toBeNull();
	});

	test("el rechazo es definitivo: ni el author ni el admin lo reenvían", async () => {
		const author = await appFor("author");
		const id = await createComplete(author);
		await changeStatus(author, id, { status: "review" });

		const curator = await appFor("curator");
		expect(
			(
				await changeStatus(curator, id, {
					status: "rejected",
					reason: "Incumple la licencia",
				})
			).status,
		).toBe(200);

		for (const app of [author, await appFor("admin")]) {
			const res = await changeStatus(app, id, { status: "review" });
			expect(res.status).toBe(403);
		}
		expect((await storedResource(id)).editorialStatus).toBe("rejected");
	});

	test("editor y curator no inician la revisión; el editor publica", async () => {
		const editor = await appFor("editor");
		const editorResource = await createComplete(editor);
		expect(
			(await changeStatus(editor, editorResource, { status: "review" })).status,
		).toBe(403);
		expect(
			(await changeStatus(editor, editorResource, { status: "published" }))
				.status,
		).toBe(200);

		const curator = await appFor("curator");
		const curatorResource = await createComplete(curator);
		expect(
			(await changeStatus(curator, curatorResource, { status: "review" }))
				.status,
		).toBe(403);
	});
});

describe("hilo privado de revisión (#496)", () => {
	test("author y curator comentan; un editor ajeno no lo ve", async () => {
		const author = await appFor("author");
		const id = await createComplete(author);
		await changeStatus(author, id, { status: "review" });

		expect(
			(await comment(author, id, { body: "Subo la versión corregida" })).status,
		).toBe(201);
		const curator = await appFor("curator");
		expect(
			(
				await comment(curator, id, {
					body: "Falta el texto alternativo",
					aspect: "accessibility",
				})
			).status,
		).toBe(201);

		const other = await appFor("editor");
		expect((await editorial(other, id)).status).toBe(403);
		expect((await comment(other, id, { body: "Me cuelo" })).status).toBe(403);

		const seen = await editorial(author, id);
		expect(seen.status).toBe(200);
		const body = (await seen.json()) as {
			timeline: { type: string; body?: string; reason?: string }[];
			allowedActions: { to: string }[];
		};
		expect(body.timeline.map((entry) => entry.type)).toContain("comment");
		expect(body.timeline.map((entry) => entry.type)).toContain("event");
		expect(
			body.timeline.some(
				(entry) => entry.body === "Falta el texto alternativo",
			),
		).toBe(true);
		expect(body.allowedActions.map((action) => action.to)).toContain("draft");
	});

	test("valida el comentario y el aspecto", async () => {
		const author = await appFor("author");
		const id = await createComplete(author);
		await changeStatus(author, id, { status: "review" });

		expect((await comment(author, id, { body: "  " })).status).toBe(400);
		expect(
			(await comment(author, id, { body: "Hola", aspect: "inventado" })).status,
		).toBe(400);
	});

	test("los comentarios no salen en la ficha pública", async () => {
		const author = await appFor("author");
		const id = await createComplete(author);
		await changeStatus(author, id, { status: "review" });
		const secret = "Comentario interno que no debe publicarse";
		await comment(author, id, { body: secret });

		const resource = await storedResource(id);
		const publicApp = new Hono<AuthEnv>();
		publicApp.route("/api/v1", publicRoutes);
		const res = await publicApp.request(`/api/v1/resources/${resource.slug}`);
		expect(await res.text()).not.toContain(secret);
	});
});
