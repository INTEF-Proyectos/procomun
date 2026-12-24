import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { classifyLegacyResourceType } from "@procomun/db/legacy-import";
import type { DrizzleDB } from "@procomun/db/repository";
import * as schema from "@procomun/db/schema";
import { createTables } from "@procomun/db/setup";
import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import {
	createDbLookup,
	formatSimulationSummary,
	inReadOnlyTransaction,
	parseSimulationArgs,
	type ResourceTypeSimulationReport,
	runResourceTypeSimulation,
	sampleKey,
	writeSimulationReport,
} from "./simulate-legacy-resource-types.ts";

// Synthetic, sanitized records built from the value tables of #594: only
// identifiers and type values, no titles, names or emails.
const RECORDS: Record<string, unknown> = {
	"r01-game": {
		idODE: "r01",
		certified: 1,
		resourceType: ["Juego didáctico"],
		educationalLearningResourceTypeStr: ["didactic game", "integrated media"],
	},
	"r02-project": {
		idODE: "r02",
		certified: 1,
		resourceType: ["Basado en proyectos", "Basado en proyectos "],
		educationalLearningResourceTypeStr: ["Basado en proyectos"],
	},
	"r03-mojibake": {
		idODE: "r03",
		certified: "1",
		resourceType: ["LecciÃ³n magistral"],
		educationalLearningResourceTypeStr: ["master class"],
	},
	"r04-media": {
		idODE: "r04",
		educationalLearningResourceTypeStr: ["integrated media"],
	},
	"r05-empty": { idODE: "r05", resourceType: [] },
	"r06-quiz": {
		idODE: "r06",
		resourceType: ["Cuestionario"],
		educationalLearningResourceTypeStr: ["questionnaire"],
	},
	"r07-self-assessment": {
		idODE: "r07",
		certified: 0,
		resourceType: ["Cuestionario"],
		educationalLearningResourceTypeStr: ["self assessment"],
	},
	"r08-article": {
		id: "art-08",
		type: "POST",
		resourceType: ["Video"],
	},
	"r09-unknown": {
		idODE: "r09",
		educationalLearningResourceTypeStr: ["navigation map", "Podcast"],
	},
	"r10-conflict": {
		idODE: "r10",
		certified: 1,
		resourceType: ["Lección magistral"],
		educationalLearningResourceTypeStr: ["exam"],
	},
	"r11-evaluation": { idODE: "r11", resourceType: ["Evaluación"] },
	"r12-duplicate": { idODE: "r01", resourceType: ["Simulación"] },
	"r13-webquest": { idODE: "r13", resourceType: ["Webquest"] },
};

const EXPECTED_DECISIONS: Record<string, string> = {
	r01: "classified:actividad-didactica",
	r02: "pending:insufficient",
	r03: "classified:material-de-consulta",
	r04: "pending:insufficient",
	r05: "pending:missing",
	r06: "pending:insufficient",
	r07: "classified:evaluacion",
	"art-08": "classified:articulo",
	r09: "pending:unknown_value",
	r10: "pending:conflicting",
	r11: "classified:evaluacion",
	r13: "pending:insufficient",
};

let sourceDir: string;
let projectsDir: string;
let reportDir: string;

beforeAll(async () => {
	sourceDir = await mkdtemp(path.join(tmpdir(), "procomun-sim-types-"));
	for (const [name, json] of Object.entries(RECORDS)) {
		await writeFile(path.join(sourceDir, `${name}.json`), JSON.stringify(json));
	}
	await writeFile(path.join(sourceDir, "r99-broken.json"), "{ not json");
	// Not a .json: ignored, as in the importer.
	await writeFile(path.join(sourceDir, "r01-game.elpx"), "zip");

	projectsDir = await mkdtemp(path.join(tmpdir(), "procomun-sim-projects-"));
	for (let i = 0; i < 30; i++) {
		await writeFile(
			path.join(projectsDir, `p${i}.json`),
			JSON.stringify({
				idODE: `p${String(i).padStart(2, "0")}`,
				resourceType: ["Basado en proyectos"],
				educationalLearningResourceTypeStr:
					i % 3 === 0 ? ["questionnaire"] : [],
			}),
		);
	}
	reportDir = await mkdtemp(path.join(tmpdir(), "procomun-sim-report-"));
});

