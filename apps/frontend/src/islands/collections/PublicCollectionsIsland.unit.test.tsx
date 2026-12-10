import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type {
	CollectionDetailRecord,
	CollectionResourceRecord,
	RelatedCollection,
	RelatedCollectionsResult,
} from "../../lib/api-client.ts";
import { overwriteGetLocale } from "../../paraglide/runtime.js";
import {
	COLLECTION_DEFAULT_COVER_PATH,
	collectionCoverStyle,
} from "../../ui/CollectionCard.tsx";
import {
	activeFilterCount,
	CollectionDetailContent,
	collectionsCountLabel,
	PublicCollectionsIsland,
	pageOutOfRange,
	readCollectionLocation,
} from "./PublicCollectionsIsland.tsx";

function renderCollectionDetail(
	resource: Partial<CollectionResourceRecord>,
	viewCount = 0,
	extra: Partial<CollectionDetailRecord> = {},
	related: RelatedCollectionsResult | null = null,
): string {
	const detail: CollectionDetailRecord = {
		id: "col-1",
		slug: "coleccion",
		title: "Colección de prueba",
		description: "Descripción",
		editorialStatus: "published",
		viewCount,
		curatorId: "curator-1",
		curatorName: "Curadora",
		createdAt: "2026-10-01T00:00:00Z",
		updatedAt: "2026-10-02T00:00:00Z",
		resources: [
			{
				resourceId: "res-1",
				position: 0,
				title: "Recurso de la colección",
				slug: "recurso",
				description: "Descripción del recurso",
				resourceType: "documento",
				language: "es",
				license: "cc-by",
				author: "Autora",
				editorialStatus: "published",
				...resource,
			},
		],
		...extra,
	};
	return renderToStaticMarkup(
		<CollectionDetailContent
			detail={detail}
			related={related}
			onBack={() => {}}
		/>,
	);
}

/** Contenido del bloque de metadatos de la tarjeta del recurso. */
function resourceMeta(html: string): string {
	return (
		html.match(/<div class="collection-resource-meta">(.*?)<\/div>/)?.[1] ?? ""
	);
}

describe("PublicCollectionsIsland", () => {
	test("renderiza el shell inicial de colecciones públicas", () => {
		const html = renderToStaticMarkup(<PublicCollectionsIsland />);

		expect(html).toContain("Colecciones publicadas");
		expect(html).toContain("Buscar por título o descripción");
		expect(html).toContain("Filtros Avanzados");
		expect(html).toContain("Cargando colecciones...");
		// La paginación sigue montada mientras carga: el foco no se pierde.
		expect(html).toContain('aria-label="Paginación de colecciones"');
	});

	test("lee el estado de colecciones desde la URL", () => {
		expect(
			readCollectionLocation(
				"?q=matematicas&page=3&slug=algebra&knowledgeAreas=matematicas&language=ca&tag=funciones&educationalCategory=educacion-primaria&educationalOption=primer-ciclo",
			),
		).toMatchObject({
			query: "matematicas",
			page: 3,
			slug: "algebra",
			knowledgeAreas: ["matematicas"],
			language: "ca",
			tag: "funciones",
			educationalCategory: "educacion-primaria",
			educationalOption: "primer-ciclo",
		});
	});

	test("cuenta los filtros activos de un enlace filtrado (#629)", () => {
		expect(activeFilterCount(readCollectionLocation("?q=algo&page=2"))).toBe(0);
		expect(
			activeFilterCount(
				readCollectionLocation(
					"?language=ca&tag=funciones&knowledgeAreas=matematicas,geografia&educationalCategory=educacion-primaria&educationalOption=primer-ciclo",
				),
			),
		).toBe(5);
	});

	test("una página más allá de la última vuelve a la primera (#629)", () => {
		expect(pageOutOfRange(2, 4)).toBe(true);
		expect(pageOutOfRange(3, 27)).toBe(false);
		expect(pageOutOfRange(4, 27)).toBe(true);
		// Sin resultados, la primera página es la válida.
		expect(pageOutOfRange(1, 0)).toBe(false);
	});

	test("descarta los filtros que solo tienen los recursos", () => {
		expect(
			readCollectionLocation(
				"?resourceType=video&license=cc-by&professionalFamilies=sanidad",
			),
		).toMatchObject({
			resourceType: "",
			license: "",
			professionalFamilies: [],
		});
	});

	// El autor se pinta con ResourceByline desde #458 (#487), asi que en lugar
	// del HTML exacto se comprueba lo que importa aqui: que el idioma no
	// aparece cuando no lo hay, y que si lo hay va delante de la licencia.
	test("el detalle muestra un recurso sin idioma sin fallar ni inventarlo (#473)", () => {
		const html = renderCollectionDetail({ language: null });
		const meta = resourceMeta(html);

		expect(html).toContain("Recurso de la colección");
		// Sin idioma no hay hueco vacio ni «ES» por defecto.
		expect(meta).toStartWith("<span>cc-by</span>");
		expect(meta).not.toContain("<span></span>");
		expect(meta).not.toContain("<span>ES</span>");
		// El autor sigue ahi, ahora como enlace de busqueda (#458).
		expect(meta).toContain("Autora");
	});

	test("el detalle muestra el idioma del recurso cuando lo tiene", () => {
		const meta = resourceMeta(renderCollectionDetail({ language: "en" }));

		expect(meta).toStartWith("<span>EN</span><span>cc-by</span>");
		expect(meta).toContain("Autora");
	});

	test("la ficha de la colección tiene el botón para denunciarla (#539)", () => {
		const html = renderCollectionDetail({});

		expect(html).toContain('aria-label="Reportar colección"');
		expect(html).toContain("collection-report-btn");
	});
});

