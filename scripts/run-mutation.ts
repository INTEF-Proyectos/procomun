/**
 * Ejecuta las pruebas de mutación de uno o varios componentes (ADR-0053).
 *
 *   bun run scripts/run-mutation.ts <api|db|frontend|cli|thumbnailer|all> […]
 *   MUTATION_CHANGED=main bun run scripts/run-mutation.ts [componentes]
 *
 * Con MUTATION_CHANGED solo muta los ficheros productivos cambiados respecto a
 * esa rama (commits, cambios sin commit y ficheros nuevos), cada uno con los
 * tests de su componente (#699). No reutiliza resultados: no es el modo
 * incremental que descarta el ADR-0053.
 *
 * StrykerJS corre desde tools/mutation (entorno aislado, con su propio lockfile
 * y TypeScript 6) con el mismo runtime que este script (Bun), y lanza
 * `bun test` con @hughescr/stryker-bun-runner.
 * Este script elige los componentes, ejecuta Stryker para cada uno, calcula las
 * métricas con mutation-testing-metrics (la misma librería que usan los
 * informes de Stryker) y escribe un resumen en Markdown.
 *
 * Código de salida: 1 si falla la infraestructura (Stryker no termina, no hay
 * informe o ningún mutante es válido) y 2 si una campaña completa queda por
 * debajo del `minScore` de su componente (#677). Las campañas acotadas
 * (MUTATION_CHANGED, MUTATION_MUTATE, MUTATION_TEST_FILES) o con los mutantes
 * estáticos no se comparan: miden otra cosa que la línea base.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const TOOLS_DIR = "tools/mutation";
export const MUTATION_DIR = ".mutation";

const STRYKER_BIN = `${TOOLS_DIR}/node_modules/@stryker-mutator/core/bin/stryker.js`;
const METRICS_ENTRY = `${TOOLS_DIR}/node_modules/mutation-testing-metrics/dist/src/index.js`;

/** Subconjunto de `Metrics` de mutation-testing-metrics que usa el resumen. */
export type MutationMetrics = {
	killed: number;
	timeout: number;
	survived: number;
	noCoverage: number;
	runtimeErrors: number;
	compileErrors: number;
	ignored: number;
	totalMutants: number;
	totalValid: number;
	mutationScore: number;
	mutationScoreBasedOnCoveredCode: number;
};

/** Nodo del árbol `MetricsResult` de mutation-testing-metrics. */
export type MetricsNode = {
	name: string;
	file?: unknown;
	childResults: MetricsNode[];
	metrics: MutationMetrics;
};

export type FileMetrics = { path: string; metrics: MutationMetrics };

export type ComponentOutcome = {
	component: string;
	durationMs: number;
	metrics?: MutationMetrics;
	files?: FileMetrics[];
	infraError?: string;
	belowMinScore?: string;
};

export const BELOW_MIN_SCORE_EXIT_CODE = 2;

/**
 * Componentes pedidos en la línea de órdenes. `all` equivale a todos los
 * habilitados; se respeta el orden y se quitan repetidos.
 */
export function resolveComponents(
	args: readonly string[],
	available: readonly string[],
): string[] {
	if (args.length === 0) {
		throw new Error(
			`Indica un componente: ${[...available, "all"].join(", ")}.`,
		);
	}
	const selected: string[] = [];
	for (const arg of args) {
		const names = arg === "all" ? available : [arg];
		for (const name of names) {
			if (!available.includes(name)) {
				throw new Error(
					`Componente desconocido: «${name}». Válidos: ${[...available, "all"].join(", ")}.`,
				);
			}
			if (!selected.includes(name)) selected.push(name);
		}
	}
	return selected;
}

/** Hojas del árbol de métricas: una entrada por fichero mutado. */
export function flattenFileMetrics(root: MetricsNode): FileMetrics[] {
	const files: FileMetrics[] = [];
	const visit = (node: MetricsNode, prefix: string) => {
		const path = prefix ? `${prefix}/${node.name}` : node.name;
		if (node.file !== undefined) {
			files.push({ path, metrics: node.metrics });
			return;
		}
		for (const child of node.childResults) visit(child, path);
	};
	// La raíz es «All files»: no forma parte de la ruta.
	for (const child of root.childResults) visit(child, "");
	return files;
}