afterAll(async () => {
	for (const dir of [sourceDir, projectsDir, reportDir])
		await rm(dir, { recursive: true, force: true });
});

const simulate = (
	overrides: Partial<{ sampleSize: number; seed: string }> = {},
) =>
	runResourceTypeSimulation({
		sourceDir,
		sampleSize: 20,
		seed: "semilla",
		...overrides,
	});

function withoutRunMetadata(report: ResourceTypeSimulationReport) {
	const { runId: _r, startedAt: _s, finishedAt: _f, ...rest } = report;
	return rest;
}

describe("simulation report", () => {
	test("counts unique resources, duplicates, parse errors and certified ones", async () => {
		const report = await simulate();
		expect(report.readOnly).toBe(true);
		expect(report.totals).toEqual({
			filesRead: 14,
			parseErrors: 1,
			uniqueResources: 12,
			duplicateIdentifiers: 1,
			certifiedUnique: 4,
			articles: 1,
		});
		expect(report.duplicateIds).toEqual(["r01"]);
		expect(report.parseErrorFiles).toEqual(["r99-broken"]);
	});

	test("classified plus pending is every unique resource, each once", async () => {
		const report = await simulate();
		expect(report.reconciliation).toEqual({
			uniqueResources: 12,
			classified: 5,
			pending: 7,
			balanced: true,
		});
		expect(report.classified.byType).toEqual([
			{ type: "evaluacion", resources: 2, certified: 0 },
			{ type: "actividad-didactica", resources: 1, certified: 1 },
			{ type: "articulo", resources: 1, certified: 0 },
			{ type: "material-de-consulta", resources: 1, certified: 1 },
		]);
		expect(report.pending.byReason).toEqual([
			{ reason: "insufficient", resources: 4, certified: 1 },
			{ reason: "conflicting", resources: 1, certified: 1 },
			{ reason: "missing", resources: 1, certified: 0 },
			{ reason: "unknown_value", resources: 1, certified: 0 },
		]);
		expect(report.pending.certified + report.classified.certified).toBe(
			report.totals.certifiedUnique,
		);
		// The report counts match the classifier, resource by resource.
		const fromClassifier = { classified: 0, pending: 0 };
		const seen = new Set<string>();
		for (const json of Object.values(RECORDS) as Record<string, unknown>[]) {
			const id = String(json.idODE ?? json.id);
			if (seen.has(id)) continue;
			seen.add(id);
			const decision = classifyLegacyResourceType({
				resourceType: json.resourceType as string[],
				educationalLearningResourceTypeStr:
					json.educationalLearningResourceTypeStr as string[],
				isArticle: json.type === "POST",
			});
			fromClassifier[decision.status]++;
			expect(`${decision.status}:${decision.type ?? decision.reason}`).toBe(
				EXPECTED_DECISIONS[id] as string,
			);
		}
		expect(fromClassifier).toEqual({ classified: 5, pending: 7 });
	});

	test("groups the resources without resourceType and the cross tab", async () => {
		const report = await simulate();
		expect(report.withoutResourceType).toEqual({
			resources: 3,
			byEducationalLearningResourceTypeStr: [
				{ value: "(vacío)", resources: 1 },
				{ value: "integrated media", resources: 1 },
				{ value: "navigation map", resources: 1 },
				{ value: "podcast", resources: 1 },
			],
		});
		expect(report.crossTab).toContainEqual({
			resourceType: "cuestionario",
			educationalLearningResourceTypeStr: "questionnaire",
			resources: 1,
		});
		expect(report.crossTab).toContainEqual({
			resourceType: "leccion magistral",
			educationalLearningResourceTypeStr: "master class",
			resources: 1,
		});
		expect(report.multipleValues).toEqual({
			resourceType: 0,
			educationalLearningResourceTypeStr: 2,
			either: 2,
		});
		expect(report.unknownValues).toEqual([
			{ value: "navigation map", resources: 1 },
			{ value: "podcast", resources: 1 },
		]);
	});

	test("compares with the current importer dictionary by default", async () => {
		const report = await simulate();
		expect(report.currentTypeBasis).toBe("importer_dictionary");
		// evaluacion (r07, r11) and articulo keep their type.
		expect(report.typeChanges.unchanged).toBe(3);
		expect(report.typeChanges.resources).toBe(2);
		expect(report.typeChanges.pairs).toContainEqual({
			from: "actividad-interactiva",
			to: "actividad-didactica",
			resources: 1,
			certified: 1,
		});
	});

	test("samples the high-risk categories with the original values", async () => {
		const report = await simulate();
		const projects = report.samples.find(
			(s) => s.category === "Basado en proyectos",
		);
		expect(projects?.matchingResources).toBe(1);
		expect(projects?.sample).toEqual([
			{
				externalId: "r02",
				resourceType: ["Basado en proyectos", "Basado en proyectos "],
				educationalLearningResourceTypeStr: ["Basado en proyectos"],
				decision: {
					status: "pending",
					type: undefined,
					reason: "insufficient",
					rule: "methodology_only",
				},
			},
		]);
		const lecture = report.samples.find(
			(s) => s.category === "Lección magistral",
		);
		expect(lecture?.sample.map((entry) => entry.externalId)).toEqual(
			["r03", "r10"].sort((a, b) =>
				sampleKey("semilla", a).localeCompare(sampleKey("semilla", b)),
			),
		);
		const media = report.samples.find(
			(s) => s.category === "Contenido multimedia integrado",
		);
		expect(media?.matchingResources).toBe(2);
	});

	test("seeded sampling: same seed, same sample; another seed, another order", async () => {
		const run = (seed: string) =>
			runResourceTypeSimulation({
				sourceDir: projectsDir,
				sampleSize: 5,
				seed,
			});
		const first = await run("a");
		const again = await run("a");
		const other = await run("b");
		const ids = (report: ResourceTypeSimulationReport) =>
			report.samples[0]?.sample.map((entry) => entry.externalId);

		expect(first.samples[0]?.matchingResources).toBe(30);
		expect(ids(first)).toHaveLength(5);
		expect(ids(again)).toEqual(ids(first));
		expect(ids(other)).not.toEqual(ids(first));
		// The sample is the five smallest seeded keys among all matches.
		const all = Array.from(
			{ length: 30 },
			(_, i) => `p${String(i).padStart(2, "0")}`,
		);
		expect(ids(first)).toEqual(
			all
				.sort((x, y) => sampleKey("a", x).localeCompare(sampleKey("a", y)))
				.slice(0, 5),
		);
		// Methodology does not narrow a questionnaire (#594, 4.1): all pending.
		expect(first.classified.resources).toBe(0);
		expect(first.pending.byRule).toEqual([
			{ rule: "methodology_only", resources: 20 },
			{ rule: "ambiguous_conditional", resources: 10 },
		]);
	});

	test("two runs give the same report except run id and timestamps", async () => {
		const first = await simulate();
		const second = await simulate();
		expect(withoutRunMetadata(second)).toEqual(withoutRunMetadata(first));
		expect(JSON.stringify(withoutRunMetadata(second))).toBe(
			JSON.stringify(withoutRunMetadata(first)),
		);
	});

	test("writes the JSON report and the summary, without personal data", async () => {
		const report = await simulate();
		const { jsonPath, summaryPath } = await writeSimulationReport(
			reportDir,
			report,
		);
		expect(await readdir(reportDir)).toContain(path.basename(jsonPath));
		const written = await Bun.file(jsonPath).text();
		expect(JSON.parse(written).reconciliation.balanced).toBe(true);
		expect(written).not.toMatch(/@|titleStr|publicator/);
		const summary = await Bun.file(summaryPath).text();
		expect(summary).toBe(formatSimulationSummary(report));
		expect(summary).toContain("Recursos únicos: 12");
		expect(summary).toContain("Cuadre: 12 = 5 + 7");
		expect(summary).toContain("el diccionario actual del importador");
	});
});

