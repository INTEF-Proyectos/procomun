import { describe, expect, spyOn, test } from "bun:test";
import * as repo from "@procomun/db/repository";
import { Hono } from "hono";
import type { AuthEnv } from "../../auth/middleware.ts";
import { getDb } from "../../db.ts";
import { socialRoutes } from "../social.ts";
import { adminRoutes } from "./index.ts";

function createApp(mockUser: Record<string, unknown> | null = null) {
	const app = new Hono<AuthEnv>();
	app.use("*", async (c, next) => {
		c.set("user", mockUser as AuthEnv["Variables"]["user"]);
		c.set(
			"session",
			mockUser ? ({ id: "s" } as AuthEnv["Variables"]["session"]) : null,
		);
		await next();
	});
	app.route("/api/admin", adminRoutes);
	app.route("/api/v1", socialRoutes);
	return app;
}

const validResource = {
	title: "Report Test Resource",
	description: "Resource for report tests",
	language: "es",
	license: "cc-by",
	resourceType: "documento",
	author: "Autora de prueba",
	// #448: hace falta un área para enviar a revisión o publicar.
	knowledgeAreaIds: ["matematicas"],
};

async function createPublishedResource(app: ReturnType<typeof createApp>) {
	const res = await app.request("/api/admin/resources", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(validResource),
	});
	const body = (await res.json()) as { id: string; slug: string };

	await app.request(`/api/admin/resources/${body.id}/status`, {
		method: "PATCH",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ status: "review" }),
	});
	await app.request(`/api/admin/resources/${body.id}/status`, {
		method: "PATCH",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ status: "published" }),
	});

	return body;
}

const adminApp = createApp({ id: "1", role: "admin", name: "Admin" });
const curatorApp = createApp({ id: "1", role: "curator", name: "Curator" });
const authorApp = createApp({ id: "1", role: "author", name: "Author" });
const anonApp = createApp(null);

describe("Reports — Public submission", () => {
	test("POST /resources/:slug/report → 201 with valid reason", async () => {
		const { slug } = await createPublishedResource(adminApp);
		const res = await adminApp.request(`/api/v1/resources/${slug}/report`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				reason: "spam",
				description: "This is spam content",
			}),
		});
		expect(res.status).toBe(201);
		const body = (await res.json()) as { id: string };
		expect(body.id).toBeDefined();
	});

	test("POST /resources/:slug/report → 400 with invalid reason", async () => {
		const { slug } = await createPublishedResource(adminApp);
		const res = await adminApp.request(`/api/v1/resources/${slug}/report`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ reason: "invalid_reason" }),
		});
		expect(res.status).toBe(400);
	});

	test("POST /resources/:slug/report → 401 without auth", async () => {
		const { slug } = await createPublishedResource(adminApp);
		const res = await anonApp.request(`/api/v1/resources/${slug}/report`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ reason: "copyright" }),
		});
		expect(res.status).toBe(401);
	});

	test("POST /resources/:slug/report → 404 non-existent resource", async () => {
		const res = await adminApp.request(
			"/api/v1/resources/no-existe-xyz/report",
			{
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ reason: "spam" }),
			},
		);
		expect(res.status).toBe(404);
	});
});

