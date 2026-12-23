/**
 * CLI command: read-only simulation of the #594 resource type catalogue on the
 * legacy Procomún export (#793). It reads the same `.json` files as
 * `import:legacy-procomun --source-dir`, classifies each unique resource with
 * `classifyLegacyResourceType` and writes a report. It never writes to the
 * database: with `--compare-db` it only reads, inside a READ ONLY transaction.
 *
 * Usage:
 *   bun run apps/cli/src/index.ts simulate:legacy-resource-types --source-dir <dir> [--report-dir <dir>] [--sample-size <n>] [--seed <text>] [--compare-db]
 *
 * The report carries identifiers and metadata values only: no titles, names
 * or emails.
 */
import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import {
	classifyLegacyResourceType,
	IMPORT_SOURCE,
	isLegacyArticle,
	isLegacyCertified,
	type LegacyResourceTypeClassification,
	mapResourceType,
	normalizeLegacyResourceTypeValue,
	resolveLegacyExternalId,
} from "@procomun/db/legacy-import";
import type { DrizzleDB } from "@procomun/db/repository";
import { resources } from "@procomun/db/schema";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import {
	findLegacyJsonFiles,
	iterateResolvedPairs,
} from "./import-legacy-procomun.ts";

const LOG_PREFIX = "[simulate:legacy-resource-types]";
const DEFAULT_SAMPLE_SIZE = 20;
const DEFAULT_SEED = "procomun-793";
/** Cap of every identifier list in the report (duplicates, parse errors). */
const MAX_LISTED_IDS = 100;
const DB_BATCH_SIZE = 500;
const EMPTY = "(vacío)";

/** High-risk categories reviewed by sampling (#594, section 6). */
export const SAMPLE_CATEGORIES = [
	{ category: "Basado en proyectos", values: ["basado en proyectos"] },
	{
		category: "Aprendizaje basado en problemas",
		values: ["aprendizaje basado en problemas"],
	},
	{
		category: "Lección magistral",
		values: ["leccion magistral", "master class"],
	},
	{ category: "Cuestionario", values: ["cuestionario", "questionnaire"] },
	{
		category: "Contenido multimedia integrado",
		values: ["integrated media", "contenido multimedia integrado"],
	},
] as const;

export interface CurrentDbState {
	resourceType: string;
	/** Published with the «Validado» seal (#420). */
	validated: boolean;
}

export type CurrentTypeLookup = (
	externalIds: string[],
) => Promise<Map<string, CurrentDbState>>;

export interface SimulationOptions {
	sourceDir: string;
	sampleSize: number;
	seed: string;
}

interface Counted {
	resources: number;
	certified: number;
}

/** `validatedInDb`: only with `--compare-db`. */
interface Diagnosed extends Counted {
	validatedInDb?: number;
}

/** Why a resource stays pending once its unknown values are ignored. */
type RemainingReason = "only_unknown" | "insufficient" | "conflicting";

type UnknownValueOutcome =
	| { type: NonNullable<LegacyResourceTypeClassification["type"]> }
	| { reason: RemainingReason };

interface FieldValueCount {
	value: string;
	/** Unique resources with the value in this field. */
	resources: number;
	/** Times it appears, repetitions within a resource included. */
	occurrences: number;
}

interface SampleEntry {
	externalId: string;
	resourceType: unknown[];
	educationalLearningResourceTypeStr: unknown[];
	decision: Pick<
		LegacyResourceTypeClassification,
		"status" | "type" | "reason" | "rule"
	>;
}

