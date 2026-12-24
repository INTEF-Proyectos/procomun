import { describe, expect, test } from "bun:test";
import {
	buildLegacyDrupalIdIndex,
	type LegacyCommunityJson,
	mapLegacyCommunity,
	parseLegacyCommunityContent,
	parseLegacyCommunityUsers,
} from "./community.ts";

// Datos sintéticos con la forma del exportador de #495: nunca correos ni
// nombres reales.
function community(
	overrides: Partial<LegacyCommunityJson> = {},
): LegacyCommunityJson {
	return {
		id: 9001,
		label: "Docentes de Ciencias Sintéticas",
		type: "community",
		published: 1,
		description: "<p>Comunidad de prueba</p>\r\n",
		idElasticSearch: "SintEticoES0001",
		miembros: { "501": "ana.prueba@ejemplo.es" },
		admins: { "501": "ana.prueba@ejemplo.es" },
		odes: "-",
		posts: "-",
		urlDrupal: ["/comunidades/9001"],
		metadata: {
			id: "SintEticoES0001",
			idDrupal: "9001",
			type: "COMMUNITY",
			titleStr: "Otro título que no se usa",
			published: 0,
			communityDate: "2024-08-29T12:53:38.000Z",
			descriptionStr: "Otra descripción que no se usa",
			labelsStr: ['"tic"', "Ciencias"],
			communityAdminSupsStr: ["no.se.usa@ejemplo.es"],
			certified: "0",
		},
		...overrides,
	};
}

describe("mapLegacyCommunity (#495)", () => {
	test("mapea identidad, trazabilidad y modalidad pública", () => {
		const { mapped, blockingErrors } = mapLegacyCommunity(community());
		expect(blockingErrors).toEqual([]);
		expect(mapped).toMatchObject({
			externalId: "9001",
			importSource: "legacy-procomun",
			title: "Docentes de Ciencias Sintéticas",
			description: "Comunidad de prueba",
			visibility: "public",
			published: true,
			legacySearchId: "SintEticoES0001",
			legacyUrls: ["/comunidades/9001"],
		});
		expect(mapped?.slugBase).toBe("docentes-de-ciencias-sinteticas");
	});

	test("community_private es privada y el published de arriba manda sobre metadata.published", () => {
		const privada = mapLegacyCommunity(
			community({ type: "community_private", published: 1 }),
		).mapped;
		expect(privada?.visibility).toBe("private");
		// metadata.published = 0, pero vale el del nivel superior.
		expect(privada?.published).toBe(true);

		const noPublicada = mapLegacyCommunity(
			community({
				published: 0,
				metadata: { published: 1 } as LegacyCommunityJson["metadata"],
			}),
		).mapped;
		expect(noPublicada?.visibility).toBe("public");
		expect(noPublicada?.published).toBe(false);
	});

	test("published con valor desconocido o ausente entra como no publicada con aviso", () => {
		for (const published of [undefined, "sí", 2]) {
			const { mapped } = mapLegacyCommunity(
				community({ published: published as never }),
			);
			expect(mapped?.published).toBe(false);
			expect(mapped?.warnings.join(" ")).toContain("published");
		}
		expect(
			mapLegacyCommunity(community({ published: "1" })).mapped?.published,
		).toBe(true);
	});

	test("un tipo desconocido bloquea: no se adivina si es privada", () => {
		const { mapped, blockingErrors } = mapLegacyCommunity(
			community({ type: "group" }),
		);
		expect(mapped).toBeNull();
		expect(blockingErrors.join(" ")).toContain("type");
	});

	test("sin id o sin label se bloquea", () => {
		expect(mapLegacyCommunity(community({ id: undefined })).mapped).toBeNull();
		expect(mapLegacyCommunity(community({ label: "  " })).mapped).toBeNull();
	});

	test("la descripción HTML se limpia como en los itinerarios y vacía usa el título", () => {
		const { mapped } = mapLegacyCommunity(
			community({
				description:
					"<p>Primera &amp; línea</p>\r\n<p>Segunda<br>tercera&nbsp;línea</p>",
			}),
		);
		expect(mapped?.description).toBe(
			"Primera & línea\n\nSegunda\ntercera línea",
		);

		const vacia = mapLegacyCommunity(community({ description: "<p> </p>" }));
		expect(vacia.mapped?.description).toBe("Docentes de Ciencias Sintéticas");
		expect(vacia.mapped?.warnings.join(" ")).toContain("description");
	});

	test("de metadata solo usa labelsStr, sin comillas y sin repetir", () => {
		const { mapped } = mapLegacyCommunity(
			community({
				metadata: {
					labelsStr: ['"tic"', " Ciencias ", "tic", "uno, dos"],
					titleStr: "No",
				},
			}),
		);
		expect(mapped?.labels).toEqual(["tic", "Ciencias", "uno", "dos"]);
		expect(mapped?.title).toBe("Docentes de Ciencias Sintéticas");
		expect(JSON.stringify(mapped)).not.toContain("no.se.usa@ejemplo.es");
	});

	test("labelsStr: quita las comillas de los extremos, no las de dentro", () => {
		const start = performance.now();
		const quotes = '"'.repeat(100_000);
		const { mapped } = mapLegacyCommunity(
			community({
				metadata: { labelsStr: ["«“l'art”»", '""', `a${quotes}b`] },
			}),
		);
		expect(mapped?.labels).toEqual(["l'art", `a${quotes}b`]);
		expect(performance.now() - start).toBeLessThan(1000);
	});

	test("imagen: solo una ruta relativa al portal", () => {
		expect(
			mapLegacyCommunity(
				community({ image: "/sites/default/files/comunidades/a.png" }),
			).mapped?.imagePath,
		).toBe("/sites/default/files/comunidades/a.png");
		for (const image of ["//evil.example/a.png", "a.png", "https://x/a.png"]) {
			const { mapped } = mapLegacyCommunity(community({ image }));
			expect(mapped?.imagePath).toBeNull();
			expect(mapped?.warnings.join(" ")).toContain("image");
		}
		expect(mapLegacyCommunity(community()).mapped?.imagePath).toBeNull();
	});

	test("un administrador que también es miembro queda solo como administrador", () => {
		const { mapped } = mapLegacyCommunity(
			community({
				miembros: {
					"501": "ana.prueba@ejemplo.es",
					"502": "BEA.Prueba@Ejemplo.es ",
				},
				admins: { "501": "ana.prueba@ejemplo.es" },
			}),
		);
		expect(mapped?.admins).toEqual([
			{
				uid: "501",
				legacyId: "legacy-procomun:user:501",
				email: "ana.prueba@ejemplo.es",
			},
		]);
		expect(mapped?.members).toEqual([
			{
				uid: "502",
				legacyId: "legacy-procomun:user:502",
				email: "bea.prueba@ejemplo.es",
			},
		]);
	});

	test("los avisos nunca llevan correos", () => {
		const { mapped } = mapLegacyCommunity(
			community({
				miembros: { "x@ejemplo.es": "x@ejemplo.es", "503": "-" },
				published: undefined,
			}),
		);
		expect(mapped?.members).toEqual([
			{ uid: "503", legacyId: "legacy-procomun:user:503", email: null },
		]);
		expect(mapped?.warnings.join(" ")).not.toContain("@");
	});
});

