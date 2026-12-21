# Design — Épica 004: importador de recursos legacy Procomún (.elpx)

Ver ADR-0029 para la decisión arquitectónica formal. Este documento detalla el diseño técnico.

## Arquitectura

```
<source-dir>/*.json + *.elpx
        │
        ▼
apps/cli/src/commands/import-legacy-procomun.ts   (orquestador CLI)
        │
        ├─▶ packages/db/src/legacy-import/field-mapper.ts   (mapeo + normalización, puro)
        │       ├─ normalize-license.ts
        │       ├─ normalize-language.ts
        │       └─ resource-type-map.ts
        │
        ├─▶ apps/api/src/services/elpx-processor.ts          (REUTILIZADO, no modificado salvo fix de bug)
        │       └─ elpx-safe-extract.ts                       (REUTILIZADO, ADR-0026a)
        │
        └─▶ packages/db/src/repository/legacy-import.ts       (persistencia transaccional)
                └─ resources / resource_subjects / resource_levels / elpx_projects / media_items / upload_sessions
```

## Mapeo de campos (JSON legacy → `resources`/`elpx_projects`)

| Origen | Destino | Transformación |
|---|---|---|
| `idODE` (fallback `id`) | `resources.externalId` | `firstNonEmpty()` — trata cadenas vacías igual que `null`/`undefined`; unicidad garantizada junto con `importSource` |
| — (constante) | `resources.importSource` | `"legacy-procomun"` |
| `rutaAccesoContenidos` (fallback `technicalLocationStr`) | `resources.sourceUri` | `firstNonEmpty()` |
| `titleStr` | `resources.title` | `trim()`, trunca a 500 |
| `descriptionStr` (fallback `educationalDescriptionStr[0]`) | `resources.description` | `trim()`, trunca a 5000; vacío en ambas → **bloqueante** |
| `generalLanguageStr[0]` (fallback `educationalLanguageStr[0]`) | `resources.language` | `normalizeLanguage()`; si no reconocido → fallback `"es"` marcado `guessed: true` (tolerable) |
| `rightsCopyrightAndOtherRestrictionsStr` | `resources.license` | `normalizeLicense()`; si no matchea → **bloqueante**; excepción: combinación `no derivs` + `share alike` (imposible en CC real) → se resuelve a `*-sa` con warning, no bloqueante — ver sección `normalizeLicense()` más abajo |
| `resourceType[0]` (fallback `educationalLearningResourceTypeStr[0]`) | `resources.resourceType` | `mapResourceType()`; diccionario + slug de fallback; trunca a 100 (`varchar(100)`), warning si se trunca |
| `knowledgeArea[]` | `resource_subjects` | una fila por valor no vacío, `trim()`, trunca a 255 (`varchar(255)`), warning agregado si se trunca alguna |
| `learningContext[]` | `resource_levels` | una fila por valor no vacío, `trim()`, trunca a 100 (`varchar(100)`), warning agregado si se trunca alguna |
| `authorStr[0]` (fallback `publicatorNameStr`) | `resources.author` | primer valor no vacío tras `trim()`, trunca a 500 |
| `publicatorNameStr` | `resources.publisher` | `trim()`, opcional |
| `labelsStr[]` (filtrando vacíos) | `resources.keywords` | join por comas respetando el límite de 1000 caracteres (añade palabras clave completas mientras quepan, no corta una a la mitad), warning si se omite alguna |
| `publicationDate` (fallback `fechaRegistro` parseado `YYYYMMDD`) | `resources.importedAt` **y** `resources.createdAt` | fecha de origen, no instante de ejecución del importador — usada también como `createdAt` para que el catálogo público (`listResources()`, `ORDER BY createdAt DESC`) conserve la cronología histórica real; ver Actualización 2026-07-10 en ADR-0029 |
| — | `resources.editorialStatus` | `"published"` fijo — decisión revisada el 2026-07-10, ver Actualización en ADR-0029 (originalmente se importaba como `"draft"`) |
| — | `resources.createdBy` | `null` |
| `.elpx` | `elpx_projects` + `media_items` + `upload_sessions` | vía `processElpxUpload()` reutilizado con `{ hash: uploadId }` (ruta de extracción privada por intento, no el checksum — ver "Rutas de extracción únicas por intento" más abajo); `elpx_projects.hash` guarda el checksum SHA-256 real y `elpx_projects.extractPath` la ruta final `storageDir/elpx/<checksum>`, aunque la promoción física a esa ruta ocurra como paso posterior al `INSERT` |

### `normalizeLicense()`
1. Normaliza a minúsculas, sin acentos, espacios colapsados.
2. Si no contiene `"creative commons"` / no empieza por `"cc"` / no es `"cc0"` → no matchea, **bloqueante**.
3. Detecta tokens: `attribution` (base `cc-by`), `non commercial` → `-nc`, `share alike` → `-sa`, `no derivs` → `-nd`.
4. **`no derivs` + `share alike` a la vez**: combinación imposible en las licencias CC reales (`ND` prohíbe obras derivadas, `SA` exige liberar las derivadas con la misma licencia — mutuamente excluyentes por diseño de Creative Commons, no una laguna de `VALID_LICENSES`). Se interpreta como error de captura del formulario de origen y se **resuelve priorizando `SA` sobre `ND`** (se descarta `ND`), no bloqueante — decisión de negocio confirmada tras la revisión del PR #268 (ver ADR-0029, actualización 2026-07-16). Se registra un warning tolerable (`field: "license"`) en el informe, no un bloqueo.
5. Mapea a `VALID_LICENSES` (`packages/db/src/validation.ts`); cualquier otra combinación fuera de esas 6 variantes → bloqueante, se registra el string crudo agrupado por frecuencia en el informe.
6. Sufijo de versión (`4.0`, `3.0`) se ignora.

### `normalizeLanguage()`
Normaliza código ISO 639, valida contra `VALID_LANGUAGES`; si falla, fallback `"es"` con `guessed: true`.

### `mapResourceType()`
Diccionario de equivalencias conocidas (LOM-ES/inglés → vocabulario informal ya usado en `procomun-ng`); sin match → slug del valor LOM crudo, marcado `mapped: false`. El vocabulario destino es `RESOURCE_TYPES` (`packages/db/src/resource-types.ts`, exportado como `@procomun/db/resource-types`) — única fuente de verdad, también usada por `apps/frontend/src/lib/resource-filters.ts` (filtro público) y validada contra `packages/db/src/seed-data.ts` (ver ADR-0029, actualización 2026-07-16 (3): antes cada uno mantenía su propia lista desincronizada).

## Idempotencia y deduplicación