/**
 * Fallo de infraestructura, o null si el resultado es utilizable. Un informe
 * sin mutantes válidos no mide nada: o no se ejecutó ningún test o todos los
 * mutantes acabaron en error.
 */
export function detectInfraError(
	strykerExitCode: number | null,
	metrics: MutationMetrics | undefined,
): string | null {
	if (strykerExitCode === null) {
		return "Stryker no terminó: el proceso se interrumpió por una señal.";
	}
	if (strykerExitCode !== 0) {
		return `Stryker terminó con código ${strykerExitCode}.`;
	}
	if (!metrics) {
		return "Stryker terminó sin generar el informe JSON.";
	}
	if (metrics.totalValid === 0) {
		return `Ningún mutante válido (${metrics.totalMutants} en total, ${metrics.runtimeErrors} con error de ejecución).`;
	}
	return null;
}

/**
 * Aviso si la puntuación queda por debajo del mínimo del componente, o null.
 * Sin mínimo, o en una campaña acotada, no hay nada que comparar.
 */
export function checkMinScore(
	metrics: MutationMetrics | undefined,
	minScore: number | undefined,
	env: Record<string, string | undefined>,
): string | null {
	const partial =
		env.MUTATION_CHANGED ||
		env.MUTATION_MUTATE ||
		env.MUTATION_TEST_FILES ||
		env.MUTATION_IGNORE_STATIC === "false";
	if (!metrics || minScore === undefined || partial) return null;
	if (metrics.mutationScore >= minScore) return null;
	return `${formatScore(metrics.mutationScore)} por debajo del mínimo de ${minScore} %.`;
}

export function formatScore(score: number): string {
	return Number.isFinite(score) ? `${score.toFixed(2)} %` : "n/a";
}

export function formatDuration(ms: number): string {
	const totalSeconds = Math.round(ms / 1000);
	const minutes = Math.floor(totalSeconds / 60);
	const seconds = totalSeconds % 60;
	return minutes > 0 ? `${minutes} min ${seconds} s` : `${seconds} s`;
}

const METRIC_COLUMNS =
	"| Puntuación | Solo Killed | Sobre cubierto | Total | Killed | Survived | NoCoverage | Timeout | Error ejecución | Error compilación | Ignored |";
const METRIC_SEPARATOR =
	"|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|";

/**
 * Puntuación contando solo las muertes confirmadas: un Timeout puede ser un
 * bucle infinito real o lentitud de la máquina (#699).
 */
export function killedOnlyScore(m: MutationMetrics): number {
	return m.totalValid > 0 ? (100 * m.killed) / m.totalValid : Number.NaN;
}

/** Timeouts y errores de ejecución frente a los mutantes que se ejecutaron. */
function doubtfulMutants(m: MutationMetrics) {
	return {
		doubtful: m.timeout + m.runtimeErrors,
		run: m.totalValid + m.runtimeErrors,
	};
}

/** Más del 10 % de dudosos: la puntuación puede estar inflada por la carga. */
const UNRELIABLE_RATIO = 0.1;

function metricCells(m: MutationMetrics): string {
	return [
		formatScore(m.mutationScore),
		formatScore(killedOnlyScore(m)),
		formatScore(m.mutationScoreBasedOnCoveredCode),
		m.totalMutants,
		m.killed,
		m.survived,
		m.noCoverage,
		m.timeout,
		m.runtimeErrors,
		m.compileErrors,
		m.ignored,
	].join(" | ");
}

