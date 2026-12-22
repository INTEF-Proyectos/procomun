import { describe, expect, spyOn, test } from "bun:test";
import * as repo from "@procomun/db/repository";
import {
	activityEvents,
	resources as resourcesTable,
} from "@procomun/db/schema";
import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import type { AuthEnv } from "../../auth/middleware.ts";
import { getDb } from "../../db.ts";
import { adminRoutes } from "./index.ts";

// Filtros del listado y operaciones masivas del panel de recursos (#718).

type App = Hono<AuthEnv>;

async function sessionUser(role: string) {
	const id = `${role}-${crypto.randomUUID()}`;
	const user = { id, role, email: `${id}@local.invalid`, name: `User ${id}` };
	await repo.ensureUser(getDb().db, user);
	return user;
}

function appFor(user: {
	id: string;
	role: string;
	email: string;
	name: string;
}): App {
	const app = new Hono<AuthEnv>();
	app.use("*", async (c, next) => {
		c.set("user", user as AuthEnv["Variables"]["user"]);
		c.set("session", { id: "s" } as AuthEnv["Variables"]["session"]);
		await next();
	});
	app.route("/api/admin", adminRoutes);
	return app;
}

let resourceCounter = 0;

async function createResource(
	createdBy: string,
	partial: {
		title?: string;
		language?: string;
		license?: string;
		resourceType?: string;
		editorialStatus?: string;
		createdAt?: Date;
	} = {},
) {
	resourceCounter += 1;
	const title = partial.title ?? `Recurso ${resourceCounter}`;
	const created = await repo.createResource(getDb().db, {
		title,
		description: "Descripción completa del recurso",
		language: partial.language ?? "es",
		license: partial.license ?? "cc-by",
		resourceType: partial.resourceType ?? "documento",
		author: "Autora de prueba",
		createdBy,
		editorialStatus: partial.editorialStatus ?? "draft",
		knowledgeAreaIds: ["matematicas"],
	});
	if (partial.createdAt) {
		await getDb()
			.db.update(resourcesTable)
			.set({ createdAt: partial.createdAt })
			.where(eq(resourcesTable.id, created.id));
	}
	return created;
}

async function storedStatus(id: string) {
	return (await repo.getResourceById(getDb().db, id))?.editorialStatus;
}

async function bulkStatus(
	app: App,
	body: Record<string, unknown>,
): Promise<Response> {
	return app.request("/api/admin/resources/bulk-status", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});
}

async function bulkDelete(
	app: App,
	body: Record<string, unknown>,
): Promise<Response> {
	return app.request("/api/admin/resources/bulk-delete", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});
}

const checklist = { metadata: true, license: true, accessibility: true };

describe("GET /api/admin/resources — filtros del panel (#718)", () => {
	test("pasa tipo, idioma, licencia, correo del autor y fecha de creación", async () => {
		const admin = await sessionUser("admin");
		const app = appFor(admin);
		await createResource(admin.id, {
			title: "Documento viejo",
			resourceType: "documento",
			language: "es",
			license: "cc-by",
			createdAt: new Date("2026-01-05T10:00:00.000Z"),
		});
		const target = await createResource(admin.id, {
			title: "Vídeo reciente",
			resourceType: "video",
			language: "en",
			license: "cc-by-sa",
			createdAt: new Date("2026-04-10T10:00:00.000Z"),
		});

		const res = await app.request(
			`/api/admin/resources?resourceType=video&language=en&license=cc-by-sa&authorEmail=${encodeURIComponent(admin.email.toUpperCase())}&createdFrom=2026-04-01&createdTo=2026-04-30`,
		);

		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			data: { id: string }[];
			total: number;
		};
		expect(body.total).toBe(1);
		expect(body.data[0]?.id).toBe(target.id);
	});

	// #806: «Validado» is the seal of a published resource, as in the public page.
	test("filtra validados y sin validar, con otros filtros y con paginación", async () => {
		const admin = await sessionUser("admin");
		const app = appFor(admin);
		const add = async (
			editorialStatus: string,
			sealed: boolean,
			language = "es",
		) => {
			const { id } = await createResource(admin.id, {
				editorialStatus,
				language,
			});
			if (sealed) {
				await getDb()
					.db.update(resourcesTable)
					.set({ validatedAt: new Date() })
					.where(eq(resourcesTable.id, id));
			}
			return id;
		};
		const sealedEs = await add("published", true);
		const sealedEn = await add("published", true, "en");
		const plain = await add("published", false);
		const draft = await add("draft", false);
		// A leftover seal in a resource that is not published does not count.
		const archived = await add("archived", true);
		const list = async (query: string) => {
			const res = await app.request(
				`/api/admin/resources?authorEmail=${encodeURIComponent(admin.email)}${query}`,
			);
			const body = (await res.json()) as {
				data: { id: string }[];
				total: number;
			};
			return { ids: body.data.map((row) => row.id).sort(), total: body.total };
		};

		expect(await list("&validation=validated")).toEqual({
			ids: [sealedEs, sealedEn].sort(),
			total: 2,
		});
		expect(await list("&validation=not_validated")).toEqual({
			ids: [plain, draft, archived].sort(),
			total: 3,
		});
		expect((await list("")).total).toBe(5);
		expect(await list("&validation=validated&language=en")).toEqual({
			ids: [sealedEn],
			total: 1,
		});
		const pages = await Promise.all(
			[0, 1].map((offset) =>
				list(`&validation=validated&limit=1&offset=${offset}`),
			),
		);
		expect(pages.map((page) => page.total)).toEqual([2, 2]);
		expect(pages.flatMap((page) => page.ids).sort()).toEqual(
			[sealedEs, sealedEn].sort(),
		);
	});
});

