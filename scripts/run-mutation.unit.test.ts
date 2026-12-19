import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import {
	buildStrykerOptions,
	COMPONENTS,
	TEST_FILE_EXCLUSIONS,
} from "../tools/mutation/components.mjs";
import {
	type ComponentOutcome,
	checkMinScore,
	checkMutateScope,
	detectInfraError,
	flattenFileMetrics,
	formatDuration,
	formatScore,
	type MetricsNode,
	type MutationMetrics,
	renderSummaryMarkdown,
	resolveComponents,
	selectChangedFiles,
} from "./run-mutation.ts";

function metrics(overrides: Partial<MutationMetrics> = {}): MutationMetrics {
	return {
		killed: 8,
		timeout: 0,
		survived: 2,
		noCoverage: 0,
		runtimeErrors: 0,
		compileErrors: 0,
		ignored: 0,
		totalMutants: 10,
		totalValid: 10,
		mutationScore: 80,
		mutationScoreBasedOnCoveredCode: 80,
		...overrides,
	};
}

const AVAILABLE = ["api", "db", "frontend"];

describe("resolveComponents", () => {
	test("all son todos los habilitados, en su orden", () => {
		expect(resolveComponents(["all"], AVAILABLE)).toEqual(AVAILABLE);
	});

	test("respeta el orden pedido y quita repetidos", () => {
		expect(resolveComponents(["db", "api", "db", "all"], AVAILABLE)).toEqual([
			"db",
			"api",
			"frontend",
		]);
	});

	test("rechaza un componente desconocido en vez de ignorarlo", () => {
		expect(() => resolveComponents(["db", "dbb"], AVAILABLE)).toThrow(
			"Componente desconocido: «dbb»",
		);
	});

	test("sin argumentos no ejecuta nada en silencio", () => {
		expect(() => resolveComponents([], AVAILABLE)).toThrow(
			"Indica un componente",
		);
	});
});

describe("detectInfraError", () => {
	test("un resultado con mutantes válidos es utilizable", () => {
		expect(detectInfraError(0, metrics())).toBeNull();
	});

	test("una puntuación baja no es un fallo de infraestructura", () => {
		expect(
			detectInfraError(
				0,
				metrics({ killed: 0, survived: 10, mutationScore: 0 }),
			),
		).toBeNull();
	});

	test("Stryker con código distinto de 0 es fallo de infraestructura", () => {
		expect(detectInfraError(1, metrics())).toBe(
			"Stryker terminó con código 1.",
		);
	});

	test("un proceso matado por una señal no pasa por bueno", () => {
		expect(detectInfraError(null, metrics())).toContain("señal");
	});

	test("sin informe no hay resultado", () => {
		expect(detectInfraError(0, undefined)).toContain("sin generar el informe");
	});

	test("si todos los mutantes acaban en error, la ejecución no mide nada", () => {
		const allErrors = metrics({
			killed: 0,
			survived: 0,
			runtimeErrors: 6,
			totalMutants: 6,
			totalValid: 0,
			mutationScore: Number.NaN,
		});
		expect(detectInfraError(0, allErrors)).toBe(
			"Ningún mutante válido (6 en total, 6 con error de ejecución).",
		);
	});
});

describe("checkMinScore: mínimo por componente (#677)", () => {
	test("por encima o en el mínimo no avisa", () => {
		expect(checkMinScore(metrics({ mutationScore: 74 }), 74, {})).toBeNull();
	});

	test("por debajo del mínimo avisa con la puntuación", () => {
		expect(checkMinScore(metrics({ mutationScore: 73.99 }), 74, {})).toBe(
			"73.99 % por debajo del mínimo de 74 %.",
		);
	});

	test("las campañas acotadas o con estáticos no se comparan", () => {
		const low = metrics({ mutationScore: 10 });
		for (const env of [
			{ MUTATION_CHANGED: "main" },
			{ MUTATION_MUTATE: "packages/db/src/validation.ts" },
			{ MUTATION_TEST_FILES: "packages/db/src/validation.unit.test.ts" },
			{ MUTATION_IGNORE_STATIC: "false" },
		]) {
			expect(checkMinScore(low, 74, env)).toBeNull();
		}
	});

	test("sin mínimo o sin métricas no hay nada que comparar", () => {
		expect(
			checkMinScore(metrics({ mutationScore: 10 }), undefined, {}),
		).toBeNull();
		expect(checkMinScore(undefined, 74, {})).toBeNull();
	});

	test("cada componente tiene un mínimo entre 0 y 100", () => {
		for (const [name, component] of Object.entries(COMPONENTS)) {
			expect(component.minScore, name).toBeGreaterThan(0);
			expect(component.minScore, name).toBeLessThan(100);
		}
	});
});