export interface ResourceTypeSimulationReport {
	runId: string;
	sourceDir: string;
	startedAt: string;
	finishedAt: string;
	readOnly: true;
	seed: string;
	sampleSize: number;
	/**
	 * What «current type» means: the type the current importer dictionary
	 * assigns (`mapResourceType`), or the one stored in the database.
	 */
	currentTypeBasis: "importer_dictionary" | "database";
	totals: {
		filesRead: number;
		parseErrors: number;
		uniqueResources: number;
		duplicateIdentifiers: number;
		certifiedUnique: number;
		articles: number;
	};
	parseErrorFiles: string[];
	duplicateIds: string[];
	withoutResourceType: {
		resources: number;
		byEducationalLearningResourceTypeStr: {
			value: string;
			resources: number;
		}[];
	};
	crossTab: {
		resourceType: string;
		educationalLearningResourceTypeStr: string;
		resources: number;
	}[];
	multipleValues: {
		resourceType: number;
		educationalLearningResourceTypeStr: number;
		either: number;
	};
	classified: Counted & {
		byType: ({ type: string } & Counted)[];
		byRule: { rule: string; resources: number }[];
	};
	pending: Counted & {
		byReason: ({ reason: string } & Counted)[];
		byRule: { rule: string; resources: number }[];
	};
	/** Unique resources per value, whatever the field. */
	unknownValues: { value: string; resources: number }[];
	unknownValuesByField: {
		resourceType: FieldValueCount[];
		educationalLearningResourceTypeStr: FieldValueCount[];
	};
	/**
	 * The resources pending because of an unknown value, split by what their
	 * known values would give. Information for reviewing the rules: it changes
	 * no decision.
	 */
	unknownValueDiagnosis: Diagnosed & {
		notInDb?: number;
		wouldClassify: Diagnosed & { byType: ({ type: string } & Counted)[] };
		stillPending: Diagnosed & { byReason: ({ reason: string } & Counted)[] };
	};
	typeChanges: Counted & {
		unchanged: number;
		/** Only with `--compare-db`. */
		validatedInDb?: number;
		notInDb?: number;
		pairs: ({ from: string; to: string; validatedInDb?: number } & Counted)[];
	};
	reconciliation: {
		uniqueResources: number;
		classified: number;
		pending: number;
		balanced: boolean;
	};
	samples: {
		category: string;
		values: readonly string[];
		matchingResources: number;
		sample: SampleEntry[];
	}[];
}

function asArray(value: unknown): unknown[] {
	if (Array.isArray(value)) return value;
	return value == null ? [] : [value];
}

function distinctKeys(values: unknown[]): string[] {
	const keys = new Set<string>();
	for (const value of values) {
		if (typeof value !== "string") continue;
		const key = normalizeLegacyResourceTypeValue(value);
		if (key) keys.add(key);
	}
	return [...keys];
}

/** Classifies again with the known values only, using the same rules. */
export function diagnoseUnknownValues(
	decision: LegacyResourceTypeClassification,
): UnknownValueOutcome {
	const unknown = new Set(decision.unknownValues);
	const known = (values: unknown[]) =>
		values.filter(
			(value): value is string =>
				typeof value === "string" &&
				!unknown.has(normalizeLegacyResourceTypeValue(value)),
		);
	const { originalValues } = decision;
	const result = classifyLegacyResourceType({
		resourceType: known(originalValues.resourceType),
		educationalLearningResourceTypeStr: known(
			originalValues.educationalLearningResourceTypeStr,
		),
	});
	if (result.type) return { type: result.type };
	return {
		reason:
			result.reason === "conflicting" || result.reason === "insufficient"
				? result.reason
				: "only_unknown",
	};
}

function tallyFieldValues(
	map: Map<string, FieldValueCount>,
	values: unknown[],
	unknown: readonly string[],
) {
	const found = new Set<string>();
	for (const raw of values) {
		if (typeof raw !== "string") continue;
		const value = normalizeLegacyResourceTypeValue(raw);
		if (!unknown.includes(value)) continue;
		const entry = map.get(value) ?? { value, resources: 0, occurrences: 0 };
		entry.occurrences++;
		if (!found.has(value)) entry.resources++;
		found.add(value);
		map.set(value, entry);
	}
}

const sortedFieldValues = (map: Map<string, FieldValueCount>) =>
	[...map.values()].sort(
		(a, b) => b.resources - a.resources || a.value.localeCompare(b.value),
	);

function increment(map: Map<string, number>, key: string, by = 1) {
	map.set(key, (map.get(key) ?? 0) + by);
}

function countIn(map: Map<string, Counted>, key: string, certified: boolean) {
	const entry = map.get(key) ?? { resources: 0, certified: 0 };
	entry.resources++;
	if (certified) entry.certified++;
	map.set(key, entry);
}