describe("POST /api/admin/resources/bulk-status (#718)", () => {
	test("el curator publica varios recursos en revisión con la lista de comprobación", async () => {
		const curator = await sessionUser("curator");
		const first = await createResource(curator.id, {
			editorialStatus: "review",
		});
		const second = await createResource(curator.id, {
			editorialStatus: "review",
		});
		const app = appFor(curator);

		const res = await bulkStatus(app, {
			ids: [first.id, second.id],
			status: "published",
			checklist,
		});

		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			results: { id: string; ok: boolean; status?: string }[];
			succeeded: number;
			failed: number;
		};
		expect(body.succeeded).toBe(2);
		expect(body.failed).toBe(0);
		expect(body.results.map((r) => r.ok)).toEqual([true, true]);
		expect(await storedStatus(first.id)).toBe("published");
		expect(await storedStatus(second.id)).toBe("published");
	});

	test("sin la lista de comprobación no publica desde revisión y lo dice por recurso", async () => {
		const curator = await sessionUser("curator");
		const res1 = await createResource(curator.id, {
			editorialStatus: "review",
		});
		const app = appFor(curator);

		const res = await bulkStatus(app, {
			ids: [res1.id],
			status: "published",
		});

		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			results: { ok: boolean; error?: string }[];
			succeeded: number;
			failed: number;
		};
		expect(body.succeeded).toBe(0);
		expect(body.failed).toBe(1);
		expect(body.results[0]?.ok).toBe(false);
		expect(body.results[0]?.error).toBe("Validación fallida");
		expect(await storedStatus(res1.id)).toBe("review");
	});

	test("un author no publica su borrador: falla ese recurso y no cambia nada", async () => {
		const author = await sessionUser("author");
		const own = await createResource(author.id);
		const app = appFor(author);

		const res = await bulkStatus(app, {
			ids: [own.id],
			status: "published",
		});

		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			results: { ok: boolean; error?: string }[];
			failed: number;
		};
		expect(body.failed).toBe(1);
		expect(body.results[0]?.error).toBe("Transición no permitida");
		expect(await storedStatus(own.id)).toBe("draft");
	});

	test("no gestiona recursos ajenos aunque el rol pueda publicar", async () => {
		const author = await sessionUser("author");
		const otherAuthor = await sessionUser("author");
		const foreign = await createResource(otherAuthor.id, {
			editorialStatus: "review",
		});
		const app = appFor(author);

		const res = await bulkStatus(app, {
			ids: [foreign.id],
			status: "published",
			checklist,
		});

		const body = (await res.json()) as {
			results: { ok: boolean; error?: string }[];
			failed: number;
		};
		expect(body.failed).toBe(1);
		expect(body.results[0]?.error).toBe("Permisos insuficientes");
		expect(await storedStatus(foreign.id)).toBe("review");
	});

	test("mezcla éxitos y fallos sin abortar el lote", async () => {
		const curator = await sessionUser("curator");
		const ok = await createResource(curator.id, { editorialStatus: "review" });
		const incomplete = await repo.createResource(getDb().db, {
			title: "Sin descripción",
			description: " ",
			language: "es",
			license: "cc-by",
			resourceType: "documento",
			createdBy: curator.id,
			editorialStatus: "review",
		});
		const app = appFor(curator);

		const res = await bulkStatus(app, {
			ids: [ok.id, incomplete.id, "no-existe"],
			status: "published",
			checklist,
		});

		const body = (await res.json()) as {
			results: { id: string; ok: boolean; error?: string }[];
			succeeded: number;
			failed: number;
		};
		expect(body.succeeded).toBe(1);
		expect(body.failed).toBe(2);
		expect(await storedStatus(ok.id)).toBe("published");
		expect(await storedStatus(incomplete.id)).toBe("review");
		expect(body.results.find((r) => r.id === "no-existe")?.error).toBe(
			"Recurso no encontrado",
		);
	});

	test("un estado no válido o un lote vacío responden 400", async () => {
		const curator = await sessionUser("curator");
		const app = appFor(curator);

		expect(
			(await bulkStatus(app, { ids: ["x"], status: "inventado" })).status,
		).toBe(400);
		expect(
			(await bulkStatus(app, { ids: [], status: "published" })).status,
		).toBe(400);
		expect(
			(await bulkStatus(app, { ids: "x", status: "published" })).status,
		).toBe(400);
	});

	// Regresión del merge con #496: el lote comparte el helper individual, así
	// que también exige motivo al archivar y acota el motivo opcional.
	test("archivar un publicado exige motivo y con él archiva", async () => {
		const curator = await sessionUser("curator");
		const published = await createResource(curator.id, {
			editorialStatus: "published",
		});
		const app = appFor(curator);

		const withoutReason = await bulkStatus(app, {
			ids: [published.id],
			status: "archived",
		});
		const bodyWithout = (await withoutReason.json()) as {
			results: { ok: boolean; error?: string }[];
			failed: number;
		};
		expect(bodyWithout.failed).toBe(1);
		expect(bodyWithout.results[0]?.ok).toBe(false);
		expect(bodyWithout.results[0]?.error).toBe("Validación fallida");
		expect(await storedStatus(published.id)).toBe("published");

		const withReason = await bulkStatus(app, {
			ids: [published.id],
			status: "archived",
			reason: "Retirado por revisión editorial",
		});
		const bodyWith = (await withReason.json()) as { succeeded: number };
		expect(bodyWith.succeeded).toBe(1);
		expect(await storedStatus(published.id)).toBe("archived");
	});

	test("el motivo opcional de retirar de revisión se acota a 5000 caracteres", async () => {
		const curator = await sessionUser("curator");
		const inReview = await createResource(curator.id, {
			editorialStatus: "review",
		});
		const app = appFor(curator);

		const tooLong = await bulkStatus(app, {
			ids: [inReview.id],
			status: "draft",
			reason: "x".repeat(5001),
		});
		const bodyTooLong = (await tooLong.json()) as {
			results: { ok: boolean }[];
		};
		expect(bodyTooLong.results[0]?.ok).toBe(false);
		expect(await storedStatus(inReview.id)).toBe("review");

		const ok = await bulkStatus(app, {
			ids: [inReview.id],
			status: "draft",
			reason: "x".repeat(5000),
		});
		expect(((await ok.json()) as { succeeded: number }).succeeded).toBe(1);
		expect(await storedStatus(inReview.id)).toBe("draft");
	});
});