/** Resumen Markdown de una ejecución, que se guarda en el disco. */
export function renderSummaryMarkdown(outcomes: readonly ComponentOutcome[]) {
	const lines = [
		"## Pruebas de mutación",
		"",
		"Puntuación = (Killed + Timeout) / (mutantes válidos), según StrykerJS; «Solo Killed» no cuenta los Timeout. Los errores de ejecución y compilación no cuentan, ni los Ignored (mutantes estáticos, que se omiten por coste salvo con MUTATION_IGNORE_STATIC=false). Referencias orientativas, sin bloqueo: 60 % inicial, 80 % objetivo (ADR-0053).",
		"",
		`| Componente | Duración ${METRIC_COLUMNS}`,
		`|---|---:${METRIC_SEPARATOR}`,
	];
	for (const o of outcomes) {
		const cells = o.metrics
			? metricCells(o.metrics)
			: Array(11).fill("—").join(" | ");
		const name = o.infraError ? `${o.component} ⚠️` : o.component;
		lines.push(`| ${name} | ${formatDuration(o.durationMs)} | ${cells} |`);
	}

	const failures = outcomes.filter((o) => o.infraError);
	if (failures.length > 0) {
		lines.push("", "### Fallos de infraestructura", "");
		lines.push(
			"No son deficiencias de los tests: la ejecución no produjo un resultado utilizable.",
			"",
		);
		for (const o of failures)
			lines.push(`- **${o.component}**: ${o.infraError}`);
	}

	const unreliable = outcomes.filter((o) => {
		if (o.infraError || !o.metrics) return false;
		const { doubtful, run } = doubtfulMutants(o.metrics);
		return run > 0 && doubtful / run > UNRELIABLE_RATIO;
	});
	if (unreliable.length > 0) {
		lines.push("", "### Resultados poco fiables", "");
		lines.push(
			"Más del 10 % de los mutantes acabó en Timeout o en error de ejecución. La puntuación puede estar inflada por la carga de la máquina: mira «Solo Killed» o repite con menos procesos (MUTATION_CONCURRENCY).",
			"",
		);
		for (const o of unreliable) {
			const { doubtful, run } = doubtfulMutants(o.metrics as MutationMetrics);
			lines.push(`- **${o.component}**: ${doubtful} de ${run}`);
		}
	}

	const withErrors = outcomes.filter(
		(o) => !o.infraError && o.metrics && o.metrics.runtimeErrors > 0,
	);
	if (withErrors.length > 0) {
		lines.push("", "### Mutantes con error de ejecución", "");
		lines.push(
			"No cuentan en la puntuación. Revísalos en el informe HTML: pueden ser un mutante que tumba el proceso (legítimo) o un fallo del entorno.",
			"",
		);
		for (const o of withErrors) {
			lines.push(`- **${o.component}**: ${o.metrics?.runtimeErrors}`);
		}
	}

	const withTimeouts = outcomes.filter(
		(o) => !o.infraError && o.metrics && o.metrics.timeout > 0,
	);
	if (withTimeouts.length > 0) {
		lines.push("", "### Timeouts", "");
		lines.push(
			"Cuentan como detectados, pero no prueban que una aserción falle. Revisa que sean bucles infinitos reales y no lentitud del runner.",
			"",
		);
		for (const o of withTimeouts) {
			lines.push(`- **${o.component}**: ${o.metrics?.timeout}`);
		}
	}

	for (const o of outcomes) {
		if (!o.files || o.files.length === 0) continue;
		const sorted = [...o.files].sort(
			(a, b) =>
				scoreForSort(a.metrics) - scoreForSort(b.metrics) ||
				a.path.localeCompare(b.path),
		);
		lines.push(
			"",
			"<details>",
			`<summary>${o.component}: ${o.files.length} fichero(s), de menor a mayor puntuación</summary>`,
			"",
			`| Fichero ${METRIC_COLUMNS}`,
			`|---${METRIC_SEPARATOR}`,
		);
		for (const f of sorted) {
			lines.push(`| \`${f.path}\` | ${metricCells(f.metrics)} |`);
		}
		lines.push("", "</details>");
	}

	return `${lines.join("\n")}\n`;
}

function scoreForSort(m: MutationMetrics): number {
	return Number.isFinite(m.mutationScore) ? m.mutationScore : -1;
}

type MetricsLibrary = {
	calculateMutationTestMetrics: (report: unknown) => {
		systemUnderTestMetrics: MetricsNode;
	};
};

