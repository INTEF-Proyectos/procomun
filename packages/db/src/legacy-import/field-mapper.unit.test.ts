import { describe, expect, it } from "bun:test";
import path from "node:path";
import { DEFAULT_LICENSE } from "../validation.ts";
import {
	DEFAULT_LEGACY_PROCOMUN_BASE_URL,
	mapLegacyRecord,
	resolveLegacyExternalId,
} from "./field-mapper.ts";
import type { LegacyOdeJson } from "./types.ts";

const FIXTURES_DIR = path.join(
	import.meta.dir,
	"../test-fixtures/legacy-procomun",
);

async function loadFixture(name: string): Promise<LegacyOdeJson> {
	return Bun.file(path.join(FIXTURES_DIR, `${name}.json`)).json();
}

describe("mapLegacyRecord", () => {
	it("maps a native MEC record (es_2025101012_9102834), resolving its ND+SA license combo to cc-by-nc-sa with a warning", async () => {
		const json = await loadFixture("es_2025101012_9102834");
		const result = mapLegacyRecord(json, "fallback.elpx");

		expect(result.externalId).toBe("es_2025101012_9102834");
		expect(result.resource.title).toBe("Actividad Técnicas Estudio.pdf");
		expect(result.resource.language).toBe("es");
		expect(result.resource.subjects).toEqual(["Tutoría"]);
		expect(result.resource.levels).toEqual(["14 - 15 años / Tercer curso"]);
		expect(result.resource.resourceType).toBe("proyecto");
		expect(result.resource.sourceUri).toBe(
			"https://ode.educacion.es/INTEF/es_2025101012_9102834",
		);
		// rightsCopyrightAndOtherRestrictionsStr combina "non derived work" + "share alike",
		// una combinación de licencia CC inexistente (ND y SA son mutuamente
		// excluyentes) -> se resuelve priorizando SA sobre ND, no bloqueante
		// (decisión de negocio confirmada, ver ADR-0029).
		expect(result.blocking).toBe(false);
		expect(result.resource.license).toBe("cc-by-nc-sa");
		expect(result.blockingErrors).toHaveLength(0);
		expect(result.warnings).toContainEqual({
			field: "license",
			message:
				'Licencia de origen combinaba "no derivadas" y "compartir igual" (mutuamente excluyentes en Creative Commons real); se asume "cc-by-nc-sa" priorizando "compartir igual"',
		});
	});

	it("maps a native MEC record with rich metadata (es_2024052212_9181312) as importable", async () => {
		const json = await loadFixture("es_2024052212_9181312");
		const result = mapLegacyRecord(json, "fallback.elpx");

		expect(result.blocking).toBe(false);
		expect(result.resource.title).toBe("Manos a la obra");
		expect(result.resource.license).toBe("cc-by-nc-sa");
		expect(result.resource.language).toBe("es");
		expect(result.resource.subjects).toEqual(["Matemáticas"]);
		expect(result.resource.keywords).toBe(
			"Geometría,áreas,polígonos,Facturas,plano",
		);
		// authorStr es [""], cae al fallback publicatorNameStr.
		expect(result.resource.author).toBe("Docente Ejemplo Dos");
		expect(result.resource.publisher).toBe("Docente Ejemplo Dos");
	});

	it("maps a legacy Agrega record (1615293421477) recovering author from lifecycleContributeStr", async () => {
		const json = await loadFixture("1615293421477");
		const result = mapLegacyRecord(json, "fallback.elpx");

		expect(result.blocking).toBe(false);
		expect(result.resource.license).toBe("cc-by-sa");
		expect(result.resource.author).toBe("Docente Ejemplo Tres");
		// educationalLanguageStr es null y generalLanguageStr trae "es", debe reconocerse sin warning.
		expect(result.resource.language).toBe("es");
		expect(result.warnings.some((w) => w.field === "language")).toBe(false);
	});

	it("maps a legacy Agrega record with a Catalan language (1676602802114)", async () => {
		const json = await loadFixture("1676602802114");
		const result = mapLegacyRecord(json, "fallback.elpx");

		expect(result.blocking).toBe(false);
		expect(result.resource.language).toBe("ca");
		expect(result.resource.license).toBe("cc-by-nc-sa");
		// "Mapa conceptual" tiene ahora equivalencia propia en el diccionario
		// (ver ADR-0029, actualización 2026-07-16): ya no cae a slug de
		// fallback ni genera warning de resourceType.
		expect(result.resource.resourceType).toBe("mapa-conceptual");
		expect(result.warnings.some((w) => w.field === "resourceType")).toBe(false);
	});

	it("leaves the language empty when the source only has the target-user language (issue #473)", () => {
		// Caso es_2026061012_9170321: recurso en inglés sin generalLanguageStr;
		// «Idioma destinatario» (educationalLanguageStr) es el idioma del
		// alumnado, no el del recurso.
		const result = mapLegacyRecord(
			{
				idODE: "es_2026061012_9170321",
				titleStr: "Bring your book to the 21st century",
				descriptionStr: "d",
				rightsCopyrightAndOtherRestrictionsStr: "creative commons: attribution",
				educationalLanguageStr: ["es"],
			},
			"fallback.elpx",
		);

		expect(result.blocking).toBe(false);
		expect(result.resource.language).toBeNull();
		expect(result.warnings.some((w) => w.field === "language")).toBe(true);
	});

	it("maps the legacy Valencian code «va» to Catalan instead of Spanish (issue #473)", () => {
		const result = mapLegacyRecord(
			{
				idODE: "es_va",
				descriptionStr: "d",
				rightsCopyrightAndOtherRestrictionsStr: "creative commons: attribution",
				generalLanguageStr: ["va"],
			},
			"fallback.elpx",
		);

		expect(result.resource.language).toBe("ca");
		expect(result.warnings.some((w) => w.field === "language")).toBe(false);
	});

	describe("otros autores (issue #417)", () => {
		const base = {
			idODE: "es_otros_autores",
			titleStr: "Recurso con varios autores",
			descriptionStr: "d",
			rightsCopyrightAndOtherRestrictionsStr: "creative commons: attribution",
		};
		const vcard = (role: string, name: string) =>
			`${role}##BEGIN:VCARD VERSION:3.0 FN: ${name} EMAIL;TYPE=INTERNET: ORG: END:VCARD##`;

		it("guarda en otherAuthors el resto de authorStr y de las vCard de autor", () => {
			const result = mapLegacyRecord(
				{
					...base,
					authorStr: ["Ana Pérez", " Luis Gómez ", ""],
					lifecycleContributeStr: [
						vcard("publisher", "Editorial Ejemplo"),
						vcard("author", "Ana Pérez"),
						vcard("author", "Marta Ruiz"),
					],
				},
				"fallback.elpx",
			);

			expect(result.resource.author).toBe("Ana Pérez");
			expect(result.resource.otherAuthors).toBe("Luis Gómez, Marta Ruiz");
		});

		it("con un solo autor, aunque se repita en las vCard, otherAuthors es null", async () => {
			const json = await loadFixture("1615293421477");
			const result = mapLegacyRecord(json, "fallback.elpx");

			expect(result.resource.author).toBe("Docente Ejemplo Tres");
			expect(result.resource.otherAuthors).toBeNull();
		});

		it("no repite el autor principal aunque cambien mayúsculas o espacios", () => {
			const result = mapLegacyRecord(
				{
					...base,
					authorStr: ["Ana Pérez", "ana  pérez", "Luis Gómez", "LUIS GÓMEZ"],
				},
				"fallback.elpx",
			);

			expect(result.resource.otherAuthors).toBe("Luis Gómez");
		});

		// Forma real de es_2026101512_9083504 (#457): el exportador pone el
		// email de la cuenta en el FN de la vCard, no un nombre.
		it("no usa como autor el email que trae el FN de la vCard", () => {
			const result = mapLegacyRecord(
				{
					...base,
					authorStr: [
						"Mª del Mar Pérez Gómez, Irene González Mendizabal, Adela Fernández Campos para Cedec",
					],
					publicatorNameStr: "CEDEC INTEF",
					lifecycleContributeStr: [
						"author##BEGIN:VCARD VERSION:3.0 FN: cedec@educacion.gob.es EMAIL;TYPE=INTERNET:ORG: END:VCARD##2026-10-15T10:00:00.000Z##Fecha de creación en Agrega",
					],
				},
				"fallback.elpx",
			);

			expect(result.resource.author).toBe(
				"Mª del Mar Pérez Gómez, Irene González Mendizabal, Adela Fernández Campos para Cedec",
			);
			expect(result.resource.otherAuthors).toBeNull();
		});

		it("tampoco toma un email como autor principal de reserva", () => {
			const result = mapLegacyRecord(
				{
					...base,
					lifecycleContributeStr: [
						vcard("author", "cedec@educacion.gob.es"),
						vcard("author", "Marta Ruiz"),
					],
				},
				"fallback.elpx",
			);

			expect(result.resource.author).toBe("Marta Ruiz");
			expect(result.resource.otherAuthors).toBeNull();
		});

		it("una vCard sin EMAIL y llena de espacios no bloquea la importación", () => {
			const start = performance.now();
			const result = mapLegacyRecord(
				{
					...base,
					authorStr: ["Ana Pérez"],
					lifecycleContributeStr: [
						`author##BEGIN:VCARD FN:${" ".repeat(5_000)}END:VCARD##`,
					],
				},
				"fallback.elpx",
			);

			expect(result.resource.otherAuthors).toBeNull();
			expect(performance.now() - start).toBeLessThan(1000);
		});

		it("trunca otherAuthors a 1000 caracteres sin partir un nombre y avisa", () => {
			const names = Array.from({ length: 80 }, (_, i) => `Autor Número ${i}`);
			const result = mapLegacyRecord(
				{ ...base, authorStr: ["Ana Pérez", ...names] },
				"fallback.elpx",
			);

			const otherAuthors = result.resource.otherAuthors ?? "";
			expect(otherAuthors.length).toBeLessThanOrEqual(1000);
			expect(otherAuthors.startsWith("Autor Número 0, Autor Número 1")).toBe(
				true,
			);
			expect(otherAuthors.endsWith(",")).toBe(false);
			expect(names).toContain(otherAuthors.split(", ").at(-1) ?? "");
			expect(result.warnings).toContainEqual({
				field: "otherAuthors",
				message: "Otros autores truncados a 1000 caracteres (alguno se omitió)",
			});
		});
	});

	it("flags a missing description as blocking", () => {
		const result = mapLegacyRecord(
			{
				idODE: "es_test",
				titleStr: "Sin descripción",
				rightsCopyrightAndOtherRestrictionsStr: "creative commons: attribution",
			},
			"fallback.elpx",
		);

		expect(result.blocking).toBe(true);
		expect(
			result.blockingErrors.some((e) => e.includes("descriptionStr")),
		).toBe(true);
	});

	it("flags a missing external id as blocking and falls back to the .elpx filename for the title", () => {
		const result = mapLegacyRecord(
			{
				descriptionStr: "d",
				rightsCopyrightAndOtherRestrictionsStr: "creative commons: attribution",
			},
			"nombre-del-archivo.elpx",
		);

		expect(result.blocking).toBe(true);
		expect(result.externalId).toBe("");
		expect(result.resource.title).toBe("nombre-del-archivo.elpx");
	});

	it("falls back to id when idODE is an empty string, not just null/undefined", () => {
		const result = mapLegacyRecord(
			{
				idODE: "",
				id: "es_fallback_id",
				descriptionStr: "d",
				rightsCopyrightAndOtherRestrictionsStr: "creative commons: attribution",
			},
			"fallback.elpx",
		);

		expect(result.blocking).toBe(false);
		expect(result.externalId).toBe("es_fallback_id");
	});

	it("resolveLegacyExternalId treats an empty idODE the same as a missing one", () => {
		expect(resolveLegacyExternalId({ idODE: "", id: "es_x" })).toBe("es_x");
		expect(resolveLegacyExternalId({ idODE: "es_y", id: "es_x" })).toBe("es_y");
		expect(resolveLegacyExternalId({})).toBe("");
	});

	it("falls back to technicalLocationStr when rutaAccesoContenidos is an empty string", () => {
		const result = mapLegacyRecord(
			{
				idODE: "es_test",
				descriptionStr: "d",
				rightsCopyrightAndOtherRestrictionsStr: "creative commons: attribution",
				rutaAccesoContenidos: "",
				technicalLocationStr: "https://ode.educacion.es/INTEF/es_test",
			},
			"fallback.elpx",
		);

		expect(result.resource.sourceUri).toBe(
			"https://ode.educacion.es/INTEF/es_test",
		);
	});

	it("truncates resourceType/subjects/levels/keywords that exceed the destination column limits, with warnings", () => {
		const longSubject = "M".repeat(300);
		const longLevel = "N".repeat(150);
		const longKeywords = Array.from({ length: 5 }, (_, i) =>
			`palabra-clave-larga-numero-${i}`.repeat(10),
		);

		const result = mapLegacyRecord(
			{
				idODE: "es_test_long",
				descriptionStr: "d",
				rightsCopyrightAndOtherRestrictionsStr: "creative commons: attribution",
				knowledgeArea: [longSubject],
				learningContext: [longLevel],
				labelsStr: longKeywords,
			},
			"fallback.elpx",
		);

		expect(result.blocking).toBe(false);
		expect(result.resource.subjects[0]?.length).toBeLessThanOrEqual(255);
		expect(result.resource.levels[0]?.length).toBeLessThanOrEqual(100);
		expect(result.resource.keywords?.length).toBeLessThanOrEqual(1000);
		expect(result.warnings.some((w) => w.field === "subjects")).toBe(true);
		expect(result.warnings.some((w) => w.field === "levels")).toBe(true);
		expect(result.warnings.some((w) => w.field === "keywords")).toBe(true);
	});

	it("does not warn about truncation when all values already fit the destination limits", () => {
		const result = mapLegacyRecord(
			{
				idODE: "es_test_short",
				descriptionStr: "d",
				rightsCopyrightAndOtherRestrictionsStr: "creative commons: attribution",
				knowledgeArea: ["Matemáticas"],
				learningContext: ["Bachillerato"],
				labelsStr: ["geometria", "areas"],
			},
			"fallback.elpx",
		);

		expect(result.warnings.some((w) => w.field === "subjects")).toBe(false);
		expect(result.warnings.some((w) => w.field === "levels")).toBe(false);
		expect(result.warnings.some((w) => w.field === "keywords")).toBe(false);
		expect(result.resource.keywords).toBe("geometria,areas");
	});

	describe("importedAt (regresión hallazgo P2, revisión #268: fechas de calendario imposibles no deben normalizarse en silencio)", () => {
		const base = {
			idODE: "es_test_date",
			descriptionStr: "d",
			rightsCopyrightAndOtherRestrictionsStr: "creative commons: attribution",
		};

		it("parsea fechaRegistro YYYYMMDD válida", () => {
			const result = mapLegacyRecord(
				{ ...base, fechaRegistro: "20230228" },
				"fallback.elpx",
			);
			expect(result.resource.importedAt?.toISOString()).toBe(
				"2023-02-28T00:00:00.000Z",
			);
		});

		it("rechaza fechaRegistro con un 31 de febrero en vez de normalizarlo al 3 de marzo", () => {
			// Date.UTC(2023, 1, 31) no lanza ni da NaN: desborda a 2023-03-03.
			const result = mapLegacyRecord(
				{ ...base, fechaRegistro: "20230231" },
				"fallback.elpx",
			);
			expect(result.resource.importedAt).toBeNull();
		});

		it("rechaza fechaRegistro con un mes fuera de rango (13)", () => {
			const result = mapLegacyRecord(
				{ ...base, fechaRegistro: "20231301" },
				"fallback.elpx",
			);
			expect(result.resource.importedAt).toBeNull();
		});

		it("rechaza el 29 de febrero en un año no bisiesto pero lo acepta en uno bisiesto", () => {
			const nonLeap = mapLegacyRecord(
				{ ...base, fechaRegistro: "20230229" },
				"fallback.elpx",
			);
			expect(nonLeap.resource.importedAt).toBeNull();

			const leap = mapLegacyRecord(
				{ ...base, fechaRegistro: "20240229" },
				"fallback.elpx",
			);
			expect(leap.resource.importedAt?.toISOString()).toBe(
				"2024-02-29T00:00:00.000Z",
			);
		});

		it("acepta un publicationDate ISO válido con hora completa", () => {
			const result = mapLegacyRecord(
				{ ...base, publicationDate: "2021-05-29T13:48:27.339Z" },
				"fallback.elpx",
			);
			expect(result.resource.importedAt?.toISOString()).toBe(
				"2021-05-29T13:48:27.339Z",
			);
		});

		it("rechaza un publicationDate ISO con un 31 de febrero y cae al fallback fechaRegistro", () => {
			// new Date("2023-02-31") tiene el mismo problema de normalización que
			// Date.UTC: desborda a 2023-03-03 en vez de fallar.
			const result = mapLegacyRecord(
				{
					...base,
					publicationDate: "2023-02-31T10:00:00.000Z",
					fechaRegistro: "20220101",
				},
				"fallback.elpx",
			);
			expect(result.resource.importedAt?.toISOString()).toBe(
				"2022-01-01T00:00:00.000Z",
			);
		});

		it("conserva la URL preview del JSON como imagen de la tarjeta (issue #407)", async () => {
			const json = await loadFixture("es_2024052212_9181312");
			const result = mapLegacyRecord(json, "fallback.elpx");

			expect(result.blocking).toBe(false);
			expect(result.resource.previewImageUrl).toBe(
				"https://ode.educacion.es/INTEF/es_2024052212_9181312/vistaPreviaAgrega.png",
			);
		});

		it("ignora un preview que no es http(s) y no bloquea la importación", async () => {
			const json = await loadFixture("es_2024052212_9181312");
			const result = mapLegacyRecord(
				{ ...json, preview: "javascript:alert(1)" },
				"fallback.elpx",
			);

			expect(result.blocking).toBe(false);
			expect(result.resource.previewImageUrl).toBeNull();
			expect(result.warnings.map((warning) => warning.field)).toContain(
				"preview",
			);
		});

		// #521: los artículos traen la preview como ruta relativa del Drupal antiguo.
		describe("preview con ruta relativa del Procomún antiguo (#521)", () => {
			it("la resuelve contra https://procomun.intef.es por defecto", async () => {
				const json = await loadFixture("es_2024052212_9181312");
				const result = mapLegacyRecord(
					{
						...json,
						preview: "/sites/default/files/articulos/2026-11/dele.png",
					},
					"fallback.elpx",
				);

				expect(result.resource.previewImageUrl).toBe(
					"https://procomun.intef.es/sites/default/files/articulos/2026-11/dele.png",
				);
				expect(result.warnings.map((w) => w.field)).not.toContain("preview");
				expect(DEFAULT_LEGACY_PROCOMUN_BASE_URL).toBe(
					"https://procomun.intef.es",
				);
			});

			it("usa la base configurada si el dominio cambia", async () => {
				const json = await loadFixture("es_2024052212_9181312");
				const result = mapLegacyRecord(
					{ ...json, preview: "/files/articulos/a b.jpg" },
					"fallback.elpx",
					{ legacyBaseUrl: "https://bancomultimedia.intef.es/" },
				);

				expect(result.resource.previewImageUrl).toBe(
					"https://bancomultimedia.intef.es/files/articulos/a%20b.jpg",
				);
			});

			it("no acepta rutas relativas al protocolo ni sin barra inicial", async () => {
				const json = await loadFixture("es_2024052212_9181312");
				// El parser de URL quita tabuladores y saltos de línea: "/\t/host"
				// acabaría siendo "//host" y saldría del portal.
				for (const preview of [
					"//evil.example/a.png",
					"files/a.png",
					"/\t/evil.example/a.png",
					"/\n/evil.example/a.png",
				]) {
					const result = mapLegacyRecord({ ...json, preview }, "fallback.elpx");
					expect(result.resource.previewImageUrl).toBeNull();
					expect(result.warnings.map((w) => w.field)).toContain("preview");
				}
			});
		});

		it("deja la miniatura vacía cuando el JSON no trae preview", async () => {
			const json = await loadFixture("es_2024052212_9181312");
			const { preview: _preview, ...withoutPreview } = json;
			const result = mapLegacyRecord(withoutPreview, "fallback.elpx");

			expect(result.resource.previewImageUrl).toBeNull();
			expect(result.warnings.map((warning) => warning.field)).not.toContain(
				"preview",
			);
		});

		it("devuelve importedAt null cuando no hay ninguna fecha de origen utilizable", () => {
			const result = mapLegacyRecord(
				{
					...base,
					publicationDate: "2023-02-31T10:00:00.000Z",
					fechaRegistro: "20231301",
				},
				"fallback.elpx",
			);
			expect(result.resource.importedAt).toBeNull();
		});
	});
});

