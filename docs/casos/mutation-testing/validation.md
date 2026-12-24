# Validación: pruebas de mutación (issue #674)

Fecha: 2026-12-08. Equipo: macOS (Apple Silicon), Node 26.14.0, Bun 1.4.5, StrykerJS 10.1.1, `@hughescr/stryker-bun-runner` 1.8.3. Decisión: [ADR-0053](../../negocio/decisiones/0053-pruebas-de-mutacion-strykerjs.md).

## 1. Prueba de concepto

Módulos: `packages/db/src/{resource-types,validation-seal,elpx-metadata}.ts` y `apps/cli/src/exit-code.ts`.

| Comprobación | Command runner (`bun test`) | Runner de Bun (elegido) |
|---|---|---|
| Tests originales en verde | Sí | Sí |
| Mutantes reales | Sí | Sí, 150 en los 4 módulos |
| Cobertura por test | No (cada mutante ejecuta toda la suite) | Sí (`perTest`) |
| Proceso de tests matado (`kill -9`) | **6 `Killed`: un 100 % falso** | 6 `RuntimeError` |
| Salida silenciosa con código 0 | 6 `Survived` | `RuntimeError` |
| Selección de tests vacía | — | Stryker termina con código 1 («No tests were executed») |

* **Reproducibilidad:** dos ejecuciones dan el mismo estado en los 150 mutantes.
* **Fuentes intactas:** el `sha` de cada fichero es el mismo antes y después.
* **Resultado:** `exit-code.ts` 100 %, `resource-types.ts` un solo mutante (`as const`), `validation-seal.ts` 91,07 %, `elpx-metadata.ts` 64,37 %. 64 s con 2 workers, 1,08 GB de RSS máximo.
* **Workspaces:** un test de la API que importa `@procomun/db` no ve los mutantes de `packages/db`, porque en el sandbox resuelve al original (56 de 56 `NoCoverage`). Por eso cada componente se mide con sus propios tests.
* **Entorno:** el core de Stryker 10 no funciona con TypeScript 7 (`parseConfigFileTextToJson` ya no existe), así que `tools/mutation` lleva TypeScript 6.0.3 aislado.

## 2. Línea base

Comando: `make test-mutation` con `CI=1`, `MUTATION_CONCURRENCY=4` y `ignoreStatic` activado (por defecto). Métricas de `mutation-testing-metrics` (las del informe HTML).

| Componente | Duración | Puntuación | Sobre cubierto | Total | Killed | Survived | NoCoverage | Timeout | Error ejecución | Error compilación | Ignored |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| api | 18 min 5 s | 71,69 % | 78,49 % | 2407 | 1193 | 331 | 146 | 15 | 0 | 0 | 722 |
| db | 39 min 16 s | 50,06 % | 79,87 % | 3782 | 1799 | 455 | 1346 | 6 | 0 | 0 | 176 |
| frontend | 22 min 48 s | 51,42 % | 71,67 % | 4124 | 1999 | 793 | 1102 | 7 | 0 | 0 | 223 |
| cli | 34 min 26 s | 65,61 % | 79,48 % | 2610 | 1574 | 408 | 420 | 6 | 15 | 0 | 187 |
| thumbnailer | 5 min 10 s | 81,47 % | 82,26 % | 601 | 403 | 91 | 5 | 19 | 0 | 0 | 83 |

* **Sin errores de compilación.** Solo hay errores de ejecución en `cli`: los 15 son guardas de opciones de `import-legacy-procomun.ts` (líneas 409-433). Sin ellas, el comando sigue adelante y el proceso `bun test` termina con código 0 antes de imprimir su resumen. El runner no puede decidir si el test falló y lo cuenta como `Error`, fuera de la puntuación. Es el comportamiento conservador que se buscaba.
* **`cli` sin `generate-elpx.ts`.** Ver más abajo. Medido aparte, con `CI=1` y 4 workers y el resto del equipo en reposo. RSS máximo: 2,18 GB.
* **RSS máximo de un proceso:** 2,64 GB (`/usr/bin/time -l` sobre la campaña completa). El de la suite de `db` sola, sin Stryker, es de 1,74 GB, y el de `cli` de 1,81 GB: con Stryker, la prueba en seco de `db` (toda la suite en un proceso) llegó a 3,19 GB. Con un límite de 1,5 GB se cortaban las pruebas en seco de `db` y `cli`. Con 3 GB, la de `db` pasó en la campaña completa y falló en una campaña acotada posterior (3,01 GB). En los dos casos el orquestador lo marcó como fallo de infraestructura (código 1), no como mutantes detectados. El límite por defecto queda en 4 GB.
* **`db`, NoCoverage:** 817 de sus 1346 `NoCoverage` están en `validation.ts`, que sí se prueba, pero desde `apps/api` (otro workspace). Los ficheros a 0 % del frontend (`catalog-controller.ts`, `resource-filters.ts`, `shared-utils.ts`…) son los que `scripts/check-test-files.ts` deja sin test propio.

### Primera medición, con mutantes estáticos

Con la configuración de Stryker por defecto:

* **thumbnailer:** 77,54 %, 601 mutantes, 4 min 59 s y 1,04 GB.
* **frontend:** 50,44 % (68,83 % sobre cubierto), 27 min 50 s y 1,22 GB.
* **api:** se paró en la estimación. Sus 722 mutantes estáticos eran el 30 % del total y el 93 % del tiempo previsto, unas 3 h.

Por eso `ignoreStatic` queda activado por defecto y `MUTATION_IGNORE_STATIC=false` los mide a demanda.

### CLI: generador de `.elpx` de demo

En la primera campaña, la prueba en seco del CLI falló dos veces: `seed.unit.test.ts` («limpia la semilla y vuelve a insertarla…») superó su timeout de 60 s. Stryker no contó ningún mutante como detectado y el orquestador marcó el CLI como fallo de infraestructura.