// #793: what the «one unknown value is enough» rule costs. Synthetic values.
const UNKNOWN_RECORDS: Record<string, unknown> = {
	// The known values give one type: only the unknown value holds it back.
	"u01-game": {
		idODE: "u01",
		certified: 1,
		resourceType: ["Juego didáctico", "Pódcast"],
		educationalLearningResourceTypeStr: ["podcast", "Podcast"],
	},
	"u02-exam": {
		idODE: "u02",
		resourceType: ["Examen"],
		educationalLearningResourceTypeStr: ["navigation map"],
	},
	// Still pending without them.
	"u03-conflict": {
		idODE: "u03",
		certified: 1,
		resourceType: ["Lección magistral", "Examen", "Podcast"],
	},
	"u04-ambiguous": { idODE: "u04", resourceType: ["Webquest", "Podcast"] },
	"u05-format": { idODE: "u05", resourceType: ["Video", "Podcast"] },
	"u06-only": { idODE: "u06", resourceType: ["Podcast"] },
	// Not pending because of an unknown value: out of the diagnosis.
	"u07-article": { id: "u07", type: "POST", resourceType: ["Podcast"] },
	"u08-webquest": { idODE: "u08", resourceType: ["Webquest"] },
	"u09-duplicate": { idODE: "u01", resourceType: ["Podcast"] },
};

