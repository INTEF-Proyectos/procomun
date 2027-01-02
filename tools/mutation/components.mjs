/**
 * Configuración común de StrykerJS para las pruebas de mutación (ADR-0053):
 * componentes y opciones. La leen stryker.config.mjs (Stryker, con Node) y
 * scripts/run-mutation.ts (el orquestador, con Bun).
 *
 * En el sandbox de Stryker, `@procomun/db` resolvería al packages/db original y
 * no a la copia mutada; scripts/mutation-workspace-preload.ts lo corrige (#678),
 * así que los tests de otro workspace también cuentan.
 */

import { fileURLToPath } from "node:url";

export const TEST_FILE_EXCLUSIONS = [
	"!**/*.test.ts",
	"!**/*.test.tsx",
	"!**/test-fixtures/**",
	"!**/*.d.ts",
];

/**
 * Componentes habilitados. `mutate` es el código mutado; `testFiles`, los tests
 * que pueden matar sus mutantes; `minScore`, la puntuación mínima de una
 * campaña completa (#677): la peor de las dos últimas menos unos 2 puntos, para
 * absorber los timeouts. Se sube cuando mejoran los tests; bajarlo pide un ADR.
 * Para añadir un componente, ver docs/operaciones/mutation-testing.md
 * («Incorporar un componente»).
 */
export const COMPONENTS = {
	api: {
		minScore: 74,
		description:
			"Autenticación, ELPX, subidas, recursos, servicios, búsqueda y recomendaciones",
		mutate: [
			"apps/api/src/auth/**/*.ts",
			"apps/api/src/elpx/**/*.ts",
			"apps/api/src/uploads/**/*.ts",
			"apps/api/src/resources/**/*.ts",
			"apps/api/src/services/**/*.ts",
			"apps/api/src/fts/**/*.ts",
			"apps/api/src/recommendations/**/*.ts",
		],
		testFiles: [
			"apps/api/src/**/*.unit.test.ts",
			"apps/api/src/**/*.integration.test.ts",
		],
	},
	db: {
		minScore: 72,
		description: "Validaciones, metadatos, sello validado y repositorios",
		mutate: [
			"packages/db/src/validation.ts",
			"packages/db/src/validation-seal.ts",
			"packages/db/src/elpx-metadata.ts",
			"packages/db/src/resource-types.ts",
			"packages/db/src/repository/**/*.ts",
		],
		testFiles: [
			"packages/db/src/**/*.unit.test.ts",
			"packages/db/src/**/*.integration.test.ts",
			// La API usa packages/db (validation.ts sobre todo): sus tests también
			// matan mutantes de db gracias a scripts/mutation-workspace-preload.ts.
			"apps/api/src/**/*.unit.test.ts",
			"apps/api/src/**/*.integration.test.ts",
			// Los metadatos que importa legacy-collections.ts se prueban desde la CLI.
			"apps/cli/src/commands/import-legacy-itineraries.integration.test.ts",
		],
	},
	frontend: {
		minScore: 50,
		description: "Lógica de interfaz: apps/frontend/src/lib y visor ELPX",
		mutate: [
			"apps/frontend/src/lib/**/*.{ts,tsx}",
			"apps/frontend/src/ui/ElpxViewer.tsx",
			// Datos de demostración, tipos y el puente generado por Paraglide.
			"!apps/frontend/src/lib/mock/**",
			"!apps/frontend/src/lib/types/**",
			"!apps/frontend/src/lib/paraglide-client.ts",
		],
		testFiles: [
			"apps/frontend/src/lib/**/*.unit.test.{ts,tsx}",
			"apps/frontend/src/ui/ElpxViewer.unit.test.tsx",
		],
	},
	cli: {
		minScore: 58,
		description: "Comandos de la CLI e importadores",
		mutate: ["apps/cli/src/**/*.ts"],
		testFiles: [
			"apps/cli/src/**/*.unit.test.ts",
			"apps/cli/src/**/*.integration.test.ts",
		],
	},
	thumbnailer: {
		minScore: 79,
		description: "Servicio de miniaturas, sin el navegador real",
		// index.ts solo arranca el servidor; capture.integration.test.ts necesita
		// Chromium y queda fuera hasta tener una estrategia para navegadores.
		mutate: ["apps/thumbnailer/src/**/*.ts", "!apps/thumbnailer/src/index.ts"],
		testFiles: ["apps/thumbnailer/src/**/*.unit.test.ts"],
	},
};

/** Directorio de trabajo de las mutaciones: informes, sandbox y temporales. */
export const MUTATION_DIR = ".mutation";

const WORKSPACE_PRELOAD = fileURLToPath(
	new URL("../../scripts/mutation-workspace-preload.ts", import.meta.url),
);

/**
 * Límite blando de memoria por proceso `bun test`. Sin mutantes, la suite de
 * packages/db llega a 1,74 GB y la de la CLI a 1,81 GB (PGlite en memoria).
 * La prueba en seco de db, que pasa toda la suite en un proceso, llegó a
 * 3,19 GB: con 3 GB fallaba unas veces sí y otras no. Pasarse del límite con
 * un mutante cuenta como Timeout (detectado), así que mejor que sobre.
 */
const DEFAULT_MAX_CHILD_RSS = 4_000_000_000;

/** Patrones separados por comas; las de un `{ts,tsx}` no cuentan. @param {string} value */
function splitPatterns(value) {
	return value
		.split(/,(?![^{]*\})/)
		.map((pattern) => pattern.trim())
		.filter(Boolean);
}

