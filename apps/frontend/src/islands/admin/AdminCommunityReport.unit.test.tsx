import { afterEach, describe, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { CommunityReportRow } from "../../lib/api-client.ts";
import { HttpApiClient } from "../../lib/http-api-client.ts";
import { AdminAnalyticsSection } from "./AdminAnalyticsSection.tsx";
import {
	communityReportColumns,
	communityStatusLabel,
	communityVisibilityLabel,
} from "./AdminCommunityReport.tsx";
import { AdminTable } from "./AdminTable.tsx";

const rows: CommunityReportRow[] = [
	{
		id: "c1",
		slug: "ciencias",
		title: "Ciencias",
		visibility: "public",
		status: "published",
		publishedResources: 12345,
	},
	{
		id: "c2",
		slug: "privada",
		title: "Privada en borrador",
		visibility: "private",
		status: "draft",
		publishedResources: 0,
	},
];

describe("informe de comunidades en el panel (#773)", () => {
	const originalFetch = globalThis.fetch;

	afterEach(() => {
		mock.restore();
		globalThis.fetch = originalFetch;
	});

	test("Informes ofrece el informe de comunidades junto a recursos y usuarios", () => {
		const html = renderToStaticMarkup(<AdminAnalyticsSection />);
		expect(html).toContain(">Comunidades</button>");
		expect(html).toContain(">Recursos</button>");
	});

	test("la tabla distingue modalidad y estado, y muestra los ceros", () => {
		const html = renderToStaticMarkup(
			<AdminTable
				columns={communityReportColumns()}
				data={rows}
				getKey={(row) => row.id}
			/>,
		);
		for (const text of [
			"Comunidad",
			"Modalidad",
			"Estado",
			"Recursos publicados en el periodo",
			"Ciencias",
			"Pública",
			"Publicada",
			"Privada",
			"Borrador",
			"12.345",
		]) {
			expect(html).toContain(text);
		}
		expect(html).toMatch(/<td[^>]*>0<\/td>/);
	});

	test("un valor desconocido se muestra tal cual", () => {
		expect(communityVisibilityLabel("otra")).toBe("otra");
		expect(communityStatusLabel("pending")).toBe("pending");
	});

	test("el cliente consulta y exporta el informe con el rango de fechas", async () => {
		const calls: string[] = [];
		globalThis.fetch = mock(async (url: string | URL | Request) => {
			calls.push(String(url));
			return String(url).includes("/export")
				? new Response("id\r\n", {
						headers: {
							"Content-Disposition":
								'attachment; filename="informe-comunidades-2026-12-19.csv"',
						},
					})
				: new Response(JSON.stringify({ data: [], total: 0 }));
		}) as unknown as typeof fetch;
		const client = new HttpApiClient();

		await client.listCommunityReport({ from: "2026-01-01", to: "2026-01-31" });
		const exported = await client.exportAnalyticsReport("communities", {
			from: "2026-01-01",
		});

		const [list, csv] = calls.map((call) => new URL(call, "http://localhost"));
		expect(list?.pathname).toBe("/api/admin/analytics/communities");
		expect(list?.searchParams.get("to")).toBe("2026-01-31");
		expect(csv?.pathname).toBe("/api/admin/analytics/communities/export");
		expect(csv?.searchParams.get("from")).toBe("2026-01-01");
		expect(exported.filename).toBe("informe-comunidades-2026-12-19.csv");
	});
});