describe("Reports — Admin management", () => {
	test("GET /api/admin/reports → 200 for curator", async () => {
		const res = await curatorApp.request("/api/admin/reports");
		expect(res.status).toBe(200);
		const body = (await res.json()) as { data: unknown[]; total: number };
		expect(body.data).toBeDefined();
		expect(typeof body.total).toBe("number");
	});

	test("GET /api/admin/reports → 403 for author", async () => {
		const res = await authorApp.request("/api/admin/reports");
		expect(res.status).toBe(403);
	});

	test("GET /api/admin/reports → 401 without auth", async () => {
		const res = await anonApp.request("/api/admin/reports");
		expect(res.status).toBe(401);
	});

	test("Full workflow: submit → list → update status", async () => {
		const { slug } = await createPublishedResource(adminApp);

		// Submit report
		const submitRes = await adminApp.request(
			`/api/v1/resources/${slug}/report`,
			{
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					reason: "inappropriate",
					description: "Offensive content",
				}),
			},
		);
		expect(submitRes.status).toBe(201);
		const { id: reportId } = (await submitRes.json()) as { id: string };

		// List reports — should contain the new one
		const listRes = await curatorApp.request(
			"/api/admin/reports?status=pending",
		);
		expect(listRes.status).toBe(200);
		const listBody = (await listRes.json()) as {
			data: { id: string }[];
			total: number;
		};
		expect(listBody.data.some((r) => r.id === reportId)).toBe(true);

		// Get report detail
		const detailRes = await curatorApp.request(
			`/api/admin/reports/${reportId}`,
		);
		expect(detailRes.status).toBe(200);
		const detail = (await detailRes.json()) as {
			id: string;
			status: string;
			reason: string;
		};
		expect(detail.status).toBe("pending");
		expect(detail.reason).toBe("inappropriate");

		// Update to in_review
		const updateRes = await curatorApp.request(
			`/api/admin/reports/${reportId}`,
			{
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ status: "in_review" }),
			},
		);
		expect(updateRes.status).toBe(200);
		const updated = (await updateRes.json()) as {
			status: string;
			moderatorId: string;
		};
		expect(updated.status).toBe("in_review");
		expect(updated.moderatorId).toBe("1");

		// Resolve
		const resolveRes = await curatorApp.request(
			`/api/admin/reports/${reportId}`,
			{
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					status: "resolved",
					resolution: "Content removed",
					actionTaken: "resource_deactivated",
				}),
			},
		);
		expect(resolveRes.status).toBe(200);
		const resolved = (await resolveRes.json()) as {
			status: string;
			resolvedAt: string;
		};
		expect(resolved.status).toBe("resolved");
		expect(resolved.resolvedAt).toBeDefined();
	});

	// Review de #729: archivar desde una denuncia es una decisión editorial y
	// deja constancia en el historial, con su actor y su motivo, en la misma
	// transacción que resuelve la denuncia.
	test("desactivar un recurso desde una denuncia lo registra en el historial", async () => {
		const { id: resourceId, slug } = await createPublishedResource(adminApp);
		const submitRes = await adminApp.request(
			`/api/v1/resources/${slug}/report`,
			{
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ reason: "inappropriate" }),
			},
		);
		const { id: reportId } = (await submitRes.json()) as { id: string };

		const before = await repo.listEditorialEvents(getDb().db, resourceId);
		expect(before.some((event) => event.toStatus === "archived")).toBe(false);

		const reason = "Contenido inapropiado retirado de la plataforma";
		const resolveRes = await curatorApp.request(
			`/api/admin/reports/${reportId}`,
			{
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					status: "resolved",
					resolution: reason,
					actionTaken: "resource_deactivated",
				}),
			},
		);
		expect(resolveRes.status).toBe(200);

		expect(
			(await repo.getResourceById(getDb().db, resourceId))?.editorialStatus,
		).toBe("archived");
		const events = await repo.listEditorialEvents(getDb().db, resourceId);
		expect(events.at(-1)).toMatchObject({
			action: "archive",
			fromStatus: "published",
			toStatus: "archived",
			actorId: "1",
			actorRole: "curator",
			reason,
		});
	});

	test("si falla el historial, no se archiva el recurso ni se resuelve la denuncia", async () => {
		const { id: resourceId, slug } = await createPublishedResource(adminApp);
		const submitRes = await adminApp.request(
			`/api/v1/resources/${slug}/report`,
			{
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ reason: "spam" }),
			},
		);
		const { id: reportId } = (await submitRes.json()) as { id: string };

		const spy = spyOn(repo, "recordEditorialEvent").mockImplementation(() => {
			throw new Error("fallo forzado");
		});
		try {
			const res = await curatorApp.request(`/api/admin/reports/${reportId}`, {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					status: "resolved",
					resolution: "Retirado",
					actionTaken: "resource_deactivated",
				}),
			});
			expect(res.status).toBe(500);
		} finally {
			spy.mockRestore();
		}

		expect(
			(await repo.getResourceById(getDb().db, resourceId))?.editorialStatus,
		).toBe("published");
		const report = await curatorApp.request(`/api/admin/reports/${reportId}`);
		expect(await report.json()).toMatchObject({
			status: "pending",
			actionTaken: null,
		});
	});

	// Review de #729: rechazado es terminal, pero archivar desde una denuncia
	// lo reabría (archived → draft). La denuncia se resuelve y el rechazo se
	// conserva.
	test("resolver una denuncia no reabre un recurso rechazado", async () => {
		const { id: resourceId, slug } = await createPublishedResource(adminApp);
		const submitRes = await adminApp.request(
			`/api/v1/resources/${slug}/report`,
			{
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ reason: "inappropriate" }),
			},
		);
		const { id: reportId } = (await submitRes.json()) as { id: string };

		// La denuncia se presentó estando publicado; después el recurso se
		// rechazó, que es un estado sin salidas.
		await repo.updateEditorialStatus(getDb().db, resourceId, "rejected", "1");
		const eventsBefore = await repo.listEditorialEvents(getDb().db, resourceId);

		const resolveRes = await curatorApp.request(
			`/api/admin/reports/${reportId}`,
			{
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					status: "resolved",
					resolution: "Contenido retirado",
					actionTaken: "resource_deactivated",
				}),
			},
		);
		expect(resolveRes.status).toBe(200);
		expect(await resolveRes.json()).toMatchObject({ status: "resolved" });

		expect(
			(await repo.getResourceById(getDb().db, resourceId))?.editorialStatus,
		).toBe("rejected");
		expect(await repo.listEditorialEvents(getDb().db, resourceId)).toHaveLength(
			eventsBefore.length,
		);
	});

	// Review de #729: la resolución se copia al motivo del evento y el CHECK de
	// la 0045 lo limita a 5000 caracteres. El límite se valida antes de escribir.
	test("una resolución de 5000 caracteres se acepta al desactivar", async () => {
		const { id: resourceId, slug } = await createPublishedResource(adminApp);
		const submitRes = await adminApp.request(
			`/api/v1/resources/${slug}/report`,
			{
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ reason: "spam" }),
			},
		);
		const { id: reportId } = (await submitRes.json()) as { id: string };

		const resolution = "a".repeat(5000);
		const resolveRes = await curatorApp.request(
			`/api/admin/reports/${reportId}`,
			{
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					status: "resolved",
					resolution,
					actionTaken: "resource_deactivated",
				}),
			},
		);
		expect(resolveRes.status).toBe(200);

		const events = await repo.listEditorialEvents(getDb().db, resourceId);
		expect(events.at(-1)?.reason).toBe(resolution);
	});

	test("una resolución de 5001 caracteres devuelve error de campo sin desactivar", async () => {
		const { id: resourceId, slug } = await createPublishedResource(adminApp);
		const submitRes = await adminApp.request(
			`/api/v1/resources/${slug}/report`,
			{
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ reason: "spam" }),
			},
		);
		const { id: reportId } = (await submitRes.json()) as { id: string };

		const resolveRes = await curatorApp.request(
			`/api/admin/reports/${reportId}`,
			{
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					status: "resolved",
					resolution: "a".repeat(5001),
					actionTaken: "resource_deactivated",
				}),
			},
		);
		expect(resolveRes.status).toBe(400);
		const body = (await resolveRes.json()) as {
			error: string;
			details?: Array<{ field: string; message: string }>;
		};
		expect(body.details?.[0]?.field).toBe("resolution");

		expect(
			(await repo.getResourceById(getDb().db, resourceId))?.editorialStatus,
		).toBe("published");
		const report = await curatorApp.request(`/api/admin/reports/${reportId}`);
		expect(await report.json()).toMatchObject({
			status: "pending",
			actionTaken: null,
		});
	});

	test("PATCH /api/admin/reports/:id → 404 for non-existent", async () => {
		const res = await curatorApp.request("/api/admin/reports/non-existent-id", {
			method: "PATCH",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ status: "dismissed" }),
		});
		expect(res.status).toBe(404);
	});

	test("la denuncia de un recurso no admite acciones de colección", async () => {
		const { slug } = await createPublishedResource(adminApp);
		const submitRes = await adminApp.request(
			`/api/v1/resources/${slug}/report`,
			{
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ reason: "spam" }),
			},
		);
		const { id: reportId } = (await submitRes.json()) as { id: string };

		const res = await curatorApp.request(`/api/admin/reports/${reportId}`, {
			method: "PATCH",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				status: "resolved",
				actionTaken: "collection_deactivated",
			}),
		});
		expect(res.status).toBe(400);
	});

	test("PATCH /api/admin/reports/:id → 400 for invalid status", async () => {
		const { slug } = await createPublishedResource(adminApp);

		const submitRes = await adminApp.request(
			`/api/v1/resources/${slug}/report`,
			{
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ reason: "broken_link" }),
			},
		);
		const { id: reportId } = (await submitRes.json()) as { id: string };

		const res = await curatorApp.request(`/api/admin/reports/${reportId}`, {
			method: "PATCH",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ status: "invalid_status" }),
		});
		expect(res.status).toBe(400);
	});
});

