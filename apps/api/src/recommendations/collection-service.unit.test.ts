import { describe, expect, test } from "bun:test";
import {
	ensureLegacyImportSystemUser,
	LEGACY_IMPORT_SYSTEM_USER_ID,
} from "@procomun/db/legacy-import";
import * as repo from "@procomun/db/repository";
import { collections, user } from "@procomun/db/schema";
import { eq } from "drizzle-orm";
import { createApp } from "../app.ts";
import { getDb } from "../db.ts";
import {
	getRelatedCollectionsById,
	getRelatedCollectionsBySlug,
} from "./collection-service.ts";

const db = () => getDb().db;
const app = createApp();

function uid() {
	return crypto.randomUUID().slice(0, 8);
}

async function curator(): Promise<string> {
	const id = `curator-${uid()}`;
	await db()
		.insert(user)
		.values({
			id,
			email: `${id}@test.com`,
			emailVerified: true,
			name: `Curadora ${id}`,
			role: "editor",
			isActive: true,
			createdAt: new Date(),
			updatedAt: new Date(),
		});
	return id;
}

async function keyword(): Promise<string> {
	const created = await repo.createCatalogKeyword(db(), {
		label: `Clave 610 ${uid()}`,
		createdBy: "system",
	});
	if (created.status === "invalid") throw new Error("Palabra clave inválida");
	return created.keyword.id;
}

async function collection(
	data: Partial<Parameters<typeof repo.createCollection>[1]> & {
		viewCount?: number;
	} = {},
): Promise<{ id: string; slug: string }> {
	const { viewCount, ...rest } = data;
	const created = await repo.createCollection(db(), {
		title: `Colección 610 ${uid()}`,
		description: "Colección de prueba para relacionadas",
		curatorId: "system",
		editorialStatus: "published",
		visibility: "public",
		...rest,
	});
	if (viewCount !== undefined) {
		await db()
			.update(collections)
			.set({ viewCount })
			.where(eq(collections.id, created.id));
	}
	return created;
}