describe("diagnosis of unknown values (#793)", () => {
	let dir: string;
	const run = (lookup?: Parameters<typeof runResourceTypeSimulation>[1]) =>
		runResourceTypeSimulation(
			{ sourceDir: dir, sampleSize: 0, seed: "semilla" },
			lookup,
		);

	beforeAll(async () => {
		dir = await mkdtemp(path.join(tmpdir(), "procomun-sim-unknown-"));
		for (const [name, json] of Object.entries(UNKNOWN_RECORDS))
			await writeFile(path.join(dir, `${name}.json`), JSON.stringify(json));
	});
	afterAll(async () => {
		await rm(dir, { recursive: true, force: true });
	});

	test("separates what the known values would settle from what stays doubtful", async () => {
		const { unknownValueDiagnosis } = await run();
		expect(unknownValueDiagnosis).toEqual({
			resources: 6,
			certified: 2,
			wouldClassify: {
				resources: 2,
				certified: 1,
				byType: [
					{ type: "actividad-didactica", resources: 1, certified: 1 },
					{ type: "evaluacion", resources: 1, certified: 0 },
				],
			},
			stillPending: {
				resources: 4,
				certified: 1,
				byReason: [
					{ reason: "insufficient", resources: 2, certified: 0 },
					{ reason: "conflicting", resources: 1, certified: 1 },
					{ reason: "only_unknown", resources: 1, certified: 0 },
				],
			},
		});
	});

	test("is only information: the decisions do not change", async () => {
		const report = await run();
		expect(report.classified).toMatchObject({
			resources: 1,
			byType: [{ type: "articulo", resources: 1, certified: 0 }],
		});
		expect(report.pending.byReason).toEqual([
			{ reason: "unknown_value", resources: 6, certified: 2 },
			{ reason: "insufficient", resources: 1, certified: 0 },
		]);
		expect(report.typeChanges.resources + report.typeChanges.unchanged).toBe(1);
	});

	test("counts each value by original field, resources apart from occurrences", async () => {
		const report = await run();
		expect(report.unknownValuesByField).toEqual({
			resourceType: [{ value: "podcast", resources: 5, occurrences: 5 }],
			educationalLearningResourceTypeStr: [
				{ value: "navigation map", resources: 1, occurrences: 1 },
				{ value: "podcast", resources: 1, occurrences: 2 },
			],
		});
		// Unique resources in either field: u01 has it in both and counts once.
		expect(report.unknownValues).toEqual([
			{ value: "podcast", resources: 5 },
			{ value: "navigation map", resources: 1 },
		]);
	});

	test("with the database, adds how many are validated there", async () => {
		const states = new Map([
			["u01", { resourceType: "actividad-interactiva", validated: true }],
			["u03", { resourceType: "documento", validated: true }],
			["u06", { resourceType: "documento", validated: false }],
			// Pending for another reason: not part of the diagnosis.
			["u08", { resourceType: "documento", validated: true }],
		]);
		const report = await run(
			async (ids) =>
				new Map(
					ids.flatMap((id) => {
						const state = states.get(id);
						return state ? [[id, state] as const] : [];
					}),
				),
		);
		expect(report.unknownValueDiagnosis).toMatchObject({
			resources: 6,
			validatedInDb: 2,
			notInDb: 3,
			wouldClassify: { resources: 2, validatedInDb: 1 },
			stillPending: { resources: 4, validatedInDb: 1 },
		});
		// The absent ones of the diagnosis do not count as type changes.
		expect(report.typeChanges).toMatchObject({ resources: 0, notInDb: 1 });
	});

	test("the summary explains it in plain words", async () => {
		const summary = formatSimulationSummary(await run());
		expect(summary).toContain(
			"Pendientes solo por tener algún valor desconocido: 2 · certificados: 1",
		);
		expect(summary).toContain(
			"Seguirían pendientes por otro motivo: 4 · certificados: 1",
		);
		expect(summary).toContain("podcast (5 recursos, 5 apariciones)");
	});
});