describe("POST /api/admin/resources/bulk-status — datos que la transición no pide (#767)", () => {
	test("publica borrador y revisión sin guardar el motivo ni la lista donde no tocan", async () => {
		const admin = await sessionUser("admin");
		const draft = await createResource(admin.id, { editorialStatus: "draft" });
		const inReview = await createResource(admin.id, {
			editorialStatus: "review",
		});
		const app = appFor(admin);

		const res = await bulkStatus(app, {
			ids: [draft.id, inReview.id],
			status: "published",
			reason: "x".repeat(5001),
			checklist,
		});

		const body = (await res.json()) as { succeeded: number; failed: number };
		expect(body).toMatchObject({ succeeded: 2, failed: 0 });
		const [direct] = await repo.listEditorialEvents(getDb().db, draft.id);
		expect(direct).toMatchObject({
			action: "publish_direct",
			reason: null,
			details: null,
		});
		const [approve] = await repo.listEditorialEvents(getDb().db, inReview.id);
		expect(approve).toMatchObject({
			action: "approve",
			reason: null,
			details: { checklist },
		});
	});
});

describe("POST /api/admin/resources/bulk-delete (#718)", () => {
	test("borra en lote lo que el usuario gestiona y reporta lo que no", async () => {
		const admin = await sessionUser("admin");
		const own = await createResource(admin.id);
		const other = await createResource(admin.id);
		const app = appFor(admin);

		const res = await bulkDelete(app, { ids: [own.id, other.id, "no-existe"] });

		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			results: { id: string; ok: boolean; error?: string }[];
			succeeded: number;
			failed: number;
		};
		expect(body.succeeded).toBe(2);
		expect(body.failed).toBe(1);
		expect(await repo.getResourceById(getDb().db, own.id)).toBeNull();
		expect(await repo.getResourceById(getDb().db, other.id)).toBeNull();
		expect(body.results.find((r) => r.id === "no-existe")?.error).toBe(
			"Recurso no encontrado",
		);
	});

	test("un author no borra recursos ajenos", async () => {
		const author = await sessionUser("author");
		const otherAuthor = await sessionUser("author");
		const foreign = await createResource(otherAuthor.id);
		const app = appFor(author);

		const res = await bulkDelete(app, { ids: [foreign.id] });

		const body = (await res.json()) as {
			results: { ok: boolean; error?: string }[];
			failed: number;
		};
		expect(body.failed).toBe(1);
		expect(body.results[0]?.error).toBe("Permisos insuficientes");
		expect(await repo.getResourceById(getDb().db, foreign.id)).not.toBeNull();
	});
});