describe("mapLegacyRecord — estado de publicación (issue #447)", () => {
	it("published = 1 se importa como publicado, sin aviso", async () => {
		const json = await loadFixture("es_2024052212_9181312");
		const result = mapLegacyRecord(json, "fallback.elpx");

		expect(result.resource.editorialStatus).toBe("published");
		expect(result.resource.sourcePublished).toBe(1);
		expect(result.warnings.map((w) => w.field)).not.toContain("published");
	});

	it("published = 0 se importa como borrador", async () => {
		const json = await loadFixture("es_2024052212_9181312");
		const result = mapLegacyRecord({ ...json, published: 0 }, "fallback.elpx");

		expect(result.blocking).toBe(false);
		expect(result.resource.editorialStatus).toBe("draft");
		expect(result.resource.sourcePublished).toBe(0);
		expect(result.warnings.map((w) => w.field)).not.toContain("published");
	});

	it("published ausente o desconocido se importa como borrador y se avisa", async () => {
		const json = await loadFixture("es_2024052212_9181312");
		const { published: _published, ...withoutPublished } = json;
		for (const record of [withoutPublished, { ...json, published: "x" }]) {
			const result = mapLegacyRecord(record, "fallback.elpx");
			expect(result.blocking).toBe(false);
			expect(result.resource.editorialStatus).toBe("draft");
			expect(
				result.warnings.find((w) => w.field === "published")?.message,
			).toContain("se importa como borrador");
		}
	});
});