async function loadMetricsLibrary(rootDir: string): Promise<MetricsLibrary> {
	const entry = pathToFileURL(join(rootDir, METRICS_ENTRY)).href;
	return (await import(entry)) as MetricsLibrary;
}

type ComponentConfig = { mutate: string[]; minScore?: number };

async function loadComponents(rootDir: string) {
	const entry = pathToFileURL(join(rootDir, TOOLS_DIR, "components.mjs")).href;
	return (await import(entry)) as {
		COMPONENTS: Record<string, ComponentConfig>;
		TEST_FILE_EXCLUSIONS: string[];
	};
}

/**
 * Reparte los ficheros cambiados entre los componentes cuyo `mutate` los
 * incluye, sin tests ni exclusiones. Los componentes sin cambios no aparecen.
 */
export function selectChangedFiles(
	changed: readonly string[],
	components: Record<string, ComponentConfig>,
	exclusions: readonly string[],
): Record<string, string[]> {
	const matches = (patterns: string[], file: string) =>
		patterns.some((pattern) => new Bun.Glob(pattern).match(file));
	const selection: Record<string, string[]> = {};
	for (const [name, { mutate }] of Object.entries(components)) {
		const include = mutate.filter((p) => !p.startsWith("!"));
		const exclude = [...mutate, ...exclusions]
			.filter((p) => p.startsWith("!"))
			.map((p) => p.slice(1));
		const files = changed.filter(
			(file) => matches(include, file) && !matches(exclude, file),
		);
		if (files.length > 0) selection[name] = files;
	}
	return selection;
}

/** Ficheros cambiados respecto a `base`: commits, sin commit y nuevos. */
function changedFiles(rootDir: string, base: string): string[] {
	const git = (...args: string[]) => {
		const result = spawnSync("git", args, { cwd: rootDir, encoding: "utf8" });
		if (result.status !== 0) {
			throw new Error(`git ${args.join(" ")}: ${result.stderr.trim()}`);
		}
		return result.stdout.split("\n").filter(Boolean);
	};
	const [mergeBase] = git("merge-base", base, "HEAD");
	return [
		...git("diff", "--name-only", "--diff-filter=d", mergeBase as string),
		...git("ls-files", "--others", "--exclude-standard"),
	];
}

function checkPrerequisites(rootDir: string) {
	if (!existsSync(join(rootDir, STRYKER_BIN))) {
		throw new Error(
			`Falta el entorno de mutación. Instálalo con: make mutation-deps (bun install --frozen-lockfile --cwd ${TOOLS_DIR}).`,
		);
	}
}

async function runComponent(
	rootDir: string,
	component: string,
	metricsLibrary: MetricsLibrary,
	extraEnv: Record<string, string> = {},
): Promise<ComponentOutcome> {
	const reportDir = join(rootDir, MUTATION_DIR, "reports", component);
	// Un informe de una ejecución anterior se leería como si fuera de esta.
	rmSync(reportDir, { recursive: true, force: true });

	console.log(`\n▶ Mutación de «${component}»`);
	const startedAt = Date.now();
	const result = spawnSync(
		process.execPath,
		[STRYKER_BIN, "run", `${TOOLS_DIR}/stryker.config.mjs`],
		{
			cwd: rootDir,
			stdio: "inherit",
			env: { ...process.env, ...extraEnv, MUTATION_COMPONENT: component },
		},
	);
	const durationMs = Date.now() - startedAt;

	const reportFile = join(reportDir, "mutation.json");
	let metrics: MutationMetrics | undefined;
	let files: FileMetrics[] | undefined;
	if (existsSync(reportFile)) {
		const report = await Bun.file(reportFile).json();
		const root =
			metricsLibrary.calculateMutationTestMetrics(
				report,
			).systemUnderTestMetrics;
		metrics = root.metrics;
		files = flattenFileMetrics(root);
	}

	const infraError =
		detectInfraError(result.error ? null : result.status, metrics) ?? undefined;
	return { component, durationMs, metrics, files, infraError };
}