// Issue #539: las colecciones se denuncian igual que los recursos y salen en
// la misma cola de moderación.
async function createCollection(
	app: ReturnType<typeof createApp>,
	editorialStatus: "draft" | "published",
) {
	const res = await app.request("/api/admin/collections", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({
			title: `Colección denunciable ${crypto.randomUUID()}`,
			description: "Colección para probar las denuncias",
			editorialStatus,
			// #613: solo se denuncia una colección pública.
			visibility: "public",
		}),
	});
	expect(res.status).toBe(201);
	return (await res.json()) as { id: string; slug: string };
}

async function reportCollection(
	app: ReturnType<typeof createApp>,
	slug: string,
	body: Record<string, unknown>,
) {
	return app.request(`/api/v1/collections/${slug}/report`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});
}

describe("Reports — Colecciones", () => {
	test("POST /collections/:slug/report → 201 con un motivo válido", async () => {
		const { slug } = await createCollection(adminApp, "published");
		const res = await reportCollection(authorApp, slug, {
			reason: "inappropriate",
			description: "La portada es ofensiva",
		});
		expect(res.status).toBe(201);
		expect(((await res.json()) as { id: string }).id).toBeDefined();
	});

	test("POST /collections/:slug/report → 400 con un motivo inválido", async () => {
		const { slug } = await createCollection(adminApp, "published");
		const res = await reportCollection(authorApp, slug, { reason: "nope" });
		expect(res.status).toBe(400);
	});

	test("POST /collections/:slug/report → 401 sin sesión", async () => {
		const { slug } = await createCollection(adminApp, "published");
		const res = await reportCollection(anonApp, slug, { reason: "spam" });
		expect(res.status).toBe(401);
	});

	test("POST /collections/:slug/report → 404 si no existe o no está publicada", async () => {
		const draft = await createCollection(adminApp, "draft");
		expect(
			(await reportCollection(authorApp, draft.slug, { reason: "spam" }))
				.status,
		).toBe(404);
		expect(
			(await reportCollection(authorApp, "no-existe-xyz", { reason: "spam" }))
				.status,
		).toBe(404);
	});

	test("sale en la cola con su colección y se resuelve archivándola", async () => {
		const collection = await createCollection(adminApp, "published");
		const submitRes = await reportCollection(authorApp, collection.slug, {
			reason: "spam",
		});
		const { id: reportId } = (await submitRes.json()) as { id: string };

		const listRes = await curatorApp.request(
			`/api/admin/reports?collectionId=${collection.id}`,
		);
		const list = (await listRes.json()) as {
			data: Array<{
				id: string;
				resourceId: string | null;
				collectionId: string | null;
				collectionTitle: string | null;
				collectionSlug: string | null;
			}>;
			total: number;
		};
		expect(list.total).toBe(1);
		expect(list.data[0]).toMatchObject({
			id: reportId,
			resourceId: null,
			collectionId: collection.id,
			collectionSlug: collection.slug,
		});
		expect(list.data[0]?.collectionTitle).toContain("Colección denunciable");

		// La cola general también la incluye, junto a las de recursos.
		const allRes = await curatorApp.request("/api/admin/reports?limit=100");
		const all = (await allRes.json()) as { data: Array<{ id: string }> };
		expect(all.data.some((r) => r.id === reportId)).toBe(true);

		// Una acción de recurso no vale para una colección.
		const wrong = await curatorApp.request(`/api/admin/reports/${reportId}`, {
			method: "PATCH",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				status: "resolved",
				actionTaken: "resource_deleted",
			}),
		});
		expect(wrong.status).toBe(400);

		const resolveRes = await curatorApp.request(
			`/api/admin/reports/${reportId}`,
			{
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					status: "resolved",
					actionTaken: "collection_deactivated",
				}),
			},
		);
		expect(resolveRes.status).toBe(200);
		const resolved = (await resolveRes.json()) as {
			status: string;
			actionTaken: string;
		};
		expect(resolved).toMatchObject({
			status: "resolved",
			actionTaken: "collection_deactivated",
		});

		const after = await adminApp.request(
			`/api/admin/collections/${collection.id}`,
		);
		const archived = (await after.json()) as { editorialStatus: string };
		expect(archived.editorialStatus).toBe("archived");
	});

	test("resolver con collection_deleted borra la colección y su denuncia", async () => {
		const collection = await createCollection(adminApp, "published");
		const submitRes = await reportCollection(authorApp, collection.slug, {
			reason: "copyright",
		});
		const { id: reportId } = (await submitRes.json()) as { id: string };

		const res = await curatorApp.request(`/api/admin/reports/${reportId}`, {
			method: "PATCH",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				status: "resolved",
				actionTaken: "collection_deleted",
			}),
		});
		expect(res.status).toBe(200);
		const after = await adminApp.request(
			`/api/admin/collections/${collection.id}`,
		);
		expect(after.status).toBe(404);
	});

	// Review de #585: la colección puede volver a borrador entre la denuncia y
	// su resolución. Otro curator no gestiona ese borrador (#538), tampoco desde
	// la cola de denuncias.
	test("otro curator no actúa sobre una colección que volvió a borrador", async () => {
		const collection = await createCollection(adminApp, "published");
		const submitRes = await reportCollection(authorApp, collection.slug, {
			reason: "spam",
		});
		const { id: reportId } = (await submitRes.json()) as { id: string };

		const toDraft = await adminApp.request(
			`/api/admin/collections/${collection.id}`,
			{
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ editorialStatus: "draft" }),
			},
		);
		expect(toDraft.status).toBe(200);

		const otherCurator = createApp({
			id: "otro-curator",
			role: "curator",
			name: "Otro curator",
		});
		for (const actionTaken of [
			"collection_deactivated",
			"collection_deleted",
		]) {
			const res = await otherCurator.request(`/api/admin/reports/${reportId}`, {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ status: "resolved", actionTaken }),
			});
			expect(res.status).toBe(403);
		}

		const report = await curatorApp.request(`/api/admin/reports/${reportId}`);
		expect(((await report.json()) as { status: string }).status).toBe(
			"pending",
		);
		const after = await adminApp.request(
			`/api/admin/collections/${collection.id}`,
		);
		expect(
			((await after.json()) as { editorialStatus: string }).editorialStatus,
		).toBe("draft");
	});

	// Review de #585: la resolución y la acción van juntas. Si falla la acción,
	// la denuncia no queda resuelta con la colección aún publicada.
	test("si falla la acción, la denuncia conserva su estado", async () => {
		const collection = await createCollection(adminApp, "published");
		const submitRes = await reportCollection(authorApp, collection.slug, {
			reason: "spam",
		});
		const { id: reportId } = (await submitRes.json()) as { id: string };

		const spy = spyOn(repo, "updateCollection").mockImplementation(() => {
			throw new Error("fallo forzado");
		});
		try {
			const res = await curatorApp.request(`/api/admin/reports/${reportId}`, {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					status: "resolved",
					actionTaken: "collection_deactivated",
				}),
			});
			expect(res.status).toBe(500);
		} finally {
			spy.mockRestore();
		}

		const report = await curatorApp.request(`/api/admin/reports/${reportId}`);
		const body = (await report.json()) as {
			status: string;
			actionTaken: string | null;
		};
		expect(body).toMatchObject({ status: "pending", actionTaken: null });
		const after = await adminApp.request(
			`/api/admin/collections/${collection.id}`,
		);
		expect(
			((await after.json()) as { editorialStatus: string }).editorialStatus,
		).toBe("published");
	});

	// Review de #585 (P1): el permiso se comprueba dentro de la transacción, con
	// la fila bloqueada. Si la colección pasa a borrador justo tras leer la
	// denuncia, la acción no se aplica.
	test("si la colección vuelve a borrador durante la resolución, 403 sin cambios", async () => {
		const collection = await createCollection(adminApp, "published");
		const submitRes = await reportCollection(authorApp, collection.slug, {
			reason: "spam",
		});
		const { id: reportId } = (await submitRes.json()) as { id: string };

		const real = repo.getReportById;
		const spy = spyOn(repo, "getReportById").mockImplementationOnce(
			async (db, id) => {
				const r = await real(db, id);
				await repo.updateCollection(db, collection.id, {
					editorialStatus: "draft",
				});
				return r;
			},
		);
		const otherCurator = createApp({
			id: "otro-curator",
			role: "curator",
			name: "Otro curator",
		});
		try {
			const res = await otherCurator.request(`/api/admin/reports/${reportId}`, {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					status: "resolved",
					actionTaken: "collection_deleted",
				}),
			});
			expect(res.status).toBe(403);
		} finally {
			spy.mockRestore();
		}
		const report = await curatorApp.request(`/api/admin/reports/${reportId}`);
		expect(((await report.json()) as { status: string }).status).toBe(
			"pending",
		);
		const after = await adminApp.request(
			`/api/admin/collections/${collection.id}`,
		);
		expect(after.status).toBe(200);
	});
});