describe("mapLegacyRecord — certified (issue #420)", () => {
	it("certified = 1 marca el recurso como validado en origen", async () => {
		const json = await loadFixture("es_2024052212_9181312");
		const result = mapLegacyRecord({ ...json, certified: 1 }, "fallback.elpx");

		expect(result.resource.certified).toBe(true);
	});

	it("certified = 0 o nulo no lo marca", async () => {
		const json = await loadFixture("es_2024052212_9181312");
		expect(mapLegacyRecord(json, "fallback.elpx").resource.certified).toBe(
			false,
		);
		expect(
			mapLegacyRecord({ ...json, certified: null }, "fallback.elpx").resource
				.certified,
		).toBe(false);
	});
});

describe("mapLegacyRecord — visitas históricas (issue #645)", () => {
	it("lee visits de un recurso (ODE) y de un artículo (POST)", async () => {
		const ode = await loadFixture("es_2024052212_9181312");
		expect(
			mapLegacyRecord({ ...ode, visits: 546 }, "fallback.elpx").resource
				.legacyViewCount,
		).toBe(546);
		const post = await loadFixture("1400000000001");
		expect(
			mapLegacyRecord({ ...post, visits: 1457 }, "1400000000001.elpx").resource
				.legacyViewCount,
		).toBe(1457);
	});

	it("sin visits queda nulo y sin aviso; 0 es un valor válido", async () => {
		const json = await loadFixture("es_2024052212_9181312");
		const without = mapLegacyRecord(json, "fallback.elpx");
		expect(without.resource.legacyViewCount).toBeNull();
		expect(without.warnings.some((w) => w.field === "visits")).toBe(false);
		expect(
			mapLegacyRecord({ ...json, visits: 0 }, "fallback.elpx").resource
				.legacyViewCount,
		).toBe(0);
	});

	it("un valor no válido se ignora con aviso, sin bloquear el registro", async () => {
		const json = await loadFixture("es_2024052212_9181312");
		for (const visits of [-1, 1.5, "546", 2_147_483_648]) {
			const result = mapLegacyRecord(
				{ ...json, visits } as LegacyOdeJson,
				"fallback.elpx",
			);
			expect(result.resource.legacyViewCount).toBeNull();
			expect(result.blocking).toBe(false);
			expect(result.warnings).toContainEqual({
				field: "visits",
				message: "visits no válido: se ignora",
			});
		}
	});
});