test("muestra el contador como parte de los metadatos de la ficha (#608)", () => {
	expect(renderCollectionDetail({}, 0)).toContain("0 visitas");
	expect(renderCollectionDetail({}, 1)).toContain("1 visita");
	expect(renderCollectionDetail({}, 2)).toContain("2 visitas");
});

test("los rótulos de los detalles técnicos siguen el idioma de la interfaz (#623)", () => {
	overwriteGetLocale(() => "en");
	try {
		const html = renderCollectionDetail({}, 0, {
			language: "es",
			catalogKeywords: [{ id: "k1", label: "Geometría" }],
			knowledgeAreas: [{ id: "a1", label: "Matemáticas" }],
		} as Partial<CollectionDetailRecord>);
		expect(html).toContain("Technical Details");
		expect(html).toMatch(/<dt[^>]*>Language<\/dt>/);
		expect(html).toMatch(/<dt[^>]*>Keywords<\/dt>/);
		expect(html).toMatch(/<dt[^>]*>Knowledge areas<\/dt>/);
		expect(html).not.toContain("Detalles técnicos");
	} finally {
		overwriteGetLocale(() => "es");
	}
});

test("la ficha presenta a quien creó la colección como autoría, no como «Curator» (#638)", () => {
	const html = renderCollectionDetail({});
	expect(html).toContain("Autoría: Curadora");
	expect(html).not.toContain("Curator:");
});

// Revisión de #587: la API ya manda el sello en los recursos de la colección.
test("la tarjeta de un recurso validado lleva el distintivo «Validado» (#420)", () => {
	const html = renderCollectionDetail({
		validatedAt: "2026-11-30T10:00:00.000Z",
		validationSource: "review",
	});
	expect(html).toContain("validated-badge");
	expect(renderCollectionDetail({})).not.toContain("validated-badge");
});

test("una sola tarjeta conserva el ancho de su columna (#606)", async () => {
	// Con auto-fit las columnas vacías se colapsan: la única tarjeta de la
	// última página, o el único recurso de una colección, ocupaba todo el ancho.
	// #605: la rejilla de colecciones pasó a ui/CollectionCard.css.
	const cssFor = {
		"collection-card-grid": "../../ui/CollectionCard.css",
		"collection-resource-grid": "./PublicCollectionsIsland.css",
	};
	for (const [grid, file] of Object.entries(cssFor)) {
		const css = await Bun.file(new URL(file, import.meta.url).pathname).text();
		expect(css).toMatch(
			new RegExp(
				`\\.${grid} \\{\\s*grid-template-columns: repeat\\(auto-fill,`,
			),
		);
	}
});