- Índice único parcial en BD: `resources_import_source_external_id_idx` sobre `(import_source, external_id) WHERE external_id IS NOT NULL` (ver migración `packages/db/migrations/0004_resources_import_dedup_index.sql` y `packages/db/src/setup.ts`).
- Comprobación previa (`findLegacyResourceByExternalId`) antes de insertar → registros ya existentes se cuentan como `skipped`, no como error.
- Deduplicación secundaria por contenido: `elpx_projects.hash` guarda el checksum SHA-256 real del `.elpx` (no un UUID aleatorio ni el `uploadId`), y esa columna tiene restricción `UNIQUE` en BD — es esa restricción, atómica por diseño del motor de base de datos, la que garantiza que dos `idODE` distintos nunca puedan compartir el mismo contenido persistido, incluso bajo ejecuciones concurrentes (ver "Rutas de extracción únicas por intento" más abajo).
- Antes de extraer, se comprueba `getElpxProjectByHash()` como optimización (evita gastar trabajo de extracción en el caso común, secuencial, de contenido ya conocido); si el hash ya existe, el registro se reporta como `error` sin extraer. Esta comprobación **no** es la garantía de corrección — ver más abajo.
- Si la persistencia falla por cualquier motivo tras una extracción exitosa, el `extractPath` en disco se limpia con `removeElpxExtraction()` de forma incondicional y siempre segura (ver "Rutas de extracción únicas por intento").
- Transacción Drizzle **por registro** (no por lote de 500): cada recurso toca 6 tablas y tiene efectos de sistema de ficheros (extracción del `.elpx`); un fallo aislado no debe invalidar los registros ya confirmados del lote.
- La lectura y el mapeo de cada `.json` están envueltos en su propio `try/catch` (`iterateResolvedPairs()` para el parseo, y el bloque de mapeo para `mapLegacyRecord()`): un `.json` corrupto o con forma inesperada se reporta como `error` para ese registro y no aborta el resto del lote.

## Errores bloqueantes vs. tolerables

**Bloqueantes** (se salta el registro, se cuenta en el informe, no aborta el lote):
- `description` vacía en ambas fuentes.
- `license` no normalizable.
- `.elpx` corrupto o que falla `validateElpxFile`/`safeExtractElpx`.
- JSON sin `.elpx` pareja o viceversa.

**Tolerables** (se importa con warning):
- `language` no reconocible → fallback `"es"`.
- `resourceType` sin mapeo explícito → slug derivado.
- Campos que exceden longitud máxima → truncados.
- Listas de materias/niveles/etiquetas vacías → sin filas relacionadas.

## Rollback

Sin transacción atómica global (deliberado). Cada ejecución se marca con un `runId` y escribe su informe en `informe_ingesta-<runId>.json` (o `informe_ingesta-dryrun-<runId>.json` en `--dry-run`, que no requiere rollback al no escribir nada).

**Identificación de los recursos de una ejecución**: el rollback **no debe** filtrar por rango de `createdAt` — ese campo contiene ahora la fecha de publicación original de cada recurso (ver Actualización 2026-07-10 de ADR-0029), no el instante de la importación, así que no identifica qué recursos pertenecen a qué ejecución. La fuente de verdad es el propio informe: cada registro con `outcome: "imported"` incluye su `resourceId` exacto. El procedimiento de rollback es:

1. Leer `informe_ingesta-<runId>.json` y extraer los `resourceId` de todos los registros con `outcome: "imported"`.
2. Por cada `resourceId`: `deleteResource()` (soft delete ya existente, cascada a `resource_subjects`/`resource_levels`/`media_items`/`elpx_projects`/`upload_sessions`), más limpieza física de `extractPath` en disco con `removeElpxExtraction()` (el `CASCADE` de BD no borra ficheros extraídos) — solo si ningún otro `elpx_project` referencia el mismo `hash` (`getElpxProjectByHash()`, mismo criterio que usa el propio importador para no romper una deduplicación legítima).

Si el informe de una ejecución se ha perdido, como alternativa menos precisa se puede acotar por `upload_sessions.createdAt` (ese campo sí conserva el instante real de la importación, sin verse afectado por el cambio de semántica de `resources.createdAt`) unido a `resources` por `resource_id`, filtrando además por `resources.import_source = 'legacy-procomun'` y el rango de tiempo aproximado de la ejecución — pero es un mecanismo de último recurso, no el procedimiento recomendado.

**Directorios en `storageDir/elpx/<checksum>` sin ningún `elpx_project` que los referencie no son necesariamente basura a limpiar manualmente**: desde ADR-0029 (actualización 2026-07-16), el propio importador los reclama automáticamente en su siguiente intento de importar ese mismo contenido (ver "Rutas de extracción únicas por intento, promocionadas tras el commit" más arriba). Solo hace falta limpieza manual si no se espera ninguna reimportación futura de ese contenido concreto.

## Comando CLI

`apps/cli/src/commands/import-legacy-procomun.ts`, registrado en `apps/cli/src/index.ts` como `import:legacy-procomun`.

Flags: `--source-dir <path>`, `--dry-run`, `--limit <n>`, `--only <externalId>`, `--report-dir <path>` (por defecto `local-data/legacy-import-reports/`, ya gitignored).

Sigue los patrones ya existentes en `apps/cli/src/commands/`: progreso incremental (patrón `fts-reindex.ts`), skip silencioso con log por registro (patrón `seed-resources.ts`).

`--only <externalId>` filtra por el `externalId` real resuelto del contenido del `.json` (`iterateResolvedPairs()` lee y parsea cada `.json` para resolverlo), no por el nombre de fichero — el nombre exportado solo coincide con `idODE` en la muestra observada, no es un identificador fiable en general.

### Lectura en streaming, no precomputada

`iterateResolvedPairs()` es un generador async (`AsyncGenerator`), no una función que devuelve un array precomputado: el bucle principal lo consume con `for await...of` y corta (`break`) en cuanto `--only` encuentra su objetivo o `--limit` alcanza su cupo. Por la semántica de los generadores de JavaScript, el resto de ficheros del directorio nunca se leen ni parsean — necesario porque el volumen real documentado (~78.800 recursos, ver ADR-0029) haría que materializar todos los JSON en memoria antes de filtrar agotara memoria innecesariamente, y que `--limit 1` leyera igualmente el lote completo antes de recortar.

### Rutas de extracción únicas por intento, promocionadas tras el commit

Comprobar `getElpxProjectByHash()` antes de extraer (como hacía una iteración anterior de este diseño) reduce la ventana del problema pero no lo elimina: la comprobación no es atómica con la extracción ni con la inserción posterior (TOCTOU). Bajo concurrencia real (dos ejecuciones del CLI corriendo a la vez, o dos llamadas paralelas), ambas podrían pasar la comprobación antes de que cualquiera persista.

Por eso la ruta física de extracción se desacopla del valor de deduplicación durante la extracción: `processElpxUpload(storagePath, config.storageDir, { hash: uploadId })` construye la ruta como `storageDir/elpx/<uploadId>` — el `uploadId` es un `crypto.randomUUID()` generado de nuevo en cada intento, así que dos intentos **nunca** comparten ruta física durante la extracción, tengan o no el mismo contenido.

**La ruta física final, sin embargo, es `storageDir/elpx/<checksum>`** (ver fila `.elpx` en la tabla de mapeo, más arriba), porque es la ruta que reconstruye la URL pública de la preview (`buildElpxPreview()` en `apps/api/src/elpx/preview.ts`, resuelta por `apps/api/src/routes/elpx-content.ts`) a partir de `elpx.hash` — igual que en el resto de flujos de subida (`uploads.ts`, `admin/elpx.ts`), donde el directorio físico y `elpx.hash` son siempre el mismo valor. El orden de las operaciones importa aquí, y quedó fijado tras dos iteraciones (ver ADR-0029, actualización 2026-07-16):

