import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from "bun:test";
import * as repo from "@procomun/db/repository";
import { activityEvents, faqEntries } from "@procomun/db/schema";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import type { AuthEnv } from "../../auth/middleware.ts";
import { getDb } from "../../db.ts";
import { publicRoutes } from "../public.ts";
import { adminRoutes } from "./index.ts";

const ADMIN_ID = "faq-admin";

function createApp(role: string | null) {
	const app = new Hono<AuthEnv>();
	app.use("*", async (c, next) => {
		const user = role ? { id: role === "admin" ? ADMIN_ID : role, role } : null;
		c.set("user", user as AuthEnv["Variables"]["user"]);
		c.set(
			"session",
			user ? ({ id: "s" } as AuthEnv["Variables"]["session"]) : null,
		);
		await next();
	});
	app.route("/api/admin", adminRoutes);
	app.route("/api/v1", publicRoutes);
	return app;
}

const app = createApp("admin");

function send(method: string, path: string, body?: unknown, target = app) {
	return target.request(`/api/admin/faq${path}`, {
		method,
		headers: { "Content-Type": "application/json" },
		body: body === undefined ? undefined : JSON.stringify(body),
	});
}

async function create(question: string, published = true) {
	const res = await send("POST", "", { question, answer: "Sí.", published });
	expect(res.status).toBe(201);
	return (await res.json()) as repo.FaqEntry;
}

async function publicFaq() {
	const res = await app.request("/api/v1/faq");
	expect(res.status).toBe(200);
	return ((await res.json()) as { data: { id: string; question: string }[] })
		.data;
}

const publicQuestions = async () =>
	(await publicFaq()).map((entry) => entry.question);

describe("preguntas frecuentes (#807)", () => {
	// The database is shared with the rest of the suite: leave it as it was.
	let seeded: repo.FaqEntry[];

	beforeAll(async () => {
		seeded = await repo.listFaqEntries(getDb().db);
		await repo.ensureUser(getDb().db, {
			id: ADMIN_ID,
			email: "faq-admin@local.invalid",
			name: "Admin",
			role: "admin",
		});
	});
	beforeEach(async () => {
		await getDb().db.delete(faqEntries);
	});
	afterAll(async () => {
		await getDb().db.delete(faqEntries);
		await getDb().db.insert(faqEntries).values(seeded);
	});

	test("solo administración puede gestionarlas", async () => {
		const entry = await create("A");
		for (const [role, status] of [
			[null, 401],
			["reader", 403],
			["author", 403],
			["editor", 403],
			["curator", 403],
		] as const) {
			const other = createApp(role);
			const responses = await Promise.all([
				send("GET", "", undefined, other),
				send("POST", "", { question: "X", answer: "Y" }, other),
				send("PATCH", `/${entry.id}`, { published: false }, other),
				send("PUT", "/order", { ids: [entry.id] }, other),
				send("DELETE", `/${entry.id}`, undefined, other),
			]);
			expect(responses.map((res) => res.status)).toEqual(Array(5).fill(status));
		}
		expect(await publicQuestions()).toEqual(["A"]);
	});

	test("lo creado, editado, ocultado y borrado se refleja en la Ayuda", async () => {
		const a = await create("A");
		const b = await create("B");
		await create("Borrador", false);
		expect(await publicQuestions()).toEqual(["A", "B"]);

		const list = await (await send("GET", "")).json();
		expect(
			list.data.map((entry: repo.FaqEntry) => [
				entry.question,
				entry.published,
			]),
		).toEqual([
			["A", true],
			["B", true],
			["Borrador", false],
		]);

		const edited = await send("PATCH", `/${a.id}`, {
			question: " A  editada\n",
			answer: "Línea 1\n<b>Línea 2</b>\u0000 ",
		});
		expect(edited.status).toBe(200);
		// Public: only what the help page shows, and the text as is, not as HTML.
		expect((await publicFaq())[0] as unknown).toEqual({
			id: a.id,
			question: "A editada",
			answer: "Línea 1\n<b>Línea 2</b>",
		});

		await send("PATCH", `/${a.id}`, { published: false });
		expect(await publicQuestions()).toEqual(["B"]);
		await send("PATCH", `/${a.id}`, { published: true });
		expect(await publicQuestions()).toEqual(["A editada", "B"]);

		expect((await send("DELETE", `/${b.id}`)).status).toBe(200);
		expect(await publicQuestions()).toEqual(["A editada"]);
	});

	test("el orden se guarda entero y una lista desfasada da 409 sin cambiar nada", async () => {
		const a = await create("A");
		const b = await create("B");
		const res = await send("PUT", "/order", { ids: [b.id, a.id] });
		expect(res.status).toBe(200);
		expect(
			(await res.json()).data.map((entry: repo.FaqEntry) => entry.question),
		).toEqual(["B", "A"]);

		await create("C");
		const stale = await send("PUT", "/order", { ids: [a.id, b.id] });
		expect(stale.status).toBe(409);
		expect((await stale.json()).error).toContain("ha cambiado");
		expect(await publicQuestions()).toEqual(["B", "A", "C"]);

		for (const body of [
			{},
			{ ids: "a" },
			{ ids: [1] },
			{ ids: [a.id, a.id] },
		]) {
			expect((await send("PUT", "/order", body)).status).toBe(400);
		}
	});

	test("valida los datos con mensajes claros", async () => {
		const cases: [unknown, string][] = [
			[{ answer: "Y" }, "La pregunta es obligatoria"],
			[{ question: "  ", answer: "Y" }, "La pregunta es obligatoria"],
			[{ question: "X", answer: "\n" }, "La respuesta es obligatoria"],
			[
				{ question: "x".repeat(201), answer: "Y" },
				"La pregunta no puede superar los 200 caracteres",
			],
			[
				{ question: "X", answer: "y".repeat(2001) },
				"La respuesta no puede superar los 2000 caracteres",
			],
			[
				{ question: "X", answer: "Y", published: "sí" },
				"Indica si la pregunta está publicada con un valor verdadero o falso",
			],
			[null, "Cuerpo de la petición no válido"],
			[[], "Cuerpo de la petición no válido"],
		];
		for (const [body, error] of cases) {
			const res = await send("POST", "", body);
			expect(res.status).toBe(400);
			expect(await res.json()).toEqual({ error });
		}
		const { id } = await create("x".repeat(200));
		const empty = await send("PATCH", `/${id}`, {});
		expect(empty.status).toBe(400);
		expect((await empty.json()).error).toBe("No hay cambios que guardar");
		const blank = await send("PATCH", `/${id}`, { answer: "" });
		expect(blank.status).toBe(400);
	});

	test("una pregunta que ya no existe da 404", async () => {
		const patch = await send("PATCH", "/no-existe", { published: true });
		expect(patch.status).toBe(404);
		expect((await patch.json()).error).toBe("La pregunta ya no existe");
		expect((await send("DELETE", "/no-existe")).status).toBe(404);
	});

	test("cada cambio queda en la actividad de quien lo hace", async () => {
		await getDb()
			.db.delete(activityEvents)
			.where(eq(activityEvents.userId, ADMIN_ID));
		const { id } = await create("A");
		await send("PATCH", `/${id}`, { published: false });
		await send("PUT", "/order", { ids: [id] });
		await send("DELETE", `/${id}`);
		const events = await getDb()
			.db.select()
			.from(activityEvents)
			.where(eq(activityEvents.userId, ADMIN_ID));
		expect(events.map((event) => event.type).sort()).toEqual([
			"faq_created",
			"faq_deleted",
			"faq_reordered",
			"faq_updated",
		]);
	});
});