test("el contador concuerda en número: «1 colección publicada» (#606)", () => {
	expect(collectionsCountLabel(1)).toBe("1 colección publicada");
	expect(collectionsCountLabel(0)).toBe("0 colecciones publicadas");
	expect(collectionsCountLabel(10)).toBe("10 colecciones publicadas");
});

// #646: los metadatos de la ficha llevan al buscador de colecciones filtrado.
describe("metadatos de la ficha como enlaces al buscador (#646)", () => {
	const full = {
		language: "en",
		catalogKeywords: [
			{ id: "k1", slug: "geometria", label: "Geometría" },
			{ id: "k2", slug: "año & más", label: "Año y más" },
		],
		knowledgeAreas: [
			{ id: "musica", label: "Música", blockId: "artes", active: true },
		],
		educationalAreas: [
			{ categoryId: "educacion-primaria", optionId: "primer-ciclo" },
			{ categoryId: "formacion-profesorado", optionId: null },
		],
	} as Partial<CollectionDetailRecord>;

	/** Bloque «Detalles técnicos» de la ficha. */
	function metadataBlock(html: string): string {
		return (
			html.match(
				/<section[^>]*aria-labelledby="collection-metadata-title"[^>]*>(.*?)<\/section>/,
			)?.[1] ?? ""
		);
	}

	/** Pares rótulo y valor del bloque, con el valor de cada píldora. */
	function definitions(html: string) {
		const block = metadataBlock(html);
		return [...block.matchAll(/<dt[^>]*>(.*?)<\/dt><dd[^>]*>(.*?)<\/dd>/g)].map(
			([, term, value]) => ({
				term,
				links: [
					...(value ?? "").matchAll(
						/<a class="meta-tag" href="([^"]+)">(.*?)<\/a>/g,
					),
				].map(([, href, label]) => ({
					href: href?.replaceAll("&amp;", "&"),
					label,
				})),
			}),
		);
	}

	test("cada valor es una píldora que filtra el buscador de colecciones", () => {
		expect(definitions(renderCollectionDetail({}, 0, full))).toEqual([
			{
				term: "Idioma",
				links: [{ href: "/colecciones?language=en", label: "Inglés" }],
			},
			{
				term: "Palabras clave",
				links: [
					{ href: "/colecciones?tag=geometria", label: "Geometría" },
					{
						href: "/colecciones?tag=a%C3%B1o%20%26%20m%C3%A1s",
						label: "Año y más",
					},
				],
			},
			{
				term: "Áreas de conocimiento",
				links: [
					{ href: "/colecciones?knowledgeAreas=musica", label: "Música" },
				],
			},
			{
				term: "Etapa, programa o ámbito educativo",
				links: [
					{
						href: "/colecciones?educationalCategory=educacion-primaria&educationalOption=primer-ciclo",
						label: "Educación Primaria: Primer ciclo (1.º y 2.º)",
					},
					{
						href: "/colecciones?educationalCategory=formacion-profesorado",
						label: "Formación del Profesorado",
					},
				],
			},
		]);
	});

	test("las píldoras son listas dentro de pares dt/dd, no párrafos apilados", () => {
		const block = metadataBlock(renderCollectionDetail({}, 0, full));
		expect(block).toContain("<dl");
		expect(block.match(/<ul class="meta-tags" role="list">/g)).toHaveLength(4);
		expect(block).not.toContain("<p");
	});

	test("el nombre accesible de cada píldora es su valor visible", () => {
		const block = metadataBlock(renderCollectionDetail({}, 0, full));
		// Sin aria-label que tape el texto (WCAG 2.5.3): se lee lo que se ve.
		expect(block).not.toContain("aria-label");
		expect(block).toContain(">Geometría</a>");
		expect(renderCollectionDetail({}, 0, full)).toMatch(
			/<h2 id="collection-metadata-title">Detalles Técnicos<\/h2>/,
		);
	});

	test("omite los campos vacíos y el bloque entero si no hay ninguno", () => {
		const onlyAreas = renderCollectionDetail({}, 0, {
			language: null,
			catalogKeywords: [],
			knowledgeAreas: [
				{ id: "musica", label: "Música", blockId: "artes", active: true },
			],
			educationalAreas: [],
		} as Partial<CollectionDetailRecord>);
		expect(definitions(onlyAreas).map(({ term }) => term)).toEqual([
			"Áreas de conocimiento",
		]);
		const empty = renderCollectionDetail({}, 0, {
			language: null,
			catalogKeywords: [],
			knowledgeAreas: [],
			educationalAreas: [],
		} as Partial<CollectionDetailRecord>);
		expect(empty).not.toContain("collection-metadata-title");
		expect(empty).not.toContain("meta-tag");
	});

	test("la autoría enlaza a la ficha pública si la cuenta la tiene", () => {
		const html = renderCollectionDetail({}, 0, {
			curatorId: "cuenta 1",
			curatorName: "Curadora",
			curatorHasProfile: true,
		} as Partial<CollectionDetailRecord>);
		expect(html).toContain(
			'Autoría: <a class="author-link" href="/autor/cuenta%201">Curadora</a>',
		);
	});

	test("sin ficha pública (sin recursos publicados o de baja) la autoría va sin enlace", () => {
		for (const curatorHasProfile of [false, undefined]) {
			const html = renderCollectionDetail({}, 0, {
				curatorHasProfile,
			} as Partial<CollectionDetailRecord>);
			expect(html).toContain("Autoría: Curadora");
			expect(html).not.toContain("/autor/curator-1");
		}
	});
});