| Prueba en seco | Duración |
|---|---|
| Sin Stryker (suite de `cli` en un proceso) | 25,8 s |
| Con todo `cli` instrumentado | 117 s; `seed` pasa de 60 s |
| Solo `exit-code.ts` | 25 s |
| Solo `seed.ts` | 26 s |
| Solo `generate-elpx.ts` | 2 min 23 s (126 s de sobrecarga) |
| Todo menos `generate-elpx.ts` | 49 s |

La causa es el `crc32` de `generate-elpx.ts`, que recorre bit a bit cada byte del ZIP generado. Instrumentado, cada expresión de ese bucle pasa por las comprobaciones de Stryker. El fichero solo genera los `.elpx` de demo de la semilla y queda fuera de `cli`. Para volver a medirlo, se puede sustituir ese bucle por `zlib.crc32`, que existe en Node y en Bun.

## 3. Timeouts

Stryker los cuenta como detectados. Revisados en `api`, `db` y `frontend`:

* **Bucles que dejan de terminar (legítimos):**
  * `auth/legacy-password.ts` (`do … while (--count)`);
  * `fts/search.ts` y `services/legacy-preview-image.ts` (`for (;;)` / `while (hasMore)` vaciados);
  * `repository/{knowledge-areas,tags}.ts`: búsqueda del primer sufijo libre;
  * `repository/elpx-thumbnails.ts`: `i += 500` → `i -= 500`;
  * `lib/elpx-browser.ts` y `lib/resource-display.ts`.
* **Promesas que no se resuelven:** en `uploads/config.ts`, con un nombre de evento de stream cambiado, la promesa del hash no se resuelve nunca. Es un fallo real, pero solo lo detecta el timeout.
* **Para revisar:** también en `uploads/config.ts`, las constantes por defecto (`5 * 1024 * 1024`, `24 * 60 * 60 * 1000`) y el `parsed > 0` de la lectura de variables dan timeout en vez de fallar una aserción. Lo más probable es que haya tests que dependan de esos valores sin comprobarlos.
* **cli:** sus 6 timeouts están en `seed.ts`. Tres son bucles invertidos (`i++` → `i--`, `i += batchSize` → `i -= batchSize`), legítimos. Los otros tres cambian la condición `withElpx` de la línea 260: tests que no piden `.elpx` pasan a generarlos y tardan más que el límite. Esos tres no prueban ninguna aserción.
* **thumbnailer:** sus 19 timeouts están en el semáforo del pool de navegadores y en temporizadores. Ya se vieron en la primera medición.

## 4. Supervivientes y tests reforzados

Solo se han cambiado tests. Cada mutante citado se comprobó a mano: se aplicó con `sed` sobre el fuente, se vio el test en rojo y se restauró el fichero (`git diff` vacío en el código productivo).

| Módulo | Causa | Test añadido o reforzado |
|---|---|---|
| `apps/frontend/src/lib/password-strength.ts` | Casos límite sin probar: longitudes 11/12 y 19/20, dos clases, repetición de dos caracteres | Límites exactos de cada regla |
| `apps/frontend/src/lib/elpx-embed-policy.ts` | Aserciones insuficientes: no se probaba un PDF de otro origen ni hosts parecidos a YouTube | Origen ajeno, paquete hermano, `youtube.com.evil.example` y `youtu.be.evil.example` |
| `apps/api/src/auth/token-auth.ts` | Ausencia de aserciones: no se comprobaba quién queda autenticado, las cabeceras de cuota ni el usuario inactivo | Usuario del token, `X-RateLimit-*` exactas, recuperación de cuota al cerrar la ventana, 403 con usuario inactivo |
| `apps/api/src/uploads/config.ts` | Validación de entrada: un solo test para todos los nombres peligrosos, sin límite exacto de tamaño ni permisos de rol | Cada nombre peligroso con su motivo, MIME en blanco o no permitido, tamaño igual al límite y uno más, permisos de curator no asignado y de autor |
| `apps/api/src/elpx/preview-token.ts` | Caso límite de seguridad: el secreto de desarrollo en producción | En producción sin secreto no se emiten enlaces ni se aceptan los firmados con el secreto de desarrollo |
| `apps/api/src/auth/legacy-password.ts` | Límite numérico: contador de iteraciones de Drupal por encima del máximo | Un `$S$` con 2^31 iteraciones se rechaza sin calcularlo |
| `apps/api/src/auth/permissions.ts` | Aserciones insuficientes: solo se probaban algunas combinaciones de rol y acción | Matriz completa de ADR-0008 (ver sección 6) |
| `packages/db/src/validation-seal.ts` | Transiciones de estado y valores vacíos | `published → review` quita el sello; `validatedAt: ""` no es un sello; el autor no se presupone |
| `packages/db/src/elpx-metadata.ts` | Formato real sin probar: `content.xml` indentado, claves desconocidas, espacios | Fichero indentado con todas las claves, recorte de espacios y clave desconocida ignorada |