// Revisión de #736: una excepción del repositorio en mitad del lote no debe
// cortar el bucle. Lo ya hecho se conserva, el resto se sigue procesando y la
// respuesta dice qué pasó con cada recurso, sin filtrar el error interno.
describe("operaciones masivas con un fallo interno a mitad de lote (#736)", () => {
	type BulkBody = {
		results: { id: string; ok: boolean; error?: string; details?: unknown }[];
		succeeded: number;
		failed: number;
	};

	test("bulk-status: falla el 2.º, el 1.º y el 3.º quedan publicados", async () => {
		const curator = await sessionUser("curator");
		const [first, second, third] = [
			await createResource(curator.id, { editorialStatus: "review" }),
			await createResource(curator.id, { editorialStatus: "review" }),
			await createResource(curator.id, { editorialStatus: "review" }),
		];
		const app = appFor(curator);
		const original = repo.applyEditorialTransition;
		const spy = spyOn(repo, "applyEditorialTransition").mockImplementation(
			(db, input) => {
				if (input.resourceId === second?.id)
					throw new Error("connection reset: detalle interno");
				return original(db, input);
			},
		);
		const errorLog = spyOn(console, "error").mockImplementation(() => {});
		try {
			const res = await bulkStatus(app, {
				ids: [first?.id, second?.id, third?.id],
				status: "published",
				checklist,
			});

			expect(res.status).toBe(200);
			const body = (await res.json()) as BulkBody;
			expect(body.succeeded).toBe(2);
			expect(body.failed).toBe(1);
			expect(body.results.map((r) => [r.id, r.ok])).toEqual([
				[first?.id, true],
				[second?.id, false],
				[third?.id, true],
			]);
			const failure = body.results[1];
			expect(failure?.error).toBe("Error interno");
			expect(JSON.stringify(body)).not.toContain("connection reset");
			expect(errorLog).toHaveBeenCalled();
		} finally {
			spy.mockRestore();
			errorLog.mockRestore();
		}
		expect(await storedStatus(first?.id as string)).toBe("published");
		expect(await storedStatus(second?.id as string)).toBe("review");
		expect(await storedStatus(third?.id as string)).toBe("published");
	});

	test("bulk-status: la validación dentro de la transacción es un fallo de validación, no interno", async () => {
		const curator = await sessionUser("curator");
		const [first, second] = [
			await createResource(curator.id, { editorialStatus: "review" }),
			await createResource(curator.id, { editorialStatus: "review" }),
		];
		const app = appFor(curator);
		const original = repo.applyEditorialTransition;
		const spy = spyOn(repo, "applyEditorialTransition").mockImplementation(
			(db, input) => {
				if (input.resourceId === first?.id)
					throw new repo.EditorialTransitionError({
						valid: false,
						errors: [{ field: "title", message: "El título es obligatorio" }],
					});
				return original(db, input);
			},
		);
		const errorLog = spyOn(console, "error").mockImplementation(() => {});
		try {
			const res = await bulkStatus(app, {
				ids: [first?.id, second?.id],
				status: "published",
				checklist,
			});
			const body = (await res.json()) as BulkBody;
			expect(body.succeeded).toBe(1);
			expect(body.results[0]?.error).toBe("Validación fallida");
			expect(body.results[0]?.details).toEqual([
				{ field: "title", message: "El título es obligatorio" },
			]);
			expect(errorLog).not.toHaveBeenCalled();
		} finally {
			spy.mockRestore();
			errorLog.mockRestore();
		}
		expect(await storedStatus(first?.id as string)).toBe("review");
		expect(await storedStatus(second?.id as string)).toBe("published");
	});

	test("bulk-delete: falla el 2.º, el 1.º y el 3.º quedan borrados", async () => {
		const admin = await sessionUser("admin");
		const [first, second, third] = [
			await createResource(admin.id),
			await createResource(admin.id),
			await createResource(admin.id),
		];
		const app = appFor(admin);
		const original = repo.deleteResource;
		const spy = spyOn(repo, "deleteResource").mockImplementation((db, id) => {
			if (id === second?.id)
				throw new Error("deadlock detected: detalle interno");
			return original(db, id);
		});
		const errorLog = spyOn(console, "error").mockImplementation(() => {});
		try {
			const res = await bulkDelete(app, {
				ids: [first?.id, second?.id, third?.id],
			});

			expect(res.status).toBe(200);
			const body = (await res.json()) as BulkBody;
			expect(body.succeeded).toBe(2);
			expect(body.failed).toBe(1);
			expect(body.results).toEqual([
				{ id: first?.id as string, ok: true },
				{ id: second?.id as string, ok: false, error: "Error interno" },
				{ id: third?.id as string, ok: true },
			]);
			expect(JSON.stringify(body)).not.toContain("deadlock");
			expect(errorLog).toHaveBeenCalled();
		} finally {
			spy.mockRestore();
			errorLog.mockRestore();
		}
		expect(
			await repo.getResourceById(getDb().db, first?.id as string),
		).toBeNull();
		expect(
			await repo.getResourceById(getDb().db, second?.id as string),
		).not.toBeNull();
		expect(
			await repo.getResourceById(getDb().db, third?.id as string),
		).toBeNull();
	});
});