describe("flattenFileMetrics", () => {
	test("devuelve una entrada por fichero con su ruta completa", () => {
		const leafA = metrics({ mutationScore: 50 });
		const leafB = metrics({ mutationScore: 100 });
		const root: MetricsNode = {
			name: "All files",
			metrics: metrics(),
			childResults: [
				{
					name: "packages/db/src",
					metrics: metrics(),
					childResults: [
						{ name: "a.ts", file: {}, metrics: leafA, childResults: [] },
						{
							name: "repository",
							metrics: metrics(),
							childResults: [
								{ name: "b.ts", file: {}, metrics: leafB, childResults: [] },
							],
						},
					],
				},
			],
		};

		expect(flattenFileMetrics(root)).toEqual([
			{ path: "packages/db/src/a.ts", metrics: leafA },
			{ path: "packages/db/src/repository/b.ts", metrics: leafB },
		]);
	});
});

describe("formato", () => {
	test("formatScore muestra n/a cuando Stryker no puede calcularla", () => {
		expect(formatScore(76)).toBe("76.00 %");
		expect(formatScore(Number.NaN)).toBe("n/a");
	});

	test("formatDuration", () => {
		expect(formatDuration(4_400)).toBe("4 s");
		expect(formatDuration(367_720)).toBe("6 min 8 s");
	});
});

describe("renderSummaryMarkdown", () => {
	const ok: ComponentOutcome = {
		component: "db",
		durationMs: 64_000,
		metrics: metrics({ timeout: 1, runtimeErrors: 2 }),
		files: [
			{ path: "packages/db/src/b.ts", metrics: metrics({ mutationScore: 90 }) },
			{ path: "packages/db/src/a.ts", metrics: metrics({ mutationScore: 40 }) },
		],
	};
	const broken: ComponentOutcome = {
		component: "api",
		durationMs: 1_000,
		infraError: "Stryker terminó con código 1.",
	};

	test("separa los fallos de infraestructura de los resultados", () => {
		const markdown = renderSummaryMarkdown([ok, broken]);
		expect(markdown).toContain(
			"| db | 1 min 4 s | 80.00 % | 80.00 % | 80.00 % | 10 | 8 | 2 | 0 | 1 | 2 | 0 | 0 |",
		);
		expect(markdown).toContain("| api ⚠️ | 1 s | — |");
		expect(markdown).toContain("### Fallos de infraestructura");
		expect(markdown).toContain("- **api**: Stryker terminó con código 1.");
	});

	test("avisa de errores de ejecución y timeouts", () => {
		const markdown = renderSummaryMarkdown([ok]);
		expect(markdown).toContain("### Mutantes con error de ejecución");
		expect(markdown).toContain("### Timeouts");
		expect(markdown).not.toContain("### Fallos de infraestructura");
	});

	test("muestra la puntuación solo con Killed y avisa si es poco fiable (#699)", () => {
		const inflated: ComponentOutcome = {
			component: "api",
			durationMs: 1_000,
			metrics: metrics({
				killed: 6,
				timeout: 4,
				survived: 0,
				mutationScore: 100,
			}),
		};
		const markdown = renderSummaryMarkdown([inflated]);
		expect(markdown).toContain("| api | 1 s | 100.00 % | 60.00 % |");
		expect(markdown).toContain("### Resultados poco fiables");
		expect(markdown).toContain("- **api**: 4 de 10");
		expect(
			renderSummaryMarkdown([{ ...inflated, metrics: metrics() }]),
		).not.toContain("poco fiables");
	});

	test("lista los ficheros de menor a mayor puntuación", () => {
		const markdown = renderSummaryMarkdown([ok]);
		expect(markdown.indexOf("a.ts")).toBeLessThan(markdown.indexOf("b.ts"));
	});
});

