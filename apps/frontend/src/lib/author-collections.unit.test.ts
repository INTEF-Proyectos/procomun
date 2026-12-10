import { describe, expect, test } from "bun:test";
import type { CollectionRecord } from "./api-client.ts";
import {
	type AuthorCollectionsSnapshot,
	createAuthorCollectionsLoader,
} from "./author-collections.ts";

interface Page {
	data: CollectionRecord[];
	total: number;
}

function deferred() {
	let resolve!: (value: Page) => void;
	let reject!: (reason: unknown) => void;
	const promise = new Promise<Page>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

function collection(slug: string, curatorId: string): CollectionRecord {
	return {
		id: slug,
		slug,
		title: slug,
		description: "",
		editorialStatus: "published",
		curatorId,
		curatorName: curatorId,
		resourceCount: 1,
	};
}

/** Cada llamada queda pendiente hasta que el test la resuelve. */
function setup() {
	const calls = new Map<string, ReturnType<typeof deferred>>();
	const states: AuthorCollectionsSnapshot[] = [];
	const loader = createAuthorCollectionsLoader(
		(authorId, page) => {
			const call = deferred();
			calls.set(`${authorId}:${page}`, call);
			return call.promise;
		},
		(state) => states.push(state),
		"No se pudieron cargar las colecciones.",
	);
	const last = (): AuthorCollectionsSnapshot => {
		const state = states.at(-1);
		if (!state) throw new Error("sin estados publicados");
		return state;
	};
	return { calls, loader, last };
}

describe("createAuthorCollectionsLoader (#669)", () => {
	test("al pasar de Ana a Bea desaparecen las colecciones de Ana aunque la petición de Bea siga pendiente", async () => {
		const { calls, loader, last } = setup();
		const ana = loader.load("ana", 2);
		calls.get("ana:2")?.resolve({
			data: [collection("de-ana", "ana")],
			total: 8,
		});
		await ana;
		expect(last()).toMatchObject({ authorId: "ana", page: 2, total: 8 });

		const bea = loader.load("bea", 1);
		expect(last()).toEqual({
			authorId: "bea",
			data: [],
			total: 0,
			page: 1,
			error: "",
		});

		calls.get("bea:1")?.resolve({
			data: [collection("de-bea", "bea")],
			total: 1,
		});
		await bea;
		expect(last().data.map((c) => c.slug)).toEqual(["de-bea"]);
	});

	test("si la respuesta de Ana llega después de cambiar a Bea, se descarta", async () => {
		const { calls, loader, last } = setup();
		const ana = loader.load("ana", 1);
		const bea = loader.load("bea", 1);
		calls.get("bea:1")?.resolve({
			data: [collection("de-bea", "bea")],
			total: 1,
		});
		await bea;
		calls.get("ana:1")?.resolve({
			data: [collection("de-ana", "ana")],
			total: 5,
		});
		await ana;
		expect(last()).toMatchObject({ authorId: "bea", total: 1 });
		expect(last().data.map((c) => c.slug)).toEqual(["de-bea"]);
	});

	test("la página 3 sigue visible cuando la respuesta de la 2 llega después", async () => {
		const { calls, loader, last } = setup();
		const second = loader.load("ana", 2);
		const third = loader.load("ana", 3);
		calls.get("ana:3")?.resolve({
			data: [collection("p3", "ana")],
			total: 18,
		});
		await third;
		calls.get("ana:2")?.resolve({
			data: [collection("p2", "ana")],
			total: 18,
		});
		await second;
		expect(last().page).toBe(3);
		expect(last().data.map((c) => c.slug)).toEqual(["p3"]);
	});

	test("el error de una petición atrasada tampoco se aplica", async () => {
		const { calls, loader, last } = setup();
		const second = loader.load("ana", 2);
		const third = loader.load("ana", 3);
		calls.get("ana:3")?.resolve({
			data: [collection("p3", "ana")],
			total: 18,
		});
		await third;
		calls.get("ana:2")?.reject(new Error("red"));
		await second;
		expect(last()).toMatchObject({ page: 3, error: "" });
	});

	test("si falla la última petición muestra el error y conserva al autor", async () => {
		const { calls, loader, last } = setup();
		const ana = loader.load("ana", 1);
		calls.get("ana:1")?.reject(new Error("red"));
		await ana;
		expect(last()).toMatchObject({
			authorId: "ana",
			error: "No se pudieron cargar las colecciones.",
		});
	});

	test("cancel descarta la respuesta pendiente (desmontaje)", async () => {
		const { calls, loader, last } = setup();
		const ana = loader.load("ana", 1);
		const before = last();
		loader.cancel();
		calls.get("ana:1")?.resolve({
			data: [collection("de-ana", "ana")],
			total: 1,
		});
		await ana;
		expect(last()).toBe(before);
	});
});
