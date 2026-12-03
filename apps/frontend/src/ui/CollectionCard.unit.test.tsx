import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
	COLLECTION_DEFAULT_COVER_PATH,
	CollectionCard,
	CollectionCardGrid,
	collectionCoverStyle,
} from "./CollectionCard.tsx";

const collection = {
	id: "c1",
	slug: "coleccion-1",
	title: "Colección 1",
	description: "x".repeat(200),
	coverImageUrl: null,
	curatorName: "Ana",
	resourceCount: 4,
};

describe("CollectionCard (#605)", () => {
	test("enlaza a la colección con título, recursos y propietaria", () => {
		const html = renderToStaticMarkup(
			<CollectionCardGrid>
				<CollectionCard collection={collection} href="/colecciones?slug=c" />
			</CollectionCardGrid>,
		);
		expect(html).toContain('class="collection-card-grid"');
		expect(html).toContain('href="/colecciones?slug=c"');
		expect(html).toContain("Colección 1");
		expect(html).toContain("4 recursos");
		expect(html).toContain("Ana");
		expect(html).toContain(`${"x".repeat(180)}...`);
	});

	test("sin propietaria ni contador usa los valores por defecto", () => {
		const html = renderToStaticMarkup(
			<CollectionCard
				collection={{
					...collection,
					curatorName: null,
					resourceCount: undefined,
				}}
				href="/c"
			/>,
		);
		expect(html).toContain("0 recursos");
		expect(html).toContain("Equipo editorial");
	});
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
		expect(style.backgroundImage).toContain(
			'url("https://example.org/portada.jpg")',
		);
		expect(style.backgroundImage).not.toContain(COLLECTION_DEFAULT_COVER_PATH);
	});

	test("la tarjeta común sin portada muestra la predeterminada como fondo decorativo", () => {
		const html = renderToStaticMarkup(
			<CollectionCard collection={collection} href="/c" />,
		);
		const cover =
			html.match(/<div class="collection-public-card-cover"[^>]*>/)?.[0] ?? "";
		expect(cover).toContain(COLLECTION_DEFAULT_COVER_PATH);
		expect(cover).toContain('aria-hidden="true"');
	});
});