describe("mapLegacyRecord — correo de quien publicó (issue #456)", () => {
	it("devuelve publicatorEmailStr normalizado y no cambia los campos de autoría en texto", async () => {
		const json = await loadFixture("es_2024052212_9181312");
		const before = mapLegacyRecord(json, "fallback.elpx");
		const result = mapLegacyRecord(
			{ ...json, publicatorEmailStr: "  Docente.Dos@Ejemplo.TEST " },
			"fallback.elpx",
		);

		expect(result.publicatorEmail).toBe("docente.dos@ejemplo.test");
		expect(result.resource.author).toBe(before.resource.author);
		expect(result.resource.otherAuthors).toBe(before.resource.otherAuthors);
		expect(result.resource.publisher).toBe(before.resource.publisher);
	});

	it("sin publicatorEmailStr devuelve null y el registro sigue siendo importable", async () => {
		const json = await loadFixture("es_2024052212_9181312");
		const { publicatorEmailStr: _email, ...withoutEmail } = json;
		const result = mapLegacyRecord(withoutEmail, "fallback.elpx");

		expect(result.publicatorEmail).toBeNull();
		expect(result.blocking).toBe(false);
	});
});

// #446: el Procomún antiguo exporta sus artículos como pares .json+.elpx con
// `type: "POST"`. Sin licencia en el JSON, el importador los bloqueaba todos.
describe("mapLegacyRecord — artículos (issue #446)", () => {
	it("un artículo sin licencia no se bloquea: recibe la licencia por defecto y se avisa", async () => {
		const json = await loadFixture("1400000000001");
		expect(json.rightsCopyrightAndOtherRestrictionsStr).toBeUndefined();

		const result = mapLegacyRecord(json, "1400000000001.elpx");

		expect(result.blockingErrors).toEqual([]);
		expect(result.blocking).toBe(false);
		expect(result.resource.license).toBe(DEFAULT_LICENSE);
		expect(result.warnings).toContainEqual({
			field: "license",
			message: `El artículo no trae licencia; se asigna la de por defecto de la plataforma ("${DEFAULT_LICENSE}")`,
		});
	});

	it("aplica las reglas de los artículos: tipo «Artículo», descripción fija y autor desde publicatorStr", async () => {
		const json = await loadFixture("1400000000001");
		const result = mapLegacyRecord(json, "1400000000001.elpx");

		expect(result.kind).toBe("article");
		expect(result.externalId).toBe("1400000000001");
		expect(result.resource.title).toBe("Aula invertida");
		expect(result.resource.description).toBe(
			"Artículo relacionado con Aula invertida",
		);
		expect(result.resource.resourceType).toBe("articulo");
		expect(result.warnings.map((w) => w.field)).not.toContain("resourceType");
		expect(result.resource.author).toBe("Docente Articulista");
		expect(result.resource.publisher).toBe("Docente Articulista");
		expect(result.publicatorEmail).toBe("articulista.uno@ejemplo.test");
		expect(result.resource.editorialStatus).toBe("published");
		expect(result.resource.language).toBe("es");
		expect(result.resource.subjects).toEqual(["Matemáticas"]);
		expect(result.resource.keywords).toBe(
			"aula invertida,metodología,Ayuda Procomún",
		);
		expect(result.resource.importedAt?.toISOString()).toBe(
			"2021-10-21T08:43:00.000Z",
		);
	});

	it("devuelve el cuerpo HTML del artículo tal cual, sin llevarlo a la descripción", async () => {
		const json = await loadFixture("1400000000001");
		const result = mapLegacyRecord(json, "1400000000001.elpx");

		expect(result.articleHtml).toBe(json.descriptionStr ?? null);
		expect(result.articleHtml).toContain(
			'src="http://imagenes.ejemplo.test/fotos/aula-invertida.jpg"',
		);
		expect(result.resource.description).not.toContain("<");
	});

	it("un artículo con published = 0 entra como borrador", async () => {
		const json = await loadFixture("ArtBorrador000000001");
		const result = mapLegacyRecord(json, "ArtBorrador000000001.elpx");

		expect(result.kind).toBe("article");
		expect(result.blocking).toBe(false);
		expect(result.resource.editorialStatus).toBe("draft");
		expect(result.resource.sourcePublished).toBe(0);
		expect(result.resource.description).toBe(
			"Artículo relacionado con Artículo en borrador",
		);
	});

	it("si un artículo sí trae licencia, se respeta con las reglas de siempre", async () => {
		const json = await loadFixture("1400000000001");
		const result = mapLegacyRecord(
			{
				...json,
				rightsCopyrightAndOtherRestrictionsStr:
					"creative commons: attribution - non commercial",
			},
			"1400000000001.elpx",
		);

		expect(result.resource.license).toBe("cc-by-nc");
		expect(result.warnings.map((w) => w.field)).not.toContain("license");
	});

	it("los ODE no cambian: kind «ode» y sin cuerpo de artículo", async () => {
		const json = await loadFixture("es_2024052212_9181312");
		const result = mapLegacyRecord(json, "fallback.elpx");

		expect(result.kind).toBe("ode");
		expect(result.articleHtml).toBeNull();
		expect(result.resource.resourceType).not.toBe("articulo");
	});
});
