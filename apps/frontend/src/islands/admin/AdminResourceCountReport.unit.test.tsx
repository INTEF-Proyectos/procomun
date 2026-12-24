import { afterEach, describe, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type {
	CollectionResourceCountRow,
	ResourceCounts,
	TagResourceCountRow,
} from "../../lib/api-client.ts";
import { HttpApiClient } from "../../lib/http-api-client.ts";
import { AdminAnalyticsSection } from "./AdminAnalyticsSection.tsx";
import {
	collectionCountColumns,
	resourceTypeLabel,
	tagCountColumns,
	typeCountColumns,
	typeCountRows,
} from "./AdminResourceCountReport.tsx";
import { AdminTable } from "./AdminTable.tsx";

function counts(total: number, published: number): ResourceCounts {
	return {
		total,
		byStatus: {
			published,
			draft: total - published,
			review: 0,
			changes_requested: 0,
			rejected: 0,
			archived: 0,
		},
	};
}

function cells(html: string) {
	const texts: string[] = [];
	new HTMLRewriter()
		.on("th, td", {
			element() {
				texts.push("");
			},
			text(chunk) {
				texts[texts.length - 1] += chunk.text;
			},
		})
		.transform(html);
	return texts;
}

describe("recuentos de recursos en Informes (#774)", () => {
	const originalFetch = globalThis.fetch;

	afterEach(() => {
		mock.restore();
		globalThis.fetch = originalFetch;
	});

	test("Informes ofrece la pestaña de recuentos junto a recursos y usuarios", () => {
		const html = renderToStaticMarkup(<AdminAnalyticsSection />);
		expect(html).toContain(">Recuentos</button>");
		expect(html).toContain(">Comunidades</button>");
		expect(html).toContain(">Usuarios</button>");
	});

	test("por etiqueta: total, publicados y después el resto de estados", () => {
		const rows: TagResourceCountRow[] = [
			{
				id: "t1",
				slug: "fracciones",
				label: "Fracciones",
				...counts(12345, 345),
			},
		];
		const html = renderToStaticMarkup(
			<AdminTable
				columns={tagCountColumns()}
				data={rows}
				getKey={(r) => r.id}
			/>,
		);
		expect(cells(html)).toEqual([
			"Etiqueta",
			"Total",
			"Publicado",
			"Borrador",
			"En revisión",
			"Correcciones solicitadas",
			"Rechazado",
			"Archivado",
			"Fracciones",
			"12.345",
			"345",
			"12.000",
			"0",
			"0",
			"0",
			"0",
		]);
	});

	test("por colección: muestra la visibilidad y el estado de la colección", () => {
		const rows: CollectionResourceCountRow[] = [
			{
				id: "c1",
				slug: "c1",
				title: "Mi colección",
				visibility: "private",
				editorialStatus: "draft",
				...counts(0, 0),
			},
		];
		const html = renderToStaticMarkup(
			<AdminTable
				columns={collectionCountColumns()}
				data={rows}
				getKey={(r) => r.id}
			/>,
		);
		const texts = cells(html);
		expect(texts.slice(0, 4)).toEqual([
			"Colección",
			"Visibilidad",
			"Estado de la colección",
			"Total",
		]);
		expect(texts).toContain("Privada");
		expect(texts).toContain("Borrador");
	});

	test("global por tipo: primero el total y los tipos sin catálogo o vacíos se ven", () => {
		const rows = typeCountRows({
			data: [
				{ resourceType: "video", ...counts(3, 2) },
				{ resourceType: "tipo-antiguo", ...counts(1, 1) },
				{ resourceType: null, ...counts(1, 0) },
			],
			totals: counts(5, 3),
		});
		const html = renderToStaticMarkup(
			<AdminTable
				columns={typeCountColumns()}
				data={rows}
				getKey={(r) => (r.isTotal ? "total" : `type-${r.resourceType}`)}
			/>,
		);
		const firstColumn = cells(html).filter((_, index) => index % 8 === 0);
		expect(firstColumn).toEqual([
			"Tipo",
			"Todos los tipos",
			"Vídeo",
			"tipo-antiguo",
			"Sin tipo",
		]);
		expect(resourceTypeLabel("articulo")).toBe("Artículo");
	});

	test("el cliente consulta y exporta los recuentos con el rango y el orden", async () => {
		const calls: string[] = [];
		globalThis.fetch = mock(async (url: string | URL | Request) => {
			calls.push(String(url));
			return String(url).includes("/export")
				? new Response("tipo\r\n", {
						headers: {
							"Content-Disposition":
								'attachment; filename="informe-recursos-por-tipo-2026-12-19.csv"',
						},
					})
				: new Response(JSON.stringify({ data: [], total: 0 }));
		}) as unknown as typeof fetch;
		const client = new HttpApiClient();

		await client.listTagResourceCountReport({
			from: "2026-01-01",
			sort: "name",
		});
		await client.listCollectionResourceCountReport({ sort: "published" });
		await client.getResourceTypeCountReport({ to: "2026-12-31" });
		const exported = await client.exportAnalyticsReport("type-counts", {
			to: "2026-12-31",
		});
		await client.exportAnalyticsReport("tag-counts", { sort: "total" });
		await client.exportAnalyticsReport("collection-counts");

		const urls = calls.map((call) => new URL(call, "http://localhost"));
		expect(urls.map((url) => url.pathname)).toEqual([
			"/api/admin/analytics/resource-counts/tags",
			"/api/admin/analytics/resource-counts/collections",
			"/api/admin/analytics/resource-counts/types",
			"/api/admin/analytics/resource-counts/types/export",
			"/api/admin/analytics/resource-counts/tags/export",
			"/api/admin/analytics/resource-counts/collections/export",
		]);
		expect(urls[0]?.searchParams.get("sort")).toBe("name");
		expect(urls[0]?.searchParams.get("from")).toBe("2026-01-01");
		expect(urls[1]?.searchParams.get("sort")).toBe("published");
		expect(urls[2]?.searchParams.get("to")).toBe("2026-12-31");
		expect(urls[4]?.searchParams.get("sort")).toBe("total");
		expect(exported.filename).toBe("informe-recursos-por-tipo-2026-12-19.csv");
	});
});