describe("getRelatedCollectionsById (#610)", () => {
	test("ordena por áreas o etapa, palabras clave y mismo autor; solo publicadas y nunca la actual", async () => {
		const author = await curator();
		const other = await curator();
		const shared = await keyword();
		const seed = await collection({
			curatorId: author,
			knowledgeAreaIds: ["fisica"],
			educationalAreas: [{ categoryId: "bachillerato", optionId: null }],
			keywordIds: [shared],
		});
		const byArea = await collection({
			curatorId: other,
			knowledgeAreaIds: ["fisica"],
		});
		const byStage = await collection({
			curatorId: other,
			educationalAreas: [{ categoryId: "bachillerato", optionId: null }],
		});
		const byKeyword = await collection({
			curatorId: other,
			keywordIds: [shared],
			viewCount: 10_000,
		});
		const byAuthor = await collection({ curatorId: author });
		const draft = await collection({
			curatorId: author,
			knowledgeAreaIds: ["fisica"],
			editorialStatus: "draft",
		});

		const result = await getRelatedCollectionsById(db(), seed.id);
		const ids = result.data.map((c) => c.id);

		expect(ids).not.toContain(seed.id);
		expect(ids).not.toContain(draft.id);
		expect(result.sameAuthor.map((c) => c.id)).not.toContain(draft.id);
		const position = (id: string) => ids.indexOf(id);
		expect(position(byArea.id)).toBeGreaterThanOrEqual(0);
		expect(position(byStage.id)).toBeGreaterThanOrEqual(0);
		expect(position(byKeyword.id)).toBeGreaterThan(position(byArea.id));
		expect(position(byKeyword.id)).toBeGreaterThan(position(byStage.id));
		expect(position(byAuthor.id)).toBeGreaterThan(position(byKeyword.id));
		expect(result.data.find((c) => c.id === byArea.id)?.reason).toBe("similar");
		expect(result.limit).toBe(6);
	});

	test("rellena con las más visitadas si no hay parecidas", async () => {
		const seed = await collection({ curatorId: await curator() });
		const popular = await collection({
			curatorId: await curator(),
			viewCount: 1_000_000,
		});

		const result = await getRelatedCollectionsById(db(), seed.id);
		expect(result.data.length).toBeGreaterThan(0);
		expect(result.data.length).toBeLessThanOrEqual(6);
		const card = result.data.find((c) => c.id === popular.id);
		expect(card?.reason).toBe("popular");
		expect(result.data.map((c) => c.id)).not.toContain(seed.id);
	});

	test("hasta cuatro más del mismo autor, sin repetir las de la lista", async () => {
		const author = await curator();
		const seed = await collection({ curatorId: author });
		for (let i = 0; i < 12; i++) {
			await collection({ curatorId: author });
		}
		const result = await getRelatedCollectionsById(db(), seed.id);
		expect(result.data).toHaveLength(6);
		expect(result.sameAuthor).toHaveLength(4);
		const shown = new Set(result.data.map((c) => c.id));
		for (const card of result.sameAuthor) {
			expect(shown.has(card.id)).toBe(false);
			expect(card.curatorId).toBe(author);
		}
	});

	test("las importadas sin autor real no se emparejan por el usuario del importador", async () => {
		const legacy = LEGACY_IMPORT_SYSTEM_USER_ID;
		await ensureLegacyImportSystemUser(db());
		const seed = await collection({ curatorId: legacy });
		const sibling = await collection({ curatorId: legacy });
		const result = await getRelatedCollectionsById(db(), seed.id);
		expect(result.sameAuthor.map((c) => c.id)).not.toContain(sibling.id);
		const card = result.data.find((c) => c.id === sibling.id);
		if (card) expect(card.reason).toBe("popular");
	});

	test("las tarjetas traen lo que pinta el listado", async () => {
		const area = "quimica";
		const seed = await collection({ knowledgeAreaIds: [area] });
		const related = await collection({
			knowledgeAreaIds: [area],
			coverImageUrl: "/uploads/portada.png",
		});
		const result = await getRelatedCollectionsById(db(), seed.id);
		const card = result.data.find((c) => c.id === related.id);
		expect(card).toMatchObject({
			slug: related.slug,
			coverImageUrl: "/uploads/portada.png",
			curatorName: "System",
			resourceCount: 0,
		});
	});
});

describe("GET /api/v1/collections/:slug/related (#610)", () => {
	test("devuelve las relacionadas de una colección publicada", async () => {
		const seed = await collection({ knowledgeAreaIds: ["biologia"] });
		const related = await collection({ knowledgeAreaIds: ["biologia"] });
		const response = await app.request(
			`/api/v1/collections/${seed.slug}/related`,
		);
		expect(response.status).toBe(200);
		const body = await response.json();
		expect(body.data.map((c: { id: string }) => c.id)).toContain(related.id);
	});

	test("404 si la colección no existe o no está publicada", async () => {
		const draft = await collection({ editorialStatus: "draft" });
		expect(
			(await app.request(`/api/v1/collections/${draft.slug}/related`)).status,
		).toBe(404);
		expect(
			(await app.request("/api/v1/collections/no-existe-610/related")).status,
		).toBe(404);
		expect(await getRelatedCollectionsBySlug(db(), "no-existe-610")).toBeNull();
	});

	test("404 si la colección es privada aunque esté publicada (#670)", async () => {
		const privada = await collection({ visibility: "private" });
		expect(
			(await app.request(`/api/v1/collections/${privada.slug}/related`)).status,
		).toBe(404);
	});

	test("una colección privada no sale en las relacionadas de una pública (#670)", async () => {
		const autora = await curator();
		const seed = await collection({
			knowledgeAreaIds: ["biologia"],
			curatorId: autora,
		});
		const privada = await collection({
			knowledgeAreaIds: ["biologia"],
			curatorId: autora,
			visibility: "private",
			viewCount: 1_000_000,
		});
		const body = await (
			await app.request(`/api/v1/collections/${seed.slug}/related`)
		).json();
		const ids = [...body.data, ...body.sameAuthor].map(
			(c: { id: string }) => c.id,
		);
		expect(ids).not.toContain(privada.id);
	});
});