1. **Primero, la inserción en BD** (`importLegacyResourceWithElpx`), con `elpx.hash = checksum` y `elpx.extractPath` ya fijado a la ruta final `storageDir/elpx/<checksum>` — aunque el directorio físico siga todavía en su ruta privada por `uploadId`. Es la restricción `UNIQUE` de `elpx_projects.hash`, atómica por diseño del motor de base de datos, la que decide de forma recuperable quién es el dueño legítimo de un checksum, no una operación de filesystem.
2. **Después, la promoción física** (`promoteElpxExtractionPath()`): `rename(storagePath_privado, storagePath_final)`. Como la fila en BD ya confirmó que somos los únicos dueños de este checksum, cualquier directorio ya presente en la ruta final solo puede ser basura huérfana de una ejecución anterior interrumpida entre su propio commit y su propio `rename()` — nunca de un competidor legítimo. Si el `rename()` falla con `ENOTEMPTY`/`EEXIST`, se reclama (se borra el huérfano) y se reintenta una vez.

Este orden es deliberado y no es intercambiable: promocionar el directorio **antes** de confirmar en BD (la primera iteración de este fix) dejaba un directorio huérfano sin fila asociada si el proceso se interrumpía justo entre ambos pasos, bloqueando permanentemente cualquier reimportación futura de ese contenido — exactamente el modo de fallo que este orden evita.

Consecuencia práctica: la limpieza de `extractPath` en el `catch` (que solo se alcanza si la inserción en BD **no** llegó a confirmar) es **siempre segura de forma incondicional** sobre la ruta privada por `uploadId` — como esa ruta es exclusiva de su propio intento, jamás puede coincidir con la de otro intento, gane o pierda una carrera. Cualquier fallo **después** de que la inserción confirme (incluida la propia promoción) se trata como best-effort (warning), nunca como error del registro — ver "Indexación para búsqueda" más abajo, mismo patrón. `getElpxProjectByHash()` antes de extraer se conserva como optimización para el caso común (evita trabajo de extracción para contenido ya conocido cuando no hay concurrencia), pero la corrección ya no depende de ella.

## Indexación para búsqueda (FTS)

Tras persistir cada recurso con éxito, el comando llama a `updateSearchVector(db, resourceId)` (`apps/api/src/fts/search.ts`, mismo helper que usa la creación manual de recursos en `apps/admin/resources.ts`) para que quede indexado en `resources.search_vector` de inmediato, sin depender de una ejecución manual posterior de `fts:reindex`. Es una llamada *best-effort*: si falla, el recurso ya persistido y `published` no se marca como `error` (perdería la idempotencia y quedaría bloqueado en reintentos posteriores, ya que `findLegacyResourceByExternalId` lo detectaría como existente), sino que se añade un warning tolerable al registro (`imported` con warning) indicando que hay que correr `fts:reindex` manualmente para ese recurso.

## Fixtures de test

`ode-export/` no está versionado. Se copian fixtures reducidas y versionadas:
- `packages/db/src/test-fixtures/legacy-procomun/*.json` — 3-4 ejemplos cubriendo ambas generaciones (nativos MEC `es_...` y legacy Agrega numéricos).
- `apps/api/src/test-fixtures/elpx/*.elpx` — 2-3 `.elpx` pequeños del mismo origen, añadidos al directorio ya existente.

## Ampliación — importador de usuarios legacy (2026-08-06)

### Flujo

```
usuarios.json
  └─ apps/cli/src/commands/import-legacy-users.ts
       ├─ packages/db/src/legacy-import/users.ts       (validación y mapeo puro)
       └─ packages/db/src/repository/legacy-users-import.ts
            └─ user                                   (sin fila en account)
```

### Mapeo

| Origen | Destino | Regla |
|---|---|---|
| `uid` | `user.id` | `legacy-procomun:user:<uid>`; estable para reejecuciones |
| `mail` | `user.email` | trim y minúsculas; obligatorio y con validación básica |
| `name` | `user.name` | trim; opcional |
| `roles` = `administrator` | `user.role` | `admin` |
| `roles` = `-` u otro | `user.role` | `author`; el valor no reconocido deja warning |
| `status` | `user.is_active` | activo solo para `1`, `"1"` o `true` |
| — | `user.email_verified` | `false`, para no asumir la vigencia del correo legacy |
| `pass` | — | no se importa |

`importLegacyUser()` comprueba primero el ID namespaced y después el email. La inserción usa `onConflictDoNothing()` y vuelve a consultar, de modo que una carrera entre dos procesos no crea duplicados ni sobrescribe cuentas existentes. Una colisión por email se informa como `skipped_existing_email`; nunca se fusionan automáticamente identidades.

### Actualización de política de rol (2026-08-06)

La tabla de mapeo anterior queda sustituida para `roles`: el importador ignora el valor Drupal y persiste siempre `user.role = "editor"`. No se eleva ningún `administrator` legacy a `admin`; los permisos administrativos se concederán mediante una revisión posterior explícita.

### Corrección de política de rol (2026-08-06)

La actualización anterior queda reemplazada por la decisión vigente: `roles = "administrator"` se persiste como `user.role = "admin"`; cualquier otro valor, incluido `-`, se persiste como `editor`. No hay otras elevaciones automáticas.

### Cierre de PGlite en CLI (2026-08-06)

Antes de salir, `import:legacy-users` cierra el cliente PGlite expuesto como `$client` por Drizzle, cuando el driver lo proporciona. Es necesario en ejecuciones CLI cortas: sin `close()`, el runtime WASM puede abortar durante la terminación del proceso. En PostgreSQL remoto no hay `$client.close()` compatible y el paso es un no-op seguro.

### Comando y rollback

`import:legacy-users --source-file <usuarios.json> [--dry-run] [--limit <n>] [--report-dir <ruta>]` escribe `informe_usuarios-<runId>.json` (o `informe_usuarios-dryrun-<runId>.json`). Cada registro importado incorpora el `userId` exacto; el rollback manual debe usar esa lista, comprobar que conserva el prefijo `legacy-procomun:user:` y no tiene asociaciones antes de eliminarlo. No se ofrece borrado automático en esta fase.

## Ampliación — categorización educativa al importar (2026-10-14)

Sustituye, para `learningContext[]`, la fila de la tabla de mapeo que decía que solo va a `resource_levels`.

- `learningContext[]` se sigue guardando tal cual en `resource_levels`: es el dato de origen y no se filtra por él.
- En la misma transacción del alta, `mapLegacyEducationalCategories()` (`packages/db/src/legacy-import/educational-category-map.ts`) traduce esas cadenas al catálogo de la issue #380 (ADR-0043) con las 31 reglas de la issue #383 y escribe `resource_educational_areas`.
- La comparación ignora mayúsculas, espacios sobrantes y guiones tipográficos. No hay coincidencias parciales. Una categoría sin regla no se asigna ni bloquea el recurso.
- El informe (`categorizacionEducativa`) cuenta, sobre recursos únicos, cuántos tienen todas sus categorías transformadas, cuántos quedan pendientes de revisión, cuántos no traen categorización y qué categorías no se reconocieron.

### Relleno de lo ya importado