describe("parseLegacyCommunityUsers", () => {
	test("«-», vacío y null son sin relaciones", () => {
		for (const value of ["-", " - ", "", null, undefined, {}, []]) {
			expect(parseLegacyCommunityUsers(value).users).toEqual([]);
		}
	});

	test("admite el objeto uid → correo y la lista antigua de uids", () => {
		expect(
			parseLegacyCommunityUsers({ "10": "a@ejemplo.es", "11": "" }).users,
		).toEqual([
			{ uid: "10", legacyId: "legacy-procomun:user:10", email: "a@ejemplo.es" },
			{ uid: "11", legacyId: "legacy-procomun:user:11", email: null },
		]);
		expect(
			parseLegacyCommunityUsers("10, 11,10").users.map((u) => u.uid),
		).toEqual(["10", "11"]);
		expect(
			parseLegacyCommunityUsers([12, "13"]).users.map((u) => u.uid),
		).toEqual(["12", "13"]);
	});

	test("ids no numéricos se descartan y se cuentan", () => {
		const parsed = parseLegacyCommunityUsers("10, abc, 3.5");
		expect(parsed.users.map((u) => u.uid)).toEqual(["10"]);
		expect(parsed.invalid).toBe(2);
	});
});

describe("parseLegacyCommunityContent (Q-11)", () => {
	test("«-» y vacío son sin relaciones", () => {
		for (const value of ["-", "", null, undefined, []]) {
			expect(parseLegacyCommunityContent(value).refs).toEqual([]);
		}
	});

	test("lee [idDrupal: idElasticSearch] en sus variantes", () => {
		const expected = [
			{ legacyId: "38341", searchId: "es_2023120112_9112554" },
			{ legacyId: "19648", searchId: "1497282050376" },
		];
		for (const value of [
			"[38341: es_2023120112_9112554], [19648: 1497282050376]",
			"[38341: es_2023120112_9112554, 19648: 1497282050376]",
			"[38341:es_2023120112_9112554],[19648:1497282050376]",
			["[38341: es_2023120112_9112554]", "19648: 1497282050376"],
		]) {
			expect(parseLegacyCommunityContent(value).refs).toEqual(expected);
		}
		// En un objeto, JavaScript ordena las claves numéricas; el orden no
		// importa en una comunidad.
		expect(
			parseLegacyCommunityContent({
				"38341": "es_2023120112_9112554",
				"19648": "1497282050376",
			}).refs,
		).toEqual([...expected].reverse());
	});

	test("el formato antiguo, solo con el id de Drupal, queda sin id de búsqueda", () => {
		expect(parseLegacyCommunityContent("19648, 19660").refs).toEqual([
			{ legacyId: "19648", searchId: null },
			{ legacyId: "19660", searchId: null },
		]);
	});

	test("repetidos fuera e ids de Drupal no numéricos se cuentan como inválidos", () => {
		const parsed = parseLegacyCommunityContent("[1: a], [1: a], [x: b], [2: ]");
		expect(parsed.refs).toEqual([
			{ legacyId: "1", searchId: "a" },
			{ legacyId: "2", searchId: null },
		]);
		expect(parsed.invalid).toBe(1);
	});
});