// Review de #661: una denuncia sobre una colección que pasa a privada solo la
// ven y la atienden quienes pueden gestionar la colección (su dueño y el
// admin), como en el resto del backoffice.
describe("Reports — colección que pasa a privada (#613)", () => {
	const otherCurator = createApp({
		id: "otro-curator-661",
		role: "curator",
		name: "Otro curator",
	});

	async function reportedThenPrivate() {
		const collection = await createCollection(adminApp, "published");
		const submitRes = await reportCollection(authorApp, collection.slug, {
			reason: "spam",
		});
		const { id: reportId } = (await submitRes.json()) as { id: string };
		const privatize = await adminApp.request(
			`/api/admin/collections/${collection.id}`,
			{
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					visibility: "private",
					title: "Título nuevo y privado #661",
				}),
			},
		);
		expect(privatize.status).toBe(200);
		return { collection, reportId };
	}

	test("otro curator no la ve en el listado, ni en el total, ni en el detalle", async () => {
		const { collection, reportId } = await reportedThenPrivate();

		const filtered = await otherCurator.request(
			`/api/admin/reports?collectionId=${collection.id}`,
		);
		expect(filtered.status).toBe(200);
		const filteredBody = (await filtered.json()) as {
			data: unknown[];
			total: number;
		};
		expect(filteredBody.data).toHaveLength(0);
		expect(filteredBody.total).toBe(0);

		const all = await otherCurator.request("/api/admin/reports?limit=100");
		const allBody = (await all.json()) as {
			data: Array<{ id: string; collectionTitle: string | null }>;
		};
		expect(allBody.data.some((r) => r.id === reportId)).toBe(false);
		expect(allBody.data.some((r) => r.collectionTitle?.includes("#661"))).toBe(
			false,
		);

		const detail = await otherCurator.request(`/api/admin/reports/${reportId}`);
		expect(detail.status).toBe(403);
		expect(await detail.text()).not.toContain("#661");
	});

	test("otro curator no la actualiza aunque no lleve acción; la denuncia sigue pendiente", async () => {
		const { reportId } = await reportedThenPrivate();
		for (const body of [
			{ status: "in_review" },
			{ status: "resolved", resolution: "Sin acción" },
			{ status: "dismissed", actionTaken: "dismissed" },
		]) {
			const res = await otherCurator.request(`/api/admin/reports/${reportId}`, {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(body),
			});
			expect(res.status).toBe(403);
		}
		const report = await adminApp.request(`/api/admin/reports/${reportId}`);
		expect(await report.json()).toMatchObject({
			status: "pending",
			moderatorId: null,
		});
	});

	test("el admin conserva el acceso: la ve, la cuenta y la resuelve", async () => {
		const { collection, reportId } = await reportedThenPrivate();
		const list = await adminApp.request(
			`/api/admin/reports?collectionId=${collection.id}`,
		);
		const listBody = (await list.json()) as {
			data: Array<{ id: string; collectionTitle: string }>;
			total: number;
		};
		expect(listBody.total).toBe(1);
		expect(listBody.data[0]?.collectionTitle).toBe(
			"Título nuevo y privado #661",
		);
		expect(
			(await adminApp.request(`/api/admin/reports/${reportId}`)).status,
		).toBe(200);
		const res = await adminApp.request(`/api/admin/reports/${reportId}`, {
			method: "PATCH",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ status: "resolved", resolution: "Revisada" }),
		});
		expect(res.status).toBe(200);
		expect(((await res.json()) as { status: string }).status).toBe("resolved");
	});

	test("si pasa a privada durante la actualización, 403 sin cambios", async () => {
		const collection = await createCollection(adminApp, "published");
		const submitRes = await reportCollection(authorApp, collection.slug, {
			reason: "spam",
		});
		const { id: reportId } = (await submitRes.json()) as { id: string };

		const real = repo.getReportById;
		const spy = spyOn(repo, "getReportById").mockImplementationOnce(
			async (db, id) => {
				const r = await real(db, id);
				await repo.updateCollection(db, collection.id, {
					visibility: "private",
				});
				return r;
			},
		);
		try {
			const res = await otherCurator.request(`/api/admin/reports/${reportId}`, {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ status: "in_review" }),
			});
			expect(res.status).toBe(403);
		} finally {
			spy.mockRestore();
		}
		const report = await adminApp.request(`/api/admin/reports/${reportId}`);
		expect(((await report.json()) as { status: string }).status).toBe(
			"pending",
		);
	});
});