/** Sorted by count, then by key: the same input always gives the same order. */
function sortedCounts<K extends string>(
	map: Map<string, number>,
	key: K,
): ({ [P in K]: string } & { resources: number })[] {
	return [...map.entries()]
		.sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
		.map(
			([name, resources]) =>
				({ [key]: name, resources }) as { [P in K]: string } & {
					resources: number;
				},
		);
}

function sortedCounted<K extends string>(
	map: Map<string, Counted>,
	key: K,
): ({ [P in K]: string } & Counted)[] {
	return [...map.entries()]
		.sort(([a, x], [b, y]) => y.resources - x.resources || a.localeCompare(b))
		.map(([name, counted]) => ({ [key]: name, ...counted }) as never);
}

function sumCounted(map: Map<string, Counted>): Counted {
	const total = { resources: 0, certified: 0 };
	for (const entry of map.values()) {
		total.resources += entry.resources;
		total.certified += entry.certified;
	}
	return total;
}

/** Seeded order: sha256(seed, id). Reproducible, unlike Math.random. */
export function sampleKey(seed: string, externalId: string): string {
	return createHash("sha256").update(`${seed}\0${externalId}`).digest("hex");
}

/**
 * Classifies every unique resource of `sourceDir`, one file at a time, keeping
 * only counters and bounded samples. With `lookupCurrent`, the current type
 * comes from the database; without it, from the current importer dictionary.
 */
