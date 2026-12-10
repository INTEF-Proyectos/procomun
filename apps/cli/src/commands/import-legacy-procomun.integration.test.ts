import { beforeAll, describe, expect, test } from "bun:test";
import { copyFile, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { LEGACY_IMPORT_SYSTEM_USER_ID } from "@procomun/db/legacy-import";
import {
	getElpxProjectByResourceId,
	listMediaItemsForResource,
	listResources,
	listTaxonomies,
} from "@procomun/db/repository";
import {
	resourceEducationalAreas,
	resources,
	resourceViewCounts,
	uploadSessions,
	user,
} from "@procomun/db/schema";
import { eq, inArray, sql } from "drizzle-orm";
import { Hono } from "hono";
import { searchResources } from "../../../api/src/fts/search.ts";
import { elpxContentRoutes } from "../../../api/src/routes/elpx-content.ts";
import { computeFileSha256 } from "../../../api/src/uploads/config.ts";
import {
	loadImportLegacyProcomunDependencies,
	runBackfillLegacyEducationalAreas,
	runFixLegacyLanguage,
	runFixLegacyPublished,
	runImportLegacyProcomun,
	runLinkLegacyAuthors,
	runMarkLegacyCertified,
} from "./import-legacy-procomun.ts";

// Fixtures versionadas (anonimizadas, ver ADR-0029): 3 pares .json+.elpx reales
// de ode-export/, uno de ellos (es_2025101012_9102834) con una combinación de
// licencia CC inexistente ("non derived" + "share alike"), a propósito, para
// probar de extremo a extremo la resolución ND+SA -> *-sa de normalizeLicense()
// (ND y SA son mutuamente excluyentes en las licencias CC reales; se prioriza
// SA sobre ND en vez de bloquear el registro — decisión de negocio confirmada
// tras la revisión del PR #268, ver ADR-0029).
const FIXTURES_DIR = path.join(
	import.meta.dir,
	"../test-fixtures/legacy-procomun",
);

const MINIMAL_CONTENT_XML_TEMPLATE = `<?xml version="1.0" encoding="UTF-8"?>
<ode xmlns="http://www.intef.es/xsd/ode" version="2.0">
  <odeProperties>
    <odeProperty>
      <key>pp_title</key>
      <value>Recurso de prueba __MARKER__</value>
    </odeProperty>
    <odeProperty>
      <key>pp_lang</key>
      <value>es</value>
    </odeProperty>
    <odeProperty>
      <key>pp_license</key>
      <value>creative commons: attribution</value>
    </odeProperty>
  </odeProperties>
</ode>`;

/** Construye un .elpx (ZIP) mínimo pero válido, con contenido distinto según
 * `marker` — necesario porque toda la suite comparte una única BD PGlite: dos
 * llamadas con `marker` distinto producen checksums distintos, garantizando
 * que un describe no colisione por accidente con contenido ya persistido por
 * otro (ver elpx_projects.hash UNIQUE). Dos llamadas con el MISMO `marker`
 * producen bytes idénticos a propósito, para los tests que necesitan
 * contenido duplicado real (dedup, carrera). */
async function createMinimalElpx(
	destPath: string,
	marker: string,
): Promise<void> {
	const staging = await mkdtemp(path.join(tmpdir(), "elpx-staging-"));
	const contentXml = MINIMAL_CONTENT_XML_TEMPLATE.replace("__MARKER__", marker);
	await writeFile(path.join(staging, "content.xml"), contentXml, "utf-8");
	const proc = Bun.spawn(
		["python3", "-m", "zipfile", "-c", destPath, "content.xml"],
		{
			cwd: staging,
			stdout: "ignore",
			stderr: "ignore",
		},
	);
	const exitCode = await proc.exited;
	if (exitCode !== 0)
		throw new Error(`No se pudo crear el .elpx sintético (exit ${exitCode})`);
}

describe("import:legacy-procomun (integración, PGlite en memoria vía test-setup.ts)", () => {
	let deps: Awaited<ReturnType<typeof loadImportLegacyProcomunDependencies>>;

	beforeAll(async () => {
		process.env.UPLOAD_STORAGE_DIR = await mkdtemp(
			path.join(tmpdir(), "legacy-import-storage-"),
		);
		deps = await loadImportLegacyProcomunDependencies();
	});

	test("--dry-run no persiste nada en base de datos", async () => {
		const report = await runImportLegacyProcomun(
			{ sourceDir: FIXTURES_DIR, dryRun: true },
			deps,
		);

		expect(report.totals.pairsFound).toBe(3);
		expect(report.totals.blocked).toBe(0);
		expect(report.totals.imported).toBe(3); // would_import
		expect(
			report.records.filter((r) => r.outcome === "would_import"),
		).toHaveLength(3);

		const stillMissing = await deps.repo.findLegacyResourceByExternalId(
			deps.getDb().db,
			"legacy-procomun",
			"es_2024052212_9181312",
		);
		expect(stillMissing).toBeNull();
	});

	test("una ejecución real importa los 3 pares, resolviendo la licencia ND+SA inexistente a cc-by-nc-sa con warning", async () => {
		const report = await runImportLegacyProcomun(
			{ sourceDir: FIXTURES_DIR, dryRun: false },
			deps,
		);

		expect(report.totals.pairsFound).toBe(3);
		expect(report.totals.imported).toBe(3);
		expect(report.totals.blocked).toBe(0);
		expect(report.totals.errored).toBe(0);

		const imported = await deps.repo.findLegacyResourceByExternalId(
			deps.getDb().db,
			"legacy-procomun",
			"1615293421477",
		);
		expect(imported).not.toBeNull();
		if (!imported) return; // la aserción previa ya ha fallado el test; solo estrecha el tipo

		const elpxProject = await getElpxProjectByResourceId(
			deps.getDb().db,
			imported.id,
		);
		expect(elpxProject?.hasPreview).toBe(true);
		// El hash debe ser el checksum SHA-256 real del .elpx (no un UUID
		// aleatorio), condición necesaria para que la deduplicación por
		// contenido documentada en design.md funcione de verdad.
		const realChecksum = await computeFileSha256(
			path.join(FIXTURES_DIR, "1615293421477.elpx"),
		);
		expect(elpxProject?.hash).toBe(realChecksum);

		const media = await listMediaItemsForResource(deps.getDb().db, imported.id);
		expect(media).toHaveLength(1);
		expect(media[0]?.filename).toBe("1615293421477.elpx");

		const [resourceRow] = await deps
			.getDb()
			.db.select({
				createdAt: resources.createdAt,
				searchVector: resources.searchVector,
			})
			.from(resources)
			.where(eq(resources.id, imported.id));
		// createdAt debe reflejar la fecha de publicación original (1615293421477.json
		// -> publicationDate "2021-05-29T13:48:27.339Z"), no el instante de la
		// importación, para no alterar el orden del catálogo público.
		expect(resourceRow?.createdAt.toISOString()).toBe(
			"2021-05-29T13:48:27.339Z",
		);
		// El recurso debe quedar indexado para búsqueda de inmediato, sin
		// depender de una ejecución manual posterior de fts:reindex.
		expect(resourceRow?.searchVector).not.toBeNull();

		// es_2025101012_9102834 combina en origen "no derivadas" (ND) y
		// "compartir igual" (SA), mutuamente excluyentes en las licencias CC
		// reales — se resuelve a cc-by-nc-sa (prioriza SA) en vez de bloquear,
		// con un warning tolerable en el informe (ver ADR-0029).
		const ndSaRecord = report.records.find(
			(r) => r.externalId === "es_2025101012_9102834",
		);
		expect(ndSaRecord?.outcome).toBe("imported");
		expect(
			(ndSaRecord as { warnings?: string[] })?.warnings?.some((w) =>
				w.startsWith("license:"),
			),
		).toBe(true);

		const ndSaResource = await deps.repo.findLegacyResourceByExternalId(
			deps.getDb().db,
			"legacy-procomun",
			"es_2025101012_9102834",
		);
		expect(ndSaResource).not.toBeNull();
		if (!ndSaResource) return;
		const [ndSaRow] = await deps
			.getDb()
			.db.select({ license: resources.license })
			.from(resources)
			.where(eq(resources.id, ndSaResource.id));
		expect(ndSaRow?.license).toBe("cc-by-nc-sa");
	});

	test("la URL pública de preview del recurso importado resuelve 200, no 404 (regresión hallazgo P1 revisión #268)", async () => {
		// No basta con comprobar `extractPath/content.xml` en disco: el bug
		// reportado era justo que el directorio físico de extracción y el
		// identificador público de la preview podían desalinearse (extractPath
		// por uploadId vs. URL pública por checksum). Este test pasa por la
		// ruta HTTP real (elpxContentRoutes, montada como en apps/api/src/app.ts)
		// para verificar el contrato completo, no solo un campo de BD.
		const imported = await deps.repo.findLegacyResourceByExternalId(
			deps.getDb().db,
			"legacy-procomun",
			"1615293421477",
		);
		expect(imported).not.toBeNull();
		if (!imported) return;
		const elpxProject = await getElpxProjectByResourceId(
			deps.getDb().db,
			imported.id,
		);
		expect(elpxProject).not.toBeNull();
		if (!elpxProject) return;
		expect(elpxProject.hasPreview).toBe(true);

		const app = new Hono();
		app.route("/api/v1/elpx", elpxContentRoutes);

		// La URL pública real tal y como la construye buildElpxPreview() a partir
		// de elpx.hash (ver apps/api/src/elpx/preview.ts).
		const res = await app.request(
			`/api/v1/elpx/${elpxProject.hash}/index.html`,
		);
		expect(res.status).toBe(200);
		expect(res.headers.get("Content-Type")).toBe("text/html");
	});

	test("re-ejecutar sobre el mismo directorio es idempotente: 0 nuevos, 3 omitidos", async () => {
		const report = await runImportLegacyProcomun(
			{ sourceDir: FIXTURES_DIR, dryRun: false },
			deps,
		);

		expect(report.totals.imported).toBe(0);
		expect(report.totals.skippedExisting).toBe(3);
		expect(report.totals.blocked).toBe(0);
		expect(report.totals.errored).toBe(0);
	});

	test("--backfill-categories clasifica lo ya importado: en seco no escribe y repetirlo no cambia nada", async () => {
		const db = deps.getDb().db;
		const externalIds = [
			"1615293421477",
			"es_2024052212_9181312",
			"es_2025101012_9102834",
		];
		const ids: string[] = [];
		for (const externalId of externalIds) {
			const found = await deps.repo.findLegacyResourceByExternalId(
				db,
				"legacy-procomun",
				externalId,
			);
			if (found) ids.push(found.id);
		}
		expect(ids).toHaveLength(3);
		const areasOf = () =>
			db
				.select({
					categoryId: resourceEducationalAreas.categoryId,
					optionId: resourceEducationalAreas.optionId,
				})
				.from(resourceEducationalAreas)
				.where(inArray(resourceEducationalAreas.resourceId, ids))
				.orderBy(
					resourceEducationalAreas.categoryId,
					resourceEducationalAreas.optionId,
				);
		const fromImport = await areasOf();
		expect(fromImport).toEqual([
			{ categoryId: "educacion-secundaria-obligatoria", optionId: "eso-3-4" },
			{ categoryId: "educacion-secundaria-obligatoria", optionId: null },
			{ categoryId: "formacion-profesional", optionId: "grado-basico" },
		]);
		// Simula que se importaron antes de la correspondencia (#383).
		await db
			.delete(resourceEducationalAreas)
			.where(inArray(resourceEducationalAreas.resourceId, ids));

		const dry = await runBackfillLegacyEducationalAreas({ dryRun: true }, deps);
		expect(dry.dryRun).toBe(true);
		const ours = (report: typeof dry) =>
			report.categorizacionEducativa.categoriasNoReconocidas.filter((row) =>
				row.recursos.some((id) => externalIds.includes(id)),
			);
		expect(ours(dry)).toEqual([]);
		expect(dry.totals.processed).toBeGreaterThanOrEqual(3);
		expect(await areasOf()).toEqual([]);

		const real = await runBackfillLegacyEducationalAreas(
			{ dryRun: false },
			deps,
		);
		expect(real.categorizacionEducativa).toEqual(dry.categorizacionEducativa);
		expect(await areasOf()).toEqual(fromImport);

		const again = await runBackfillLegacyEducationalAreas(
			{ dryRun: false },
			deps,
		);
		expect(again.totals.processed).toBe(real.totals.processed - 3);
		expect(await areasOf()).toEqual(fromImport);
	});

	test("--only reprocesa un único externalId ya importado como omitido", async () => {
		const report = await runImportLegacyProcomun(
			{ sourceDir: FIXTURES_DIR, dryRun: false, only: "es_2024052212_9181312" },
			deps,
		);

		expect(report.totals.processed).toBe(1);
		expect(report.totals.skippedExisting).toBe(1);
	});
});

describe("import:legacy-procomun — deduplicación por contenido y limpieza de extractPath", () => {
	let deps: Awaited<ReturnType<typeof loadImportLegacyProcomunDependencies>>;
	let dupDir: string;

	beforeAll(async () => {
		process.env.UPLOAD_STORAGE_DIR = await mkdtemp(
			path.join(tmpdir(), "legacy-import-storage-dup-"),
		);
		deps = await loadImportLegacyProcomunDependencies();

		dupDir = await mkdtemp(path.join(tmpdir(), "legacy-import-dup-source-"));
		// Mismo binario .elpx (mismo checksum) bajo dos externalId distintos:
		// ejercita la deduplicación secundaria por contenido documentada en
		// design.md (dos resources.externalId distintos no pueden compartir
		// elpx_projects.hash). Contenido sintético con marker exclusivo de este
		// describe (ver createMinimalElpx): antes se reutilizaba el .elpx del
		// fixture bloqueado por licencia porque su contenido nunca llegaba a
		// extraerse/persistirse, pero desde que normalizeLicense() resuelve la
		// combinación ND+SA en vez de bloquear (ver ADR-0029), ese fixture SÍ se
		// persiste en el describe anterior — reutilizarlo aquí colisionaría con
		// su hash ya insertado (misma BD PGlite compartida por todo el archivo).
		const sourceElpx = path.join(dupDir, "dup-a.elpx");
		await createMinimalElpx(sourceElpx, "dedup-contenido");
		await copyFile(sourceElpx, path.join(dupDir, "dup-b.elpx"));
		for (const [name, externalId] of [
			["dup-a", "es_dup_a"],
			["dup-b", "es_dup_b"],
		] as const) {
			await writeFile(
				path.join(dupDir, `${name}.json`),
				JSON.stringify({
					idODE: externalId,
					titleStr: `Duplicado ${externalId}`,
					descriptionStr:
						"Contenido duplicado para test de deduplicación por hash.",
					generalLanguageStr: ["es"],
					rightsCopyrightAndOtherRestrictionsStr:
						"creative commons: attribution",
					resourceType: ["documento"],
				}),
			);
		}
	});

	test("el segundo recurso con el mismo contenido falla por hash duplicado sin borrar el extractPath del primero", async () => {
		const report = await runImportLegacyProcomun(
			{ sourceDir: dupDir, dryRun: false },
			deps,
		);

		expect(report.totals.processed).toBe(2);
		expect(report.totals.imported).toBe(1);
		expect(report.totals.errored).toBe(1);

		const succeeded = report.records.find((r) => r.outcome === "imported");
		const failed = report.records.find((r) => r.outcome === "error");
		expect(succeeded?.externalId).toBe("es_dup_a"); // orden alfabético: dup-a antes que dup-b
		expect(failed?.externalId).toBe("es_dup_b");
		// El mensaje confirma que la detección ocurrió ANTES de extraer (no un
		// fallo de inserción en BD tras una extracción ya realizada): prueba de
		// que getElpxProjectByHash() se comprueba antes de processElpxUpload().
		expect((failed as { message?: string })?.message).toContain(
			"no se vuelve a extraer",
		);

		const firstResource = await deps.repo.findLegacyResourceByExternalId(
			deps.getDb().db,
			"legacy-procomun",
			"es_dup_a",
		);
		expect(firstResource).not.toBeNull();
		if (!firstResource) return;

		const elpxProject = await getElpxProjectByResourceId(
			deps.getDb().db,
			firstResource.id,
		);
		expect(elpxProject).not.toBeNull();
		if (!elpxProject) return;

		// El extractPath del primer recurso debe seguir intacto: el intento
		// fallido del segundo NO debe haberlo borrado, o rompería la preview del
		// primero, que sigue legítimamente en uso.
		const contentXmlExists = await Bun.file(
			path.join(elpxProject.extractPath, "content.xml"),
		).exists();
		expect(contentXmlExists).toBe(true);

		const secondResource = await deps.repo.findLegacyResourceByExternalId(
			deps.getDb().db,
			"legacy-procomun",
			"es_dup_b",
		);
		expect(secondResource).toBeNull();
	});
});

describe("import:legacy-procomun — carrera real entre dos ejecuciones concurrentes (TOCTOU)", () => {
	let deps: Awaited<ReturnType<typeof loadImportLegacyProcomunDependencies>>;
	let raceDir: string;

	beforeAll(async () => {
		process.env.UPLOAD_STORAGE_DIR = await mkdtemp(
			path.join(tmpdir(), "legacy-import-storage-race-"),
		);
		deps = await loadImportLegacyProcomunDependencies();

		raceDir = await mkdtemp(path.join(tmpdir(), "legacy-import-race-source-"));
		// Contenido sintético nunca antes visto por elpx_projects.hash en este
		// proceso de test (marker exclusivo de este describe — ver
		// createMinimalElpx), necesario para ejercitar la carrera real.
		await createMinimalElpx(
			path.join(raceDir, "race-a.elpx"),
			"carrera-toctou",
		);
		await copyFile(
			path.join(raceDir, "race-a.elpx"),
			path.join(raceDir, "race-b.elpx"),
		);
		for (const [name, externalId] of [
			["race-a", "es_race_a"],
			["race-b", "es_race_b"],
		] as const) {
			await writeFile(
				path.join(raceDir, `${name}.json`),
				JSON.stringify({
					idODE: externalId,
					titleStr: `Carrera ${externalId}`,
					descriptionStr:
						"Contenido idéntico para forzar una carrera real entre dos ejecuciones.",
					generalLanguageStr: ["es"],
					rightsCopyrightAndOtherRestrictionsStr:
						"creative commons: attribution",
					resourceType: ["documento"],
				}),
			);
		}
	});

	test("dos ejecuciones lanzadas con Promise.all sobre el mismo contenido: una gana, la otra falla, ninguna preview se pierde", async () => {
		// Concurrencia real (no mockeada): dos llamadas independientes a
		// runImportLegacyProcomun lanzadas a la vez con Promise.all, cada una
		// filtrando por su propio --only. El interleaving real de las
		// operaciones async (escritura a disco, cálculo de checksum, extracción
		// del ZIP, consultas a PGlite) puede intercalar ambos flujos antes de
		// que cualquiera persista — exactamente el escenario TOCTOU señalado en
		// la revisión del PR #268.
		const [reportA, reportB] = await Promise.all([
			runImportLegacyProcomun(
				{ sourceDir: raceDir, dryRun: false, only: "es_race_a" },
				deps,
			),
			runImportLegacyProcomun(
				{ sourceDir: raceDir, dryRun: false, only: "es_race_b" },
				deps,
			),
		]);

		const totalImported = reportA.totals.imported + reportB.totals.imported;
		const totalErrored = reportA.totals.errored + reportB.totals.errored;
		expect(totalImported).toBe(1);
		expect(totalErrored).toBe(1);

		// Averiguar cuál de los dos ganó (createdAt no sirve como pista fiable
		// aquí porque ambos JSON no traen publicationDate: cae a "now" para
		// ambos) — se identifica por cuál de los dos externalId quedó persistido.
		const winnerExternalId = (await deps.repo.findLegacyResourceByExternalId(
			deps.getDb().db,
			"legacy-procomun",
			"es_race_a",
		))
			? "es_race_a"
			: "es_race_b";

		const winner = await deps.repo.findLegacyResourceByExternalId(
			deps.getDb().db,
			"legacy-procomun",
			winnerExternalId,
		);
		expect(winner).not.toBeNull();
		if (!winner) return;

		const elpxProject = await getElpxProjectByResourceId(
			deps.getDb().db,
			winner.id,
		);
		expect(elpxProject).not.toBeNull();
		if (!elpxProject) return;

		// La preview del recurso que sí ganó la carrera debe seguir intacta: el
		// intento perdedor, al fallar su inserción por la restricción única de
		// hash, no debe haber borrado un directorio de extracción compartido
		// (la garantía de fondo es que, tras el fix, cada intento extrae en su
		// propia ruta única por uploadId, así que no hay nada que compartir).
		const contentXmlExists = await Bun.file(
			path.join(elpxProject.extractPath, "content.xml"),
		).exists();
		expect(contentXmlExists).toBe(true);
	});
});

describe("import:legacy-procomun — estado de publicación del origen (issue #447)", () => {
	let deps: Awaited<ReturnType<typeof loadImportLegacyProcomunDependencies>>;
	let sourceDir: string;

	beforeAll(async () => {
		process.env.UPLOAD_STORAGE_DIR = await mkdtemp(
			path.join(tmpdir(), "legacy-import-storage-published-"),
		);
		deps = await loadImportLegacyProcomunDependencies();

		sourceDir = await mkdtemp(
			path.join(tmpdir(), "legacy-import-published-source-"),
		);
		for (const [name, published] of [
			["no-publicado", 0],
			["sin-published", undefined],
			["publicado", "1"],
		] as const) {
			await createMinimalElpx(
				path.join(sourceDir, `${name}.elpx`),
				`published-${name}`,
			);
			await writeFile(
				path.join(sourceDir, `${name}.json`),
				JSON.stringify({
					idODE: `es_published_${name}`,
					titleStr: `Recurso ${name}`,
					descriptionStr: "Recurso para probar el campo published.",
					generalLanguageStr: ["es"],
					rightsCopyrightAndOtherRestrictionsStr:
						"creative commons: attribution",
					resourceType: ["documento"],
					...(published === undefined ? {} : { published }),
				}),
			);
		}
	});

	async function statusOf(externalId: string) {
		const found = await deps.repo.findLegacyResourceByExternalId(
			deps.getDb().db,
			"legacy-procomun",
			externalId,
		);
		if (!found) return null;
		const [row] = await deps
			.getDb()
			.db.select({ editorialStatus: resources.editorialStatus })
			.from(resources)
			.where(eq(resources.id, found.id));
		return { id: found.id, editorialStatus: row?.editorialStatus };
	}

	test("published: 0 y un valor ausente se importan como borrador, fuera del catálogo público, y el informe lo dice", async () => {
		const report = await runImportLegacyProcomun(
			{ sourceDir, dryRun: false },
			deps,
		);

		expect(report.totals.imported).toBe(3);
		expect(report.totals.importedAsDraft).toBe(2);
		const byId = new Map(
			report.records.map((record) => [record.externalId, record]),
		);
		expect(byId.get("es_published_no-publicado")).toMatchObject({
			outcome: "imported",
			editorialStatus: "draft",
			sourcePublished: 0,
		});
		const absent = byId.get("es_published_sin-published");
		expect(absent).toMatchObject({
			outcome: "imported",
			editorialStatus: "draft",
			sourcePublished: null,
		});
		expect(
			absent && "warnings" in absent
				? absent.warnings.some((w) => w.startsWith("published:"))
				: false,
		).toBe(true);
		expect(byId.get("es_published_publicado")).toMatchObject({
			outcome: "imported",
			editorialStatus: "published",
			sourcePublished: "1",
		});

		expect((await statusOf("es_published_no-publicado"))?.editorialStatus).toBe(
			"draft",
		);
		const listed = await listResources(deps.getDb().db, {
			status: "published",
			limit: 100,
		});
		const draftIds = [
			(await statusOf("es_published_no-publicado"))?.id,
			(await statusOf("es_published_sin-published"))?.id,
		];
		expect(listed.data.some((item) => draftIds.includes(item.id))).toBe(false);
	});

	test("--fix-published pasa a borrador lo importado como publicado sin revisión; en seco no escribe", async () => {
		const db = deps.getDb().db;
		// Simula lo importado antes del arreglo: todo como publicado, y uno ya
		// revisado por un curator después de la importación.
		const ids = await Promise.all(
			["no-publicado", "sin-published"].map(async (name) => {
				const found = await statusOf(`es_published_${name}`);
				if (!found) throw new Error(`falta es_published_${name}`);
				return found.id;
			}),
		);
		await db
			.update(resources)
			.set({ editorialStatus: "published" })
			.where(inArray(resources.id, ids));
		await db
			.update(resources)
			.set({ curatedAt: new Date() })
			.where(eq(resources.id, ids[1] as string));

		const dry = await runFixLegacyPublished({ sourceDir, dryRun: true }, deps);
		expect(dry.totals).toEqual({
			processed: 3,
			publishedAtSource: 1,
			unpublished: 1,
			reviewed: 1,
			notPublished: 0,
			notFound: 0,
			errored: 0,
		});
		expect(dry.records).toContainEqual({
			externalId: "es_published_no-publicado",
			sourcePublished: 0,
			outcome: "would_unpublish",
			resourceId: ids[0] as string,
		});
		expect((await statusOf("es_published_no-publicado"))?.editorialStatus).toBe(
			"published",
		);

		const real = await runFixLegacyPublished(
			{ sourceDir, dryRun: false },
			deps,
		);
		expect(real.totals.unpublished).toBe(1);
		expect(real.records).toContainEqual({
			externalId: "es_published_sin-published",
			sourcePublished: null,
			outcome: "reviewed",
			resourceId: ids[1] as string,
		});
		expect((await statusOf("es_published_no-publicado"))?.editorialStatus).toBe(
			"draft",
		);
		expect(
			(await statusOf("es_published_sin-published"))?.editorialStatus,
		).toBe("published");
		expect((await statusOf("es_published_publicado"))?.editorialStatus).toBe(
			"published",
		);

		const again = await runFixLegacyPublished(
			{ sourceDir, dryRun: false },
			deps,
		);
		expect(again.totals.unpublished).toBe(0);
		expect(again.totals.notPublished).toBe(1);
	});
});

// Issue #473: lo importado antes del arreglo recibió "es" sin idioma en origen.
describe("import:legacy-procomun — idioma sin valor en origen (issue #473)", () => {
	let deps: Awaited<ReturnType<typeof loadImportLegacyProcomunDependencies>>;
	let sourceDir: string;
	const SOURCES = {
		"sin-idioma": { educationalLanguageStr: ["es"] },
		valenciano: { generalLanguageStr: ["va"] },
		ingles: { generalLanguageStr: ["en"] },
		editado: {},
	} as const;

	beforeAll(async () => {
		process.env.UPLOAD_STORAGE_DIR = await mkdtemp(
			path.join(tmpdir(), "legacy-import-storage-language-"),
		);
		deps = await loadImportLegacyProcomunDependencies();
		sourceDir = await mkdtemp(path.join(tmpdir(), "legacy-import-language-"));
		for (const [name, language] of Object.entries(SOURCES)) {
			await createMinimalElpx(
				path.join(sourceDir, `${name}.elpx`),
				`language-${name}`,
			);
			await writeFile(
				path.join(sourceDir, `${name}.json`),
				JSON.stringify({
					idODE: `es_language_${name}`,
					titleStr: `Recurso ${name}`,
					descriptionStr: "Recurso para probar el idioma de origen.",
					rightsCopyrightAndOtherRestrictionsStr:
						"creative commons: attribution",
					resourceType: ["documento"],
					published: 1,
					...language,
				}),
			);
		}
	});

	async function languageOf(name: string) {
		const [row] = await deps
			.getDb()
			.db.select({ language: resources.language })
			.from(resources)
			.where(eq(resources.externalId, `es_language_${name}`));
		return row?.language;
	}

	test("se importa sin idioma lo que no lo trae y «va» como catalán", async () => {
		await runImportLegacyProcomun({ sourceDir, dryRun: false }, deps);
		expect(await languageOf("sin-idioma")).toBeNull();
		expect(await languageOf("valenciano")).toBe("ca");
		expect(await languageOf("ingles")).toBe("en");
	});

	test("--fix-language quita el «es» por defecto y respeta un idioma editado; en seco no escribe", async () => {
		const db = deps.getDb().db;
		// Simula lo importado antes del arreglo: "es" por defecto, y uno
		// editado a mano después a gallego.
		await db
			.update(resources)
			.set({ language: "es" })
			.where(
				inArray(resources.externalId, [
					"es_language_sin-idioma",
					"es_language_valenciano",
				]),
			);
		await db
			.update(resources)
			.set({ language: "gl" })
			.where(eq(resources.externalId, "es_language_editado"));

		const dry = await runFixLegacyLanguage({ sourceDir, dryRun: true }, deps);
		expect(dry.totals).toEqual({
			processed: 4,
			fixed: 2,
			unchanged: 1,
			kept: 1,
			notFound: 0,
			errored: 0,
			// En seco no se reindexa, asi que nunca puede fallar (revisión #475).
			reindexFailed: 0,
		});
		expect(dry.records).toContainEqual(
			expect.objectContaining({
				externalId: "es_language_sin-idioma",
				outcome: "would_fix",
				from: "es",
				to: null,
			}),
		);
		expect(await languageOf("sin-idioma")).toBe("es");

		const real = await runFixLegacyLanguage({ sourceDir, dryRun: false }, deps);
		expect(real.totals.fixed).toBe(2);
		expect(await languageOf("sin-idioma")).toBeNull();
		expect(await languageOf("valenciano")).toBe("ca");
		expect(await languageOf("ingles")).toBe("en");
		expect(await languageOf("editado")).toBe("gl");

		const again = await runFixLegacyLanguage(
			{ sourceDir, dryRun: false },
			deps,
		);
		expect(again.totals.fixed).toBe(0);
	});
});

describe("import:legacy-procomun — visitas históricas (issue #645)", () => {
	let deps: Awaited<ReturnType<typeof loadImportLegacyProcomunDependencies>>;
	let sourceDir: string;

	async function writeSource(visits?: number) {
		await writeFile(
			path.join(sourceDir, "visitas.json"),
			JSON.stringify({
				idODE: "es_visitas_ode",
				titleStr: "Banda sonora guitarra (bucle)",
				descriptionStr: "Audición de una guitarra.",
				rightsCopyrightAndOtherRestrictionsStr:
					"creative commons: attribution - non commercial - share alike",
				resourceType: ["Música"],
				published: "1",
				...(visits === undefined ? {} : { visits }),
			}),
		);
	}

	async function countsOf() {
		const db = deps.getDb().db;
		const [row] = await db
			.select({
				viewCount: resourceViewCounts.viewCount,
				legacyViewCount: resourceViewCounts.legacyViewCount,
			})
			.from(resourceViewCounts)
			.innerJoin(resources, eq(resources.id, resourceViewCounts.resourceId))
			.where(eq(resources.externalId, "es_visitas_ode"));
		return row;
	}

	beforeAll(async () => {
		process.env.UPLOAD_STORAGE_DIR = await mkdtemp(
			path.join(tmpdir(), "legacy-import-storage-visits-"),
		);
		deps = await loadImportLegacyProcomunDependencies();
		sourceDir = await mkdtemp(path.join(tmpdir(), "legacy-import-visits-"));
		await createMinimalElpx(path.join(sourceDir, "visitas.elpx"), "visitas");
	});

	test("importa las visitas de origen y al reimportar no duplica ni pisa las contadas aquí", async () => {
		await writeSource(546);
		await runImportLegacyProcomun({ sourceDir, dryRun: false }, deps);
		expect(await countsOf()).toEqual({ viewCount: 0, legacyViewCount: 546 });

		// Visitas contadas en la plataforma nueva.
		await deps
			.getDb()
			.db.update(resourceViewCounts)
			.set({ viewCount: 3 })
			.where(
				inArray(
					resourceViewCounts.resourceId,
					deps
						.getDb()
						.db.select({ id: resources.id })
						.from(resources)
						.where(eq(resources.externalId, "es_visitas_ode")),
				),
			);

		const same = await runImportLegacyProcomun(
			{ sourceDir, dryRun: false },
			deps,
		);
		expect(same.totals.skippedExisting).toBe(1);
		expect(same.totals.legacyViewsUpdated).toBe(0);
		expect(await countsOf()).toEqual({ viewCount: 3, legacyViewCount: 546 });

		await writeSource(600);
		const dry = await runImportLegacyProcomun(
			{ sourceDir, dryRun: true },
			deps,
		);
		expect(dry.totals.legacyViewsUpdated).toBe(1);
		expect(await countsOf()).toEqual({ viewCount: 3, legacyViewCount: 546 });

		const changed = await runImportLegacyProcomun(
			{ sourceDir, dryRun: false },
			deps,
		);
		expect(changed.totals.legacyViewsUpdated).toBe(1);
		expect(await countsOf()).toEqual({ viewCount: 3, legacyViewCount: 600 });

		// Sin el campo se conservan las ya importadas.
		await writeSource();
		await runImportLegacyProcomun({ sourceDir, dryRun: false }, deps);
		expect(await countsOf()).toEqual({ viewCount: 3, legacyViewCount: 600 });
	});
});

// Hallazgo de la revisión de #475: --fix-language corregía
// resources.language pero dejaba search_vector calculado con el idioma
// anterior, así que el recurso dejaba de encontrarse por su texto. Repetir la
// pasada no lo arreglaba: lo daba por «sin cambios».
describe("import:legacy-procomun — --fix-language reindexa la búsqueda (revisión #475)", () => {
	let deps: Awaited<ReturnType<typeof loadImportLegacyProcomunDependencies>>;
	let sourceDir: string;
	const EXTERNAL_ID = "es_reindex_running";

	beforeAll(async () => {
		process.env.UPLOAD_STORAGE_DIR = await mkdtemp(
			path.join(tmpdir(), "legacy-import-storage-reindex-"),
		);
		deps = await loadImportLegacyProcomunDependencies();
		sourceDir = await mkdtemp(path.join(tmpdir(), "legacy-import-reindex-"));
		await createMinimalElpx(
			path.join(sourceDir, "running.elpx"),
			"reindex-running",
		);
		// El origen declara inglés: el recurso quedó en "es" por el valor por
		// defecto de antes del arreglo.
		await writeFile(
			path.join(sourceDir, "running.json"),
			JSON.stringify({
				idODE: EXTERNAL_ID,
				titleStr: "Running stories",
				descriptionStr: "Recurso para probar la reindexación del idioma.",
				rightsCopyrightAndOtherRestrictionsStr: "creative commons: attribution",
				resourceType: ["documento"],
				published: 1,
				generalLanguageStr: ["en"],
			}),
		);
	});

	async function resourceRow() {
		const [row] = await deps
			.getDb()
			.db.select({ id: resources.id, language: resources.language })
			.from(resources)
			.where(eq(resources.externalId, EXTERNAL_ID));
		return row;
	}

	/**
	 * ¿Encuentra el índice la palabra «running» con la configuración inglesa?
	 * Es lo que hace el buscador: con el vector calculado en español, «running»
	 * no se reduce a su raíz y la consulta en inglés no casa.
	 */
	async function indexFindsRunningInEnglish(id: string) {
		const rows = (await deps.getDb().db.execute(sql`
			select 1 from resources
			where id = ${id}
			  and search_vector @@ to_tsquery('english', 'running')
		`)) as unknown as { rows?: unknown[] } | unknown[];
		const list = Array.isArray(rows) ? rows : (rows.rows ?? []);
		return list.length > 0;
	}

	test("tras corregir el idioma, la búsqueda en inglés encuentra el recurso", async () => {
		await runImportLegacyProcomun({ sourceDir, dryRun: false }, deps);
		const db = deps.getDb().db;
		const row = await resourceRow();
		if (!row) throw new Error("no se importó el recurso de prueba");

		// Estado previo al arreglo: idioma "es" e índice calculado en español.
		await db
			.update(resources)
			.set({ language: "es" })
			.where(eq(resources.id, row.id));
		await deps.updateSearchVector(db, row.id);

		// En seco no debe escribir ni reindexar.
		const dry = await runFixLegacyLanguage({ sourceDir, dryRun: true }, deps);
		expect(dry.totals.fixed).toBe(1);
		expect((await resourceRow())?.language).toBe("es");

		const real = await runFixLegacyLanguage({ sourceDir, dryRun: false }, deps);
		expect(real.totals.fixed).toBe(1);
		expect((await resourceRow())?.language).toBe("en");

		// Lo que fallaba: el índice seguía en español y la búsqueda daba 0.
		expect(await indexFindsRunningInEnglish(row.id)).toBe(true);
	});
});

describe("import:legacy-procomun — cada recurso pasa a la cuenta de su autor (issue #456)", () => {
	let deps: Awaited<ReturnType<typeof loadImportLegacyProcomunDependencies>>;
	let sourceDir: string;
	let jsonOnlyDir: string;

	// Correo de cada ODE tal como llega en publicatorEmailStr.
	const SOURCES = {
		es_autor_uno: "  Autora.Uno@Issue456.TEST ",
		es_autor_dos: "autora.dos@issue456.test",
		es_autor_tres: "autora.uno@issue456.test",
		es_autor_cuatro: "autora.cuatro@issue456.test",
	} as const;
	type SourceId = keyof typeof SOURCES;
	const legacyUidsByEmail = new Map([
		[SOURCES.es_autor_tres, ["45601"]],
		[SOURCES.es_autor_dos, ["45602"]],
		[SOURCES.es_autor_cuatro, ["45604"]],
	]);

	async function insertAccount(id: string, email: string) {
		await deps.getDb().db.insert(user).values({
			id,
			email,
			emailVerified: true,
			name: id,
			role: "author",
			createdAt: new Date(),
			updatedAt: new Date(),
		});
	}

	async function rowOf(externalId: SourceId) {
		const found = await deps.repo.findLegacyResourceByExternalId(
			deps.getDb().db,
			"legacy-procomun",
			externalId,
		);
		if (!found) return null;
		const [row] = await deps
			.getDb()
			.db.select({
				id: resources.id,
				createdBy: resources.createdBy,
				author: resources.author,
				publisher: resources.publisher,
			})
			.from(resources)
			.where(eq(resources.id, found.id));
		return row ?? null;
	}

	beforeAll(async () => {
		process.env.UPLOAD_STORAGE_DIR = await mkdtemp(
			path.join(tmpdir(), "legacy-import-storage-authors-"),
		);
		deps = await loadImportLegacyProcomunDependencies();
		sourceDir = await mkdtemp(path.join(tmpdir(), "legacy-authors-source-"));
		jsonOnlyDir = await mkdtemp(path.join(tmpdir(), "legacy-authors-json-"));

		for (const [externalId, email] of Object.entries(SOURCES)) {
			await createMinimalElpx(
				path.join(sourceDir, `${externalId}.elpx`),
				`authors-${externalId}`,
			);
			const json = JSON.stringify({
				idODE: externalId,
				titleStr: `Recurso ${externalId}`,
				descriptionStr: "Recurso para probar la autoría.",
				generalLanguageStr: ["es"],
				rightsCopyrightAndOtherRestrictionsStr: "creative commons: attribution",
				resourceType: ["documento"],
				published: externalId === "es_autor_uno" ? 0 : 1,
				authorStr: ["Autora en texto"],
				publicatorNameStr: "Publicadora en texto",
				publicatorEmailStr: email,
			});
			await writeFile(path.join(sourceDir, `${externalId}.json`), json);
			// Para --link-authors basta con los .json: sin paquetes .elpx.
			await writeFile(path.join(jsonOnlyDir, `${externalId}.json`), json);
		}

		// La cuenta guarda el correo con otras mayúsculas que el JSON.
		await insertAccount(
			"legacy-procomun:user:45601",
			"AUTORA.uno@issue456.test",
		);
	});

	test("--dry-run dice a quién pasaría cada recurso y no escribe", async () => {
		const report = await runImportLegacyProcomun(
			{ sourceDir, legacyUidsByEmail, dryRun: true },
			deps,
		);

		const byId = new Map(report.records.map((r) => [r.externalId, r]));
		expect(byId.get("es_autor_uno")).toMatchObject({
			outcome: "would_import",
			createdBy: "legacy-procomun:user:45601",
		});
		expect(byId.get("es_autor_dos")).toMatchObject({
			outcome: "would_import",
			createdBy: null,
		});
		expect(report.totals.authorLinked).toBe(2);
		expect(await rowOf("es_autor_uno")).toBeNull();
	});

	test("la importación asigna la cuenta con ese correo y deja el resto a nombre del sistema", async () => {
		const report = await runImportLegacyProcomun(
			{ sourceDir, legacyUidsByEmail, dryRun: false },
			deps,
		);

		expect(report.totals.imported).toBe(4);
		expect(report.totals.errored).toBe(0);
		expect(report.totals.authorLinked).toBe(2);
		expect(report.authorsWithoutAccount).toEqual([
			{
				externalId: "es_autor_cuatro",
				reason: "no_account",
			},
			{
				externalId: "es_autor_dos",
				reason: "no_account",
			},
		]);

		const uno = await rowOf("es_autor_uno");
		expect(uno).toMatchObject({
			createdBy: "legacy-procomun:user:45601",
			author: "Autora en texto",
			publisher: "Publicadora en texto",
		});
		const tres = await rowOf("es_autor_tres");
		expect(tres?.createdBy).toBe("legacy-procomun:user:45601");
		expect((await rowOf("es_autor_dos"))?.createdBy).toBeNull();

		// El paquete lo subió el importador: su sesión de subida no cambia.
		const [session] = await deps
			.getDb()
			.db.select({ ownerId: uploadSessions.ownerId })
			.from(uploadSessions)
			.where(eq(uploadSessions.resourceId, uno?.id as string));
		expect(session?.ownerId).toBe(LEGACY_IMPORT_SYSTEM_USER_ID);

		// «Mis recursos» de la autora, borradores incluidos.
		const mine = await listResources(deps.getDb().db, {
			createdBy: "legacy-procomun:user:45601",
			limit: 100,
		});
		expect(mine.data.map((r) => r.id).sort()).toEqual(
			[String(uno?.id), String(tres?.id)].sort(),
		);
	});

	test("un correo fuera del volcado no se atribuye al titular actual al importar ni reenlazar", async () => {
		await insertAccount("titular-actual", SOURCES.es_autor_cuatro);
		const incompleteIndex = new Map(legacyUidsByEmail);
		incompleteIndex.delete(SOURCES.es_autor_cuatro);
		const only = "es_autor_cuatro";
		const importing = await runImportLegacyProcomun(
			{ sourceDir, dryRun: false, only, legacyUidsByEmail: incompleteIndex },
			deps,
		);
		const linking = await runLinkLegacyAuthors(
			{
				sourceDir: jsonOnlyDir,
				dryRun: false,
				legacyUidsByEmail: incompleteIndex,
			},
			deps,
		);
		for (const report of [importing, linking]) {
			expect(report.authorsWithoutAccount).toContainEqual({
				externalId: only,
				reason: "no_legacy_uid",
			});
			expect(JSON.stringify(report)).not.toContain(SOURCES.es_autor_cuatro);
		}
		expect((await rowOf(only))?.createdBy).toBeNull();
		await deps.getDb().db.delete(user).where(eq(user.id, "titular-actual"));
	});

	test("--link-authors enlaza lo ya importado con solo los .json; en seco no escribe", async () => {
		await insertAccount(
			"legacy-procomun:user:45602",
			"autora.dos@issue456.test",
		);

		const dry = await runLinkLegacyAuthors(
			{ sourceDir: jsonOnlyDir, legacyUidsByEmail, dryRun: true },
			deps,
		);
		expect(dry.totals).toMatchObject({
			processed: 4,
			linked: 1,
			alreadyLinked: 2,
			withoutAccount: 1,
			errored: 0,
		});
		expect((await rowOf("es_autor_dos"))?.createdBy).toBeNull();

		const real = await runLinkLegacyAuthors(
			{ sourceDir: jsonOnlyDir, legacyUidsByEmail, dryRun: false },
			deps,
		);
		expect(real.totals.linked).toBe(1);
		expect(real.records).toContainEqual({
			externalId: "es_autor_dos",
			outcome: "linked",
			resourceId: (await rowOf("es_autor_dos"))?.id as string,
			userId: "legacy-procomun:user:45602",
		});
		expect(real.authorsWithoutAccount).toEqual([
			{
				externalId: "es_autor_cuatro",
				reason: "no_account",
			},
		]);
		expect(await rowOf("es_autor_dos")).toMatchObject({
			createdBy: "legacy-procomun:user:45602",
			author: "Autora en texto",
		});
	});

	test("reimportar enlaza las cuentas creadas después; repetirlo no cambia nada", async () => {
		await insertAccount(
			"legacy-procomun:user:45604",
			"autora.cuatro@issue456.test",
		);

		const rerun = await runImportLegacyProcomun(
			{ sourceDir, legacyUidsByEmail, dryRun: false },
			deps,
		);
		expect(rerun.totals.imported).toBe(0);
		expect(rerun.totals.skippedExisting).toBe(4);
		expect(rerun.totals.authorLinked).toBe(1);
		expect(rerun.authorsWithoutAccount).toEqual([]);
		expect(
			rerun.records.find((r) => r.externalId === "es_autor_cuatro"),
		).toEqual({
			outcome: "skipped_existing",
			externalId: "es_autor_cuatro",
			authorLink: "linked",
		});
		expect((await rowOf("es_autor_cuatro"))?.createdBy).toBe(
			"legacy-procomun:user:45604",
		);

		const again = await runImportLegacyProcomun(
			{ sourceDir, legacyUidsByEmail, dryRun: false },
			deps,
		);
		expect(again.totals.authorLinked).toBe(0);
		expect(
			again.records.every(
				(r) =>
					r.outcome === "skipped_existing" && r.authorLink === "already_linked",
			),
		).toBe(true);
		const linkAgain = await runLinkLegacyAuthors(
			{ sourceDir: jsonOnlyDir, legacyUidsByEmail, dryRun: false },
			deps,
		);
		expect(linkAgain.totals).toMatchObject({ linked: 0, alreadyLinked: 4 });
	});

	test("nunca pisa a un creador real, aunque el correo tenga cuenta", async () => {
		await insertAccount("issue456-editora", "editora@issue456.test");
		const tres = await rowOf("es_autor_tres");
		await deps
			.getDb()
			.db.update(resources)
			.set({ createdBy: "issue456-editora" })
			.where(eq(resources.id, tres?.id as string));

		const linked = await runLinkLegacyAuthors(
			{ sourceDir: jsonOnlyDir, legacyUidsByEmail, dryRun: false },
			deps,
		);
		expect(linked.totals.keptCreator).toBe(1);
		expect(linked.records).toContainEqual({
			externalId: "es_autor_tres",
			outcome: "kept_creator",
			resourceId: tres?.id as string,
			userId: "legacy-procomun:user:45601",
			createdBy: "issue456-editora",
		});

		const rerun = await runImportLegacyProcomun(
			{ sourceDir, legacyUidsByEmail, dryRun: false },
			deps,
		);
		expect(
			rerun.records.find((r) => r.externalId === "es_autor_tres"),
		).toMatchObject({ authorLink: "kept_creator" });
		expect((await rowOf("es_autor_tres"))?.createdBy).toBe("issue456-editora");
	});
});

describe("import:legacy-procomun — artículos (issue #446)", () => {
	let deps: Awaited<ReturnType<typeof loadImportLegacyProcomunDependencies>>;
	let sourceDir: string;

	// JSON sintéticos con la forma real de la exportación (`type: "POST"`, sin
	// licencia, cuerpo HTML en descriptionStr); los paquetes son mínimos.
	const ARTICLE_FIXTURES = path.join(
		import.meta.dir,
		"../../../../packages/db/src/test-fixtures/legacy-procomun",
	);
	const PUBLISHED = "1400000000001";
	const DRAFT = "ArtBorrador000000001";
	const legacyUidsByEmail = new Map([
		["articulista.uno@ejemplo.test", ["44601"]],
		["articulista.dos@ejemplo.test", ["44602"]],
	]);

	async function insertAccount(id: string, email: string) {
		await deps.getDb().db.insert(user).values({
			id,
			email,
			emailVerified: true,
			name: id,
			role: "author",
			createdAt: new Date(),
			updatedAt: new Date(),
		});
	}

	async function rowOf(externalId: string) {
		const found = await deps.repo.findLegacyResourceByExternalId(
			deps.getDb().db,
			"legacy-procomun",
			externalId,
		);
		if (!found) return null;
		const [row] = await deps
			.getDb()
			.db.select({
				id: resources.id,
				createdBy: resources.createdBy,
				resourceType: resources.resourceType,
				license: resources.license,
				description: resources.description,
				author: resources.author,
				editorialStatus: resources.editorialStatus,
				extractedText: resources.extractedText,
			})
			.from(resources)
			.where(eq(resources.id, found.id));
		return row ?? null;
	}

	beforeAll(async () => {
		process.env.UPLOAD_STORAGE_DIR = await mkdtemp(
			path.join(tmpdir(), "legacy-import-storage-articles-"),
		);
		deps = await loadImportLegacyProcomunDependencies();
		sourceDir = await mkdtemp(path.join(tmpdir(), "legacy-articles-source-"));
		for (const id of [PUBLISHED, DRAFT]) {
			await copyFile(
				path.join(ARTICLE_FIXTURES, `${id}.json`),
				path.join(sourceDir, `${id}.json`),
			);
			await createMinimalElpx(
				path.join(sourceDir, `${id}.elpx`),
				`articles-${id}`,
			);
		}
		// Solo la autora del artículo publicado tiene cuenta, con otras mayúsculas.
		await insertAccount(
			"legacy-procomun:user:44601",
			"ARTICULISTA.uno@ejemplo.test",
		);
	});

	test("--dry-run: el artículo con cuenta se importaría, el otro no, y no escribe nada", async () => {
		const report = await runImportLegacyProcomun(
			{ sourceDir, legacyUidsByEmail, dryRun: true },
			deps,
		);

		expect(report.totals).toMatchObject({
			articles: 2,
			imported: 1,
			skippedWithoutAuthor: 1,
			blocked: 0,
			errored: 0,
		});
		expect(await rowOf(PUBLISHED)).toBeNull();
	});

	test("importa el artículo con cuenta como «Artículo» de su autora y deja fuera el que no la tiene", async () => {
		const report = await runImportLegacyProcomun(
			{ sourceDir, legacyUidsByEmail, dryRun: false },
			deps,
		);

		expect(report.totals).toMatchObject({
			imported: 1,
			skippedWithoutAuthor: 1,
			blocked: 0,
			errored: 0,
		});
		expect(report.records).toContainEqual({
			outcome: "skipped_without_author",
			externalId: DRAFT,
			kind: "article",
			reason: "no_account",
		});
		// #543: el informe general no lleva el correo.
		expect(JSON.stringify(report)).not.toContain("articulista.dos");
		expect(await rowOf(DRAFT)).toBeNull();

		expect(await rowOf(PUBLISHED)).toMatchObject({
			createdBy: "legacy-procomun:user:44601",
			resourceType: "articulo",
			license: "cc-by",
			description: "Artículo relacionado con Aula invertida",
			author: "Docente Articulista",
			editorialStatus: "published",
			extractedText: "Descripción del aula invertida para quien empieza.",
		});
	});

	test("la taxonomía resource-type que sirve la API incluye «Artículo» (#595)", async () => {
		const types = await listTaxonomies(deps.getDb().db, {
			type: "resource-type",
			limit: 100,
		});
		expect(types.data).toContainEqual(
			expect.objectContaining({ slug: "articulo", name: "Artículo" }),
		);
	});

	test("el texto del artículo se encuentra en la búsqueda, aunque no esté en la descripción", async () => {
		const result = await searchResources(deps.getDb().db, {
			query: "empieza",
			language: "es",
			status: "published",
		});

		const article = await rowOf(PUBLISHED);
		expect(result.data.map((r) => r.id)).toContain(article?.id as string);
		// El fragmento sale de la descripción, nunca del HTML del artículo.
		const hit = result.data.find((r) => r.id === article?.id);
		expect(hit?.description).toBe("Artículo relacionado con Aula invertida");
	});

	test("con la cuenta ya creada, reimportar trae el borrador como borrador de su autora; repetirlo no cambia nada", async () => {
		await insertAccount(
			"legacy-procomun:user:44602",
			"articulista.dos@ejemplo.test",
		);

		const rerun = await runImportLegacyProcomun(
			{ sourceDir, legacyUidsByEmail, dryRun: false },
			deps,
		);
		expect(rerun.totals).toMatchObject({
			imported: 1,
			importedAsDraft: 1,
			skippedExisting: 1,
			skippedWithoutAuthor: 0,
		});
		expect(await rowOf(DRAFT)).toMatchObject({
			createdBy: "legacy-procomun:user:44602",
			editorialStatus: "draft",
			resourceType: "articulo",
		});
		// «Mis recursos» de la autora incluye su borrador.
		const mine = await listResources(deps.getDb().db, {
			createdBy: "legacy-procomun:user:44602",
			limit: 100,
		});
		expect(mine.data.map((r) => r.id)).toEqual([
			(await rowOf(DRAFT))?.id as string,
		]);
		// Y no sale en el catálogo público.
		const catalog = await listResources(deps.getDb().db, {
			status: "published",
			limit: 100,
		});
		expect(catalog.data.map((r) => r.id)).not.toContain(
			(await rowOf(DRAFT))?.id as string,
		);

		const again = await runImportLegacyProcomun(
			{ sourceDir, legacyUidsByEmail, dryRun: false },
			deps,
		);
		expect(again.totals).toMatchObject({
			imported: 0,
			skippedExisting: 2,
			authorLinked: 0,
		});
		expect(
			again.records.every(
				(r) =>
					r.outcome === "skipped_existing" &&
					r.kind === "article" &&
					r.authorLink === "already_linked",
			),
		).toBe(true);
	});
});

// Issue #420: los 877 recursos `certified` del Procomún antiguo llevan el
// sello «Validado» si entran publicados.
describe("import:legacy-procomun — certified (issue #420)", () => {
	let deps: Awaited<ReturnType<typeof loadImportLegacyProcomunDependencies>>;
	let sourceDir: string;

	beforeAll(async () => {
		process.env.UPLOAD_STORAGE_DIR = await mkdtemp(
			path.join(tmpdir(), "legacy-import-storage-certified-"),
		);
		deps = await loadImportLegacyProcomunDependencies();
		sourceDir = await mkdtemp(
			path.join(tmpdir(), "legacy-import-certified-source-"),
		);
		for (const [name, published, certified] of [
			["cert-pub", 1, 1],
			["cert-draft", 0, 1],
			["sin-cert", 1, 0],
		] as const) {
			await createMinimalElpx(
				path.join(sourceDir, `${name}.elpx`),
				`certified-${name}`,
			);
			await writeFile(
				path.join(sourceDir, `${name}.json`),
				JSON.stringify({
					idODE: `es_certified_${name}`,
					titleStr: `Recurso ${name}`,
					descriptionStr: "Recurso para probar el campo certified.",
					generalLanguageStr: ["es"],
					rightsCopyrightAndOtherRestrictionsStr:
						"creative commons: attribution",
					resourceType: ["documento"],
					published,
					certified,
				}),
			);
		}
	});

	async function sealOf(externalId: string) {
		const found = await deps.repo.findLegacyResourceByExternalId(
			deps.getDb().db,
			"legacy-procomun",
			externalId,
		);
		if (!found) throw new Error(`falta ${externalId}`);
		const [row] = await deps
			.getDb()
			.db.select({
				validatedAt: resources.validatedAt,
				validationSource: resources.validationSource,
			})
			.from(resources)
			.where(eq(resources.id, found.id));
		return { id: found.id, ...row };
	}

	test("la importación pone el sello a los certificados publicados y el informe cuenta los que entran como borrador", async () => {
		const report = await runImportLegacyProcomun(
			{ sourceDir, dryRun: false },
			deps,
		);

		expect(report.totals.imported).toBe(3);
		expect(report.totals.importedValidated).toBe(1);
		expect(report.totals.certifiedAsDraft).toBe(1);
		expect(
			report.records.find((r) => r.externalId === "es_certified_cert-pub"),
		).toMatchObject({ outcome: "imported", certified: true });
		expect((await sealOf("es_certified_cert-pub")).validationSource).toBe(
			"legacy",
		);
		expect((await sealOf("es_certified_cert-draft")).validatedAt).toBeNull();
		expect((await sealOf("es_certified_sin-cert")).validatedAt).toBeNull();
	});

	test("--mark-certified marca lo ya importado sin sello; en seco no escribe y repetirlo no cambia nada", async () => {
		// Simula lo importado antes de leer `certified`.
		const { id } = await sealOf("es_certified_cert-pub");
		await deps
			.getDb()
			.db.update(resources)
			.set({ validatedAt: null, validationSource: null })
			.where(eq(resources.id, id));

		const dry = await runMarkLegacyCertified({ sourceDir, dryRun: true }, deps);
		expect(dry.totals).toEqual({
			processed: 3,
			certifiedAtSource: 2,
			marked: 1,
			alreadyValidated: 0,
			notPublished: 1,
			edited: 0,
			notFound: 0,
			errored: 0,
		});
		expect(dry.records).toContainEqual({
			externalId: "es_certified_cert-pub",
			outcome: "would_mark",
			resourceId: id,
		});
		expect((await sealOf("es_certified_cert-pub")).validatedAt).toBeNull();

		const real = await runMarkLegacyCertified(
			{ sourceDir, dryRun: false },
			deps,
		);
		expect(real.totals.marked).toBe(1);
		expect((await sealOf("es_certified_cert-pub")).validationSource).toBe(
			"legacy",
		);
		expect((await sealOf("es_certified_cert-draft")).validatedAt).toBeNull();

		const again = await runMarkLegacyCertified(
			{ sourceDir, dryRun: false },
			deps,
		);
		expect(again.totals.marked).toBe(0);
		expect(again.totals.alreadyValidated).toBe(1);
	});

	// #662: lo editado después del ensayo no se sella ni cuenta como marcado.
	test("--mark-certified no sella lo editado después del ensayo", async () => {
		const { id } = await sealOf("es_certified_cert-pub");
		const db = deps.getDb().db;
		await db
			.update(resources)
			.set({ validatedAt: null, validationSource: null })
			.where(eq(resources.id, id));

		const dry = await runMarkLegacyCertified({ sourceDir, dryRun: true }, deps);
		expect(dry.totals.marked).toBe(1);
		expect(dry.records).toContainEqual({
			externalId: "es_certified_cert-pub",
			outcome: "would_mark",
			resourceId: id,
		});

		// Alguien edita entre el ensayo y la ejecución real.
		await db
			.update(resources)
			.set({ contentChangedAt: new Date() })
			.where(eq(resources.id, id));

		const real = await runMarkLegacyCertified(
			{ sourceDir, dryRun: false },
			deps,
		);
		expect(real.totals.marked).toBe(0);
		expect(real.totals.edited).toBe(1);
		expect(real.records).toContainEqual({
			externalId: "es_certified_cert-pub",
			outcome: "edited",
			resourceId: id,
		});
		expect((await sealOf("es_certified_cert-pub")).validatedAt).toBeNull();
	});
});
