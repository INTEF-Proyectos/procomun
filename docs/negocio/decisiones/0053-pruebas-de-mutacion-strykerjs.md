# ADR-0053 Pruebas de mutación con StrykerJS y el runner de Bun

* Estado: Aceptado
* Fecha: 2026-12-08
* Agentes Implicados: [@.agents/skills/evaluacion-tecnologica], [@.agents/skills/qa-validacion], [@.agents/skills/devops-sre], [@.agents/skills/documentacion-y-roadmap]
* Issue: #674
* Fuentes: README y código de `@stryker-mutator/core` 10.1.1 y de `@hughescr/stryker-bun-runner` 1.8.3; [opciones de StrykerJS](https://stryker-mutator.io/docs/stryker-js/configuration/); [modo incremental](https://github.com/stryker-mutator/stryker-js/blob/master/docs/incremental.md); issues abiertos del runner (#5 y #9, diciembre de 2026)

## Contexto y Problema

La cobertura de líneas (umbral del 90 %, `scripts/check-coverage.ts`) dice qué código ejecutan los tests, no si sus aserciones detectan un cambio de comportamiento. El issue #674 pide incorporar pruebas de mutación sin cambiar las reglas del proyecto. Los tests deben seguir en `bun test`, sin pasar a Vitest ni a Jest. TypeScript sigue en la 7.0.2. No se puede tocar la arquitectura del monorepo ni meter dependencias de testing en las imágenes Docker.

Hay dos problemas de compatibilidad:

1. **TypeScript 7.** El core de Stryker carga `typescript` en `TSConfigPreprocessor` para reescribir `tsconfig.json` en el sandbox y llama a `ts.parseConfigFileTextToJson`. El paquete de TypeScript 7 ya no tiene esa API, y el runner comunitario declara `typescript <7` como peer. Upstream lo sigue en [stryker-js#6110](https://github.com/stryker-mutator/stryker-js/issues/6110) y [#6111](https://github.com/stryker-mutator/stryker-js/issues/6111); el arreglo ([PR #6231](https://github.com/stryker-mutator/stryker-js/pull/6231)) seguía sin mezclar el 2026-12-09. Allí se proponen dos salidas: forzar TypeScript 6 para Stryker, que es lo que hace `tools/mutation`, o apuntar `tsconfigFile` a un fichero inexistente para saltarse la reescritura. La segunda no se ha probado: el runner sigue declarando `typescript <7` como peer, así que TypeScript 6 haría falta igualmente.
2. **Bun.** Stryker se ejecuta con Node (la 10 exige Node ≥ 22). No hay runner oficial para Bun.

## Opciones Consideradas

* **A. Command runner oficial** ejecutando `bun test` con `coverageAnalysis: "off"`.
* **B. Runner comunitario `@hughescr/stryker-bun-runner`**, instalado junto al proyecto.
* **C. Runner comunitario en un entorno de herramientas aislado** (`tools/mutation`, con su `package.json`, su `bun.lock` y TypeScript 6 solo ahí).
* Descartadas sin prueba, por las restricciones del issue: migrar los tests a Vitest o Jest, bajar TypeScript o escribir un motor de mutaciones propio.

### Prueba de concepto (2026-12-08, macOS, Bun 1.4.6, Node 26)

Sobre `resource-types.ts`, `validation-seal.ts`, `elpx-metadata.ts` (packages/db) y `apps/cli/src/exit-code.ts`:

| Comprobación | A. command runner | B/C. runner de Bun |
|---|---|---|
| Tests originales en verde (prueba en seco) | sí | sí, 44 tests |
| Mutantes generados | sí (todo el componente contra todos los tests) | 150 |
| Mutación de control detectada (`exit-code.ts`, 6 mutantes) | 6 Killed | 6 Killed, cada uno con el test que lo mata |
| Supervivientes identificados | sí, sin distinguir los no cubiertos | 31 Survived y 5 NoCoverage |
| `bun` matado con `kill -9` en cada mutante (como el OOM killer) | **6 Killed: puntuación del 100 % falsa** | 6 Error, puntuación n/a |
| `bun` que sale con 0 sin ejecutar tests | 6 Survived | 6 Error |
| Prueba en seco sin ningún test | — | Stryker termina con error (`No tests were executed`), exit 1 |
| Dos ejecuciones seguidas | — | 150 de 150 mutantes con el mismo estado |
| Fuentes tras la ejecución | — | sin cambios (sha de todos los `.ts` de `apps/` y `packages/`) |
| Duración y memoria (4 módulos, 2 workers) | 10 s (1 módulo) | 64 s, 1,08 GB de RSS máximo |

El command runner da por matado cualquier código de salida distinto de 0, también el de un proceso caído, así que infla la puntuación. Además no tiene cobertura por test. El runner de Bun clasifica esos casos como `Error`, que no cuentan.

TypeScript 7 no impide ninguna de las tres opciones si el `typescript` que carga Stryker es el 6 del entorno aislado: el `import('typescript')` del core se resuelve desde su propia ubicación en `tools/mutation/node_modules`. El TypeScript 7 del proyecto y `make check-types` no cambian.

## Decisión

Se adopta la **opción C**: StrykerJS 10.1.1 con `@hughescr/stryker-bun-runner` 1.8.3, cobertura `perTest`, ejecutado con Node desde `tools/mutation`. Los tests siguen corriendo en Bun, con el preload de `bunfig.toml`.

* `tools/mutation/` no es un workspace. No entra en el `bun.lock` raíz ni en ninguna etapa del Dockerfile, y `.dockerignore` lo excluye del contexto. Va fuera de `scripts/` porque los recorridos de `run-bun-suite.ts` y `check-test-files.ts` entrarían en su `node_modules`. No es código de producto, así que no contradice la regla 15 de AGENTS.md.
* Configuración única en `tools/mutation/components.mjs`: opciones comunes y, por componente, qué se muta y con qué tests. `scripts/run-mutation.ts` orquesta la ejecución, calcula las métricas con `mutation-testing-metrics` (la librería de los informes oficiales) y separa los fallos de infraestructura.
* Componentes: `api`, `db`, `frontend` (`lib` y `hooks`), `cli` y `thumbnailer` (sin Chromium real). Cada uno se mide solo con los tests de su workspace (ver Consecuencias).
* **Sin modo incremental.** Stryker reutiliza un resultado mientras no cambien el código del mutante ni sus tests, pero no sigue los imports de un test ni su código de nivel superior, la configuración o las dependencias. El runner lo documenta así. No se puede garantizar la invalidación, así que cada campaña mide el componente entero.
* **`ignoreStatic` activado por defecto.** Un mutante estático (código de nivel de módulo) ejecuta toda la suite del componente en un proceso nuevo. En la línea base, `api` tenía 722 (30 % de los mutantes, 93 % del tiempo estimado, unas 3 h en local con 4 workers) y `db` 176, a 3 min 17 s por pasada de su suite. Quedan como `Ignored`, visibles en el informe y fuera de la puntuación. `MUTATION_IGNORE_STATIC=false` los mide.
* **Sin umbral obligatorio** (`thresholds.break: null`). Los valores del issue (60 % inicial, 80 % objetivo, 95 % en módulos críticos) solo colorean el informe. La línea base medida está en `docs/casos/mutation-testing/validation.md`.
* Workflow propio, `mutation-testing.yml`: manual y semanal, nunca en PR ni en la cadena de imágenes.

## Consecuencias

### Positivas
* Una medida de la eficacia de los tests que la cobertura no da, sin tocar los tests, el runtime ni la versión de TypeScript.
* Puntuación honesta: los procesos caídos y las ejecuciones vacías son `Error`, no `Killed`.
* Cobertura por test: cada mutante ejecuta solo los tests que lo alcanzan, y `NoCoverage` se distingue de `Survived`.
* Las imágenes Docker no cambian.

### Negativas / Riesgos
* **Dependencia de un runner comunitario** con un solo mantenedor. Está activo (1.8.3, 1 de diciembre de 2026), pero es un riesgo. Mitigación: la configuración es Stryker estándar y volver al command runner es cambiar `testRunner`, perdiendo la distinción de errores y la cobertura por test.
* **Dos TypeScript en el repositorio**: el 7 del proyecto y el 6 de `tools/mutation`, que solo usa Stryker para leer `tsconfig.json`. Dependabot ignora sus majors de TypeScript en ese directorio. Se retira cuando se mezcle stryker-js#6111 y el runner acepte TypeScript 7.
* **Mutantes entre workspaces.** En el sandbox, `@procomun/db` resuelve al `packages/db` original: el enlace de workspace es relativo dentro de un `node_modules` que Stryker enlaza por ruta absoluta. Un test de la API no veía un mutante de `packages/db` (comprobado: 56 de 56 NoCoverage). Desde #678, un plugin de Bun cargado con `--preload` (`scripts/mutation-workspace-preload.ts`) lleva `@procomun/*` a la copia del sandbox, y `db` se mide también con los tests de la API.
* **Código de nivel de módulo sin medir por defecto** (`ignoreStatic`). Las constantes y la configuración que se evalúan al importar un fichero no entran en la puntuación de las campañas ordinarias.
* **Coste.** Los tests se ejecutan de uno en uno para que la cobertura por test sea exacta. Sin estáticos y con 4 workers en local, la campaña más larga (`db`) tardó 39 min. En el runner propio, con 2, puede rondar las 4 h.
* **Bucles calientes.** El código instrumentado es mucho más lento en bucles que recorren megabytes. El `crc32` propio del generador de `.elpx` de demo (`apps/cli/src/commands/generate-elpx.ts`) hacía que el test de la semilla pasara de su timeout. Desde #679 usa `zlib.crc32` y vuelve a medirse.
* **Cobertura por test que se pierde** (#681): un `beforeAll` de otro fichero que ejecuta el código mutado hace que el runner deje de atribuir esos mutantes a los tests posteriores, y salen como estáticos. Se esquiva midiendo el fichero con sus tests (`MUTATION_TEST_FILES`).
* Issues abiertos del runner: #10 (el de la cobertura por test perdida, arriba: sale como `Ignored`, nunca como una muerte falsa), #5 (prueba en seco incompleta si bun sale antes de enviar su última salida del inspector) y #9 (crédito de muerte por fallo de carga en mutantes estáticos). Los dos últimos afectan a casos concretos; si aparecen, lo hacen como un fallo de la prueba en seco o un `Error`, no como una muerte falsa.

## Notas de Implementación

* Ejecución, interpretación de informes, gestión de supervivientes y cómo añadir un componente: `docs/operaciones/mutation-testing.md`.
* Pendiente para iteraciones futuras: umbral de no regresión por componente, islas del frontend y evaluación del modo incremental cuando Stryker o el runner invaliden por imports.