describe("índice de IDs de Drupal de ODE y artículos (#493)", () => {
	test("idDrupal → external_id; repetido con otro destino es ambiguo", () => {
		const index = buildLegacyDrupalIdIndex([
			{ idDrupal: "38341", externalId: "es_ode_1" },
			{ idDrupal: 54004, externalId: "1400000000001" },
			{ idDrupal: " 85199 ", externalId: "es_ode_3" },
			// El mismo registro exportado dos veces no es ambiguo.
			{ idDrupal: "85199", externalId: "es_ode_3" },
			{ idDrupal: "1", externalId: "es_a" },
			{ idDrupal: "1", externalId: "es_b" },
			{ idDrupal: null, externalId: "es_sin_drupal" },
			{ idDrupal: "x1", externalId: "es_no_numerico" },
			{ idDrupal: "2", externalId: "" },
		]);
		expect(Object.fromEntries(index)).toEqual({
			"38341": "es_ode_1",
			"54004": "1400000000001",
			"85199": "es_ode_3",
			"1": null,
		});
	});

	test("la forma real del exportador: IDs de Drupal sueltos se traducen con el índice", () => {
		const index = buildLegacyDrupalIdIndex([
			{ idDrupal: "38341", externalId: "es_ode_1" },
			{ idDrupal: "54004", externalId: "es_ode_2" },
			{ idDrupal: "1", externalId: "es_a" },
			{ idDrupal: "1", externalId: "es_b" },
			{ idDrupal: "72001", externalId: "1400000000001" },
		]);
		const { mapped } = mapLegacyCommunity(
			community({
				odes: " 38341,54004 ,  85199, 1 ",
				posts: "[72001: 1400000000999]",
				miembros: "-",
				admins: "3848",
			}),
			{ drupalIndex: index },
		);
		expect(mapped?.odes).toEqual([
			{ legacyId: "38341", searchId: "es_ode_1" },
			{ legacyId: "54004", searchId: "es_ode_2" },
			{ legacyId: "85199", searchId: null },
			{ legacyId: "1", searchId: null },
		]);
		// El idElasticSearch explícito del JSON manda sobre el índice.
		expect(mapped?.posts).toEqual([
			{ legacyId: "72001", searchId: "1400000000999" },
		]);
		expect(mapped?.admins.map((ref) => ref.uid)).toEqual(["3848"]);
		expect(mapped?.members).toEqual([]);
		expect(mapped?.warnings).toContain(
			"odes: 1 identificador(es) de Drupal ambiguos: quedan pendientes",
		);
	});

	test("sin índice, los IDs sueltos siguen sin id de búsqueda", () => {
		const { mapped } = mapLegacyCommunity(
			community({ odes: "38341, 54004, 85199" }),
		);
		expect(mapped?.odes.map((ref) => ref.searchId)).toEqual([null, null, null]);
	});
});