describe("selectChangedFiles: modo por diff (#699)", () => {
	test("reparte los ficheros productivos cambiados entre sus componentes", () => {
		const changed = [
			"apps/api/src/auth/permissions.ts",
			"apps/api/src/auth/permissions.unit.test.ts",
			"packages/db/src/validation.ts",
			"apps/frontend/src/lib/a11y.tsx",
			"apps/frontend/src/lib/mock/data.ts",
			"apps/thumbnailer/src/index.ts",
			"docs/README.md",
		];
		expect(
			selectChangedFiles(changed, COMPONENTS, TEST_FILE_EXCLUSIONS),
		).toEqual({
			api: ["apps/api/src/auth/permissions.ts"],
			db: ["packages/db/src/validation.ts"],
			frontend: ["apps/frontend/src/lib/a11y.tsx"],
		});
	});

	test("sin cambios productivos no hay nada que mutar", () => {
		expect(
			selectChangedFiles(["README.md"], COMPONENTS, TEST_FILE_EXCLUSIONS),
		).toEqual({});
	});

	test("no se combina con MUTATION_MUTATE", () => {
		expect(() =>
			checkMutateScope(["api"], {
				MUTATION_CHANGED: "main",
				MUTATION_MUTATE: "apps/api/src/auth/permissions.ts",
			}),
		).toThrow("MUTATION_CHANGED");
	});
});