Reimportar omite los recursos existentes (`skipped_existing`), así que lo importado antes de este cambio no tendría categorización. `import:legacy-procomun --backfill-categories [--dry-run] [--report-dir <ruta>]` no lee ficheros: aplica la misma correspondencia a `resource_levels` de los recursos con `import_source = 'legacy-procomun'`, no borrados y sin ninguna fila en `resource_educational_areas`.

- Es idempotente: un recurso ya clasificado, por la importación o a mano, no se toca, y repetir la pasada no cambia nada.
- `--dry-run` no escribe y devuelve las mismas cifras.
- Escribe `informe_relleno-categorias-<runId>.json` (o `informe_relleno-categorias-dryrun-<runId>.json`) con `totals.processed` y el mismo bloque `categorizacionEducativa`. Los recursos que solo tienen categorías sin regla, o ninguna, siguen sin clasificar y vuelven a aparecer en cada pasada.

Pendiente de decisión en #383: la correspondencia de los niveles A/B/C a ELE en recursos que no son de español.

## Actualización — Primaria por ciclos y ELE solo en español (2026-10-21)

Cierra lo pendiente de la sección anterior con lo que decidió Producto en #380, #383 y #394:

- Los cursos de Primaria van a los tres ciclos del catálogo (ADR-0043, adenda 2026-10-21): 1.º y 2.º al primer ciclo, 3.º y 4.º al segundo, y 5.º y 6.º al tercero.
- «Nivel básico (A)», «Nivel intermedio (B)» y «Nivel avanzado ( C )» solo se asignan a ELE si el idioma del recurso es `es`. En otro idioma no se asignan y el recurso cuenta como pendiente de revisión. El informe lo lista en `categorizacionEducativa.eleEnOtroIdioma` (y en el log como `ele_otro_idioma`). El relleno aplica la misma regla con el idioma guardado.

## Estado editorial desde `published` — 2026-10-22 (issue #447)

`mapLegacyRecord` calcula `editorialStatus` con `resolveLegacyPublicationStatus`: solo `published` igual a 1 se publica; 0, ausente o desconocido entra como `draft` (con warning si no es 0 ni 1). El informe guarda `editorialStatus` y `sourcePublished` por registro y `totals.importedAsDraft`.

Para lo importado antes, `import:legacy-procomun --fix-published --source-dir <ruta> [--dry-run]` relee los JSON y pasa a borrador los recursos publicados sin revisión editorial (sin `assignedCuratorId`, `curatedAt` ni `featuredAt`). Detalle en ADR-0029, actualización 2026-10-22.

## Idioma sin valor por defecto — 2026-10-26 (issue #473)

`resources.language` sale solo de `generalLanguageStr` y admite `null`. Sin idioma reconocible el recurso entra sin idioma (warning `language` en el informe), ya no con `"es"`. `educationalLanguageStr` deja de ser sustituto: es el «Idioma destinatario» (el del alumnado), no el del recurso. El código `va` del Procomún antiguo (valenciano) se normaliza a `ca`. Sin idioma, los niveles ELE no se asignan (la regla pide `es`). La ficha ya ocultaba «Idioma» cuando está vacío.