/** @param {string | undefined} value @param {number} fallback */
function positiveInt(value, fallback) {
	const parsed = Number.parseInt(value ?? "", 10);
	return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * Opciones de Stryker para un componente.
 * @param {string} name
 * @param {Record<string, string | undefined>} env
 */
export function buildStrykerOptions(name, env = process.env) {
	const measureStatic = env.MUTATION_IGNORE_STATIC === "false";
	const component = COMPONENTS[/** @type {keyof typeof COMPONENTS} */ (name)];
	if (!component) {
		throw new Error(
			`Componente de mutación desconocido: «${name}». Válidos: ${Object.keys(COMPONENTS).join(", ")}`,
		);
	}
	const reportDir = `${MUTATION_DIR}/reports/${name}`;

	return {
		appendPlugins: ["@hughescr/stryker-bun-runner"],
		testRunner: "bun",
		// Cobertura por test: cada mutante ejecuta solo los tests que lo alcanzan.
		coverageAnalysis: "perTest",
		// MUTATION_MUTATE acota la campaña a unos ficheros (separados por comas;
		// las de un `{ts,tsx}` no cuentan), p. ej. para comprobar un módulo tras
		// reforzar sus tests. Las exclusiones del componente se mantienen.
		mutate: [
			...(env.MUTATION_MUTATE
				? [
						...splitPatterns(env.MUTATION_MUTATE),
						...component.mutate.filter((pattern) => pattern.startsWith("!")),
					]
				: component.mutate),
			...TEST_FILE_EXCLUSIONS,
		],
		// MUTATION_TEST_FILES sustituye los tests del componente (mismo formato).
		// Sirve para medir un fichero solo con sus tests cuando el runner pierde
		// la cobertura por test (#681, ver docs/operaciones/mutation-testing.md).
		testFiles: env.MUTATION_TEST_FILES
			? splitPatterns(env.MUTATION_TEST_FILES)
			: component.testFiles,
		// El sandbox es una copia del repositorio. Solo hace falta lo que los
		// tests cargan: fuera local-data (miles de ficheros sin versionar), el
		// editor de eXeLearning, docs y los artefactos generados. Los ficheros de
		// fuera de apps/ y packages/ que lee algún test van con su `!/ruta`: sin
		// ellos la prueba en seco falla con ENOENT (#677). La negación de un
		// fichero reincluye sus directorios, de ahí el `/docs/**` previo.
		ignorePatterns: [
			"/*",
			"!/apps",
			"!/packages",
			"!/package.json",
			"!/bunfig.toml",
			"!/tsconfig.json",
			"!/docker-entrypoint.sh",
			"/docs/**",
			"!/docs/operaciones/despliegue/reset-on-update.sh",
			"/apps/api/static/exelearning-editor",
			"/apps/frontend/public/api",
			"/apps/frontend/public/exelearning-editor",
			"/apps/frontend/dist",
			"/apps/api/src/test-fixtures/elpx/demo",
		],
		// Bun no comprueba tipos al ejecutar: insertar @ts-nocheck no aporta nada.
		disableTypeChecks: false,
		// Sin modo incremental: ni Stryker ni el runner invalidan un resultado
		// cuando cambian los imports de un test, la configuración o las
		// dependencias (ADR-0053). Cada ejecución mide el componente entero.
		incremental: false,
		// Stryker corta la prueba en seco a los 5 min por defecto. La de db, con
		// los tests de la API (#678), tarda unos 4,5 min y fallaba con la
		// máquina cargada. Manda el límite del runner (bun.timeout, 30 min).
		dryRunTimeoutMinutes: 30,
		// Un mutante estático (código de nivel de módulo) ejecuta toda la suite
		// del componente en un proceso nuevo. En api son el 30 % de los mutantes
		// y el 93 % del tiempo; en db, 3 min 17 s por mutante. Quedan como
		// Ignored (visibles, fuera de la puntuación). MUTATION_IGNORE_STATIC=false
		// los mide, a cambio de horas de ejecución.
		ignoreStatic: !measureStatic,
		concurrency: positiveInt(env.MUTATION_CONCURRENCY, 2),
		// 10 s: margen para el runner propio, unas 3 veces más lento que GitHub.
		// Un estático que sobrevive vuelve a pasar toda la suite, y con 10 s
		// salía como Timeout, que cuenta como detectado: en auth/permissions.ts,
		// 17 de 19 timeouts eran supervivientes (100 % falso frente al 67,92 %
		// real, #674). Con 120 s no queda ninguno.
		timeoutMS: measureStatic ? 120_000 : 10_000,
		// Referencias orientativas del issue #674; `break: null` no bloquea nada.
		thresholds: { high: 80, low: 60, break: null },
		reporters: [
			"clear-text",
			env.CI ? "progress-append-only" : "progress",
			"html",
			"json",
		],
		clearTextReporter: {
			allowEmojis: false,
			logTests: false,
			maxTestsToLog: 0,
		},
		htmlReporter: { fileName: `${reportDir}/mutation.html` },
		jsonReporter: { fileName: `${reportDir}/mutation.json` },
		tempDirName: `${MUTATION_DIR}/tmp/${name}`,
		cleanTempDir: true,
		bun: {
			// Mismo límite por test que scripts/run-bun-suite.ts. El preload hace que
			// `@procomun/*` resuelva a la copia mutada del sandbox, no al original
			// (#678).
			bunArgs: ["--timeout", "30000", "--preload", WORKSPACE_PRELOAD],
			// La prueba en seco ejecuta los tests de uno en uno.
			timeout: 30 * 60_000,
			maxChildRss: positiveInt(
				env.MUTATION_MAX_CHILD_RSS,
				DEFAULT_MAX_CHILD_RSS,
			),
		},
	};
}
