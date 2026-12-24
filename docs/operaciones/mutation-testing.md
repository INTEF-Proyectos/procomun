# Pruebas de mutación

Decisión: [ADR-0053](../negocio/decisiones/0053-pruebas-de-mutacion-strykerjs.md). Línea base y validación: [`docs/casos/mutation-testing/validation.md`](../casos/mutation-testing/validation.md). Issue #674.

## Qué son y en qué se diferencian de la cobertura

Una herramienta de mutación cambia el código productivo de forma automática y vuelve a pasar los tests con cada cambio: invierte una condición, cambia `>` por `>=`, vacía un bloque, sustituye un valor de retorno. Cada versión cambiada es un **mutante**. Si algún test falla, el mutante muere (`Killed`). Si todos pasan, sobrevive (`Survived`): el comportamiento cambió y ningún test lo notó.

La cobertura de líneas solo dice qué líneas se ejecutaron. Un test que llama a una función y no comprueba nada da un 100 % de cobertura y deja vivos todos los mutantes. Las dos medidas se complementan. El umbral del 90 % de cobertura sigue igual.

## Herramienta

[StrykerJS](https://stryker-mutator.io/docs/stryker-js/introduction/) 10 con el runner comunitario [`@hughescr/stryker-bun-runner`](https://github.com/hughescr/stryker-bun-runner). Stryker se ejecuta con Node y lanza `bun test`. Los tests no cambian, el preload de `bunfig.toml` (PGlite en memoria) se mantiene y el runner registra qué test alcanza cada mutante (cobertura por test). El ADR explica por qué no se usa el command runner oficial: da por muerto un mutante si `bun` se cae.

| Pieza | Dónde | Para qué |
|---|---|---|
| Entorno aislado | `tools/mutation/package.json` y `bun.lock` | Stryker, runner y `mutation-testing-metrics`, con versiones exactas. No es un workspace ni entra en Docker |
| Configuración | `tools/mutation/components.mjs` | Opciones comunes y componentes (qué se muta y con qué tests) |
| Punto de entrada | `tools/mutation/stryker.config.mjs` | Lo que lee Stryker. Elige el componente por `MUTATION_COMPONENT` |
| Preload de workspaces | `scripts/mutation-workspace-preload.ts` | En el sandbox, hace que `@procomun/*` resuelva a la copia mutada y no al original (#678) |
| Instantánea de PGlite | `apps/api/src/test-pglite-snapshot.ts` | El preload de los tests carga el esquema ya creado en vez de arrancar PGlite desde cero: cada mutante lanza un `bun test` y ahorra de 1 a 7 s (#694, ADR-0054) |
| Orquestador | `scripts/run-mutation.ts` | Ejecuta los componentes, calcula las métricas y escribe el resumen |
| Skill | `.agents/skills/mutation-testing/SKILL.md` | Cómo lanzar una campaña a mano e interpretar los supervivientes |

Fallow y mizchi/mutator se evaluaron como alternativas el 2026-12-09 y se descartaron. Los tiempos, los motivos y cuándo conviene reevaluarlos están en el ADR-0053 (#695). Tampoco se usa `inPlace`, que evitaría el preload pero muta los ficheros reales (ADR-0055).

### Compatibilidad con Bun y TypeScript

* Bun 1.4.5 o posterior para los tests y para Stryker, que se lanza con el mismo runtime que `scripts/run-mutation.ts`. Ya no hace falta Node.js. El job de calidad de CI usa canary de 1.5 para `bun lint` hasta que haya release estable (ADR-0057).
* El entorno de mutación no lleva TypeScript (#676). Desde la 10.2.0, el core de Stryker no lo usa, y en el runner 1.9.0 es una dependencia opcional que solo hace falta para el checker de tipos. `make check-types` tampoco necesita TypeScript instalado: lo trae Bun.
* No hay checker de tipos de Stryker (`@stryker-mutator/typescript-checker`): un mutante que no compilaría se ejecuta igual, porque Bun no comprueba tipos, y lo matan los tests. Activarlo requeriría la API de TypeScript 6 o el modo experimental de la 7.

## Ejecución local

Requisitos: `bun install` hecho en la raíz.

```bash
make test-mutation              # todos los componentes habilitados, uno tras otro
make test-mutation-api
make test-mutation-db
make test-mutation-frontend     # compila Paraglide antes
make test-mutation-cli
make test-mutation-thumbnailer
make test-mutation-changed      # solo lo cambiado respecto a main (BASE=<rama> para otra)
```

Cada objetivo instala antes el entorno aislado (`make mutation-deps`, que es `bun install --frozen-lockfile --cwd tools/mutation`). También vale `bun run test:mutation:<componente>` o `bun run scripts/run-mutation.ts db cli`.

Variables opcionales:

| Variable | Por defecto | Efecto |
|---|---|---|
| `MUTATION_CONCURRENCY` | 2 | Procesos `bun test` en paralelo |
| `MUTATION_MUTATE` | (todo el componente) | Ficheros que mutar, separados por comas (los globs con `{ts,tsx}` valen). Se mantienen las exclusiones del componente y solo se admite con un componente. Para comprobar un módulo tras reforzar sus tests: `MUTATION_MUTATE=packages/db/src/validation-seal.ts make test-mutation-db`. Para unas líneas, `fichero:inicio-fin` (`validation.ts:474-474`; `validation.ts:474` no selecciona nada) |
| `MUTATION_TEST_FILES` | (los del componente) | Tests que ejecutar, con el mismo formato. Solo con un componente. Sirve para medir un fichero solo con sus tests cuando otros ficheros le roban la cobertura por test (ver «Limitaciones»): `MUTATION_TEST_FILES='apps/api/src/services/elpx-safe-extract*.unit.test.ts' MUTATION_MUTATE=apps/api/src/services/elpx-safe-extract.ts make test-mutation-api` |
| `MUTATION_CHANGED` | (sin definir) | Rama de referencia. Muta solo los ficheros productivos cambiados respecto a ella (commits, cambios sin commit y ficheros nuevos), cada uno con los tests de su componente. Sin componentes en la orden, mira todos. No reutiliza resultados: no es el modo incremental. No se combina con `MUTATION_MUTATE` (#699) |
| `MUTATION_IGNORE_STATIC` | (activado) | `false` mide también los mutantes estáticos. Cuesta horas en `api` y `db` |
| `MUTATION_MAX_CHILD_RSS` | 4000000000 | Límite blando de memoria por proceso `bun test`, en bytes. Si se supera en la prueba en seco, la campaña falla; con un mutante, cuenta como `Timeout` (detectado), así que no conviene bajarlo |

Todo lo generado queda en `.mutation/`, ignorado por git y por Docker:

```
.mutation/
  reports/<componente>/mutation.html   informe interactivo
  reports/<componente>/mutation.json   informe en el esquema de mutation-testing-elements
  reports/<componente>/summary.md      resumen del componente
  reports/summary.md                   resumen de la última ejecución
  tmp/<componente>/                    sandbox de Stryker (se borra al terminar)
```

Stryker trabaja sobre una copia del repositorio en `.mutation/tmp`. Las fuentes originales no se tocan (verificado en la prueba de concepto). Desde #678, los imports entre workspaces (`@procomun/db`) también resuelven a la copia. Las dependencias de `node_modules` siguen siendo las originales: no instales ni actualices paquetes mientras corre una campaña.

## Cuándo lanzarlas

No hay workflow de CI (#699). Las campañas se lanzan a mano, preferiblemente en un worktree desechable, porque tardan de minutos a horas y lo que aporta es revisar los supervivientes, no la cifra. El skill `.agents/skills/mutation-testing/SKILL.md` recoge el procedimiento.

| Cuándo | Qué |
|---|---|
| Antes de mezclar un cambio en autenticación, permisos, extracción de `.elpx`, validación o importadores | `make test-mutation-changed` |
| Tras reforzar los tests de un módulo | `MUTATION_MUTATE=<fichero> make test-mutation-<componente>` |
| De vez en cuando, o antes de fijar umbrales | Campaña completa de un componente, en una máquina descargada |

El comando sale con código 1 **solo por infraestructura**: Stryker no termina, no genera informe o ningún mutante es válido. Una puntuación baja no lo hace fallar.

Por qué se quitó el workflow: no bloqueaba nada ni tenía umbral, así que su informe semanal no lo leía nadie. Una campaña completa con 2 procesos (`db`, unas 4 h) apenas cabía en el límite de 6 h de un job, y en el runner propio retrasaba el CI ordinario. Se puede volver a poner si llega un umbral obligatorio o un runner dedicado (ADR-0053, revisión 2026-12-09 de #699).

## Interpretar los informes

Estados de un mutante:

| Estado | Significado | ¿Cuenta? |
|---|---|---|
| `Killed` | Algún test falló | Detectado |
| `Timeout` | Se pasó del tiempo o de la memoria | Detectado. **Revísalo** (ver abajo) |
| `Survived` | Lo alcanzó algún test y todos pasaron | No detectado |
| `NoCoverage` | Ningún test lo alcanza | No detectado |
| `RuntimeError` | La ejecución no demostró nada: proceso caído, salida antes de terminar | No cuenta |
| `CompileError` | No compila (no ocurre: no hay checker) | No cuenta |
| `Ignored` | Excluido por configuración: aquí, los mutantes estáticos | No cuenta |

Métricas, con las definiciones de StrykerJS (`mutation-testing-metrics`):

* **Puntuación** = (Killed + Timeout) / (Killed + Timeout + Survived + NoCoverage).
* **Solo Killed** = Killed / (Killed + Timeout + Survived + NoCoverage). No cuenta los `Timeout`, que pueden deberse a la carga de la máquina (#699).
* **Puntuación sobre código cubierto** = (Killed + Timeout) / (Killed + Timeout + Survived). Si es mucho más alta que la anterior, el problema es código que ningún test ejecuta.

Para separar fallos de infraestructura de carencias de los tests:

* Si una ejecución entera falla, o tiene cero mutantes válidos, es infraestructura. Sale en «Fallos de infraestructura» del resumen y el comando sale con código 1.
* Si más del 10 % de los mutantes acaba en `Timeout` o `RuntimeError`, el resumen lo marca en «Resultados poco fiables». Mira «Solo Killed» o repite con menos procesos.
* Un `RuntimeError` suelto suele ser un mutante que tumba el proceso: recursión infinita o un `process.exit`. Muchos en un mismo componente apuntan al entorno: memoria o un preload que falla.
* Un `Timeout` cuenta como detectado aunque ninguna aserción falle. Si aparece en código sin bucles, sospecha del entorno (runner lento, memoria) antes que de un acierto de los tests. Caso real: con `MUTATION_IGNORE_STATIC=false` y 10 s de margen, `auth/permissions.ts` daba un 100 % con 19 timeouts, y 17 eran supervivientes (67,92 % real). Por eso, al medir estáticos, `timeoutMS` sube a 120 s. Para comprobar un timeout sospechoso, aplica el cambio a mano y pasa la suite: si queda en verde, es un superviviente.

Los informes HTML se abren en el navegador: cada fichero muestra el código con sus mutantes, el cambio exacto y, para los muertos, el test que lo mató.

## Gestionar los supervivientes

Para cada superviviente, primero la causa:

| Causa | Qué hacer |
|---|---|
| Ausencia de aserciones | Añadir la aserción sobre el resultado |
| Aserción insuficiente (`toBeTruthy`, solo longitud…) | Comprobar el valor concreto |
| Caso límite no contemplado (`>` / `>=`, vacío, `null`) | Test del límite |
| Cobertura incompleta (`NoCoverage`) | Test del camino que falta |
| Exceso de mocks | Probar con el colaborador real o un doble más fiel |
| Mutante equivalente (mismo comportamiento observable) | Dejarlo y anotarlo; no forzar un test |
| Limitación de la herramienta | Documentarlo aquí |

Reglas:

* Un test nuevo comprueba un comportamiento que importa, no la forma del código. Si la única manera de matar un mutante es mirar un detalle interno, probablemente es equivalente.
* No se excluye código ni se desactivan mutadores para subir la puntuación. Una exclusión necesita un motivo funcional, escrito en `components.mjs` o con un comentario `// Stryker disable next-line <mutador>: <motivo>` junto al código.

## Limitaciones conocidas

* **Mutantes entre workspaces.** En el sandbox, el enlace de `@procomun/db` apunta al `packages/db` original. `scripts/mutation-workspace-preload.ts` (un plugin de Bun que se carga con `--preload`) lo lleva a la copia mutada, y `db` se mide también con los tests de la API (#678) y con el de la CLI que importa itinerarios (#676). Sin él, un test de la API nunca veía un mutante de `packages/db`.
* **Ficheros fuera de `apps/` y `packages/`.** El sandbox solo copia esas dos carpetas y unos pocos ficheros de la raíz. Si un test lee otro fichero del repositorio (p. ej. `docker-entrypoint.sh`), la prueba en seco falla con `ENOENT` y no se mide nada: hay que añadir su `!/ruta` a `ignorePatterns` en `components.mjs` (#677). Un test de `scripts/run-mutation.unit.test.ts` lo avisa para las lecturas con `Bun.file("ruta")`.
* **Expresiones `as const`.** Stryker no muta su contenido (`resource-types.ts` solo tiene un mutante). Son datos declarativos.
* **`mock.module()`.** No tiene efecto en la prueba en seco sobre un fichero mutado. Hoy lo usan tres ficheros de test, ninguno sobre módulos mutados.
* **Mutantes estáticos** (código de nivel de módulo). Cada uno ejecuta toda la suite del componente en un proceso nuevo: en `api` eran el 30 % de los mutantes y el 93 % del tiempo. Por defecto se omiten (`ignoreStatic`) y aparecen como `Ignored`. Para medirlos, `MUTATION_IGNORE_STATIC=false`.
* **Frontend.** Solo `lib` y `hooks`. Las islas (`apps/frontend/src/islands`, unas 17 600 líneas) quedan para otra fase por su coste.
* **Bucles calientes.** Stryker instrumenta cada expresión, y un bucle que recorre megabytes se vuelve muy lento. Pasaba con el `crc32` propio de `apps/cli/src/commands/generate-elpx.ts`, que recorría bit a bit cada byte del ZIP: instrumentado, el test de la semilla pasaba de 60 s y el dry run fallaba. Desde #679 usa `zlib.crc32` y el fichero se mide con `cli`. Si otro fichero tiene el mismo problema, mejor sustituir el bucle por una función nativa que excluirlo.
* **Cobertura por test que se pierde.** Con toda la suite de la API, 278 de los 281 mutantes de `services/elpx-safe-extract.ts` salían como estáticos (`Ignored`), aunque sus tests los ejecutan. Basta con tres ficheros para reproducirlo: el `beforeAll` de `elpx-fixtures.unit.test.ts` llama a `processElpxUpload`, y tras él el runner ya no registra esos mutantes en los tests de `elpx-safe-extract`. Midiendo el fichero solo con sus tests (`MUTATION_TEST_FILES`), los 278 tienen cobertura por test. Es un fallo del runner, reproducido en un proyecto mínimo y abierto como [hughescr/stryker-bun-runner#10](https://github.com/hughescr/stryker-bun-runner/issues/10) (#681). Si un fichero sale con muchos `Ignored` sin tener código de nivel de módulo, mídelo así.
* **Thumbnailer.** Sin el navegador real. `capture.integration.test.ts` necesita Chromium.
* **Issues abiertos del runner**: hughescr/stryker-bun-runner#5, #9 y #10 (ver ADR).

## Estrategia incremental

El modo `incremental` de Stryker queda desactivado. Reutiliza el resultado de un mutante mientras no cambien su código ni los tests que lo cubren, pero no detecta cambios en los imports de un test, en su código de nivel superior, en `components.mjs` ni en las dependencias. Un resultado guardado podría ser falso sin que nada lo indique.

Se podrá activar cuando haya un modo de invalidación fiable. Por ejemplo, guardar el fichero incremental con una clave que incluya el hash de `bun.lock`, `tools/mutation/bun.lock`, `components.mjs` y todos los tests del componente. Hasta entonces, cada campaña mide el componente entero.

## Incorporar un componente

1. Añadir la entrada en `COMPONENTS` de `tools/mutation/components.mjs` con `description`, `mutate` y `testFiles`. Pueden ser de otro workspace (como los de la API en `db`): el preload de workspaces los lleva a la copia mutada. Cada workspace más alarga la prueba en seco: Stryker la corta a los 30 min (`dryRunTimeoutMinutes`, el mismo límite que `bun.timeout`). Su valor por defecto, 5 min, tumbaba la de db con la máquina cargada.
2. Añadirlo a la lista esperada y a la comprobación de patrones de `scripts/run-mutation.unit.test.ts`.
3. Añadir `test:mutation:<nombre>` a `package.json` y `test-mutation-<nombre>` al `Makefile`.
4. Ejecutarlo en local, revisar los `RuntimeError` y `Timeout` y anotar la línea base en `docs/casos/mutation-testing/validation.md`.

## Evolución de los umbrales

Los porcentajes del issue son referencias (60 % inicial, 80 % objetivo, 95 % en módulos críticos), no requisitos. Hoy solo colorean el informe (`thresholds.high = 80`, `low = 60`, `break = null`). La puntuación no se debe confundir con la cobertura ni forzarse con tests vacíos.

Para introducir controles de no regresión por componente:

1. Mantener varias campañas semanales y comprobar que la puntuación de cada componente es estable (variación por timeouts menor de 1 punto).
2. Fijar `break` por componente un poco por debajo de la línea base. Habrá que añadir a `run-mutation.ts` una salida distinta para ese caso, separada del fallo por infraestructura.
3. Subirlo a medida que se refuerzan los tests, nunca bajarlo sin un ADR.
4. Para PR, evaluar una campaña acotada a los ficheros cambiados (`--mutate` con el diff) e informativa al principio.

### 2026-12-11 · Comparar campañas (#677)

Guardar el resumen con SHA, versiones, alcance, concurrencia y tratamiento de estáticos. Para proponer un umbral hacen falta al menos dos campañas completas comparables por componente. Revisar las diferencias entre la puntuación y Solo Killed y repetir los timeouts aislados antes de usar la muestra. Un piloto por fichero o un diff no sirven como línea base. Véanse las órdenes de los pilotos de #680 en [validación](../casos/mutation-testing/validation.md).

### 2026-12-19 · Mínimo por componente (#677)

Cada componente de `tools/mutation/components.mjs` tiene `minScore`: api 74, db 72, frontend 50, cli 58 y thumbnailer 79 (cifras en [validación](../casos/mutation-testing/validation.md)). Si una campaña completa queda por debajo, `run-mutation.ts` lo marca como «BAJO EL MÍNIMO» y sale con código 2; el 1 sigue reservado a los fallos de infraestructura. Las campañas acotadas (`MUTATION_CHANGED`, `MUTATION_MUTATE`, `MUTATION_TEST_FILES`) y las que miden los estáticos no se comparan. El `thresholds.break` de Stryker sigue en `null`, porque su salida no se distingue de un fallo. Las ejecuciones siguen siendo manuales: el mínimo avisa, no bloquea ningún PR.