export async function runResourceTypeSimulation(
	options: SimulationOptions,
	lookupCurrent?: CurrentTypeLookup,
): Promise<ResourceTypeSimulationReport> {
	const startedAt = new Date().toISOString();
	const files = await findLegacyJsonFiles(options.sourceDir);

	const totals = {
		filesRead: 0,
		parseErrors: 0,
		uniqueResources: 0,
		duplicateIdentifiers: 0,
		certifiedUnique: 0,
		articles: 0,
	};
	const parseErrorFiles: string[] = [];
	const duplicateIds: string[] = [];
	const seen = new Set<string>();
	const withoutResourceType = new Map<string, number>();
	let withoutResourceTypeTotal = 0;
	const crossTab = new Map<string, number>();
	const multipleValues = {
		resourceType: 0,
		educationalLearningResourceTypeStr: 0,
		either: 0,
	};
	const classifiedByType = new Map<string, Counted>();
	const classifiedByRule = new Map<string, number>();
	const pendingByReason = new Map<string, Counted>();
	const pendingByRule = new Map<string, number>();
	const unknownValues = new Map<string, number>();
	const unknownByField = {
		resourceType: new Map<string, FieldValueCount>(),
		educationalLearningResourceTypeStr: new Map<string, FieldValueCount>(),
	};
	const wouldClassify = new Map<string, Counted>();
	const stillPending = new Map<string, Counted>();
	const diagnosedInDb = { wouldClassify: 0, stillPending: 0, notInDb: 0 };
	const changes = new Map<
		string,
		{ from: string; to: string; validatedInDb: number } & Counted
	>();
	const changeTotals = {
		resources: 0,
		certified: 0,
		unchanged: 0,
		validatedInDb: 0,
		notInDb: 0,
	};
	const samples = SAMPLE_CATEGORIES.map((category) => ({
		...category,
		matchingResources: 0,
		entries: [] as { key: string; entry: SampleEntry }[],
	}));
	let classifiedTotal: Counted = { resources: 0, certified: 0 };
	let pendingTotal: Counted = { resources: 0, certified: 0 };

	const tallyChange = (
		current: string,
		proposed: string,
		certified: boolean,
		validatedInDb = false,
	) => {
		if (current === proposed) {
			changeTotals.unchanged++;
			return;
		}
		const key = `${current}\0${proposed}`;
		const entry = changes.get(key) ?? {
			from: current,
			to: proposed,
			resources: 0,
			certified: 0,
			validatedInDb: 0,
		};
		entry.resources++;
		changeTotals.resources++;
		if (certified) {
			entry.certified++;
			changeTotals.certified++;
		}
		if (validatedInDb) {
			entry.validatedInDb++;
			changeTotals.validatedInDb++;
		}
		changes.set(key, entry);
	};

	let batch: ({ externalId: string; certified: boolean } & (
		{ proposed: string } | { diagnosed: "wouldClassify" | "stillPending" }
	))[] = [];
	const flushBatch = async () => {
		if (!lookupCurrent || batch.length === 0) return;
		const current = await lookupCurrent(batch.map((item) => item.externalId));
		for (const item of batch) {
			const state = current.get(item.externalId);
			if ("diagnosed" in item) {
				if (!state) diagnosedInDb.notInDb++;
				else if (state.validated) diagnosedInDb[item.diagnosed]++;
				continue;
			}
			if (!state) {
				changeTotals.notInDb++;
				continue;
			}
			tallyChange(
				state.resourceType,
				item.proposed,
				item.certified,
				state.validated,
			);
		}
		batch = [];
	};

	for await (const resolved of iterateResolvedPairs(
		files,
		resolveLegacyExternalId,
	)) {
		totals.filesRead++;
		const { externalId, json } = resolved;
		if (!json) {
			totals.parseErrors++;
			if (parseErrorFiles.length < MAX_LISTED_IDS)
				parseErrorFiles.push(resolved.pair.baseName);
			continue;
		}
		if (seen.has(externalId)) {
			totals.duplicateIdentifiers++;
			if (duplicateIds.length < MAX_LISTED_IDS) duplicateIds.push(externalId);
			continue;
		}
		seen.add(externalId);
		totals.uniqueResources++;

		const certified = isLegacyCertified(json.certified);
		if (certified) totals.certifiedUnique++;
		const article = isLegacyArticle(json);
		if (article) totals.articles++;

		const resourceType = asArray(json.resourceType);
		const educational = asArray(json.educationalLearningResourceTypeStr);
		const rtKeys = distinctKeys(resourceType);
		const eduKeys = distinctKeys(educational);

		if (rtKeys.length === 0) {
			withoutResourceTypeTotal++;
			for (const value of eduKeys.length ? eduKeys : [EMPTY])
				increment(withoutResourceType, value);
		}
		for (const rt of rtKeys.length ? rtKeys : [EMPTY]) {
			for (const edu of eduKeys.length ? eduKeys : [EMPTY]) {
				increment(crossTab, `${rt}\0${edu}`);
			}
		}
		if (rtKeys.length > 1) multipleValues.resourceType++;
		if (eduKeys.length > 1) multipleValues.educationalLearningResourceTypeStr++;
		if (rtKeys.length > 1 || eduKeys.length > 1) multipleValues.either++;

		const decision = classifyLegacyResourceType({
			resourceType: resourceType as string[],
			educationalLearningResourceTypeStr: educational as string[],
			isArticle: article,
		});
		const bump = (total: Counted): Counted => ({
			resources: total.resources + 1,
			certified: total.certified + (certified ? 1 : 0),
		});
		if (decision.status === "classified" && decision.type) {
			classifiedTotal = bump(classifiedTotal);
			countIn(classifiedByType, decision.type, certified);
			increment(classifiedByRule, decision.rule);
			if (lookupCurrent) {
				batch.push({ externalId, proposed: decision.type, certified });
			} else {
				const current = article
					? "articulo"
					: mapResourceType([
							...(resourceType as string[]),
							...(educational as string[]),
						]).resourceType;
				tallyChange(current, decision.type, certified);
			}
		} else {
			pendingTotal = bump(pendingTotal);
			countIn(pendingByReason, decision.reason, certified);
			increment(pendingByRule, decision.rule);
			for (const value of decision.unknownValues)
				increment(unknownValues, value);
			if (decision.reason === "unknown_value") {
				tallyFieldValues(
					unknownByField.resourceType,
					resourceType,
					decision.unknownValues,
				);
				tallyFieldValues(
					unknownByField.educationalLearningResourceTypeStr,
					educational,
					decision.unknownValues,
				);
				const outcome = diagnoseUnknownValues(decision);
				if ("type" in outcome) countIn(wouldClassify, outcome.type, certified);
				else countIn(stillPending, outcome.reason, certified);
				if (lookupCurrent) {
					batch.push({
						externalId,
						certified,
						diagnosed: "type" in outcome ? "wouldClassify" : "stillPending",
					});
				}
			}
		}
		if (batch.length >= DB_BATCH_SIZE) await flushBatch();

		for (const sample of samples) {
			if (
				!sample.values.some((value) => decision.matchedValues.includes(value))
			)
				continue;
			sample.matchingResources++;
			const key = sampleKey(options.seed, externalId);
			const last = sample.entries.at(-1);
			if (
				sample.entries.length >= options.sampleSize &&
				last &&
				key >= last.key
			)
				continue;
			sample.entries.push({
				key,
				entry: {
					externalId,
					resourceType,
					educationalLearningResourceTypeStr: educational,
					decision: {
						status: decision.status,
						type: decision.type,
						reason: decision.reason,
						rule: decision.rule,
					},
				},
			});
			sample.entries.sort((a, b) => a.key.localeCompare(b.key));
			sample.entries.length = Math.min(
				sample.entries.length,
				options.sampleSize,
			);
		}
	}
	await flushBatch();

	// Every unique resource ends in exactly one of the two groups.
	const balanced =
		classifiedTotal.resources + pendingTotal.resources ===
		totals.uniqueResources;
	if (!balanced) {
		throw new Error(
			`Los totales no cuadran: ${totals.uniqueResources} recursos únicos, ${classifiedTotal.resources} clasificados y ${pendingTotal.resources} pendientes`,
		);
	}

	const diagnosed = (
		map: Map<string, Counted>,
		validatedInDb: number,
	): Diagnosed => ({
		...sumCounted(map),
		...(lookupCurrent ? { validatedInDb } : {}),
	});

	return {
		runId: crypto.randomUUID(),
		sourceDir: options.sourceDir,
		startedAt,
		finishedAt: new Date().toISOString(),
		readOnly: true,
		seed: options.seed,
		sampleSize: options.sampleSize,
		currentTypeBasis: lookupCurrent ? "database" : "importer_dictionary",
		totals,
		parseErrorFiles,
		duplicateIds,
		withoutResourceType: {
			resources: withoutResourceTypeTotal,
			byEducationalLearningResourceTypeStr: sortedCounts(
				withoutResourceType,
				"value",
			),
		},
		crossTab: sortedCounts(crossTab, "pair").map(({ pair, resources }) => {
			const [resourceType = "", educationalLearningResourceTypeStr = ""] =
				pair.split("\0");
			return { resourceType, educationalLearningResourceTypeStr, resources };
		}),
		multipleValues,
		classified: {
			...classifiedTotal,
			byType: sortedCounted(classifiedByType, "type"),
			byRule: sortedCounts(classifiedByRule, "rule"),
		},
		pending: {
			...pendingTotal,
			byReason: sortedCounted(pendingByReason, "reason"),
			byRule: sortedCounts(pendingByRule, "rule"),
		},
		unknownValues: sortedCounts(unknownValues, "value"),
		unknownValuesByField: {
			resourceType: sortedFieldValues(unknownByField.resourceType),
			educationalLearningResourceTypeStr: sortedFieldValues(
				unknownByField.educationalLearningResourceTypeStr,
			),
		},
		unknownValueDiagnosis: {
			...diagnosed(
				new Map([...wouldClassify, ...stillPending]),
				diagnosedInDb.wouldClassify + diagnosedInDb.stillPending,
			),
			...(lookupCurrent ? { notInDb: diagnosedInDb.notInDb } : {}),
			wouldClassify: {
				...diagnosed(wouldClassify, diagnosedInDb.wouldClassify),
				byType: sortedCounted(wouldClassify, "type"),
			},
			stillPending: {
				...diagnosed(stillPending, diagnosedInDb.stillPending),
				byReason: sortedCounted(stillPending, "reason"),
			},
		},
		typeChanges: {
			resources: changeTotals.resources,
			certified: changeTotals.certified,
			unchanged: changeTotals.unchanged,
			...(lookupCurrent
				? {
						validatedInDb: changeTotals.validatedInDb,
						notInDb: changeTotals.notInDb,
					}
				: {}),
			pairs: [...changes.values()]
				.sort(
					(a, b) =>
						b.resources - a.resources ||
						`${a.from}\0${a.to}`.localeCompare(`${b.from}\0${b.to}`),
				)
				.map(({ validatedInDb, ...pair }) =>
					lookupCurrent ? { ...pair, validatedInDb } : pair,
				),
		},
		reconciliation: {
			uniqueResources: totals.uniqueResources,
			classified: classifiedTotal.resources,
			pending: pendingTotal.resources,
			balanced,
		},
		samples: samples.map(
			({ category, values, matchingResources, entries }) => ({
				category,
				values,
				matchingResources,
				sample: entries.map(({ entry }) => entry),
			}),
		),
	};
}