/**
 * MUTATION_MUTATE y MUTATION_TEST_FILES nombran ficheros de un componente: con
 * varios, los demás los mutarían o probarían sin los tests que les tocan y
 * darían un resultado falso.
 */
export function checkMutateScope(
	components: string[],
	env: Record<string, string | undefined>,
): void {
	if (env.MUTATION_CHANGED && env.MUTATION_MUTATE) {
		throw new Error(
			"MUTATION_CHANGED ya elige los ficheros a mutar: quita MUTATION_MUTATE.",
		);
	}
	for (const name of ["MUTATION_MUTATE", "MUTATION_TEST_FILES"]) {
		if (env[name] && components.length > 1) {
			throw new Error(
				`${name} solo vale con un componente: lanza uno (p. ej. make test-mutation-db).`,
			);
		}
	}
}

async function main() {
	const rootDir = process.cwd();
	const { COMPONENTS, TEST_FILE_EXCLUSIONS } = await loadComponents(rootDir);
	const base = process.env.MUTATION_CHANGED;
	const args = process.argv.slice(2);
	let components = resolveComponents(
		base && args.length === 0 ? ["all"] : args,
		Object.keys(COMPONENTS),
	);
	checkMutateScope(components, process.env);

	// Modo por diff: cada componente con sus ficheros cambiados (#699).
	let scopes: Record<string, string[]> = {};
	if (base) {
		const selected = Object.fromEntries(
			components.map((name) => [name, COMPONENTS[name] as ComponentConfig]),
		);
		scopes = selectChangedFiles(
			changedFiles(rootDir, base),
			selected,
			TEST_FILE_EXCLUSIONS,
		);
		components = components.filter((name) => scopes[name]);
		if (components.length === 0) {
			console.log(`Ningún fichero productivo cambiado respecto a ${base}.`);
			return;
		}
		for (const name of components) {
			console.log(`${name}: ${scopes[name]?.join(", ")}`);
		}
	}

	checkPrerequisites(rootDir);
	const metricsLibrary = await loadMetricsLibrary(rootDir);

	const outcomes: ComponentOutcome[] = [];
	for (const component of components) {
		const scope = scopes[component];
		const outcome = await runComponent(
			rootDir,
			component,
			metricsLibrary,
			scope ? { MUTATION_MUTATE: scope.join(",") } : {},
		);
		if (!outcome.infraError) {
			outcome.belowMinScore =
				checkMinScore(
					outcome.metrics,
					(COMPONENTS[component] as ComponentConfig).minScore,
					process.env,
				) ?? undefined;
		}
		outcomes.push(outcome);
		const reportDir = join(rootDir, MUTATION_DIR, "reports", component);
		mkdirSync(reportDir, { recursive: true });
		await Bun.write(
			join(reportDir, "summary.md"),
			renderSummaryMarkdown([outcome]),
		);
	}

	const summary = renderSummaryMarkdown(outcomes);
	await Bun.write(
		join(rootDir, MUTATION_DIR, "reports", "summary.md"),
		summary,
	);

	console.log("");
	for (const o of outcomes) {
		const score = o.metrics
			? `${formatScore(o.metrics.mutationScore)} (solo Killed: ${formatScore(killedOnlyScore(o.metrics))})`
			: "n/a";
		const status = o.infraError
			? `FALLO: ${o.infraError}`
			: o.belowMinScore
				? `BAJO EL MÍNIMO: ${o.belowMinScore}`
				: "ok";
		console.log(
			`${o.component}: ${score} en ${formatDuration(o.durationMs)} (${status})`,
		);
	}
	console.log(`Informes: ${MUTATION_DIR}/reports/<componente>/mutation.html`);

	if (outcomes.some((o) => o.infraError)) process.exit(1);
	if (outcomes.some((o) => o.belowMinScore)) {
		process.exit(BELOW_MIN_SCORE_EXIT_CODE);
	}
}

if (import.meta.main) {
	try {
		await main();
	} catch (error) {
		console.error(`❌ ${error instanceof Error ? error.message : error}`);
		process.exit(1);
	}
}
