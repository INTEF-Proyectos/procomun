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

	test("la portada usa la imagen propia o la predeterminada", () => {
		expect(collectionCoverStyle(null).backgroundImage).toContain(
			COLLECTION_DEFAULT_COVER_PATH,
		);
		expect(
			collectionCoverStyle("https://x.test/c.png").backgroundImage,
		).toContain('url("https://x.test/c.png")');
	});
});