describe("configuración de Stryker (tools/mutation/components.mjs)", () => {
	const names = Object.keys(COMPONENTS);

	test("están los componentes del issue #674", () => {
		expect(names).toEqual(["api", "db", "frontend", "cli", "thumbnailer"]);
	});

	test("un componente desconocido es un error, no una ejecución vacía", () => {
		expect(() => buildStrykerOptions("", {})).toThrow(
			"Componente de mutación desconocido",
		);
	});

	test("no muta tests ni fixtures", () => {
		const options = buildStrykerOptions("db", {});
		expect(options.mutate).toContain("!**/*.test.ts");
		expect(options.mutate).toContain("!**/*.test.tsx");
		expect(options.mutate).toContain("!**/test-fixtures/**");
	});

	test("MUTATION_MUTATE respeta las llaves y las exclusiones del componente", () => {
		const options = buildStrykerOptions("frontend", {
			MUTATION_MUTATE: "apps/frontend/src/lib/**/*.{ts,tsx}",
		});
		expect(options.mutate).toContain("apps/frontend/src/lib/**/*.{ts,tsx}");
		expect(options.mutate).toContain("!apps/frontend/src/lib/mock/**");
	});

	test("MUTATION_MUTATE y MUTATION_TEST_FILES no se admiten con varios componentes", () => {
		for (const name of ["MUTATION_MUTATE", "MUTATION_TEST_FILES"]) {
			const env = { [name]: "packages/db/src/x.ts" };
			expect(() => checkMutateScope(["api", "db"], env)).toThrow(
				`${name} solo vale con un componente`,
			);
			expect(() => checkMutateScope(["db"], env)).not.toThrow();
		}
		expect(() => checkMutateScope(["api", "db"], {})).not.toThrow();
	});

	test("MUTATION_TEST_FILES sustituye los tests del componente (#681)", () => {
		const options = buildStrykerOptions("api", {
			MUTATION_TEST_FILES:
				"apps/api/src/services/elpx-safe-extract.unit.test.ts, apps/api/src/services/elpx-safe-extract.*.unit.test.ts",
		});
		expect(options.testFiles).toEqual([
			"apps/api/src/services/elpx-safe-extract.unit.test.ts",
			"apps/api/src/services/elpx-safe-extract.*.unit.test.ts",
		]);
		expect(buildStrykerOptions("api", {}).testFiles).toEqual(
			COMPONENTS.api.testFiles,
		);
	});

	test("MUTATION_MUTATE acota los ficheros mutados sin tocar los tests", () => {
		const options = buildStrykerOptions("db", {
			MUTATION_MUTATE:
				" packages/db/src/validation-seal.ts ,,packages/db/src/elpx-metadata.ts",
		});
		expect(options.mutate).toEqual([
			"packages/db/src/validation-seal.ts",
			"packages/db/src/elpx-metadata.ts",
			"!**/*.test.ts",
			"!**/*.test.tsx",
			"!**/test-fixtures/**",
			"!**/*.d.ts",
		]);
		expect(options.testFiles).toEqual(COMPONENTS.db.testFiles);
	});

	test("los tests de la API cuentan para db, con el preload de workspaces (#678)", async () => {
		expect(COMPONENTS.db.testFiles).toContain("apps/api/src/**/*.unit.test.ts");
		const { bunArgs } = buildStrykerOptions("db", {}).bun;
		const preload = bunArgs[bunArgs.indexOf("--preload") + 1] ?? "";
		expect(preload).toEndWith("/scripts/mutation-workspace-preload.ts");
		expect(await Bun.file(preload).exists()).toBe(true);
	});

	test("puntúa con el runner de Bun, cobertura por test y sin incremental", () => {
		const options = buildStrykerOptions("api", {});
		expect(options.testRunner).toBe("bun");
		expect(options.coverageAnalysis).toBe("perTest");
		expect(options.incremental).toBe(false);
		expect(options.ignoreStatic).toBe(true);
		expect(options.timeoutMS).toBe(10_000);
		const withStatic = buildStrykerOptions("api", {
			MUTATION_IGNORE_STATIC: "false",
		});
		expect(withStatic.ignoreStatic).toBe(false);
		// Un estático superviviente repite toda la suite: con 10 s salía como
		// Timeout y contaba como detectado.
		expect(withStatic.timeoutMS).toBe(120_000);
		expect(options.thresholds.break).toBeNull();
		expect(options.jsonReporter.fileName).toBe(
			".mutation/reports/api/mutation.json",
		);
	});

	// Stryker corta la prueba en seco a los 5 min por defecto. La de db, con
	// los tests de la API, tarda unos 4,5 min y fallaba en cuanto la máquina
	// iba cargada: el límite que vale es el del runner (bun.timeout).
	test("Stryker no corta la prueba en seco antes que el runner", () => {
		for (const name of names) {
			const options = buildStrykerOptions(name, {});
			expect(options.dryRunTimeoutMinutes * 60_000).toBeGreaterThanOrEqual(
				options.bun.timeout,
			);
		}
	});

	test("concurrencia y memoria ajustables por entorno, con valores por defecto", () => {
		const defaults = buildStrykerOptions("cli", {});
		expect(defaults.concurrency).toBe(2);
		expect(defaults.bun.maxChildRss).toBe(4_000_000_000);
		const tuned = buildStrykerOptions("cli", {
			MUTATION_CONCURRENCY: "1",
			MUTATION_MAX_CHILD_RSS: "1000000000",
		});
		expect(tuned.concurrency).toBe(1);
		expect(tuned.bun.maxChildRss).toBe(1_000_000_000);
		expect(
			buildStrykerOptions("cli", { MUTATION_CONCURRENCY: "x" }).concurrency,
		).toBe(2);
	});

	// El sandbox solo copia apps/, packages/ y unos pocos ficheros de la raíz.
	// Un test que lee otro fichero del repositorio con una ruta relativa falla
	// en la prueba en seco con ENOENT y tumba toda la campaña del componente
	// (#677: docker-entrypoint.sh y reset-on-update.sh, leídos desde la CLI).
	test("el sandbox copia los ficheros de fuera de apps/ y packages/ que leen los tests", () => {
		const { ignorePatterns } = buildStrykerOptions("cli", {});
		const readsOutsideWorkspaces = new Set<string>();
		for (const file of new Bun.Glob(
			"{apps,packages}/**/*.test.{ts,tsx}",
		).scanSync(".")) {
			if (file.includes("node_modules/")) continue;
			const source = readFileSync(file, "utf8");
			for (const [, path = ""] of source.matchAll(/Bun\.file\(\s*"([^"]+)"/g)) {
				if (!/^(apps|packages)\//.test(path) && existsSync(path)) {
					readsOutsideWorkspaces.add(path);
				}
			}
		}
		expect(readsOutsideWorkspaces.size).toBeGreaterThan(0);
		for (const path of readsOutsideWorkspaces) {
			expect(ignorePatterns).toContain(`!/${path}`);
		}
	});

	// Si se renombra un directorio, el componente pasaría a medir cero
	// mutantes o a quedarse sin tests sin que nadie se enterase.
	for (const name of names) {
		test(`${name}: cada patrón encuentra ficheros`, () => {
			const component = COMPONENTS[name as keyof typeof COMPONENTS];
			const positive = (patterns: readonly string[]) =>
				patterns.filter((p) => !p.startsWith("!"));
			for (const pattern of [
				...positive(component.mutate),
				...positive(component.testFiles),
			]) {
				const matches = [...new Bun.Glob(pattern).scanSync(".")];
				expect({ pattern, found: matches.length > 0 }).toEqual({
					pattern,
					found: true,
				});
			}
		});
	}
});
