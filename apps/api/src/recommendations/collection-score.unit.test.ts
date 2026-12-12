import { describe, expect, test } from "bun:test";
import {
	type CollectionCandidate,
	collectionTier,
	pickRelatedCollections,
} from "./collection-score.ts";

function candidate(
	id: string,
	signals: Partial<CollectionCandidate["signals"]> = {},
	extra: Partial<CollectionCandidate> = {},
): CollectionCandidate {
	return {
		id,
		slug: id,
		viewCount: 0,
		updatedAt: "2026-01-01T00:00:00Z",
		signals: {
			sharedKnowledgeAreas: 0,
			sharedStages: 0,
			sharedKeywords: 0,
			sameAuthor: false,
			...signals,
		},
		...extra,
	};
}

describe("collectionTier (#610)", () => {
	test("áreas o etapa antes que palabras clave, y estas antes que el autor", () => {
		expect(collectionTier(candidate("a", { sharedKnowledgeAreas: 1 }))).toBe(1);
		expect(collectionTier(candidate("b", { sharedStages: 1 }))).toBe(1);
		expect(collectionTier(candidate("c", { sharedKeywords: 2 }))).toBe(2);
		expect(collectionTier(candidate("d", { sameAuthor: true }))).toBe(3);
		expect(collectionTier(candidate("e"))).toBeNull();
	});
});

describe("pickRelatedCollections (#610)", () => {
	test("ordena por criterio: áreas o etapa, palabras clave, mismo autor", () => {
		const result = pickRelatedCollections(
			[
				candidate("autor", { sameAuthor: true }, { viewCount: 900 }),
				candidate("palabras", { sharedKeywords: 3 }, { viewCount: 500 }),
				candidate("etapa", { sharedStages: 1 }),
				candidate("area", { sharedKnowledgeAreas: 2 }),
			],
			6,
		);
		expect(result.related.map((c) => c.id)).toEqual([
			"area",
			"etapa",
			"palabras",
			"autor",
		]);
		expect(result.related.every((c) => c.reason === "similar")).toBe(true);
	});

	test("dentro del mismo criterio desempatan las visitas", () => {
		const result = pickRelatedCollections(
			[
				candidate("poco", { sharedKeywords: 1 }, { viewCount: 1 }),
				candidate("mucho", { sharedKeywords: 1 }, { viewCount: 50 }),
			],
			6,
		);
		expect(result.related.map((c) => c.id)).toEqual(["mucho", "poco"]);
	});

	test("rellena con las más visitadas cuando no hay bastantes parecidas", () => {
		const result = pickRelatedCollections(
			[
				candidate("parecida", { sharedKnowledgeAreas: 1 }, { viewCount: 0 }),
				candidate("popular", {}, { viewCount: 300 }),
				candidate("media", {}, { viewCount: 20 }),
				candidate("nada", {}, { viewCount: 0 }),
			],
			3,
		);
		expect(result.related.map((c) => [c.id, c.reason])).toEqual([
			["parecida", "similar"],
			["popular", "popular"],
			["media", "popular"],
		]);
	});

	test("sin ninguna parecida, el bloque sale con las más visitadas", () => {
		const result = pickRelatedCollections(
			[
				candidate("b", {}, { viewCount: 5 }),
				candidate("a", {}, { viewCount: 9 }),
			],
			6,
		);
		expect(result.related.map((c) => c.id)).toEqual(["a", "b"]);
	});

	test("como mucho seis relacionadas y cuatro más del mismo autor, sin repetir", () => {
		const pool: CollectionCandidate[] = [];
		for (let i = 0; i < 8; i++) {
			pool.push(
				candidate(`area-${i}`, { sharedKnowledgeAreas: 1 }, { viewCount: i }),
			);
		}
		for (let i = 0; i < 6; i++) {
			pool.push(candidate(`autor-${i}`, { sameAuthor: true }));
		}
		// Una del mismo autor que ya entra en la lista general por su área.
		pool.push(
			candidate(
				"area-autor",
				{ sharedKnowledgeAreas: 5, sameAuthor: true },
				{ viewCount: 0 },
			),
		);

		const result = pickRelatedCollections(pool, 6);
		expect(result.related).toHaveLength(6);
		expect(result.related[0]?.id).toBe("area-autor");
		expect(result.sameAuthor).toHaveLength(4);
		const shown = new Set(result.related.map((c) => c.id));
		expect(result.sameAuthor.every((c) => !shown.has(c.id))).toBe(true);
		expect(result.sameAuthor.every((c) => c.signals.sameAuthor)).toBe(true);
	});

	test("límite cero o negativo no devuelve nada", () => {
		const result = pickRelatedCollections(
			[candidate("a", { sharedKeywords: 1 })],
			0,
		);
		expect(result.related).toEqual([]);
	});
});

test("a igualdad de visitas desempatan la fecha y después el slug", () => {
	const candidates = [
		candidate("z", {}, { updatedAt: null }),
		candidate("b", {}, { updatedAt: "2026-01-02" }),
		candidate("c", {}, { updatedAt: new Date("2026-02-01") }),
		candidate("a", {}, { updatedAt: "2026-01-02" }),
		candidate("d", {}, { updatedAt: "fecha desconocida" }),
	];
	for (const pool of [candidates, candidates.toReversed()]) {
		expect(pickRelatedCollections(pool).related.map((c) => c.id)).toEqual([
			"c",
			"a",
			"b",
			"d",
			"z",
		]);
	}
});

test("en el mismo escalón pesan las áreas y etapas, las palabras clave y la autoría antes de las visitas", () => {
	const candidates = [
		candidate("popular", { sharedKnowledgeAreas: 1 }, { viewCount: 100 }),
		candidate("autor", { sharedKnowledgeAreas: 1, sameAuthor: true }),
		candidate("clave", { sharedStages: 1, sharedKeywords: 1 }),
		candidate("doble", { sharedKnowledgeAreas: 1, sharedStages: 1 }),
	];
	for (const pool of [candidates, candidates.toReversed()]) {
		expect(pickRelatedCollections(pool).related.map((c) => c.id)).toEqual([
			"doble",
			"clave",
			"autor",
			"popular",
		]);
	}
});
