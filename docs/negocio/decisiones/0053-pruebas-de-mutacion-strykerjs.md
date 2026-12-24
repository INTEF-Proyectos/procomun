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

## Revisión 2026-12-09: Fallow y mutator evaluados y descartados (#695)

Se propuso cambiar de motor para que las campañas fueran más rápidas y simples. Se probaron dos alternativas que admiten `bun test`:

* [Fallow](https://fallow.tools/docs/cli/mutation/) 3.55.0, con su runner propio `bun-test`.
* [mizchi/mutator](https://github.com/mizchi/mutator) 0.5.7, con su adaptador experimental para Bun.

**Decisión: se sigue con StrykerJS.** Fue más rápido en todos los módulos medidos y sus resultados fueron estables. El cuello de botella era el arranque de PGlite en cada proceso de test, no el motor: se resolvió aparte con una instantánea del esquema (#694, ADR-0054), que acelera Stryker y Fallow por igual.

### Cómo se midió

* **Entorno:**
  * Commit `eca34732` en un worktree aislado.
  * Apple Silicon con 10 núcleos, Bun 1.4.6 y Node 26.14.
  * 4 procesos en los tres motores, uno detrás de otro.
* **Carga y tiempos:** la máquina tenía otros contenedores Docker, con una carga de 4 a 88. Los tiempos de reloj están inflados, así que también se anota el tiempo de CPU (usuario + sistema, de `/usr/bin/time -l`).
* **Fallow**, en frío y con su caché:
  * `fallow mutation --allow-side-effects --concurrency 4 --setup-timeout 20m --format json <fichero>`.
  * `--allow-side-effects` hace que genere los mismos mutantes que Stryker en las funciones que escriben en disco o en la base de datos.
* **Stryker:** `MUTATION_MUTATE=<fichero> MUTATION_CONCURRENCY=4 CI=1 bun run scripts/run-mutation.ts <componente>`.
* **Puntuación de Fallow:** no cuenta los `no_coverage`. Para compararla con la de Stryker, aquí se cuentan.

### Resultados sin instantánea de PGlite

| Módulo (mutantes Stryker / Fallow) | Stryker | Fallow en frío | Fallow con caché |
|---|---|---|---|
| `frontend/src/lib/password-strength.ts` (44 / 47) | 37 s · 168 s CPU · 100 % | 52 s · 250 s CPU · 91,49 % | 1 s |
| `api/src/auth/permissions.ts` (53 / 52, todos estáticos) | con `ignoreStatic`: 37 s, todos `Ignored`; sin él: **1 min 33 s · 221 s CPU · 100 %** | 30 min 40 s · 7470 s CPU · 77,08 % (4 `flaky`) | 10 min 17 s · 71,15 % |
| `api/src/services/elpx-safe-extract.ts` (341 / 311) | suite entera: 1 min 54 s, 281 `Ignored` (runner#10); solo sus tests: **4 min 18 s · 1170 s CPU · 92,31 %** | 27 min 4 s · 4797 s CPU · 99,04 % | 17 min 15 s (1 `timeout` repetido) |
| `db/src/validation.ts` (867 / 807) | **10 min 30 s · 2847 s CPU · 82,45 %** (sin `dryRunTimeoutMinutes` fallaba: la prueba en seco pasaba de los 5 min por defecto de Stryker; corregido en #683) | 53 min 40 s · 15 786 s CPU · 83,92 %, 10 `pending` | 55 min 57 s, 6 `pending`, 4 `flaky` |
| `cli/src/commands/import-legacy-procomun.ts` (1017 / 818) | 12 min 12 s · 4339 s CPU · 74,63 % | 19 min 50 s · 5066 s CPU · 74,94 % | 17 s |

### Con la instantánea de PGlite (#694)

| Módulo | Stryker | Fallow en frío |
|---|---|---|
| `elpx-safe-extract.ts` | **55 s** · 315 s CPU · 92,31 % | 48 min 44 s · 9071 s CPU · 92,08 %, 8 `flaky` |
| `import-legacy-procomun.ts` | **6 min 16 s** · 1988 s CPU · 74,53 % | 9 min 29 s · 2825 s CPU · 74,94 % |
| `permissions.ts` | (1 min 33 s sin instantánea) | 7 min 11 s · 2139 s CPU · 71,15 %, sin `flaky` |

### Por qué se descarta Fallow

* **Más lento en los módulos con base de datos.**
  * Lanza un proceso de Bun por fichero de test y mutante.
  * Un mutante de `permissions.ts` alcanza 37 ficheros de test y uno de `validation.ts`, 118. Cada proceso arrancaba PGlite.
  * Stryker ejecuta los tests de un mutante en un solo proceso.
* **La caché no sirve donde más falta.**
  * Solo guarda `killed` y `survived` confirmados. Nunca guarda `timeout`, `flaky` ni `pending`, que son justo los mutantes más lentos.
  * En `validation.ts` la segunda ejecución, con 773 aciertos de caché, tardó más que la primera.
  * Solo ayuda cuando todos los mutantes acaban limpios: 1 s en `password-strength.ts` y 17 s en `import-legacy-procomun.ts`.
* **Resultados inestables bajo carga.**
  * `permissions.ts` dio 77,08 % y luego 71,15 %.
  * `elpx-safe-extract.ts` dio 99,04 % sin instantánea y 92,08 % con ella, con 22 supervivientes como Stryker. El 99 % venía probablemente de tests que fallaban por la carga y Fallow contaba como muertes.
  * Varias ejecuciones acabaron con mutantes `flaky`.
* **Ajustes que no son los de por defecto:**
  * `validation.ts` no termina sin `--setup-timeout` mayor de 2 min.
  * El límite de 3 min por mutante deja mutantes `pending` (resultado `partial`).
  * Por defecto omite los mutantes de funciones con efectos (24 en `elpx-safe-extract.ts`, 51 en `import-legacy-procomun.ts`, 4181 en todo el repositorio). Para medirlos hay que pasar `--allow-side-effects`.
* **Otros mutantes.**
  * Muta las cadenas de `statement` en `permissions.ts`. Solo declaran nombres de acciones, así que sus 15 supervivientes son casi seguro equivalentes. Stryker no muta esas líneas.
  * `--all` planifica 28 948 mutantes, frente a los 13 524 de la campaña de Stryker: incluye `scripts/` y todo el frontend. No tiene claves de configuración para incluir o excluir ficheros; se limita pasando rutas.
* **Madurez:** 3.55, de 2026, con versiones casi diarias.

**Lo que Fallow hace mejor, por si se reevalúa:**

* Sin TypeScript 6 ni runner comunitario.
* Resuelve los imports entre workspaces sin preload: 657 de los 668 mutantes muertos de `validation.ts` los mataron tests de la API.
* No le afecta runner#10.
* Mide los mutantes estáticos.
* Trae modo por diff (`--changed-since`), presupuesto de tiempo y un plan sin ejecutar nada (`--plan`, menos de 1 s para todo el repositorio).

### Por qué se descarta mutator

* **Prueba en seco de todo el repositorio.** Para mutar un fichero ejecutó los 270 ficheros de test (651 s) y salió con código 4. Fuerza `--timeout=5000`, `--isolate` y ficheros en paralelo, y con eso fallan 37 tests de PGlite sin mutantes.
* **Limitado a `apps/frontend/src/lib`** (con `--bun-config` y `root`), `password-strength.ts` tardó 116 s, frente a los 23–52 s de Fallow y los 37 s de Stryker.
* **No genera los `>=`→`==`** que Fallow sí genera.
* **Otros inconvenientes:**
  * Necesita Node 24 o posterior.
  * Deja una carpeta `.mutator/` sin ignorar.

### Cuándo reevaluar

* **Fallow:**
  * cuando reutilice un proceso de Bun para varios ficheros o mutantes;
  * o cuando guarde en caché los `timeout`.
* **Cualquier alternativa, si Stryker o el runner se bloquean:**
  * stryker-js#6111 sin mezclar, que obliga a mantener TypeScript 6 (#676);
  * el runner sin mantenimiento.
* **Cómo repetir la medida:**
  * con los mismos cinco módulos y los comandos de arriba;
  * comparando el tiempo de CPU, no solo el de reloj;
  * repitiendo cada ejecución en frío y con caché.

## Revisión 2026-12-09: sin workflow de CI, a mano y por diff (#699)

Se quita `.github/workflows/mutation-testing.yml`. Las campañas se lanzan a mano con `make test-mutation-*`, siguiendo el skill `.agents/skills/mutation-testing/`. Esto sustituye el punto «Workflow propio» de la Decisión.

**Por qué:**

* **Nadie actúa sobre el informe periódico.** No bloquea nada ni tiene umbral, y no lo tendrá hasta que las métricas sean fiables. Lo que aportó este trabajo fue revisar los supervivientes de un módulo y escribir los tests que faltaban, y eso se hace en una sesión, no en un cron.
* **Una campaña completa apenas cabe.** Con 2 procesos, `db` ronda las 4 h, y el límite de un job es de 6 h. En el runner propio, además, ocupa durante horas la máquina del CI ordinario.
* **Nunca se ejecutó:** el workflow no llegó a `main`.

**Lo que lo sustituye:**

* **Modo por diff** (`MUTATION_CHANGED=<rama>`, `make test-mutation-changed`). Muta solo los ficheros productivos cambiados respecto a la rama, cada uno con los tests de su componente.
  * No reutiliza resultados, así que no tiene los problemas de invalidación del modo incremental.
  * No detecta que alguien debilite los tests de código que no ha cambiado: para eso sigue haciendo falta una campaña completa de vez en cuando.
  * Comprobado con `password-strength.ts`: muta solo ese fichero, 44 mutantes en 24 s. Sin cambios productivos, sale sin lanzar Stryker.
* **Puntuación más fiable en el resumen:**
  * una columna «Solo Killed», que no cuenta los `Timeout`;
  * un aviso «Resultados poco fiables» cuando más del 10 % de los mutantes acaba en `Timeout` o en error de ejecución.

**Cuándo volver a poner un workflow:** cuando haya un umbral obligatorio (#677) o un runner dedicado que no compita con el CI ordinario.

### 2026-12-11 · Revisión de #677 y #680

Se mantiene la ejecución manual sin bloqueo. Los pilotos verifican la viabilidad del renderizado estático y de Chromium real en módulos concretos. No hay dos campañas completas comparables que justifiquen fijar mínimos por componente. Antes de activar un umbral se revisarán las ejecuciones sin cobertura y los timeouts, separando las campañas con y sin estáticos.

### 2026-12-19 · Mínimos por componente (#677)

Con dos campañas completas comparables (4e5d2f6e y 1c892d7d) se fija una puntuación mínima por componente, la peor de las dos menos unos 2 puntos: api 74, db 72, frontend 50, cli 58 y thumbnailer 79. Una campaña completa por debajo sale con código 2, distinto del fallo de infraestructura. Sigue sin haber workflow: las ejecuciones son manuales. Los mínimos se suben cuando mejoran las pruebas; bajarlos requiere una revisión de este ADR.

### 2026-12-22 · Sin TypeScript 6 en `tools/mutation` (#676)

Se retira el riesgo «Dos TypeScript en el repositorio». El core 10.2.0 (#804) ya no carga `typescript` para leer `tsconfig.json`, y el runner 1.9.0 lo declara opcional y admite la 7.1. Se quitan `typescript` 6.0.3 y la excepción de Dependabot. El runner sigue siendo el comunitario.

Se midió un fichero de cada componente antes y después, con los mismos tests y concurrencia 2. Las puntuaciones son idénticas:

| Componente | Fichero | Antes | Después |
| --- | --- | --- | --- |
| db | `editorial.ts` | 72,15 % | 72,15 % |
| api | `http/csv.ts` | 94,29 % | 94,29 % |
| frontend | `lib/announcement.ts` | 77,27 % | 77,27 % |
| cli | `import-errors.ts` | 100 % | 100 % |
| thumbnailer | `config.ts` | 92,11 % | 92,11 % |

En tres pasadas alternas de `http/csv.ts`, el tiempo es parecido. No se ha repetido ninguna campaña completa (la de `db` tarda unas dos horas), así que los mínimos por componente no se tocan.

### 2026-12-24 · Campaña completa de `db` sin TypeScript 6 (#676)

La campaña que faltaba da un 75,01 %, y un 74,51 % al repetir sus timeouts con menos carga, frente al 74,73 % del 19 de diciembre. En el código que no ha cambiado desde el día 12, los 834 mutantes comparables tienen el mismo resultado. Los mínimos no cambian. Detalle en `docs/casos/mutation-testing/validation.md`.