function relatedCollection(
	id: string,
	extra: Partial<RelatedCollection> = {},
): RelatedCollection {
	return {
		id,
		slug: `slug-${id}`,
		title: `Colección ${id}`,
		description: "Otra colección",
		editorialStatus: "published",
		curatorId: "curator-2",
		curatorName: "Otra curadora",
		resourceCount: 3,
		reason: "similar",
		...extra,
	};
}

test("la ficha recomienda otras colecciones y más del mismo autor (#610)", () => {
	const html = renderCollectionDetail(
		{},
		0,
		{},
		{
			data: [relatedCollection("a"), relatedCollection("b")],
			sameAuthor: [relatedCollection("c", { curatorId: "curator-1" })],
			limit: 6,
		},
	);
	expect(html).toContain("También te puede interesar");
	expect(html).toContain("Más del mismo autor");
	expect(html).toContain("Colección a");
	expect(html).toContain("Colección c");
	expect(html).toContain("slug=slug-a");
	expect(html).toContain('aria-labelledby="related-collections-heading"');
	expect(html).toContain('aria-labelledby="same-author-collections-heading"');
});

test("sin relacionadas no aparece el bloque (#610)", () => {
	expect(renderCollectionDetail({})).not.toContain(
		"También te puede interesar",
	);
	expect(
		renderCollectionDetail({}, 0, {}, { data: [], sameAuthor: [], limit: 6 }),
	).not.toContain("También te puede interesar");
});

describe("portada predeterminada de las colecciones (#607)", () => {
	test("sin portada propia usa la imagen predeterminada fija, no el degradado azul", () => {
		for (const cover of [null, undefined, "", "   "]) {
			const style = collectionCoverStyle(cover);
			expect(style.backgroundImage).toContain(COLLECTION_DEFAULT_COVER_PATH);
			expect(style.backgroundImage).not.toContain("#0f4ccf");
		}
	});

	test("con portada propia muestra esa y no la predeterminada", () => {
		const style = collectionCoverStyle("https://example.org/portada.jpg");
		expect(style.backgroundImage).toContain("https://example.org/portada.jpg");
		expect(style.backgroundImage).not.toContain(COLLECTION_DEFAULT_COVER_PATH);
	});

	test("la portada predeterminada no depende de los recursos de la colección", () => {
		const first = renderCollectionDetail({ thumbnailUrl: "/a.png" });
		const second = renderCollectionDetail({
			resourceId: "res-2",
			thumbnailUrl: "/b.png",
		});
		const hero = (html: string) =>
			html.match(/<header class="collection-detail-hero"[^>]*>/)?.[0] ?? "";
		expect(hero(first)).toContain(COLLECTION_DEFAULT_COVER_PATH);
		expect(hero(first)).toBe(hero(second));
		expect(hero(first)).not.toContain("/a.png");
	});
});
