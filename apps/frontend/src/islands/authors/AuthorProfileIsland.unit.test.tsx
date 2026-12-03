import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { Resource } from "../../lib/api-client.ts";
import { COLLECTION_DEFAULT_COVER_PATH } from "../../ui/CollectionCard.tsx";
import {
	AuthorNotFound,
	AuthorProfileContent,
	AuthorProfileIsland,
} from "./AuthorProfileIsland.tsx";

function resource(n: number): Resource {
	return {
		id: `r${n}`,
		slug: `recurso-${n}`,
		title: `Recurso ${n}`,
		description: "",
		language: "es",
		license: "cc-by",
		resourceType: "proyecto",
		keywords: null,
		author: null,
		publisher: null,
		editorialStatus: "published",
		createdBy: "u1",
		createdByName: "Ana Publicadora",
		createdAt: null,
		updatedAt: null,
		deletedAt: null,
	};
}

describe("AuthorProfileIsland (#458)", () => {
	test("muestra nombre, contador total y listado, sin correo", () => {
		const html = renderToStaticMarkup(
			<AuthorProfileContent
				author={{ id: "u1", name: "Ana Publicadora", image: null }}
				resources={[resource(1), resource(2)]}
				total={30}
				page={1}
				pageSize={12}
				onPageChange={() => {}}
			/>,
		);
		expect(html).toContain("<h1");
		expect(html).toContain("Ana Publicadora");
		expect(html).toContain("Recursos publicados");
		expect(html).toContain(">30<");
		expect(html).toContain("Recurso 1");
		expect(html).toContain("Recurso 2");
		expect(html).toContain('aria-label="Paginación"');
		expect(html).not.toContain("@");
	});

	test("la foto es opcional: con imagen se muestra, sin ella la inicial", () => {
		const withImage = renderToStaticMarkup(
			<AuthorProfileContent
				author={{ id: "u1", name: "Ana", image: "https://x.test/a.png" }}
				resources={[]}
				total={0}
				page={1}
				pageSize={12}
				onPageChange={() => {}}
			/>,
		);
		expect(withImage).toContain('src="https://x.test/a.png"');
		const withoutImage = renderToStaticMarkup(
			<AuthorProfileContent
				author={{ id: "u1", name: "Ana", image: null }}
				resources={[]}
				total={0}
				page={1}
				pageSize={12}
				onPageChange={() => {}}
			/>,
		);
		expect(withoutImage).not.toContain("<img");
		expect(withoutImage).toContain(">A<");
	});

	test("sin publicados el contador muestra cero y un aviso", () => {
		const html = renderToStaticMarkup(
			<AuthorProfileContent
				author={{ id: "u1", name: "Ana", image: null }}
				resources={[]}
				total={0}
				page={1}
				pageSize={12}
				onPageChange={() => {}}
			/>,
		);
		expect(html).toContain(">0<");
		expect(html).toContain("Todavía no ha publicado ningún recurso.");
		expect(html).not.toContain('aria-label="Paginación"');
	});

	test("muestra sus colecciones publicadas con las tarjetas del listado (#605)", () => {
		const html = renderToStaticMarkup(
			<AuthorProfileContent
				author={{ id: "u1", name: "Ana", image: null }}
				resources={[resource(1)]}
				total={1}
				page={1}
				pageSize={12}
				onPageChange={() => {}}
				collections={{
					data: [
						{
							id: "c1",
							slug: "itinerario-1",
							title: "Itinerario importado",
							description: "Desde el Procomún antiguo",
							editorialStatus: "published",
							curatorId: "u1",
							curatorName: "Ana",
							resourceCount: 3,
						},
					],
					total: 7,
					page: 1,
					pageSize: 6,
					onPageChange: () => {},
				}}
			/>,
		);
		expect(html).toContain("Colecciones publicadas");
		expect(html).toContain("collection-public-card");
		expect(html).toContain("Itinerario importado");
		expect(html).toContain("3 recursos");
		expect(html).toContain('href="/colecciones?slug=itinerario-1"');
		expect(html).toContain(">7<");
		expect(html).toContain('aria-label="Paginación de colecciones"');
		// #607: la colección sin portada lleva la portada predeterminada.
		expect(html).toContain(COLLECTION_DEFAULT_COVER_PATH);
	});

	test("sin colecciones publicadas no aparece el apartado (#605)", () => {
		const html = renderToStaticMarkup(
			<AuthorProfileContent
				author={{ id: "u1", name: "Ana", image: null }}
				resources={[resource(1)]}
				total={1}
				page={1}
				pageSize={12}
				onPageChange={() => {}}
				collections={{
					data: [],
					total: 0,
					page: 1,
					pageSize: 6,
					onPageChange: () => {},
				}}
			/>,
		);
		expect(html).not.toContain("Colecciones publicadas");
		expect(html).not.toContain("collection-public-card");
	});

	test("si fallan las colecciones lo avisa sin ocultar los recursos (#605)", () => {
		const html = renderToStaticMarkup(
			<AuthorProfileContent
				author={{ id: "u1", name: "Ana", image: null }}
				resources={[resource(1)]}
				total={1}
				page={1}
				pageSize={12}
				onPageChange={() => {}}
				collections={{
					data: [],
					total: 0,
					page: 1,
					pageSize: 6,
					onPageChange: () => {},
					error: "No se pudieron cargar las colecciones.",
				}}
			/>,
		);
		expect(html).toContain("Recurso 1");
		expect(html).toContain("No se pudieron cargar las colecciones.");
	});

	test("ficha inexistente", () => {
		const html = renderToStaticMarkup(<AuthorNotFound />);
		expect(html).toContain("Ficha no encontrada");
	});

	test("monta con la ruta /autor/:id mostrando la carga", () => {
		const html = renderToStaticMarkup(
			<MemoryRouter initialEntries={["/autor/u1"]}>
				<Routes>
					<Route path="/autor/:id" element={<AuthorProfileIsland />} />
				</Routes>
			</MemoryRouter>,
		);
		expect(html).toContain("author-page");
	});
});
