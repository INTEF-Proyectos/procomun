import { expect, test } from "bun:test";
import * as repo from "@procomun/db/repository";
import { resources } from "@procomun/db/schema";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import type { AuthEnv } from "../auth/middleware.ts";
import { getDb } from "../db.ts";
import { publicRoutes } from "../routes/public.ts";

const app = new Hono<AuthEnv>();
app.route("/api/v1", publicRoutes);

// #851: «Más relevantes» y «Recientes» daban la misma lista.
test("ordena por relevancia o por fecha según el parámetro sort", async () => {
	const db = getDb().db;
	const word = `zs${crypto.randomUUID().slice(0, 8)}`;
	const now = Date.now();
	// Del más antiguo al más reciente: título, palabras clave y descripción.
	const fields = [
		{ title: `Uno ${word}` },
		{ title: "Dos", keywords: `algo, ${word}` },
		{ title: "Tres", description: `Trata de ${word}` },
	];
	const ids: string[] = [];
	for (const [index, data] of fields.entries()) {
		const { id } = await repo.createResource(db, {
			description: "Descripción",
			language: "es",
			license: "cc-by",
			resourceType: "documento",
			...data,
		});
		await db
			.update(resources)
			.set({
				editorialStatus: "published",
				validatedAt: new Date(),
				createdAt: new Date(now + index * 60_000),
			})
			.where(eq(resources.id, id));
		ids.push(id);
	}

	const list = async (sort: string) => {
		const res = await app.request(`/api/v1/resources?q=${word}${sort}`);
		const { data } = (await res.json()) as { data: { id: string }[] };
		return data.map((item) => item.id);
	};
	const byDate = ids.toReversed();
	expect(await list("&sort=relevance")).toEqual(ids);
	expect(await list("&sort=recent")).toEqual(byDate);
	// Sin el parámetro, como hasta ahora: por fecha.
	expect(await list("")).toEqual(byDate);
	expect(await list("&sort=otro")).toEqual(byDate);
});