/**
 * Runs `fn` inside a READ ONLY transaction: PostgreSQL rejects any write, so
 * `--compare-db` cannot change the database even by mistake.
 */
export async function inReadOnlyTransaction<T>(
	db: DrizzleDB,
	fn: (tx: DrizzleDB) => Promise<T>,
): Promise<T> {
	return db.transaction(async (tx) => {
		await tx.execute(sql`SET TRANSACTION READ ONLY`);
		return fn(tx as unknown as DrizzleDB);
	});
}

/** Current type and seal of the already imported resources (SELECT only). */
export function createDbLookup(db: DrizzleDB): CurrentTypeLookup {
	return async (externalIds) => {
		const rows = await db
			.select({
				externalId: resources.externalId,
				resourceType: resources.resourceType,
				editorialStatus: resources.editorialStatus,
				validatedAt: resources.validatedAt,
			})
			.from(resources)
			.where(
				and(
					eq(resources.importSource, IMPORT_SOURCE),
					inArray(resources.externalId, externalIds),
					isNull(resources.deletedAt),
				),
			);
		return new Map(
			rows.map((row) => [
				row.externalId ?? "",
				{
					resourceType: row.resourceType,
					validated:
						row.editorialStatus === "published" && row.validatedAt !== null,
				},
			]),
		);
	};
}