Antes y después: ver [sección 5](#5-modulos-reforzados-antes-y-despues).

Supervivientes que no se han atacado, por tipo:

* **Equivalentes:**
  * `classes >= 4` frente a `> 3` en `password-strength.ts`;
  * `?.` frente a `.` en `match[1]?.trim()`, porque el grupo siempre existe si hay coincidencia (`elpx-metadata.ts`);
  * `expected.length === received.length &&` → `true` en `preview-token.ts` y `legacy-password.ts`. Con longitudes distintas, `timingSafeEqual` lanza una excepción y la comparación falla igual. La guarda evita la excepción, no cambia el resultado.
* **Limitación de la herramienta:** `drupalBase64Encode` en `legacy-password.ts`. Los vectores reales de Drupal tienen siempre 64 bytes de entrada, y las ramas de 1 o 2 bytes finales no se recorren nunca. Probarlas exigiría exportar una función interna solo para el test.
* **Cobertura entre workspaces:** `packages/db/src/validation.ts` (sección 2).
* **Mutantes estáticos:** `services/elpx-safe-extract.ts` (281 de 341) sigue sin medir. `auth/permissions.ts` se midió aparte (sección 6).

## 5. Módulos reforzados: antes y después

* **Antes:** la línea base. En frontend, la primera medición (con estáticos, que en estos dos módulos no cambian la cuenta).
* **Después:** campañas acotadas con `MUTATION_MUTATE`, con la misma configuración. Sin estáticos.

| Módulo | Antes | Después | Survived (antes → después) |
|---|---:|---:|---:|
| `apps/frontend/src/lib/password-strength.ts` | 77,27 % | 100,00 % | 10 → 0 |
| `apps/frontend/src/lib/elpx-embed-policy.ts` | 74,49 % | 87,63 % | 22 → 9 |
| `apps/api/src/auth/token-auth.ts` | 66,18 % | 79,41 % | 23 → 14 |
| `apps/api/src/uploads/config.ts` | 73,21 % | 88,04 % | 41 → 20 |
| `apps/api/src/elpx/preview-token.ts` | 85,45 % | 98,18 % | 5 → 1 |
| `apps/api/src/auth/legacy-password.ts` | 80,49 % | 83,74 % | 23 → 19 |
| `packages/db/src/validation-seal.ts` | 91,07 % | 100,00 % | 4 → 0 |
| `packages/db/src/elpx-metadata.ts` | 65,28 % | 84,72 % | 21 → 7 |

Duraciones de las campañas acotadas, con 4 workers:

* **api** (4 ficheros, 517 mutantes): 5 min 11 s.
* **db** (2 ficheros, 143 mutantes): 3 min 18 s.

En `legacy-password.ts` siguen vivos los mutantes de `drupalBase64Encode` (sección 4). El test nuevo del contador de iteraciones convierte en fallo un mutante que antes no lo era. Aun así, Stryker no puede puntuarlo: el bucle de 2^31 vueltas es síncrono y el timeout de `bun test` no lo interrumpe, así que sale como `Timeout`.

## 6. Mutantes estáticos de módulos críticos

`auth/permissions.ts` (el RBAC de ADR-0008) solo tiene código de nivel de módulo, así que la línea base no lo mide (53 `Ignored`). Se midió aparte con `MUTATION_IGNORE_STATIC=false`:

| Medición | Puntuación | Killed | Survived | Timeout | Duración |
|---|---:|---:|---:|---:|---:|
| `timeoutMS` 10 s | 100,00 % | 34 | 0 | 19 | 3 min 41 s |
| `timeoutMS` 120 s | 67,92 % | 36 | 17 | 0 | 4 min 24 s |
| 120 s y matriz completa de permisos en el test | 100,00 % | 53 | 0 | 0 | 1 min 10 s |

* **Los timeouts eran supervivientes.** Un estático que sobrevive vuelve a pasar toda la suite de la API (unos 40 s sin Stryker) y con 10 s de margen se pasaba del tiempo: Stryker lo contaba como detectado. Comprobado a mano: con las colecciones de `admin` vacías, los 1182 tests de la API pasan.
* **Cambios:** al medir estáticos, `timeoutMS` sube a 120 s (`tools/mutation/components.mjs`, con test). `permissions.unit.test.ts` comprueba ahora la matriz entera: cada rol, entidad y acción. Antes no comprobaba, por ejemplo, que `admin` gestiona colecciones ni que `author` lee recursos.
* **Pendiente:** `services/elpx-safe-extract.ts` (281 estáticos). A unos 40 s por mutante superviviente, no cabe en una campaña ordinaria.

## 7. Comprobaciones del repositorio

| Comando | Resultado |
|---|---|
| `make lint` | Sin errores. Los 4 avisos y el aviso de versión de `biome.json` ya estaban, en ficheros que este cambio no toca |
| `make check-types` | 0 errores |
| `make check-test-files` | Todos los `.ts` con su test (`scripts/run-mutation.ts` → `scripts/run-mutation.unit.test.ts`) |
| `make check-tracking` | Válido (355 tareas) |
| `make design-lint` | Alineado |
| `make test` | 0 fallos; cobertura de líneas 93,26 % (umbral 90 %) |
| `make test-mutation` | Los cinco componentes con informe (sección 2) |
| `actionlint` sobre `mutation-testing.yml` | Sin avisos |

* **Código productivo:** ningún fichero cambiado. Solo hay tests, configuración, scripts, documentación y CI.
* **e2e:** no se han ejecutado, porque no cambia el comportamiento de la aplicación.
* **Ficheros generados:** `.mutation/` y `tools/mutation/node_modules/` están ignorados y no aparecen en `git status`.

## 8. `generate-elpx.ts` con `zlib.crc32` (2026-12-09, #679)

El `crc32` propio de `apps/cli/src/commands/generate-elpx.ts` se sustituye por `zlib.crc32` (Node ≥ 22.2 y Bun). Se quita la exclusión del componente `cli`.

* **Test nuevo:** `generate-elpx.unit.test.ts` genera un `.elpx` de demo y lo pasa por `unzip -t`. Falla con un CRC roto (`unzip` sale con 2) y pasa con `zlib.crc32`.
* **Antes:** con el fichero mutado, la prueba en seco no terminaba (el test de la semilla pasaba de 60 s).
* **Después:** `MUTATION_MUTATE=apps/cli/src/commands/generate-elpx.ts CI=1 make test-mutation-cli`, 4 workers, 14 min 25 s. Prueba en seco correcta.

| Fichero | Puntuación | Sobre cubierto | Total | Killed | Survived | NoCoverage |
|---|---:|---:|---:|---:|---:|---:|
| `generate-elpx.ts` | 21,77 % | 23,48 % | 372 | 81 | 264 | 27 |

Casi todos los supervivientes están en el texto de los mensajes de progreso y en el contenido de las páginas de demo, que ningún test comprueba. Es el generador de datos de demo de la semilla. No se refuerzan sus tests en este cambio.

## 9. Tests de la API en `db` (2026-12-09, #678)

En el sandbox, el enlace de `@procomun/db` apuntaba al `packages/db` original. `scripts/mutation-workspace-preload.ts` es un plugin de Bun que se carga con `--preload` en todos los componentes y lleva `@procomun/*` a la copia mutada. Fuera del sandbox no cambia nada. Con él, `db` se mide también con los tests de la API.

**Comprobación acotada.** `validation.ts`, con los tests de `db` y los dos de la API que lo prueban:

| | Puntuación | NoCoverage |
|---|---:|---:|
| Sin preload | 0,97 % | 817 |
| Con preload | 67,92 % | 147 |

**Campaña completa de `db`** (tests de `db` y de toda la API, 4 workers, `CI=1`):

| | Puntuación | Sobre cubierto | Killed | Survived | NoCoverage | Timeout | Ignored | Duración | RSS máx. |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Antes (sección 2) | 50,06 % | 79,87 % | 1799 | 455 | 1346 | 6 | 176 | 39 min 16 s | — |
| Después | 75,96 % | 84,22 % | 2537 | 476 | 328 | 4 | 437 | 48 min 47 s | 2,72 GB |

* **`validation.ts`:** pasa al 82,45 % (681 Killed de 867).
* **Más `Ignored` (176 → 437).** Algunos tests de la API usan `packages/db` fuera de un test (al importar o entre tests). Esos mutantes, sin cobertura por test, cuentan como estáticos. El runner avisa de que `apps/api/src/services/elpx-fixtures.unit.test.ts` deja trabajo asíncrono corriendo tras sus tests y de que la atribución de 165 mutantes puede no ser exacta. `elpx-metadata.ts` baja al 73,68 % (68 `Ignored`) por eso. Queda pendiente localizar esa fuga en el test.
* **Test que dependía del orden.** En la primera ejecución, la prueba en seco falló en `packages/db/src/repository/uploads.unit.test.ts`. Ese test usaba los usuarios compartidos `"1"` y `"system"`, y daba por hecho que no tenían subidas. Fuera de Stryker no se reprodujo en ningún orden, pero el test dependía de un estado compartido. Ahora crea un usuario propio en cada test.

## 10. `elpx-safe-extract.ts` y errores de ejecución de la CLI (2026-12-09, #681)

### Mutantes «estáticos» de `services/elpx-safe-extract.ts`

281 de sus 341 mutantes salían como `Ignored` (estáticos), pero el fichero solo tiene constantes al nivel de módulo. Investigado:

* **Con toda la suite de la API:** 281 `Ignored`, 43,33 %.
* **Solo con sus tests** (`MUTATION_TEST_FILES`, variable nueva): 3 `Ignored`, 63,91 %. Dos ejecuciones dieron el mismo resultado.
* **Con sus tests más `elpx-fixtures.unit.test.ts`:** otra vez 281 `Ignored`. El `beforeAll` de ese fichero ejecuta `processElpxUpload`, y desde ahí el runner ya no atribuye esos mutantes a los tests de `elpx-safe-extract`.

No se ha encontrado en los issues del runner. Hasta que se corrija, el fichero se mide con sus tests (`docs/operaciones/mutation-testing.md`, «Limitaciones»).

**Tests reforzados.** `elpx-safe-extract.forged.unit.test.ts` fabrica ZIP a mano y falsea cada campo que lee el extractor. Ninguna de estas ramas, todas de fallo cerrado, tenía test:

* ZIP64 en el EOCD o en una entrada;
* directorio central truncado o sin firma;
* nombres que se salen del archivo;
* campos `extra` y comentarios;
* modo Unix solo si el origen es Unix;
* entradas cifradas o con método no soportado;
* rutas duplicadas tras normalizar;
* límites exactos de tamaño y ratio;
* cabeceras locales que contradicen el directorio central;
* tamaño descomprimido falso;
* directorios listados después de sus ficheros;
* rollback sin dejar nada en disco.

Ningún cambio en el código productivo.

| `elpx-safe-extract.ts` (solo sus tests) | Puntuación | Killed | Survived | NoCoverage | Timeout | Ignored |
|---|---:|---:|---:|---:|---:|---:|
| Antes | 63,91 % | 214 | 89 | 33 | 2 | 3 |
| Después | 92,31 % | 310 | 22 | 4 | 2 | 3 |

Casi todos los que quedan son equivalentes o defensa en profundidad inalcanzable:

* `>=` en lugar de `>` en límites que el EOCD hace imposibles;
* la comprobación de `realpath` cuando los enlaces ya se han rechazado antes;
* la ruta fuera del destino cuando `isUnsafeZipEntry` ya la ha parado;
* trozos vacíos del stream;
* el `close` del `finally`.

### `RuntimeError` de `import-legacy-procomun.ts`

Los 15 eran mutantes de las guardas de opciones (líneas 409-433). Sin ellas, el comando seguía hasta `process.exit(0)` y cerraba `bun test` sin resumen. Los dos tests de esas guardas convierten ahora `process.exit` en un error, como ya hacían otros dos del mismo fichero. El de `--restricted-report` comprueba además cada modo incompatible, no solo `--fix-published`.

| `import-legacy-procomun.ts` (sus tests) | Puntuación | Killed | Survived | NoCoverage | RuntimeError | Duración |
|---|---:|---:|---:|---:|---:|---:|
| Antes | 73,25 % | 731 | 133 | 134 | 15 | 12 min 0 s |
| Después | 73,94 % | 749 | 130 | 134 | 0 | 14 min 35 s |

## 11. Instantánea del esquema de PGlite en los tests (2026-12-09, #694)

Cada proceso de `bun test` arrancaba PGlite desde cero: `initdb` y todo `createTables`. Las pruebas de mutación lanzan un proceso por mutante y lo pagaban cada vez. Ahora el preload carga una instantánea del esquema (ADR-0054).

**Arranque de un fichero de test** (`bun test ./apps/api/src/auth/permissions.unit.test.ts`, carga 4):

| | Tiempo |
|---|---|
| Antes | 0,86–0,96 s |
| Después | 0,26–0,30 s |

**Stryker, ejecutados uno tras otro con la misma carga, misma configuración** (4 workers, `CI=1`):

| Fichero | Antes | Después | Puntuación antes / después |
|---|---|---|---|
| `elpx-safe-extract.ts` con sus tests (prototipo, carga 9–30) | 4 min 18 s, 1170 s de CPU | 55 s, 315 s de CPU | 92,31 % / 92,31 % |
| `elpx-safe-extract.ts` con sus tests (implementación final, carga 50–88) | 7 min 15 s, 1194 s de CPU | 2 min 0 s, 334 s de CPU | 92,31 % / 92,60 % |
| `import-legacy-procomun.ts` (prototipo, carga 16–22) | 12 min 12 s, 4339 s de CPU | 6 min 16 s, 1988 s de CPU | 74,63 % / 74,53 % |

La diferencia de puntuación de la implementación final es un solo mutante: el que quita el `file.close()` del `finally`, ya citado como casi equivalente en el apartado 10. Solo muere si el recolector de basura cierra el descriptor durante la ejecución y Node lo avisa, y eso depende del tiempo. En `import-legacy-procomun.ts` también cambia un mutante: el que quita `{ hash: uploadId }` al extraer. Lo mata un test de dos importaciones concurrentes del mismo `.elpx`, que depende de cómo se intercalen; con la instantánea, los procesos se intercalan de otra forma.

**Fallow 3.55**, evaluado como alternativa a Stryker (#695):

| Fichero | Sin instantánea | Con instantánea |
|---|---|---|
| `permissions.ts` | 30,6 min, 4 `flaky` | 7,2 min, 0 `flaky` |
| `import-legacy-procomun.ts` | 19,8 min | 9,5 min |

**Comprobaciones:**

* `test-pglite-snapshot.unit.test.ts`:
  * la clave cambia con el SQL y con la versión de PGlite;
  * la instantánea tiene las mismas tablas y semillas que `createTables`, y se reutiliza sin reescribirse;
  * el preload de los tests arranca desde ella.

  El último test falló antes de conectar el preload (`PGLITE_SNAPSHOT` sin definir) y pasa después.
* `make test`: 2553 tests en verde, cobertura de líneas del 93,35 %. Lint y tipos limpios.
* `make test` apenas cambia: arranca un proceso por suite.

## 12. Fallow y mutator como alternativas (2026-12-09, #695)

Se midieron [Fallow](https://fallow.tools/docs/cli/mutation/) 3.55.0 y [mizchi/mutator](https://github.com/mizchi/mutator) 0.5.7 contra Stryker sobre cinco módulos, en frío y con caché, y con y sin la instantánea de PGlite del apartado 11. Las tablas completas, el método y los criterios para reevaluar están en el ADR-0053, «Revisión 2026-12-09».

**Resumen:**

* **Stryker es el más rápido en los cinco módulos.**
  * `permissions.ts`, con estáticos: 1 min 33 s frente a 30 min 40 s de Fallow.
  * `validation.ts`: 10 min 30 s frente a 53 min 40 s.
  * `import-legacy-procomun.ts`: 12 min 12 s frente a 19 min 50 s, y con instantánea 6 min 16 s frente a 9 min 29 s.
* **Fallow con caché** baja a 1 s o 17 s cuando todos sus mutantes acaban limpios. No guarda `timeout`, `flaky` ni `pending`, así que en `validation.ts` la segunda ejecución tardó más que la primera.
* **Las puntuaciones coinciden donde los dos generan los mismos mutantes:** 74,6 % frente a 74,9 % en `import-legacy-procomun.ts`, y 92,31 % frente a 92,08 % en `elpx-safe-extract.ts` con instantánea.
  * Fallow dio un 99 % en `elpx-safe-extract.ts` bajo carga, y bajó al repetirlo.
* **mutator** hizo la prueba en seco de los 270 ficheros de test para mutar uno y falló en 37 tests de PGlite.

**Hallazgo lateral.** La prueba en seco de `db` con los tests de la API rozaba los 5 min por defecto de Stryker y fallaba con la máquina cargada. Corregido en #683 con `dryRunTimeoutMinutes: 30`. Con la corrección, `validation.ts` termina en 10 min 30 s, con un 82,45 %.

Ningún cambio de código en este apartado.

## 13. Sin CI, modo por diff y fiabilidad de la puntuación (2026-12-09, #699)

Cambios tras la revisión del stack:

* **Se quita el workflow de CI.** Los motivos están en el ADR-0053, «Revisión 2026-12-09 (#699)». Las campañas se lanzan a mano siguiendo `.agents/skills/mutation-testing/SKILL.md`.
* **Modo por diff:** `MUTATION_CHANGED=<rama>`.
  * Sin cambios productivos respecto a la rama: «Ningún fichero productivo cambiado», código 0 y sin lanzar Stryker.
  * Con una línea añadida a `apps/frontend/src/lib/password-strength.ts` (`MUTATION_CHANGED=HEAD`): solo `frontend`, con ese fichero; 44 mutantes, 100 % y 24 s.
  * Tests: `selectChangedFiles` reparte los ficheros por componente y descarta tests, fixtures y exclusiones, y no se combina con `MUTATION_MUTATE`.
* **Puntuación «Solo Killed» y aviso de resultados poco fiables.** El test parte de 6 `Killed` y 4 `Timeout`: da un 100 % oficial frente a un 60 % solo con `Killed`, y el resumen lo marca.
* **Instantánea de PGlite** (ADR-0054, revisión de #699):
  * solo se carga con `memory://`;
  * se guarda en un directorio privado con permisos 0700;
  * se regenera si está dañada.

  El test de la instantánea cortada a la mitad falla sin la comprobación del gzip y pasa con ella. La comprobación cuesta 28 ms por proceso.

## 14. Mutantes de `db` detectados solo con tests de la API (2026-12-10, #678)

La comprobación de la sección 9 incluía los tests de `db`, así que no separaba lo que aportan los de la API. Esta usa solo tests de la API sobre `hasMinRole` (`packages/db/src/validation.ts`, línea 474), en una copia limpia de `main` (`f6522459`) con Bun 1.4.6:

```sh
MUTATION_MUTATE='packages/db/src/validation.ts:474-474' \
MUTATION_TEST_FILES='apps/api/src/auth/roles.unit.test.ts,apps/api/src/routes/admin.unit.test.ts' \
CI=1 make test-mutation-db
```

| | Killed | Survived | NoCoverage | Tests por mutante |
|---|---:|---:|---:|---:|
| Con preload | 7 | 1 | 0 | 1,00 |
| Sin preload (quitando `--preload` de `bunArgs`) | 0 | 0 | 8 | 0,00 |

* El superviviente (`"reader"` → `""`) es equivalente: `reader` vale 0 y la clave desconocida también cae a 0.
* Ocho `NoCoverage` con 0 tests por mutante es la señal de que el preload no se ha cargado: los tests ejecutan el `packages/db` original y no el del sandbox.
* El rango de líneas de Stryker es `fichero:inicio-fin`. Con `validation.ts:474` no selecciona ningún mutante y la campaña acaba en «Ningún mutante válido».

## 2026-12-11 · Pilotos de navegador y constantes (#680, #677)

Base 86da783f. En un worktree desechable con dos procesos, se midieron ficheros concretos. Los tiempos incluyen la preparación del objetivo de Make. El máximo de memoria residente de /usr/bin/time -l es orientativo y no suma los picos simultáneos de procesos hijos. Había otras pruebas en la máquina.

| Muestra | Antes | Después | Tiempo final | RSS máx. final |
|---|---|---|---|---|
| EmbedModal.tsx con renderToStaticMarkup | 9/24 (37,50 %) | 20/24 (83,33 %) | 6,28 s | 613 MiB |
| browser.ts con Chromium real | 12/17 (70,59 %) | 16/17 (94,12 %) con pruebas unitarias e integración | 13,59 s | 729 MiB |
| uploads/config.ts con estáticos | 190/247 (76,92 %) | 220/247 (89,07 %) | 50,72 s | 605 MiB |

```sh
export MUTATION_CONCURRENCY=2
MUTATION_MUTATE=apps/frontend/src/islands/catalog/EmbedModal.tsx MUTATION_TEST_FILES=apps/frontend/src/islands/catalog/EmbedModal.unit.test.tsx make test-mutation-frontend
MUTATION_MUTATE=apps/thumbnailer/src/browser.ts MUTATION_TEST_FILES=apps/thumbnailer/src/capture.integration.test.ts,apps/thumbnailer/src/browser.unit.test.ts make test-mutation-thumbnailer
MUTATION_IGNORE_STATIC=false MUTATION_MUTATE=apps/api/src/uploads/config.ts MUTATION_TEST_FILES=apps/api/src/uploads/config.unit.test.ts make test-mutation-api
```

- El renderizado estático basta para dimensiones y atributos. Los cuatro supervivientes corresponden a estilos y clases. Para foco, eventos y geometría real se mantiene Playwright. No se ha necesitado añadir un emulador del DOM para esta muestra.
- Chromium ejecutó siete pruebas reales en la primera medición (31,38 s, 693 MiB). Con las unitarias se detectaron 15/17. Comprobar el nombre del evento de desconexión elevó el resultado a 16/17. El cambio de expresión regular restante distingue una URL vacía, que no es válida para un WebSocket. Hay 16 mutantes estáticos omitidos. Los tiempos dependen del arranque y la caché. Mantener la prueba de navegador a demanda y verificar que no se omita por falta de Chromium.
- En la configuración normal se ignoran los 38 mutantes de las listas estáticas. Con ellos activos pasaron de 8 a 38 detectados por aserciones, sin timeouts. Las pruebas verifican extensiones, MIME, tamaños, caducidad y valores de entorno. Quedan 12 supervivientes en rutas, normalización, límites y cabeceras, y 15 sin cobertura. No se extrapola esta muestra a toda la API.
- Se comprobó el fallo introduciendo temporalmente cambios en dimensiones, tamaño de bloque, extensión vacía y evento de desconexión. Se retiraron los cambios antes de repetir las campañas.

## 2026-12-12 · Segunda campaña completa (#677, sobre #713)

Se ejecutó `MUTATION_CONCURRENCY=4 make test-mutation` en un worktree limpio de 4e5d2f6e, con Bun 1.4.6-canary.1, Node 26.15.0 y los mutantes estáticos omitidos. Los cinco componentes tardaron en total 1 h 10 min 53 s. No hubo errores de compilación ni de ejecución. Las columnas de puntuación incluyen los tiempos de espera salvo «Solo Killed». La primera medición está en el apartado 2.

| Componente | Inicial | Segunda | Solo Killed | Killed | Supervivientes | Sin cobertura | Timeout | Ignorados | Duración |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| API | 71,69 % | 76,20 % | 75,55 % | 1381 | 306 | 129 | 12 | 724 | 6 min 31 s |
| Base de datos | 50,06 % | 76,95 % | 76,57 % | 2644 | 468 | 328 | 13 | 438 | 28 min 44 s |
| Frontend | 51,42 % | 52,73 % | 52,56 % | 2153 | 826 | 1110 | 7 | 224 | 6 min 45 s |
| CLI | 65,61 % | 60,72 % | 60,51 % | 1725 | 673 | 447 | 6 | 464 | 26 min 46 s |
| Miniaturas | 81,47 % | 81,66 % | 77,99 % | 404 | 90 | 5 | 19 | 83 | 2 min 7 s |

La base de datos incluye ahora las pruebas de la API (#678). Sus mutantes sin cobertura bajaron de 1346 a 328. La CLI pasó de 2610 a 3315 mutantes y de 15 errores de ejecución a cero. El generador de demostración concentra 264 de los 673 supervivientes. El cambio de alcance impide atribuir los 4,89 puntos de descenso a una regresión concreta. En frontend quedan 1110 sin cobertura. Conviene repetir con el mismo alcance antes de fijar mínimos.

Con `MUTATION_CONCURRENCY=1 make test-mutation-thumbnailer` se repitieron los mismos 19 timeouts por fichero, línea e identificador (16 en server.ts y 3 en capture.ts). La repetición duró 5 min. La menor concurrencia no eliminó estos casos. Se conserva el 77,99 % como referencia de detección por pruebas.

### Verificación posterior de dos módulos

Las pruebas nuevas se midieron aparte sobre el mismo código productivo. Sus resultados no se han sumado a la tabla.

- `MUTATION_CONCURRENCY=2 MUTATION_MUTATE=apps/api/src/recommendations/collection-score.ts MUTATION_TEST_FILES=apps/api/src/recommendations/collection-score.unit.test.ts make test-mutation-api`. De 68 a 85 detectados de 89 (76,40 % a 95,51 %). Las pruebas fallaron al omitir el desempate por fecha y la suma de áreas y etapas. Los cuatro supervivientes no cambian la lista para entradas válidas. Las fechas nulas acaban en cero, las prioridades se deducen también de los recuentos no negativos y el relleno con el cupo completo añade cero elementos.
- `MUTATION_CONCURRENCY=2 MUTATION_MUTATE=apps/cli/src/commands/user-list.ts MUTATION_TEST_FILES=apps/cli/src/commands/user-list.integration.test.ts make test-mutation-cli`. De 14 sin cobertura a 13 detectados de 14 (92,86 %). Se comprobó el fallo al mostrar todas las cuentas como inactivas. Queda sin cubrir el directorio por defecto porque la prueba usa una base temporal aislada.

La campaña se inició antes de la integración de #713. El PR de seguimiento se basa en ecbb4c8d, el merge de #713 en main.

## 2026-12-19 · Tercera campaña completa y mínimos (#677)

Campaña sobre 1c892d7d (Bun 1.5.0, mutantes estáticos omitidos). La de `db` se lanzó con `MUTATION_CONCURRENCY=4` en un worktree limpio; la de `cli` necesitó el arreglo del sandbox de #772.

| Componente | Segunda | Tercera | Solo Killed | Mutantes | Supervivientes | Sin cobertura | Timeout | Duración | Mínimo |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| API | 76,20 % | 76,46 % | 75,76 % | 2625 | 308 | 127 | 13 | 9 min 49 s | 74 |
| Base de datos | 76,95 % | 74,73 % | 73,07 % | 6844 | 1031 | 539 | 103 | 127 min 34 s | 72 |
| Frontend | 52,73 % | 56,39 % | 56,19 % | 5251 | 947 | 1225 | 10 | 9 min 20 s | 50 |
| CLI | 60,72 % | 62,08 % | 61,59 % | 3752 | 760 | 480 | 16 | 32 min 34 s | 58 |
| Miniaturas | 81,66 % | 81,66 % | 77,99 % | 601 | 90 | 5 | 19 | 1 min 44 s | 79 |

En `db` los mutantes casi se duplican (de unos 3891 a 6844) por el código nuevo de los repositorios: `tags.ts`, `legacy-collections.ts`, `uploads.ts` y `reports.ts` quedan por debajo del 55 %. El descenso de 2,2 puntos viene de ese código y no de pruebas que empeoren. Sus 103 timeouts están pendientes de repetir aislados.

El mínimo de cada componente es la peor puntuación de las dos campañas menos unos 2 puntos, para absorber la variación por timeouts.

## 2026-12-19 · Extracción y visor ELPX (#317)

Dos mediciones por fichero con Bun 1.5.0. Los mínimos de la campaña completa se mantienen. La puntuación de cada muestra no representa a todo el componente.

```sh
MUTATION_MUTATE=apps/api/src/services/elpx-safe-extract.ts MUTATION_TEST_FILES='apps/api/src/services/elpx-safe-extract*.unit.test.ts' MUTATION_CONCURRENCY=2 make test-mutation-api
MUTATION_MUTATE=apps/frontend/src/ui/ElpxViewer.tsx MUTATION_TEST_FILES=apps/frontend/src/ui/ElpxViewer.unit.test.tsx MUTATION_CONCURRENCY=2 make test-mutation-frontend
```

- **Extracción**. De 89,43 % a 92,53 % tras comprobar el descriptor de los ZIP que genera el editor. Al distinguir `audio1.mp3` de `audio/1.mp3` en la prueba de un curso válido se alcanzó el 93,04 % (359 detectados, 23 supervivientes, cuatro sin cobertura y dos tiempos de espera, 92,53 % solo con los detectados). Se comprobó que la prueba fallaba si se quitaba el separador interior de la ruta. Los supervivientes incluyen límites de lectura de cabeceras y del descriptor, la razón de compresión con tamaños vacíos y comprobaciones de ruta redundantes para las entradas admitidas. Hay casos sin distinguir en los límites exactos. El flujo no entrega bloques vacíos en estas pruebas. La mutación que omite el cierre del fichero pasó de superviviente a detectada sin cambiar ese código ni sus pruebas. Esta variación no se atribuye al nuevo caso de rutas. Las cuatro mutaciones sin cobertura están en las segundas comprobaciones de contención y los dos tiempos de espera corresponden al bucle de lectura.
- **Visor**. De 40,48 % a 47,62 % (20 detectados de 42) al comprobar las acciones iniciales con y sin proyecto. El renderizado en el servidor deja 19 mutaciones sin cobertura porque no ejecuta el efecto de React. Los tres supervivientes cambian la disponibilidad del editor. Se probaron uno por uno en una copia temporal con la prueba de reintento de `e2e/tests/author/elpx-editor.e2e.ts`. Quitar el cuerpo del hook, omitir la dependencia del proyecto o devolver siempre falso impidió que apareciera «Editar en eXeLearning» en Chromium. La prueba pasó antes y después de restaurar el original. Estas comprobaciones de navegador se contabilizan aparte.

Se repitió también todo el componente con `MUTATION_CONCURRENCY=2 make test-mutation-frontend`. En 21 min 29 s se detectaron 2705 mutaciones por prueba y diez por tiempo de espera. Quedaron 935 supervivientes, 1229 sin cobertura y 269 ignoradas. El resultado fue 55,65 % (55,44 % solo con las detecciones por prueba), por encima del mínimo de 50 %. La medición anterior del componente era 56,39 %. El alcance cambia al retirar el antiguo hook de reproducción e incluir `ElpxViewer.tsx`.

## 2026-12-24 · Campaña de `db` sin TypeScript 6 y tests para los ficheros más flojos (#676)

`MUTATION_CONCURRENCY=4 make test-mutation-db` sobre d82b415d, en una copia limpia, con Bun 1.5.0, el core 10.2.0 y el runner 1.9.0, los dos sin TypeScript. Los mutantes estáticos se omiten, como en las anteriores.

| Campaña | Puntuación | Solo Killed | Mutantes | Supervivientes | Sin cobertura | Timeout | Error | Duración |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 2026-12-19 (1c892d7d) | 74,73 % | 73,07 % | 6844 | 1031 | 539 | 103 | — | 127 min 34 s |
| 2026-12-24 (d82b415d) | 75,01 % | 73,77 % | 7031 | 1028 | 538 | 78 | 3 | 76 min 8 s |
| La misma, con los timeouts repetidos | **74,51 %** | 74,02 % | 7031 | 1060 | 538 | 31 | 0 | 21 min más |

**Quitar TypeScript 6 no cambia el resultado.** El informe del 19 de diciembre no se conserva, así que la comparación mutante a mutante se hizo con el del 12 (4e5d2f6e). En los 17 ficheros con el mismo código en las dos campañas, los 834 mutantes comparables tienen el mismo resultado. Otros tres, de `legacy-authors.ts`, salieron como error de ejecución (el runner cortó el proceso con SIGTERM) y al repetirlos los mata un test, como el día 12.

**Timeouts.** Se repitieron los 78 con 2 procesos: 32 sobreviven, 15 los mata un test y 31 vuelven a agotar el tiempo. Cuatro de cada diez eran falsos aciertos por la carga de la máquina, aunque el resumen no avisa hasta el 10 % del total.

### Tests nuevos en los cuatro ficheros por debajo del 55 %

| Fichero de `repository/` | Antes | Después | Quedan |
|---|---:|---:|---|
| `legacy-collections.ts` | 45,06 % | 90,43 % | 31 |
| `uploads.ts` | 48,08 % | 94,23 % | 3 |
| `reports.ts` | 54,55 % | 86,67 % | 8 |
| `tags.ts` | 46,96 % | 64,79 % | 125 |

Parte de la subida no viene de tests nuevos:

- **`legacy-collections.ts`:** sus metadatos ya se probaban en `import-legacy-itineraries.integration.test.ts`, de la CLI, que la campaña de `db` no ejecutaba. Ahora está en sus `testFiles`. No se ha medido por separado cuánto aporta.
- **Código sin uso:** se borran `getReportCountByResource` y `resolveCanonicalTagId`, que no llamaba nadie (13 mutantes sin cobertura).

Lo que queda:

- **`tags.ts`:** 74 mutantes sin cobertura, casi todos en los reintentos y conflictos entre operaciones simultáneas. Los prueba `tag-lock.integration.test.ts`, que se omite sin `TEST_DATABASE_URL` (PostgreSQL real). En el «después» hay 15 timeouts sin repetir; contando solo `Killed` es un 60,56 %.
- **`reports.ts`:** los 8 son equivalentes. Drizzle ignora los campos `undefined` de un `set` y las condiciones vacías de un `and`, y `count(*)` siempre devuelve una fila.
- **`uploads.ts`:** el bloqueo por cuenta no se puede comprobar con PGlite, que atiende una transacción cada vez. El tercero es equivalente.
- **`legacy-collections.ts`:** sobre todo equivalentes (reescribir lo mismo) y la carrera de una colección reasignada durante la importación.

El mínimo de `db` sigue en 72. Con estos ficheros, la puntuación rondaría el 78,8 %, pero es una suma de mediciones parciales: se subirá cuando lo confirme una campaña completa.