describe("arguments", () => {
	test("requires --source-dir and validates --sample-size", () => {
		expect(() => parseSimulationArgs([])).toThrow("Falta --source-dir");
		expect(() =>
			parseSimulationArgs(["--source-dir", "x", "--sample-size", "1.5"]),
		).toThrow("--sample-size inválido");
		expect(() =>
			parseSimulationArgs(["--source-dir", "x", "--apply"]),
		).toThrow();
		const parsed = parseSimulationArgs([
			"--source-dir",
			"datos",
			"--report-dir",
			"informes",
			"--seed",
			"s",
			"--compare-db",
		]);
		expect(parsed).toMatchObject({
			sourceDir: path.resolve("datos"),
			reportDir: path.resolve("informes"),
			sampleSize: 20,
			seed: "s",
			compareDb: true,
		});
	});
});

describe("--compare-db (read only)", () => {
	let pglite: PGlite;
	let db: DrizzleDB;

	beforeAll(async () => {
		pglite = new PGlite();
		await createTables(pglite);
		db = drizzle(pglite, { schema }) as unknown as DrizzleDB;
		const validatedAt = new Date("2026-01-01T00:00:00Z");
		await db.insert(schema.resources).values([
			{
				id: "res-r01",
				slug: "res-r01",
				title: "Recurso uno",
				description: "D",
				license: "cc-by",
				resourceType: "actividad-interactiva",
				editorialStatus: "published",
				validatedAt,
				validationSource: "legacy",
				importSource: "legacy-procomun",
				externalId: "r01",
			},
			{
				id: "res-r07",
				slug: "res-r07",
				title: "Recurso siete",
				description: "D",
				license: "cc-by",
				// Already changed by curation: the comparison uses this value.
				resourceType: "evaluacion",
				editorialStatus: "published",
				importSource: "legacy-procomun",
				externalId: "r07",
			},
			{
				id: "res-other",
				slug: "res-other",
				title: "Otro origen",
				description: "D",
				license: "cc-by",
				resourceType: "documento",
				importSource: "otro",
				externalId: "r03",
			},
		]);
	}, 60_000);

	afterAll(async () => {
		await pglite.close();
	});

	const snapshot = () =>
		db.select().from(schema.resources).orderBy(asc(schema.resources.id));

	test("uses the stored type and seal and writes nothing", async () => {
		const before = await snapshot();
		const report = await inReadOnlyTransaction(db, (tx) =>
			runResourceTypeSimulation(
				{ sourceDir, sampleSize: 20, seed: "semilla" },
				createDbLookup(tx),
			),
		);
		expect(await snapshot()).toEqual(before);

		expect(report.currentTypeBasis).toBe("database");
		expect(report.reconciliation.balanced).toBe(true);
		expect(report.typeChanges).toMatchObject({
			resources: 1,
			certified: 1,
			unchanged: 1,
			validatedInDb: 1,
			// r03 belongs to another import source; r11 and the article are absent.
			notInDb: 3,
		});
		expect(report.typeChanges.pairs).toEqual([
			{
				from: "actividad-interactiva",
				to: "actividad-didactica",
				resources: 1,
				certified: 1,
				validatedInDb: 1,
			},
		]);
	});

	test("the transaction rejects any write", async () => {
		await expect(
			inReadOnlyTransaction(db, (tx) =>
				tx
					.update(schema.resources)
					.set({ resourceType: "material-de-consulta" })
					.where(eq(schema.resources.id, "res-r01")),
			),
		).rejects.toThrow();
		const [row] = await db
			.select({ resourceType: schema.resources.resourceType })
			.from(schema.resources)
			.where(eq(schema.resources.id, "res-r01"));
		expect(row?.resourceType).toBe("actividad-interactiva");
	});
});