const REMAINING_REASON_LABELS: Record<RemainingReason, string> = {
	only_unknown: "no tienen ningún valor conocido",
	insufficient: "los conocidos no bastan para decidir",
	conflicting: "los conocidos se contradicen",
};

/** The diagnosis of unknown values, for people who do not read the JSON. */
function formatUnknownValues(report: ResourceTypeSimulationReport): string[] {
	const diagnosis = report.unknownValueDiagnosis;
	const extra = (group: Diagnosed) =>
		` · certificados: ${group.certified}${
			group.validatedInDb === undefined
				? ""
				: ` · validados en la base: ${group.validatedInDb}`
		}`;
	const fields = Object.entries(report.unknownValuesByField).map(
		([field, values]) =>
			`  en ${field}: ${
				values
					.map(
						({ value, resources, occurrences }) =>
							`${value} (${resources} recursos, ${occurrences} apariciones)`,
					)
					.join(", ") || "ninguno"
			}`,
	);
	return [
		"Valores desconocidos:",
		...fields,
		`Pendientes solo por tener algún valor desconocido: ${diagnosis.wouldClassify.resources}${extra(diagnosis.wouldClassify)}`,
		...diagnosis.wouldClassify.byType.map(
			(row) => `  serían ${row.type}: ${row.resources}`,
		),
		`Seguirían pendientes por otro motivo: ${diagnosis.stillPending.resources}${extra(diagnosis.stillPending)}`,
		...diagnosis.stillPending.byReason.map(
			(row) =>
				`  ${REMAINING_REASON_LABELS[row.reason as RemainingReason]}: ${row.resources}`,
		),
	];
}

const pct = (part: number, total: number) =>
	total ? `${((part / total) * 100).toFixed(1)} %` : "0 %";