Para lo importado antes, `import:legacy-procomun --fix-language --source-dir <ruta> [--dry-run]` relee `generalLanguageStr` y corrige solo los recursos que siguen en `"es"` y cuyo origen no lo declara. Detalle en ADR-0029, actualización 2026-10-26 (#473).

## Autoría desde `publicatorEmailStr` — 2026-11-03 (issue #456)

En el Procomún antiguo el correo identifica la cuenta. El importador busca la cuenta con el `publicatorEmailStr` del JSON (sin espacios ni mayúsculas) y la guarda en `resources.created_by`, que es lo que usan «Mis recursos», la ficha de autor y los permisos. Los campos de autoría en texto no cambian.

| Situación | `created_by` | Informe |
|---|---|---|
| Hay cuenta (también bloqueada) | la cuenta | `createdBy` en el registro, `totals.authorLinked` |
| Sin correo, sin cuenta o cuenta dada de baja | vacío, como hasta ahora | `authorsWithoutAccount` (`externalId`, `email`, `reason`) |
| Ya importado, a nombre del sistema, y ahora hay cuenta | la cuenta (al reimportar o con `--link-authors`) | `authorLink: "linked"` |
| Ya importado con otro creador real | no se toca | `authorLink: "kept_creator"` |

La sesión de subida del paquete sigue a nombre del usuario de sistema, para no gastar la cuota de subida del autor. `import:legacy-procomun --link-authors --source-dir <ruta> [--dry-run]` enlaza lo ya importado leyendo solo los `.json`. Detalle en ADR-0029, actualización 2026-11-03.

## Artículos (`type: "POST"`) — 2026-11-03 (issue #446)

Los artículos del Procomún antiguo llegan como los ODE: un `.json` y un `.elpx` con el mismo nombre. El importador los bloqueaba todos porque su JSON no trae `rightsCopyrightAndOtherRestrictionsStr`. Ahora entran por el mismo comando, `import:legacy-procomun`: `isLegacyArticle` (`packages/db/src/legacy-import/article.ts`) los reconoce por `type` y `mapLegacyRecord` aplica sus reglas. El resto del mapeo es el de un ODE: idioma, materias, niveles, categorización, palabras clave, fechas y `published`.

| Campo | Artículo | Decisión |
|---|---|---|
| Licencia | `DEFAULT_LICENSE` (`cc-by`, `packages/db/src/validation.ts`), con aviso `license` en el informe | #446: la de por defecto para todos, porque ninguno la trae. Si alguno la trae, se aplican las reglas de siempre. |
| `resourceType` | `articulo`, entrada «Artículo» de `RESOURCE_TYPES` | #446 y #419 |
| Descripción | `"Artículo relacionado con " + título` | #446 |
| `author` y `publisher` | `publicatorStr` | El artículo no trae otro nombre |
| Creador (`created_by`) | cuenta de `publicatorEmailStr` (`findLegacyAuthorAccount`, #456) | #446 |
| Sin cuenta, sin correo o con la cuenta dada de baja | **no se importa**; registro `skipped_without_author` con `email` y `reason` | @juanda, 2026-11-03 |
| `published: 0` | borrador de su autor | #446 y #447 |
| Contenido | el `.elpx`, sin modificar: las imágenes externas siguen enlazadas | #446 |

El cuerpo del artículo viene en HTML en `descriptionStr`. No va a la descripción ni se muestra nunca. `extractTextFromHtml` (`apps/api/src/fts/extract.ts`) lo pasa a texto plano igual que un `.html` subido (sin `script`/`style`, entidades resueltas, espacios compactados, 500 KB como mucho), y se guarda en `resources.extracted_text` con `extraction_status = completed`. Así el artículo se encuentra por su texto (peso D del `search_vector`). Los fragmentos de la búsqueda salen solo de la descripción. El artículo se ve desde su `.elpx`, servido con origen opaco y CSP como cualquier paquete (ADR-0026).

Informe (`informe_ingesta-*.json`): los registros de artículos llevan `kind: "article"`, `totals.articles` cuenta los procesados y `totals.skippedWithoutAuthor` los que no entran por falta de cuenta. Un artículo omitido no es un error: el lote sigue y el código de salida no cambia. Al reimportar, entra si su cuenta ya existe. Lo ya importado se omite y se enlaza como un ODE.

El tipo «Artículo» vive en `RESOURCE_TYPES` (código, no BD), igual que el resto del diccionario: no hace falta migración. Aparece sin más cambios en los filtros y en los formularios de alta y edición. `LEGACY_ARTICLE_RESOURCE_TYPE` está tipado contra el diccionario: si la revisión de #419 cambia o quita la entrada, `check-types` obliga a revisar el importador.

## Roles de usuarios legacy: `editor` en lugar de `author` — 2026-11-03 (issue #507)

Sustituye, para `roles`, las filas de las tablas de mapeo anteriores y la tabla de la adenda de ADR-0037 del 2026-10-27 (#456).

| `roles` | `user.role` |
|---|---|
| `administrator`, `administrador` | `admin` |
| `publicador_certificado`, `-`, vacío o sin rol, `bm_documentalista`, `gestor_de_odes` | `editor` |
| Cualquier otro (`Organization`…) | `editor`, listado en `unknownRoles` |

Con varios roles separados por coma, `admin` gana a `editor`. Nunca `curator`. El mapeo está en `mapLegacyRoles()` (`packages/db/src/legacy-import/users.ts`). `LEGACY_DEFAULT_ROLE` es el rol de quien no trae rol o solo trae roles desconocidos.

### Corrección de lo ya importado (`--fix-roles`)

```
usuarios.json
  └─ import:legacy-users --fix-roles [--dry-run]   (runFixLegacyUserRoles)
       ├─ mapLegacyUser()                          (mapeo vigente del registro)
       └─ fixLegacyUserRole()                      (packages/db/src/repository/legacy-users-import.ts)
            └─ UPDATE user SET role = 'editor', updated_at = now()
               WHERE id = 'legacy-procomun:user:<uid>' AND role = 'author'
```

| Rol actual | Rol del mapeo | Resultado |
|---|---|---|
| `author` | `editor` | `fixed` (en dry-run, `would_fix`) |
| el del mapeo | — | `unchanged` (solo se cuenta) |
| `admin`, `curator`, `reader` u otro | — | `kept`, con el rol actual y el del mapeo |
| `author` | `admin` | `kept`: solo se corrige author → editor |
| sin cuenta con ese ID | — | `not_found` |

Detalle y límites en la adenda de ADR-0037 del 2026-11-03.

## Errores sin datos de la base de datos en informes y consola — 2026-11-03 (revisión del PR #488)

Hasta ahora, los importadores copiaban `error.message` en el informe y en `console.error`. Si el error venía de la base de datos, ese texto llevaba la consulta SQL y sus parámetros (Drizzle: `Failed query: … params: …`). Postgres además puede poner la fila rechazada en `detail` o el propio valor en su mensaje. Al importar usuarios, eso era el correo y el hash de la contraseña. Al importar recursos, los autores, que a veces llevan el correo. Así se incumplía lo que dice ADR-0037: «el hash nunca aparece en el informe ni en los avisos».

`apps/cli/src/import-errors.ts` resume cada error en un código controlado y nunca copia `message`, `detail`, `query` ni `params` de un error de la base de datos:

| `code` | Cuándo | Qué más lleva |
|---|---|---|
| `duplicate_email` | SQLSTATE 23505 en una restricción con `email` en el nombre | `sqlState`, `constraint` |
| `constraint_violation` | Cualquier otro SQLSTATE 23xxx | `sqlState`, `constraint` (solo si es un identificador) |
| `db_error` | Cualquier otro error de la base de datos | `sqlState`, si lo hay |
| `unexpected_error` | Un error que no es de la base de datos en un paso que solo la usa | La clase (`TypeError`…), nunca el mensaje |
| `invalid_record` | El registro de origen no es válido (mapeo o JSON ilegible) | El mensaje propio del importador |
| `import_error` | Fallo del procesado del `.elpx` o del almacenamiento (ZIP no válido, hash repetido) | El mensaje propio del importador |

El error se reconoce como de la base de datos si en algún punto de su cadena de causas (`cause`) lleva `query` y `params` (Drizzle) o un SQLSTATE con `severity` (pg, PGlite, postgres.js; en Bun.SQL el SQLSTATE está en `errno`). El nombre de la restricción sale de `constraint` o `constraint_name`.

En el informe, el registro de error queda así:

- `import:legacy-users` y `--fix-roles`: `{ outcome: "error", index, legacyUid, code, message, sqlState?, constraint? }`. El `legacyUid` permite reintentar el registro. Si falla el mapeo, el mensaje es el del mapeo (`mail ausente o inválido`). Si falla un paso posterior, que solo usa la base de datos, nunca se copia el mensaje.
- `import:legacy-procomun` y `--fix-published`: `{ outcome: "error", externalId, code, message, sqlState?, constraint? }`. Los mensajes propios del procesado se conservan porque sirven para diagnosticar y no salen de la base de datos. El aviso de `search_vector` solo lleva el resumen.

En consola: `[error] registro <n> (uid <uid>): <code> (<restricción>) [SQLSTATE <estado>]: <mensaje>`.

Los dos comandos pasan también por `withoutDbDetails()` los errores que salen de los bucles (por ejemplo, si falla `waitForDb`). Así el manejador general del CLI (`Error: <message>`) tampoco escribe la consulta.

## Importador de itinerarios como colecciones — 2026-11-16 (#432)

Los itinerarios del Procomún antiguo pasan a ser colecciones. El exportador los da todos en un único JSON (un array). Cada registro trae `id`, `titleStr`, `descriptionStr`, `published`, `publicationDate`, `publicatorStr`, `publicatorEmailStr`, los ODE en `itineraryContent` (`idODE` → título) y los artículos en `interestContent` (`id` del artículo → título), además de metadatos que no se usan.

**Orden de ejecución.** Primero usuarios (`import:legacy-users`), luego recursos y artículos (`import:legacy-procomun`) y al final itinerarios (`import:legacy-itineraries`). Los recursos que no estén importados se omiten.

### Mapeo (`packages/db/src/legacy-import/itinerary.ts`, función pura)

| Origen | Destino | Notas |
|---|---|---|
| `id` | `collections.external_id` | Con `import_source = "legacy-procomun"`, el mismo que los recursos. Sin `id`, el registro se bloquea. |
| `titleStr` | `title` | Recortado a 500 caracteres (límite de `validateCollection`). Sin título, se bloquea. |
| `descriptionStr` | `description` | En texto plano: saltos `\r\n` a `\n`, tabuladores y espacios duros a espacio, etiquetas HTML fuera (las de bloque pasan a salto de línea), entidades habituales decodificadas y como mucho una línea en blanco seguida. Recortada a 5000. Si queda vacía, se usa el título, con aviso. El importador de ODE no limpia la descripción: esta limpieza es propia de los itinerarios. |
| `published` | `editorial_status` | `1` → `published`; cualquier otro valor → `draft` (`resolveLegacyPublicationStatus`, el mismo que los recursos). |
| `publicationDate` | `published_at` (columna nueva) | Una fecha no válida se ignora, con aviso. |
| `titleStr` | `slug` | `buildSlug(título)` más 8 caracteres del id, como `createCollection`. Se fija al crear y no cambia al reimportar. |
| `itineraryContent`, `interestContent` | `collection_resources` | Primero los ODE y luego los artículos, cada bloque en el orden del JSON. Un recurso que aparezca en los dos bloques solo entra una vez. Se cruzan por el `external_id` con el que los guarda `import:legacy-procomun`: `idODE` (`es_…`) en los ODE y `id` en los artículos (#446). |
| — | `is_ordered = true` | Ver abajo. |
| `publicatorEmailStr` | `curator_id` | Ver «Propietario». |
| `knowledgeArea`, `labelsStr`, `learningContext`, `educationalDescription` | — | **Se descartan**: las colecciones no tienen esos campos (decisión de #432). El registro del informe lleva en `discardedFields` los que traía con contenido, y `totals.discardedMetadata` los cuenta. |
| `publicatorStr`, `type`, `idDrupal`, `urlDrupal`, `baseItinerary` | — | No se usan. |

**`isOrdered = true`.** Un itinerario es una secuencia de aprendizaje y el exportador conserva el orden: en el itinerario 2 de la issue los ODE no salen ordenados por identificador, sino como la unidad (teoría, presentación, actividad, banco de preguntas y pódcast). Lo que se pierde es cómo estaban intercalados ODE y artículos, porque vienen en dos bloques. Se ponen primero los ODE y el propietario o un curator puede reordenarlos. Si un día hiciera falta el orden exacto, tendría que darlo el exportador. Un límite conocido: `JSON.parse` pone primero las claves que parecen un índice de array (enteros hasta 2^32 − 2). Los `idODE` (`es_…`) y los `id` de Elasticsearch de los artículos no lo son.

### Propietario

- Es la cuenta cuyo correo coincide con `publicatorEmailStr`, sin distinguir mayúsculas ni espacios (`normalizeLegacyPublicatorEmail`, la misma que #508). Se guarda en `collections.curatorId`.
- Se busca con `findLegacyCollectionOwnerAccount` (`packages/db/src/repository/legacy-collections.ts`), con la misma regla que `findLegacyAuthorAccount` de #508. Nunca devuelve el usuario de sistema. Una cuenta bloqueada sí recibe la colección. Una dada de baja no. Una sin verificar tampoco, salvo las que crea el importador de usuarios (`legacy-procomun:user:<uid>`): si no, quien se registre con el correo de un autor antiguo se quedaría con sus colecciones. Cuando #508 llegue a main, esta función se sustituye por la suya.
- Sin cuenta (o sin correo), la colección queda en `draft` a nombre del usuario de sistema del importador (`LEGACY_IMPORT_SYSTEM_USER_ID`) y sale en el informe con `owner: "system"` y el motivo (`no_email`, `no_account`, `deleted_account` o `unverified_account`).
- No se reasigna a un curator. Los permisos del propietario están en la adenda 2026-11-16 de la [ADR-0008](../../negocio/decisiones/0008-modelo-de-autorizacion.md).

### Reimportación (idempotencia)

La clave es `(import_source, external_id)`, con índice único parcial `collections_import_source_external_id_idx` (migración 0022), igual que en `resources`. Al reimportar:

- título, descripción, `published_at` y recursos se toman otra vez del origen. Si nada cambia, el resultado es `unchanged` y no se toca `updated_at`;
- el slug, `is_ordered` y el estado editorial no se tocan: son trabajo editorial;
- el propietario solo cambia si sigue a nombre del sistema y ahora hay cuenta (`owner: "linked"`). En ese caso, si seguía en el borrador forzado por la falta de cuenta, pasa al estado de origen. Un propietario reasignado a mano se respeta (`kept_owner`), con la condición en el propio UPDATE, como `linkLegacyResourceAuthor` de #508;
- cada colección es su propia transacción.

Al reimportar se sustituye la lista de recursos por la del origen. Si alguien añadió recursos a mano a una colección importada, una reimportación los quita. El importador está pensado para la ventana de migración.

### Informe

`informe_itinerarios-[dryrun-]<runId>.json` en `--report-dir` (por defecto `local-data/legacy-import-reports/`). Por registro: `itineraryId`, `outcome` (`created`, `updated`, `unchanged`, `would_create`, `would_update`, `blocked` o `error`), `collectionId`, `owner`, `ownerReason`, `linkedResources`, `missingResources` (`externalId`, `kind` y `reason`: `not_imported` o `deleted`), `discardedFields` y `warnings`.

**Sin correos ni nombres** (decisión de #543). El motivo de «sin propietario» lleva el id del itinerario y el código, nunca el correo. En la base de este cambio no está la opción `--restricted-report` de #508: el correo de los itinerarios sin cuenta no se escribe en ningún sitio. Para buscarlos, se cruza el id del informe con el JSON de origen. Cuando #508 llegue a main, se puede añadir esa opción.

Los errores de la base de datos pasan por `summarizeDbStepError` y `withoutDbDetails`: código, SQLSTATE y restricción, nunca el mensaje.

### Fuera de alcance

- Visitas de los itinerarios: el exportador no las trae (#432). Irán en otra issue.
- Pantalla «Mis colecciones» para el autor: la API ya le deja listar, ver y editar las suyas. La interfaz va en otra issue.
## Informes sin correos e informe restringido — 2026-11-16 (issue #543)

Decisión de #543 (comentario del equipo del 2026-11-16): el informe general no lleva correos. Sustituye, para el informe, lo que dicen arriba la tabla de «Autoría desde `publicatorEmailStr`» (`authorsWithoutAccount` con `email`) y el diagnóstico `sourceEmailWithoutAccount`.

| Fichero | Cuándo | Qué lleva de un recurso sin cuenta de autor |
|---|---|---|
| Informe general (`informe_ingesta-*.json`, `informe_enlace-autores-*.json`) y consola | Siempre | `externalId`, resultado (la lista en la que está) y `reason`; `createdBy` (id de la cuenta) en `sourceEmailWithoutAccount`. Sin correo. |
| Informe restringido | Solo con `--restricted-report <ruta>` | `list`, `externalId`, `email`, `reason` y `createdBy` si lo hay, más un aviso de que lleva datos personales y hay que borrarlo. |

Condiciones del informe restringido (`apps/cli/src/restricted-report.ts`):

- Solo para la importación y `--link-authors`; con otro modo el comando falla.
- La ruta la elige el operador y no puede estar dentro de `--report-dir`: así no viaja con los informes generales.
- Se crea nuevo (`open(..., "wx", 0o600)`), nunca pisa un fichero que exista (podría tener otros permisos o ser un enlace). Se comprueba antes de importar, para no perder el informe al final.
- Sin la opción, el correo no se guarda en ningún sitio: los run (`runImportLegacyProcomun`, `runLinkLegacyAuthors`) solo lo copian si reciben `restrictedEntries`.

Errores de los pasos de autoría (#543, punto 1): `resolveAuthor`, `linkExistingResourceAuthor` y el `catch` de `--link-authors` solo usan la base de datos y su consulta lleva el correo como parámetro. Pasan por `summarizeDbStepError` y dejan `{ outcome: "error", externalId, code, message, sqlState? }`, como el resto (ver «Errores sin datos de la base de datos» arriba). Desaparece `summarizeStepError`, la utilidad propia de #508: `summarizeReindexError` también usa `summarizeDbStepError` y da `fallo al reindexar: <code> [SQLSTATE …]: <mensaje fijo>`.

### Política en la migración real — 2026-12-14 (issue #543)

* **Ubicación (confirmada):** servidor de migración, carpeta de la persona que ejecuta la migración, fuera del directorio de informes generales.
* **Acceso (pendiente):** el fichero es `0600`; el acceso al servidor no da acceso al informe. Falta confirmar si se limita a operadores de migración autorizados.
* **Retención (pendiente):** el borrado manual sin plazo máximo no está validado legalmente; falta el tope que confirme protección de datos.
* Detalle y consecuencias en la [actualización del 2026-12-14 de ADR-0029](../../negocio/decisiones/0029-importador-legacy-procomun-elpx.md).

## Artículos sin autor e informe restringido — 2026-11-16 (issues #446 y #543)

Sustituye, para el informe, la fila «Sin cuenta, sin correo o con la cuenta dada de baja» de «Artículos» (2026-11-03): el registro `skipped_without_author` queda `{ outcome, externalId, kind: "article", reason }`, sin `email`. Con `--restricted-report <ruta>` el correo va al informe restringido con `list: "skipped_without_author"`, en las mismas condiciones que el resto (ver «Informes sin correos e informe restringido»).

Un fallo de la base de datos al guardar el artículo pasa por `summarizeImportError`: los parámetros del INSERT llevan el texto extraído del artículo y el registro de error solo deja `code`, `message` fijo y `sqlState`.

## Revisión de #573 — 2026-11-19

La migración de itinerarios se renumera de `0022_collections_legacy_import` a `0028_collections_legacy_import` para que el migrador la aplique también sobre bases que ya recibieron la 0027.

## Atribución histórica de itinerarios — 2026-11-20 (#616)

La regla de propietario del apartado de itinerarios se actualiza con la atribución por UID de ADR-0029. `import:legacy-itineraries` requiere `--users-file <usuarios.json>`. El correo del itinerario se usa para localizar un único UID en ese volcado y se consulta la cuenta histórica por su ID. Las cuentas bloqueadas conservan su atribución y las dadas de baja se dejan pendientes. El informe general indica `no_legacy_uid` para correos ausentes, `ambiguous_account` para varios UID y `no_account` si falta la cuenta histórica, sin incluir el correo. Las colecciones ya asignadas a una cuenta conservan su propietario al reimportar.

## Metadatos de itinerarios — 2026-11-23 (#615)

Sustituye la fila «`knowledgeArea`, `labelsStr`, `learningContext`, `educationalDescription` — Se descartan» del apartado de itinerarios. Las colecciones ya tienen áreas de conocimiento, palabras clave del catálogo y clasificación educativa, y el importador las rellena como se describe en `epic-001-mvp-recursos-metadatos-minimos/features/collection-metadata/import.md`. `educationalDescription` se añade a la descripción de la colección.

En el informe, `discardedFields` pasa a listar los campos con algún valor que no se ha podido importar, y el nuevo `metadataIssues` da el detalle por campo (`unmatched`, `ambiguous`, `overLimit`, `eleOutsideSpanish`), sin valores de origen. `totals.discardedMetadata` cuenta los registros con incidencias en `knowledgeArea`, `labelsStr` o `learningContext`.

## Visitas de los itinerarios — 2026-12-03 (#574)

El JSON de itinerarios trae el campo `visits`, un entero con las visitas del Procomún antiguo. Se sigue el modelo de ADR-0044 para los recursos: el valor de origen se guarda aparte de las visitas contadas en la plataforma nueva.

- Migración `0039_collection_legacy_view_count`: columna `collections.legacy_view_count INTEGER`, nula en las colecciones existentes.
- Mapeo: `visits` pasa a `legacyViewCount`. Un valor que no sea un entero entre 0 y el máximo de INTEGER se ignora con el aviso «visits no válido: se ignora». Sin el campo, `legacyViewCount` queda nulo y no hay aviso.
- Importador: al crear la colección guarda `legacy_view_count`. Al reimportar solo lo actualiza si el origen trae otro valor, sin tocar `view_count` ni `updated_at`. Si el JSON no trae el campo, conserva el valor ya importado. Un cambio de visitas cuenta como actualización en el informe.
- Lectura: la ficha pública (`getCollectionBySlug`) y la respuesta de `POST /collections/:slug/view` devuelven `view_count + coalesce(legacy_view_count, 0)`.

## Miniaturas de los artículos con ruta relativa — 2026-12-03 (#521)

- La `preview` de los artículos es una ruta relativa al portal (`/sites/default/files/articulos/...`). El equipo del Procomún confirma que la base es `https://procomun.intef.es` y que, si el portal cambia de dominio, las rutas se mantienen.
- `mapLegacyRecord` resuelve contra esa base solo las rutas que empiezan por una barra. No resuelve las relativas al protocolo (`//host/...`) ni las que no empiezan por barra. La base se puede cambiar con `--legacy-base-url` o `LEGACY_PROCOMUN_BASE_URL`, y tiene que ser un origen http(s) sin ruta ni credenciales.
- `copyLegacyPreviewImage` admite `procomun.intef.es` además de `ode.educacion.es` y, con `extraHosts`, el host de la base configurada, también en las redirecciones. Se mantienen el límite de tamaño y la detección del tipo por los primeros bytes.
- Si la descarga falla, el artículo entra sin miniatura y el informe lo avisa, como en #409.

## Visitas de los recursos y artículos — 2026-12-09 (#645)

El JSON de recursos (ODE) y artículos (POST) trae el campo `visits`, un entero con las visitas del Procomún antiguo. Se guarda aparte de las contadas en la plataforma nueva, como en ADR-0044 (#421) y en los itinerarios (#574).

- Mapeo: `visits` pasa a `legacyViewCount`. Un valor que no sea un entero entre 0 y el máximo de INTEGER se ignora con el aviso «visits no válido: se ignora», sin bloquear el registro. Sin el campo queda nulo y no hay aviso.
- Alta: `importLegacyResourceWithElpx` guarda `resource_view_counts.legacy_view_count`, como ya hacía desde #421.
- Reimportación: en un recurso ya importado, `setLegacyResourceViewCount` solo cambia `legacy_view_count` si el origen trae otro valor. No toca `view_count` (las visitas contadas aquí) ni `resources.updated_at`. Si el JSON no trae el campo, conserva el valor importado. Así se rellenan también los recursos importados antes de que el exportador diera las visitas.
- Informe: `totals.legacyViewsUpdated` cuenta los ya importados cuyas visitas cambian (en seco, los que cambiarían), y cada registro omitido lleva `legacyViews` (`updated`, `would_update` o `unchanged`).

## Sello de los certificados ya importados — 2026-12-03 (#662)

Instrucciones de `import:legacy-procomun --mark-certified --source-dir <ruta>`:

1. Ejecutar con `--dry-run --report-dir <ruta>` y abrir el informe `sello-certificados`.
2. Revisar en el informe `sello-certificados` los registros `would_mark` antes de la ejecución real.
3. Lo anterior a la migración 0037 que no dejó marca (cambiar solo etiquetas o quitar un adjunto) no se detecta. El criterio para esos candidatos está pendiente de acordar en #662.
4. Ejecutar sin `--dry-run`. `marked` cuenta solo las filas que el `UPDATE` selló; lo editado entre el ensayo y la ejecución sale como `edited`. Repetir el comando no cambia los sellos existentes.

Detalle en ADR-0049, adenda 2026-12-03.

## Orden de importación con las comunidades — 2026-12-09

Las comunidades (#495, épica 006 F4) se importan las últimas, porque enlazan con todo lo anterior:

1. Usuarios (`import:legacy-users`, #488).
2. ODE y artículos (`import:legacy-procomun`, #517).
3. Itinerarios (`import:legacy-itineraries`, #432).
4. Comunidades (`import:legacy-communities`, #495).

Si algo falta al importar una comunidad, la relación queda pendiente y se aplica al reimportar después de traer lo que faltaba. Detalle en `docs/epics/epic-006-comunidades/design.md`, «Implementación de F4».

## 2026-12-11 · Curación de áreas (#448, ADR-0045)

Tras importar recursos, ejecutar `bun apps/cli/src/index.ts catalog:legacy-areas`. El informe JSON cuenta recursos nuevos procesados, sin origen, pendientes, asociaciones propuestas y recursos ya procesados. Añadir `--apply` tras revisarlo. Lee lotes de 200 y confirma por recurso. Una interrupción permite continuar con la misma orden.

La migración 0042 conserva una copia de las materias de resource_subjects y registra la última revisión. Los límites de la importación original siguen vigentes, incluido el máximo de 255 caracteres por materia. Se reconocen las denominaciones de la semilla por su id estable y las equivalencias de #448. Una categoría creada después no entra en el cruce automáticamente. Se respetan las selecciones existentes. Si hay más de tres equivalencias se deja la elección al equipo editorial. No se asignan familias profesionales.

En Administración → Áreas de conocimiento → Revisar recursos importados se filtra por título o motivo. Guardar con motivo mantiene el recurso pendiente. Sin motivo se exige al menos un área. La ruta de escritura registra la cuenta de sesión y aplica la regla del sello cuando cambia la selección. Los pendientes se consultan en páginas de 20. No se ofrecen datos del revisor en la ficha pública.

## 2026-12-17 · Cierre concurrente y áreas obligatorias en la cola de curación (#755)

- Todo guardado de la cola, también cerrar la revisión o dejar solo un motivo, lleva la base que se abrió: `expectedAreas` y `expectedReviewedAt` (`null` si nadie la había guardado). Con el recurso bloqueado (`FOR UPDATE`), el servidor compara esa base con las áreas y el `reviewed_at` vigentes. Si no coinciden responde 409 con las áreas, el motivo y la versión actuales, y el formulario ofrece recargar la revisión. Sin base responde 400 y pide recargar.
- Un cambio de áreas desde la cola aplica la misma regla que la edición habitual (`validateResourceUpdateForStatus`): no se puede dejar sin áreas un recurso en revisión o publicado que ya las tenía. Un importado que sigue sin clasificar puede quedar pendiente, y un borrador puede vaciarlas.
- Las comprobaciones se hacen antes de escribir y dentro de la misma transacción: un rechazo no cambia el recurso ni la revisión.
- No hace falta migración: `reviewed_at` ya existía (0042) y sirve de versión de la revisión.

## Acceso y retención del informe restringido — 2026-12-21 (issue #543)

Sustituye los puntos «Acceso (pendiente)» y «Retención (pendiente)» de «Política en la migración real — 2026-12-14». Respuesta de Producto (Juanda, INTEF) en #543 el 2026-12-21.

* **Acceso:** operadores autorizados del servidor de migración. El fichero sigue siendo `0600` (`open(..., "wx", 0o600)` y `chmod`): lo leen el usuario que ejecutó la migración y los operadores con acceso de administración (root o `sudo`). No se cambian permisos ni código. La aplicación no lo publica; no va a carpetas compartidas, correo, GitHub ni artefactos de CI.
* **Ubicación:** sin cambios (#744): servidor de migración, carpeta de quien la ejecuta y fuera de `--report-dir`. Si esa carpeta no existe, el importador la crea con `0700`; si existe, no toca sus permisos.
* **Finalidad:** localizar las cuentas que faltan para los recursos a nombre del sistema (#508) y los artículos sin autor (#517).
* **Retención:** 30 días como máximo desde la migración definitiva de producción, cuya fecha se anota en el acta. Antes, si las incidencias ya están resueltas.
* **Borrado manual:** `ls -l <carpeta>`, `rm` de los informes restringidos, revisar las copias del operador y las copias de seguridad, comprobar con `find <carpeta> -name '<patrón>'` que no queda ninguno y anotar en el acta quién y cuándo. Comandos en el README.
* Es una aprobación operativa de Producto, no una validación jurídica de la responsable de protección de datos (revisión legal de plazos en #504). Detalle en la actualización del 2026-12-21 de ADR-0029.

## 2026-12-21 · Catálogo de tipos de recurso y simulación de la reclasificación (#793)

Implementa la decisión de #594. El detalle de reglas y motivos está en la adenda de ADR-0029 del mismo día.

- **Catálogo** (`packages/db/src/resource-types.ts`): `RESOURCE_TYPES` son los siete tipos seleccionables, con definición y correspondencia LRMI (`LRMI_LEARNING_RESOURCE_TYPES`); `LEGACY_RESOURCE_TYPES`, los once anteriores, válidos y visibles hasta la reclasificación; `ALL_RESOURCE_TYPES`, los dos juntos para filtros, etiquetas e informes. Los formularios de alta y edición (`resource-form-options.ts`) ofrecen solo los siete. Si el recurso ya tiene un tipo anterior, se mantiene como primera opción. Los valores por defecto pasan a `material-de-consulta` (formulario vacío) y `actividad-didactica` (borrador creado desde un `.elpx`).
- **Clasificador** (`packages/db/src/legacy-import/resource-type-classifier.ts`): función pura que devuelve `{ status, type?, reason, rule, matchedValues, unknownValues, originalValues }`. Motivos de pendiente: `missing`, `insufficient`, `conflicting`, `unknown_value`. Reglas: `article`, `unconditional`, `combined`, `no_values`, `unknown_value`, `format_or_technology_only`, `methodology_only`, `ambiguous_conditional`, `conflicting_values`. La metodología («Basado en proyectos», «Aprendizaje basado en problemas», `real project`) no cuenta para el cruce de tipos: solo se anota. Reutiliza `normalizeKey` del diccionario actual y le añade la reparación de mojibake (ida y vuelta Latin-1 → UTF-8 solo si da UTF-8 válido).
- **Simulación** (`apps/cli/src/commands/simulate-legacy-resource-types.ts`): recorre los `.json` uno a uno con `findLegacyJsonFiles` e `iterateResolvedPairs` del importador. Solo guarda contadores, el conjunto de identificadores vistos y muestras acotadas. Escribe `informe_simulacion-tipos-<runId>.json` y `.txt` en `--report-dir`. Con `--compare-db` consulta la base por lotes de 500 identificadores, dentro de una transacción `READ ONLY`.
- Sin cambios en `resource-type-map.ts` (salvo exportar `normalizeKey`) ni en lo que asigna el importador.