// #768: el borrado individual y el masivo pasan por la misma transacción. Un
// recurso ya borrado no cuenta otro éxito ni deja un segundo evento.
describe("borrado individual y masivo del mismo recurso (#768)", () => {
	test("tras el DELETE, el lote lo da por no encontrado y hay un único evento", async () => {
		const admin = await sessionUser("admin");
		const target = await createResource(admin.id);
		const app = appFor(admin);

		const single = await app.request(`/api/admin/resources/${target.id}`, {
			method: "DELETE",
		});
		expect(single.status).toBe(200);
		expect(await single.json()).toEqual({ id: target.id, deleted: true });

		const again = await app.request(`/api/admin/resources/${target.id}`, {
			method: "DELETE",
		});
		expect(again.status).toBe(404);

		const res = await bulkDelete(app, { ids: [target.id] });
		const body = (await res.json()) as {
			results: { id: string; ok: boolean; error?: string }[];
			succeeded: number;
		};
		expect(body.succeeded).toBe(0);
		expect(body.results).toEqual([
			{ id: target.id, ok: false, error: "Recurso no encontrado" },
		]);

		const events = await getDb()
			.db.select()
			.from(activityEvents)
			.where(
				and(
					eq(activityEvents.resourceId, target.id),
					eq(activityEvents.type, "resource_deleted"),
				),
			);
		expect(events).toHaveLength(1);
	});
});