/** Short human-readable summary of the report, in Spanish. */
export function formatSimulationSummary(
	report: ResourceTypeSimulationReport,
): string {
	const { totals } = report;
	const lines = [
		"Simulación de la reclasificación de tipos de recurso (#793). Solo lectura.",
		`Tipo actual según: ${report.currentTypeBasis === "database" ? "la base de datos" : "el diccionario actual del importador"}`,
		`Ficheros leídos: ${totals.filesRead} · errores de lectura: ${totals.parseErrors}`,
		`Recursos únicos: ${totals.uniqueResources} · identificadores duplicados: ${totals.duplicateIdentifiers} · certificados: ${totals.certifiedUnique} · artículos: ${totals.articles}`,
		`Sin resourceType: ${report.withoutResourceType.resources}`,
		`Con varios valores: resourceType ${report.multipleValues.resourceType}, educationalLearningResourceTypeStr ${report.multipleValues.educationalLearningResourceTypeStr}`,
		"",
		`Clasificados: ${report.classified.resources} (${pct(report.classified.resources, totals.uniqueResources)}) · certificados: ${report.classified.certified}`,
		...report.classified.byType.map(
			(row) =>
				`  ${row.type}: ${row.resources} · certificados: ${row.certified}`,
		),
		`Pendientes: ${report.pending.resources} (${pct(report.pending.resources, totals.uniqueResources)}) · certificados: ${report.pending.certified}`,
		...report.pending.byReason.map(
			(row) =>
				`  ${row.reason}: ${row.resources} · certificados: ${row.certified}`,
		),
		...formatUnknownValues(report),
		`Cambiarían de tipo: ${report.typeChanges.resources} · certificados: ${report.typeChanges.certified} · sin cambio: ${report.typeChanges.unchanged}`,
		`Cuadre: ${report.reconciliation.uniqueResources} = ${report.reconciliation.classified} + ${report.reconciliation.pending}`,
		...report.samples.map(
			(sample) =>
				`Muestra «${sample.category}»: ${sample.sample.length} de ${sample.matchingResources}`,
		),
	];
	return `${lines.join("\n")}\n`;
}

export async function writeSimulationReport(
	reportDir: string,
	report: ResourceTypeSimulationReport,
) {
	await mkdir(reportDir, { recursive: true });
	const base = path.join(reportDir, `informe_simulacion-tipos-${report.runId}`);
	await Bun.write(`${base}.json`, JSON.stringify(report, null, 2));
	await Bun.write(`${base}.txt`, formatSimulationSummary(report));
	return { jsonPath: `${base}.json`, summaryPath: `${base}.txt` };
}

export function parseSimulationArgs(args: string[]) {
	const { values } = parseArgs({
		args,
		options: {
			"source-dir": { type: "string" },
			"report-dir": { type: "string" },
			"sample-size": { type: "string" },
			seed: { type: "string" },
			"compare-db": { type: "boolean", default: false },
		},
		strict: true,
	});
	const sourceDir = values["source-dir"];
	if (!sourceDir) {
		throw new Error(
			"Falta --source-dir. Uso: simulate:legacy-resource-types --source-dir <ruta> [--report-dir <ruta>] [--sample-size <n>] [--seed <texto>] [--compare-db]",
		);
	}
	const sampleSize =
		values["sample-size"] != null
			? Number(values["sample-size"])
			: DEFAULT_SAMPLE_SIZE;
	if (!Number.isInteger(sampleSize) || sampleSize < 0) {
		throw new Error(`--sample-size inválido: ${values["sample-size"]}`);
	}
	return {
		sourceDir: path.resolve(sourceDir),
		reportDir: path.resolve(
			values["report-dir"] ??
				path.join(
					import.meta.dir,
					"../../../../local-data/legacy-import-reports",
				),
		),
		sampleSize,
		seed: values.seed ?? DEFAULT_SEED,
		compareDb: Boolean(values["compare-db"]),
	};
}

export async function simulateLegacyResourceTypes(args: string[]) {
	const options = parseSimulationArgs(args);
	let report: ResourceTypeSimulationReport;
	if (options.compareDb) {
		const { getDb, waitForDb } = await import("../../../api/src/db.ts");
		await waitForDb();
		const db = getDb().db;
		report = await inReadOnlyTransaction(db, (tx) =>
			runResourceTypeSimulation(options, createDbLookup(tx)),
		);
	} else {
		report = await runResourceTypeSimulation(options);
	}
	const { jsonPath, summaryPath } = await writeSimulationReport(
		options.reportDir,
		report,
	);
	console.log(formatSimulationSummary(report));
	console.log(`${LOG_PREFIX} Informe escrito en ${jsonPath} y ${summaryPath}`);
}
