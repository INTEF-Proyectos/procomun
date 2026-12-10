# ADR-0055 Pruebas de mutación en el sandbox de Stryker, sin `inPlace`

* Estado: Aceptado
* Fecha: 2026-12-09
* Agentes Implicados: [@.agents/skills/qa-validacion, @.agents/skills/devops-sre]

## Contexto y Problema

Stryker copia el proyecto a un sandbox (`.stryker-tmp/`) y muta la copia. En un monorepo con workspaces de Bun, los imports `@procomun/*` de la copia resolvían al `packages/` original. Un test de la API no veía los mutantes de `packages/db`: 56 de 56 salían `NoCoverage` (#678).

Desde #678 lo resuelve un plugin de Bun cargado con `--preload`, `scripts/mutation-workspace-preload.ts`. Son 35 líneas más un test de 31, y lleva `@procomun/*` a la copia del sandbox.

Se buscó cómo simplificarlo sin dejar Stryker (#695). En el GitHub de Stryker no hay runner oficial para Bun (stryker-js#4439 y #5424, abiertos). La única opción de Stryker que lo evita es `inPlace: true`, que muta los ficheros reales del repositorio en vez de una copia.

## Opciones Consideradas

Medido el 2026-12-09 en un worktree desechable, sobre el commit `41590fb6`. Se mutó `packages/db/src/validation.ts` con un test de la API (`apps/api/src/resources/validation.unit.test.ts`), con 4 workers y `CI=1`. Hubo una ejecución de cada opción y la carga de la máquina no estaba controlada.

| Opción | Resultado | Tiempo |
|---|---|---|
| **Sandbox con el preload** (lo actual) | 63,56 %, 525 `Killed`, 171 `NoCoverage` | 1 min 57 s |
| Sandbox sin el preload | 0 %, los 867 mutantes `NoCoverage` | 2 s |
| `inPlace: true` sin el preload | 63,56 %, 525 `Killed`, 171 `NoCoverage` | 2 min 31 s |

* `inPlace` da exactamente el mismo resultado que el preload, sin él.
* Al terminar, Stryker restauró los ficheros: `git status` solo mostraba la configuración cambiada a mano.

Otras opciones:

* **Fallow**, que resuelve los workspaces solo: 657 de los 668 mutantes muertos de `validation.ts` los mataron tests de la API. Se descartó por tiempo y estabilidad (ADR-0053, revisión 2026-12-09).
* **Un runner de Bun oficial o integrado en Stryker:** no existe. El PR para ejecutar Stryker sobre Bun (stryker-js#5931) se cerró sin mezclar.

## Decisión

Se mantiene el **sandbox con el preload** y no se usa `inPlace`.

Con `inPlace`, Stryker escribe los mutantes en los ficheros reales del repositorio durante toda la campaña, que en local dura de minutos a horas:

* Si alguien edita el código durante la ejecución, Stryker puede pisar los cambios al restaurar, o dejar el fichero mezclado.
* Si el proceso muere sin limpiar (`kill -9`, un cierre de la máquina, falta de memoria), el código mutado se queda en el repositorio. Puede acabar en un commit sin que nadie lo note.
* Un editor o un `bun --watch` abiertos verían los mutantes.

El preload cuesta 66 líneas con su test y no pone en riesgo el código de nadie.

## Consecuencias

### Positivas
* Una campaña nunca toca el repositorio de trabajo: se puede seguir programando mientras corre.
* Los mutantes entre workspaces se siguen midiendo: 525 muertes frente a 0 sin el preload.

### Negativas / Riesgos
* Se mantiene el preload, con su test, y la lista `ignorePatterns` de `tools/mutation/components.mjs`, que reduce la copia al sandbox.
* El preload depende de cómo resuelve Bun los workspaces. Si eso cambia, su test lo detecta: comprueba que `@procomun/*` apunta a la copia.

## Notas de Implementación

* Cuándo reconsiderarlo:
  * si las campañas se ejecutan solo en CI, en un checkout desechable, donde el riesgo de `inPlace` desaparece;
  * o si Bun o Stryker resuelven los workspaces dentro del sandbox sin ayuda.
* Para repetir la medida en un worktree desechable:
  * `MUTATION_TEST_FILES=apps/api/src/resources/validation.unit.test.ts MUTATION_MUTATE=packages/db/src/validation.ts MUTATION_CONCURRENCY=4 CI=1 bun run scripts/run-mutation.ts db`;
  * primero tal cual, luego quitando `--preload` de `bunArgs`, y luego añadiendo `inPlace: true` en `components.mjs`.
