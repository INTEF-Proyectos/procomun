import { describe, expect, test } from "bun:test";
import type { PublicAuthor, Resource } from "./api-client.ts";
import {
	type AuthorProfilePage,
	type AuthorProfileSnapshot,
	createAuthorProfileLoader,
	selectAuthorProfileView,
} from "./author-profile.ts";

function author(id: string, name = id): PublicAuthor {
	return { id, name, image: null };
}

function resource(id: string, createdBy: string): Resource {
	return {
		id,
		slug: id,
		title: id,
		description: "",
		language: "es",
		license: "cc-by",
		resourceType: "proyecto",
		keywords: null,
		author: null,
		publisher: null,
		editorialStatus: "published",
		createdBy,
		createdByName: createdBy,
		createdAt: null,
		updatedAt: null,
		deletedAt: null,
	};
}

function deferred() {
	let resolve!: (value: AuthorProfilePage | null) => void;
	let reject!: (reason: unknown) => void;
	const promise = new Promise<AuthorProfilePage | null>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

/** Cada llamada queda pendiente hasta que el test la resuelve. */
function setup() {
	const calls = new Map<string, ReturnType<typeof deferred>>();
	const states: AuthorProfileSnapshot[] = [];
	const loader = createAuthorProfileLoader(
		(authorId, page) => {
			const call = deferred();
			calls.set(`${authorId}:${page}`, call);
			return call.promise;
		},
		(state) => states.push(state),
		"No se pudo cargar la ficha.",
	);
	const last = (): AuthorProfileSnapshot => {
		const state = states.at(-1);
		if (!state) throw new Error("sin estados publicados");
		return state;
	};
	return { calls, loader, last };
}

describe("createAuthorProfileLoader (#669)", () => {
	test("al cambiar de autor el perfil anterior deja de estar disponible", () => {
		const { loader, last } = setup();
		const ana = loader.load("ana", 1);
		const bea = loader.load("bea", 1);

		expect(last()).toMatchObject({
			authorId: "bea",
			author: null,
			resources: [],
			loading: true,
		});
		const view = selectAuthorProfileView("bea", last());
		expect(view.status).toBe("loading");

		void ana;
		void bea;
	});

	test("si llegan antes las colecciones de Bea, no se pinta la cabecera de Ana", () => {
		const { calls, loader, last } = setup();
		const ana = loader.load("ana", 1);
		calls.get("ana:1")?.resolve({
			author: author("ana", "Ana"),
			data: [resource("de-ana", "ana")],
			total: 1,
		});
		void ana;

		const bea = loader.load("bea", 1);
		// La respuesta del perfil de Bea sigue pendiente.
		expect(selectAuthorProfileView("bea", last()).status).toBe("loading");
		void bea;
	});

	test("si el perfil de Bea llega primero, se pinta sin esperar a las colecciones", async () => {
		const { calls, loader, last } = setup();
		const bea = loader.load("bea", 1);
		calls.get("bea:1")?.resolve({
			author: author("bea", "Bea"),
			data: [resource("de-bea", "bea")],
			total: 7,
		});
		await bea;

		const view = selectAuthorProfileView("bea", last());
		expect(view.status).toBe("ready");
		if (view.status !== "ready") throw new Error("esperaba la ficha lista");
		expect(view.author.name).toBe("Bea");
		expect(view.resources.map((row) => row.id)).toEqual(["de-bea"]);
		expect(view.total).toBe(7);
	});

	test("una respuesta atrasada de Ana después de cambiar a Bea se descarta", async () => {
		const { calls, loader, last } = setup();
		const ana = loader.load("ana", 1);
		const bea = loader.load("bea", 1);
		calls.get("bea:1")?.resolve({
			author: author("bea", "Bea"),
			data: [resource("de-bea", "bea")],
			total: 1,
		});
		await bea;
		calls.get("ana:1")?.resolve({
			author: author("ana", "Ana"),
			data: [resource("de-ana", "ana")],
			total: 5,
		});
		await ana;

		expect(selectAuthorProfileView("bea", last()).status).toBe("ready");
		expect(last().authorId).toBe("bea");
		expect(last().author?.id).toBe("bea");
		expect(last().resources.map((row) => row.id)).toEqual(["de-bea"]);
	});

	test("la página 3 sigue seleccionada cuando la respuesta de la 2 llega después", async () => {
		const { calls, loader, last } = setup();
		const second = loader.load("ana", 2);
		const third = loader.load("ana", 3);
		calls.get("ana:3")?.resolve({
			author: author("ana", "Ana"),
			data: [resource("p3", "ana")],
			total: 30,
		});
		await third;
		calls.get("ana:2")?.resolve({
			author: author("ana", "Ana"),
			data: [resource("p2", "ana")],
			total: 30,
		});
		await second;
		expect(last().page).toBe(3);
		expect(last().resources.map((row) => row.id)).toEqual(["p3"]);
	});

	test("una ficha inexistente pasa a no encontrada", async () => {
		const { calls, loader, last } = setup();
		const missing = loader.load("nadie", 1);
		calls.get("nadie:1")?.resolve(null);
		await missing;
		expect(selectAuthorProfileView("nadie", last()).status).toBe("not-found");
	});

	test("si falla la carga sin perfil previo se muestra el error", async () => {
		const { calls, loader, last } = setup();
		const failed = loader.load("ana", 1);
		calls.get("ana:1")?.reject(new Error("red"));
		await failed;
		expect(selectAuthorProfileView("ana", last())).toEqual({
			status: "error",
			message: "No se pudo cargar la ficha.",
		});
	});

	test("cancel descarta la respuesta pendiente (desmontaje)", async () => {
		const { calls, loader, last } = setup();
		const ana = loader.load("ana", 1);
		const before = last();
		loader.cancel();
		calls.get("ana:1")?.resolve({
			author: author("ana", "Ana"),
			data: [resource("de-ana", "ana")],
			total: 1,
		});
		await ana;
		expect(last()).toBe(before);
	});
});
