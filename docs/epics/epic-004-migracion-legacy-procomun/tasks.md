# Tasks — Épica 004: importador de recursos legacy Procomún (.elpx)

## Estado
En desarrollo

## Fase 0 — Prerrequisitos
- [x] Corregir `METADATA_KEYS` en `packages/db/src/elpx-metadata.ts` (`pp_license`→license, `pp_lang`→language).
- [x] Endurecer `apps/api/src/services/elpx-fixtures.unit.test.ts` para exigir `license`/`language` no vacíos en todos los fixtures reales.
- [x] Añadir índice único parcial `(import_source, external_id)` a `resources` (schema Drizzle + `setup.ts` + migración `0004_resources_import_dedup_index.sql`).
- [x] Registrar ADR-0029 y actualizar `decision-log.yaml`.
- [x] Crear esta épica (`requirements.md`, `design.md`, `tasks.md`, `validation.md`).

## Fase 1 — Piloto (9 ejemplos de `ode-export/`)
- [x] Copiar fixtures versionadas: JSON a `packages/db/src/test-fixtures/legacy-procomun/`, `.elpx` a `apps/api/src/test-fixtures/elpx/` y (para el test de integración del CLI) a `apps/cli/src/test-fixtures/legacy-procomun/`. **Anonimizadas** (nombres/emails reales de docentes sustituidos por valores sintéticos, incluido el `pp_author` embebido en el ZIP de `1615293421477.elpx`) — ver nota de gobernanza de datos más abajo.
- [x] Implementar `packages/db/src/legacy-import/types.ts`.
- [x] Implementar `normalize-license.ts` + `.unit.test.ts`.
- [x] Implementar `normalize-language.ts` + `.unit.test.ts`.
- [x] Implementar `resource-type-map.ts` + `.unit.test.ts`.
- [x] Implementar `field-mapper.ts` + `.unit.test.ts` (orquesta los normalizadores, ambas generaciones de JSON).
- [x] Implementar `system-user.ts` + `.unit.test.ts` (usuario de sistema para `upload_sessions.ownerId`).
- [x] Implementar `packages/db/src/repository/legacy-import.ts` (`findLegacyResourceByExternalId`, `importLegacyResourceWithElpx`), test en `packages/db/src/repository.unit.test.ts`.
- [x] Implementar `apps/cli/src/commands/import-legacy-procomun.ts` (+ `.unit.test.ts` + `.integration.test.ts`), registrado en `apps/cli/src/index.ts` como `import:legacy-procomun`.
- [x] `bun test` en verde en `packages/db`, `apps/api`, `apps/cli` (783/783 tests del monorepo).
- [x] `bun run scripts/check-test-files.ts` sin incidencias sobre archivos nuevos.
- [x] Ejecutar `--dry-run` sobre los 9 ejemplos reales, revisar `informe_ingesta.json`: 8 importables, 1 bloqueado (licencia inválida), 0 errores.
- [x] Ejecución real sobre los 9 ejemplos (entorno temporal aislado en `/tmp`, nunca persistido ni comprometido a git): 8 recursos importados con `hasPreview: true`, licencias/idiomas correctos, tamaños de `.elpx` coincidentes con el origen. Entorno temporal eliminado tras la verificación.
- [x] Registrar resultados en `validation.md`.

### Nota de gobernanza de datos (2026-07-10)
Los JSON/`.elpx` de `ode-export/` contienen datos personales reales (nombres y emails de docentes). Antes de versionar cualquier fixture en git se pidió confirmación explícita al usuario, que optó por anonimizar. Se sustituyeron los campos `publicatorStr`/`publicatorNameStr`/`publicatorEmailStr`/`authorStr`/`lifecycleContributeStr` en los 4 JSON de fixtures, y el `pp_author` + referencias en `index.html`/`content/html/*.html` dentro del `.elpx` `1615293421477` (re-empaquetado con `zip`, verificado contra el pipeline real de `parseElpxMetadata`/`processElpxUpload` antes de sustituir el fixture). La ejecución real del importador sobre los 9 ejemplos originales (no anonimizados) se hizo solo en un entorno temporal en `/tmp`, con autorización explícita del usuario, y se eliminó por completo al terminar.

## Fase 2 — Muestreo ampliado (condicionada a disponibilidad de más datos de INTEF)
- [ ] Repetir el piloto con `--limit` incremental (100 → 1.000 → 10.000) si INTEF facilita más ejemplos.
- [ ] Medir tasas de error/warning antes de comprometerse al volumen completo.

## Fase 3 — Volumen real (condicionada a decisiones de negocio F2-08/F2-09 con INTEF)
- [ ] Ejecución por lotes con checkpoints de progreso.
- [ ] Disponibilidad de comando de rollback por `runId`.
- [ ] Ejecución sobre el dataset completo (~78.800 ODEs).

## Documentación
- [x] Actualizar `docs/producto/roadmap.md` (fila "Migración desde Procomún").
- [x] Actualizar `status.yaml` con la tarea de esta épica (`T-2026-07-10-001`).

## Ampliación — importador de usuarios legacy (2026-08-06)
- [x] Analizar el formato real `exportados-usuarios/usuarios.json` (array de objetos Drupal).
- [x] Implementar el mapeo puro y validado de usuarios legacy, sin contraseñas ni asociaciones de recursos.
- [x] Implementar persistencia idempotente por UID namespaced y omisión segura ante colisión de correo.
- [x] Registrar `import:legacy-users` con `--source-file`, `--dry-run`, `--limit` e informe.
- [x] Añadir pruebas unitarias del mapeo, persistencia, ejecución de lote y registro del CLI.
- [x] Ejecutar pruebas automatizadas y comprobar la paridad archivo–test.
- [x] Ejecutar `--dry-run --limit 4` sobre el JSON exportado facilitado, en PGlite e informe aislados en `/tmp`.
- [ ] Ejecutar un piloto autorizado sobre un extracto representativo y definir el procedimiento de activación/restablecimiento de cuentas.

### Actualización de política de rol (2026-08-06)
- [x] Asignar el rol `editor` a todos los usuarios importados e ignorar los privilegios Drupal de origen.

### Corrección de política de rol (2026-08-06)
- [x] Restaurar el mapeo controlado `administrator` → `admin`; todos los demás usuarios quedan como `editor`.

### Cierre de PGlite en CLI (2026-08-06)
- [x] Cerrar PGlite explícitamente tras escribir el informe para evitar abortos del runtime al terminar.

### Correcciones de revisión del PR #309 (2026-08-07)
- [x] Hacer que `--dry-run` consulte los conflictos existentes y detecte ID/correo duplicados dentro del propio lote.
- [x] Normalizar emails en los flujos de creación y garantizar su unicidad sin distinción de mayúsculas mediante `lower(email)`.
- [x] Distinguir inserciones propias de conflictos concurrentes con `RETURNING`.

### Segunda revisión del PR #309 (2026-08-12)
- [x] Registrar la migración `0006_user_email_case_insensitive` en el journal de Drizzle y bloquear el despliegue si existen correos que solo difieren en mayúsculas/minúsculas.
- [x] Cerrar PGlite en `finally` también ante fallo de lectura, conexión o escritura del informe.
- [x] Separar `wouldImport` de `imported` y mostrar `importables` en `--dry-run`.

### Seguimiento de CI del PR #309 (2026-08-12)
- [x] Formatear con Biome el snapshot de Drizzle `0004_snapshot.json` para que respete la indentación configurada y no bloquee `make lint`.

## Propuesta de perfil de usuarios legacy — 2026-08-06 (issue #312)

- [x] Inventariar los grupos de campos presentes en `exportados-usuarios/usuarios.json` sin incorporar datos personales de ejemplo en la documentación.
- [x] Proponer ADR-0037 con la clasificación de campos, modelo lógico, reglas de migración y exclusiones de privacidad.
- [ ] Obtener la aceptación de ADR-0037 por Producto, Arquitectura, Metadatos y Seguridad/Privacidad.
- [ ] Crear la feature de implementación (migración Drizzle, validadores, controles de visibilidad, CLI idempotente e informe sin PII) solo tras la aceptación.

### Adenda de revisión ADR-0037 — 2026-08-12

- [x] Precisar que `display_name`, `bio` e `image` del legado pertenecen a `user_profile` y permanecen privados por defecto; `user` no alimenta representaciones públicas de autor.
- [x] Definir procedencia por campo y rollback por `migration_batch_id` que no sobrescribe ediciones posteriores.
- [x] Fijar política de reimportación: `null` se omite y los cambios de origen o usuarios existentes no se sobrescriben.
- [x] Corregir en GitHub la descripción del PR #315 y el comentario de la issue #312 para que mencionen ADR-0037.

## Estado de publicación del origen — 2026-10-22 (issue #447)

- [x] Leer `published` del JSON: 1 publica; 0, ausente o desconocido entra como borrador, con aviso si no es 0 ni 1.
- [x] Guardar en el informe el estado asignado y el valor recibido (`editorialStatus`, `sourcePublished`, `totals.importedAsDraft`).
- [x] Corrección única `--fix-published` con `--dry-run`, que no toca recursos con decisión editorial posterior.
- [x] Tests de mapeo, repositorio e integración; ADR-0029 y README actualizados.
- [ ] Ejecutar `--fix-published --dry-run` sobre el directorio de exportación real, revisar el informe y lanzar la corrección.
- [ ] Valorar si la previsualización por hash debe comprobar el estado del recurso.

## Idioma sin valor por defecto — 2026-10-26 (issue #473)

- [x] `normalizeLanguage()` devuelve `null` en vez de `"es"` y normaliza `va` a `ca`.
- [x] El idioma sale solo de `generalLanguageStr`; `educationalLanguageStr` ya no lo sustituye.
- [x] `resources.language` admite `null` (migración 0016 y `setup.ts`); el editor no preselecciona «Español» si falta.
- [x] Corrección única `--fix-language` con `--dry-run`, que solo toca recursos que siguen en `"es"`.
- [x] Tests de normalización, mapeo, migración, ficha e integración; ADR-0029 y README actualizados.
- [ ] Ejecutar `--fix-language --dry-run` sobre el directorio de exportación real, revisar el informe y lanzar la corrección.

## Revisión del PR #475 — 2026-11-03 (issue #473)

- [x] El detalle de una colección oculta el idioma vacío en lugar de romper con `language = null`; `CollectionResourceRecord.language` es `string | null`.
- [x] Tipos de recomendados (`RelatedResource`, `RelatedResourceCard`, `SignalRow`) y `ResourceMetadata` con `language: string | null`.
- [x] El `.elpx` generado desde los ficheros de un recurso sin idioma deja `lom_general_language` vacío en vez de `es`.
- [x] Tests de regresión: detalle de colección, recomendados, búsqueda FTS y generador `.elpx`.
- [ ] Decidir si el alta manual (`NuevoPage`, `POST /api/admin/resources/draft`) debe seguir proponiendo «Español» por defecto.
- [ ] Retirar `ResourceEditorIsland`, `ResourceFormIsland`, `catalog-controller.ts` y `elpx-export.ts`, que no se usan en producción y aún suponen `"es"`.

## Importador de usuarios — 2026-10-27 (issue #456)

- [x] Roles según la tabla de la issue (varios separados por coma: gana el de más permisos; desconocidos como `author` y listados en `unknownRoles` del informe). Nunca `curator`.
- [x] Los bloqueados (`status: 0`) se descartan sin crearlos y se cuentan en el informe (`discardedBlocked`).
- [x] Nombre visible con nombre y apellidos; `name` (correo) no se muestra.
- [x] Perfil en `user_profile` (migración 0017): país, localidad, centro y su web, «sobre mí», web y redes. Sin DNI, nacimiento, sexo, estudios ni ocupación.
- [x] Hash antiguo (`$2y$`, `$S$`) verificado en el login y sustituido por scrypt tras entrar. Tests con vectores generados con PHP e integración con better-auth.
- [x] Reimportación sin sobrescritura; completa contraseña y perfil de cuentas creadas por la primera versión (#309).
- [x] Adenda de ADR-0037.
- [ ] Enlazar ODE, artículos e itinerarios con su propietario por correo (`publicatorEmailStr` en los ODE).
- [ ] Fotos de perfil (`sites/default/files/...`, descargadas de https://procomun.intef.es/).
- [ ] Visibilidad por campo de `user_profile` cuando haya una pantalla que lo publique.

### Estado «bloqueado» — 2026-10-27 (issue #456, cambio de requisito)

- [x] Los status 0 se importan bloqueados (sustituye al descarte); reimportar no cambia el estado.
- [x] «Bloqueado» único: `is_active = false` + `banned`; cierra sesiones, rechaza tokens y el inicio de sesión (403 `BANNED_USER`).
- [x] «Bloquear/Desbloquear» en la administración; no se puede bloquear la propia cuenta.
- [x] Mensaje de cuenta bloqueada en la pantalla de acceso en los cinco idiomas.

## Autoría de los recursos importados — 2026-11-03 (issue #456)

- [x] Leer `publicatorEmailStr` (sin espacios ni mayúsculas) y asignar el recurso a la cuenta con ese correo (`resources.created_by`). Sin tocar `author`, `otherAuthors` ni `publisher`.
- [x] Sin cuenta: a nombre del sistema como hasta ahora y en `authorsWithoutAccount` del informe, sin fallar el lote.
- [x] Reimportar enlaza lo ya importado si la cuenta ya existe; nunca pisa un creador real.
- [x] `--link-authors --source-dir <ruta> [--dry-run]`, que solo lee los `.json`.
- [x] Tests de mapeo, repositorio, comando e integración; ADR-0029, diseño y README actualizados.
- [ ] Tras importar los usuarios (#488), ejecutar `--link-authors --dry-run` sobre la exportación real y revisar `authorsWithoutAccount` con el equipo del Procomún antiguo.
- [ ] Reutilizar la búsqueda por correo en los importadores de artículos (#446) e itinerarios (#432).

## Artículos — 2026-11-03 (issue #446)

- [x] Reproducir el bloqueo con un test: los artículos (`type: "POST"`) no traen licencia y quedaban `blocked` con `Licencia no reconocida: ""`.
- [x] Reconocer los artículos y aplicarles la licencia por defecto (`DEFAULT_LICENSE`, con aviso), el tipo «Artículo», la descripción «Artículo relacionado con <título>» y `publicatorStr` como autor en texto.
- [x] Añadir «Artículo» (`articulo`) al diccionario de tipos de recurso (`RESOURCE_TYPES`) y anotarlo en `docs/casos/tipos-de-recurso/` para #419.
- [x] Asignar cada artículo a la cuenta de su `publicatorEmailStr` con la búsqueda de #456. Sin cuenta, no se importa y el informe lo lista (`skipped_without_author`). Queda reutilizarla en los itinerarios (#432).
- [x] Los artículos con `published: 0` entran como borrador de su autor.
- [x] Guardar el texto plano del cuerpo para la búsqueda, con la misma limpieza que un `.html` subido. El `.elpx` no se toca: las imágenes externas siguen enlazadas.
- [x] Tests de mapeo, repositorio, comando e integración. Prueba con los cuatro artículos adjuntos a la issue.
- [ ] Ejecutar `--dry-run` sobre la exportación real de artículos, después de importar los usuarios (#488), y revisar `skipped_without_author` con el equipo del Procomún antiguo.
- [ ] Decidir si las miniaturas de los artículos se copian. Hoy llegan como ruta relativa del Drupal antiguo (`/files/articulos/...`, `/sites/default/files/articulos/...`) y se descartan con aviso. Copiarlas exige admitir `procomun.intef.es` en `legacy-preview-image.ts` (#409, #472).
- [ ] Deuda: los formularios de alta y edición siguen escribiendo `"cc-by"` a mano en lugar de usar `DEFAULT_LICENSE`.

## Usuarios como `editor` — 2026-11-03 (issue #507, corrige #456)

- [x] Lo que daba `author` (sin rol, `-`, `bm_documentalista`, `gestor_de_odes`) da `editor`. Los roles desconocidos (`Organization`…) también, y siguen en `unknownRoles`.
- [x] `admin` sin cambios y por encima de `editor` con varios roles. Nunca `curator`.
- [x] `import:legacy-users --fix-roles --source-file <usuarios.json> [--dry-run]`: author → editor solo en cuentas `legacy-procomun:user:<uid>`, sin tocar admin, curator ni otros roles. Conserva bloqueo, credenciales, perfil y recursos. Se puede repetir y deja informe (`informe_usuarios-correccion-roles-*.json`).
- [x] Tests de la tabla, los desconocidos, la precedencia con varios roles y la corrección (repetible, solo legacy, admin/curator intactos, bloqueo conservado).
- [x] Adenda de ADR-0037 del 2026-11-03.
- [ ] Lanzar `--fix-roles --dry-run` en cada base ya cargada con #488, revisar los `kept` y aplicar la corrección.

## Errores sin datos de la base de datos — 2026-11-03 (revisión del PR #488)

- [x] `apps/cli/src/import-errors.ts`: códigos `duplicate_email`, `constraint_violation` (con el nombre de la restricción), `db_error`, `unexpected_error`, `invalid_record` e `import_error`, con el SQLSTATE. Nunca copia `message`, `detail`, `query` ni `params` de un error de la base de datos.
- [x] `import:legacy-users` y `--fix-roles`: el registro de error lleva `legacyUid`, código y mensaje controlado. Lo mismo en la consola.
- [x] `import:legacy-procomun` y `--fix-published`: lo mismo para el registro de error y el aviso de `search_vector`. Se conservan los mensajes propios del procesado del `.elpx`.
- [x] Los errores que salen de los bucles de ambos comandos llegan al manejador del CLI sin la consulta.
- [x] Tests con fallos reales en PGlite: una restricción CHECK y un trigger que rechazan la credencial (con un hash sintético), un trigger en `--fix-roles` y un error de Drizzle con un correo como parámetro en el importador de recursos. Se comprueba que ni el informe ni la consola llevan el valor.

## Migración de perfil renumerada — 2026-11-11 (puesta al día de #488 con main)

- [x] `0017_user_profile` pasa a `0019_user_profile` (idx 15), detrás de la `0018_elpx_has_screenshot` de #471, que llegó antes a main. Donde arriba dice «migración 0017», ahora es la 0019.

## Revisión de #488 — 2026-11-16 (hash heredado y logs)

- [x] La sustitución del hash heredado tras el inicio de sesión es un UPDATE condicional y atómico de la cuenta de credenciales (`WHERE id = ? AND password = <hash verificado>`, `replaceLegacyPasswordHash`). Un restablecimiento intercalado entre la lectura y la escritura ya no se pisa con el hash de la contraseña antigua. Regresión de integración con better-auth y unitaria sobre PGlite.
- [x] Si la sustitución falla, el log lleva un mensaje fijo con un código controlado y el SQLSTATE; nunca el error, su mensaje, la consulta, los parámetros ni las causas. El inicio de sesión sigue siendo válido. Regresión con un trigger que falla con un marcador y el hash en el mensaje.
- [x] `describeDbError` y `summarizeDbStepError` pasan a `@procomun/db/db-errors`, compartidas por la API y los importadores; `apps/cli/src/import-errors.ts` las reexporta.
- [x] Revisión del 2026-11-08 (journal con la 0017 y la 0018 fundidas, test de migraciones sin cerrar): resuelta en 733e4fe0. Verificado en la punta: el journal no tiene claves repetidas, los idx son únicos y la 0019 tiene el `when` mayor, y el migrador de Drizzle aplica solo la 0019 sobre una base con las 15 migraciones de main registradas.

## Importador de itinerarios como colecciones — 2026-11-16 (#432)

- [x] Migración `0022_collections_legacy_import`: `collections.import_source`, `external_id` y `published_at`, con índice único parcial `(import_source, external_id)`. Esquema Drizzle, `createTables` y tests de migraciones (journal, idempotencia, base previa).
- [x] Mapeo puro `mapLegacyItinerary` y limpieza de la descripción `cleanLegacyItineraryDescription` (`packages/db/src/legacy-import/itinerary.ts`).
- [x] `normalizeLegacyPublicatorEmail` copiado tal cual de #508 (`publicator-email.ts` y su test), para que el merge con #508 no choque.
- [x] Repositorio `legacy-collections.ts`: `findLegacyCollectionOwnerAccount` e `importLegacyCollection` (crear, actualizar sin duplicar, `unchanged`, propietario reasignado a mano respetado, enlace al aparecer la cuenta, recursos omitidos con motivo).
- [x] CLI `import:legacy-itineraries --source-file <itinerarios.json> [--dry-run] [--limit <n>] [--only <id>] [--report-dir <ruta>]`, registrado en `apps/cli/src/index.ts` y en la ayuda.
- [x] Informe sin correos ni nombres, con el recuento de metadatos descartados.
- [x] Permisos de la API para el propietario author o editor (adenda de la ADR-0008).
- [x] Test de integración con el `itinerarios.json` real (anonimizado) en `apps/cli/src/test-fixtures/legacy-itineraries/`.
- [ ] Cuando #508 llegue a main: sustituir `findLegacyCollectionOwnerAccount` por `findLegacyAuthorAccount` y valorar `--restricted-report` para los itinerarios sin cuenta.
- [ ] Issue aparte: visitas de los itinerarios (el exportador no las trae).
- [ ] Issue aparte: pantalla «Mis colecciones» para el autor no curator.
## Informes sin correos e informe restringido — 2026-11-16 (issue #543)

- [x] `authorsWithoutAccount` y `sourceEmailWithoutAccount` sin `email` en el informe general de la importación y de `--link-authors`.
- [x] `--restricted-report <ruta>`: informe aparte con el correo, permisos 0600, fuera de `--report-dir`, sin pisar otro fichero y solo para la importación y `--link-authors`.
- [x] Los errores de `resolveAuthor`, `linkExistingResourceAuthor` y `--link-authors` pasan por `summarizeDbStepError`. `summarizeStepError` se retira y `summarizeReindexError` usa la misma utilidad.
- [x] Tests: informe general serializado sin correos, informe restringido con su contenido y sus permisos, errores reales de Drizzle con el correo como parámetro.
- [x] README, diseño y ADR-0029 con la garantía: el informe general no lleva datos personales; el restringido sí y hay que borrarlo al terminar.
- [ ] Decidir dónde se guarda el informe restringido en la migración real, quién accede y cuándo se borra (#543).

## Política del informe restringido en la migración real — 2026-12-14 (issue #543)

- [x] Ubicación confirmada: servidor de migración, carpeta de quien ejecuta la migración y fuera del directorio de informes generales.
- [ ] Acceso: aclarar si «cualquier persona con acceso al servidor» significa operadores de migración explícitamente autorizados. El fichero es `0600`: el acceso al servidor no da acceso al informe.
- [ ] Retención: el borrado manual sin plazo máximo no está validado legalmente; falta el tope que confirme protección de datos (propuesta: 30 días tras la migración definitiva).
- [x] README, ADR-0029 y diseño de la épica con la ubicación confirmada y las dos preguntas abiertas.

## Artículos sin autor e informe restringido — 2026-11-16 (issues #446 y #543)

- [x] `skipped_without_author` sin `email` en el informe general; el correo va a la lista restringida con `list: "skipped_without_author"`.
- [x] Test con un error real de Drizzle cuyos parámetros llevan el texto del artículo y el correo: el informe y la consola no los llevan.
- [x] README y diseño actualizados.

## Revisión de #573 — 2026-11-19

- [x] El listado de recursos de la colección aplica los permisos de lectura antes de paginar.
- [x] El importador conserva entidades numéricas inválidas, aísla fallos de mapeo y omite los valores de publicación inválidos del informe.
- [x] La migración de itinerarios se renumera de 0022 a 0028 y se aplica después de la 0027 ya integrada en main. Prueba con el migrador sobre una base que ya tiene la 0027.

## Perfil ampliado editable — 2026-11-16 (issue #533)

- [x] `/perfil` edita país, localidad, centro y su web, web personal y redes. Privado hasta #504: solo lo devuelve `GET /api/v1/users/me/profile` a su dueño.
- [x] El «Sobre mí» queda solo en `user_profile.about`. La migración 0023 le pasa `user.bio` (prevalece sobre el importado) y borra la columna.
- [x] El servidor valida nombre (obligatorio), «Sobre mí», país, webs y longitudes, también en la administración de usuarios.
- [ ] Mostrar en la ficha pública del autor (#487) lo que decida #504.

### Revisión de #586 — 2026-11-18

- [x] `/perfil` envía solo lo que cambia: un fallo al leer el perfil no vacía la bio ni los datos ampliados, y un país importado como `XK` no impide guardar el nombre.
- [x] La administración solo ve el «Sobre mí» escrito en la plataforma nueva (`about_edited_at`). Ampliarlo al importado queda para #504.
- [x] El `PATCH` del perfil propio guarda todo en una transacción.
- [x] Prueba con el migrador de drizzle: la 0023 copia la bio antes de borrar `user.bio`.
- [x] Caché de Inlang fuera de Git (`.gitignore`).

## Atribución histórica por UID — 2026-11-19 (#600)

- [x] Exigir el volcado en importación y reenlace, resolver por UID y registrar el motivo sin correo en el informe general.
- [x] Documentar el tratamiento de los artículos pendientes y cubrir con pruebas el correo reasignado fuera del volcado.

## Seguimiento de la atribución de itinerarios — 2026-11-20 (#616)

- [x] Sustituir la búsqueda por correo actual por el UID del volcado, reutilizando la atribución de #600.
- [x] Documentar la opción obligatoria `--users-file` y cubrir correo reasignado, UID ambiguo y cuenta bloqueada.

## Gestión de itinerarios propios — 2026-11-21 (#575)

- [x] Mostrar «Mis colecciones» en el perfil de los autores y editores que tienen colecciones. El acceso directo a la pestaña comprueba la misma condición.
- [x] Reutilizar el editor del backoffice con las reglas de propiedad y transición de la ADR-0008. El propietario puede editar los datos, gestionar los recursos y enviar a revisión un borrador.
- [x] Traducir la pestaña y los controles compartidos en los cinco idiomas. Añadir pruebas de navegación y acciones por rol en Chromium y una regresión unitaria para los controles de alta y baja.

## Revisión de la PR #624 — 2026-11-24 (#575)

- [x] El buscador de recursos muestra los resultados propios y los del catálogo público sin recortar la unión.
- [x] `listResources` rechaza ante un error HTTP, así que un fallo del catálogo no vacía los resultados propios.
- [x] La prueba E2E de permisos comprueba la ausencia del selector de estado por su nombre accesible.

## Revisión de la PR #624 — 2026-11-27 (#575)

- [x] La pestaña «Mis colecciones» sale siempre a autores y editores, aunque no tengan colecciones, para que sepan que existe.
- [x] Sin colecciones y sin búsqueda, la tabla explica que ahí aparecerán sus itinerarios del Procomún antiguo cuando se importen.

## Visitas de los itinerarios — 2026-12-03 (#574)

- [x] Migración 0039: `collections.legacy_view_count`, aparte de `view_count`.
- [x] Mapear `visits` del JSON de itinerarios, con aviso si no es un entero válido.
- [x] El importador guarda las visitas de origen al crear y las actualiza al reimportar sin tocar las contadas después.
- [x] La ficha y el registro de visitas devuelven la suma de las de origen y las contadas.
- [x] Pruebas del mapeo, del importador, de la migración, de la ficha y de la ruta de visitas, con el campo en el JSON de ejemplo.

## Miniaturas de los artículos con ruta relativa — 2026-12-03 (#521)

- [x] Resolver la `preview` relativa (`/files/...`, `/sites/default/files/...`) contra `https://procomun.intef.es`, configurable con `--legacy-base-url` o `LEGACY_PROCOMUN_BASE_URL`.
- [x] Admitir el host del portal en la descarga de miniaturas, con los límites existentes de tamaño, tipo y redirecciones.
- [x] Pruebas sin red: mapeo, descarga con `fetch` simulado y flujo del importador con los artículos de los fixtures.

## Visitas históricas de recursos y artículos — 2026-12-09 (#645)

- [x] El mapper lee `visits` de los ODE y de los artículos; un valor no válido se ignora con aviso.
- [x] Al reimportar, las visitas de origen se actualizan sin tocar las contadas en la plataforma nueva ni la fecha de edición.
- [x] El informe cuenta los recursos cuyas visitas de origen cambian (`legacyViewsUpdated`).

## 2026-12-11 · Áreas del fondo importado (#448, fase 3)

- [x] Conservar las materias, aplicar equivalencias y emitir el informe.
- [x] Separar los recursos sin datos y los ambiguos. Registrar cuenta, fecha y selección de la última revisión.
- [x] Ofrecer a curator y administración una cola filtrable y paginada en Áreas de conocimiento.
- [ ] Revisar el informe en el entorno de migración antes de aplicar la clasificación al fondo real.

## 2026-12-19 · Retirada de ResourceEditorIsland (#767)

- [x] Retirado `ResourceEditorIsland`. Siguen pendientes `ResourceFormIsland`, `catalog-controller.ts` y `elpx-export.ts`.

## 2026-12-21 · Fotos de perfil del Procomún anterior (#710)

- Descartada la tarea «Fotos de perfil (`sites/default/files/...`)» del importador de usuarios: Producto decide no migrarlas. El importador ya ignora `user_picture` y la prueba lo comprueba. Adenda en ADR-0037.

## Acceso y retención del informe restringido — 2026-12-21 (issue #543)

- [x] Acceso decidido por Producto: operadores autorizados del servidor de migración (quien la ejecuta y quien tenga acceso de administración). Sustituye la tarea de acceso pendiente del 2026-12-14. Sin cambios de permisos ni de código.
- [x] Retención aceptada: 30 días como máximo tras la migración definitiva, o antes si se resuelven las incidencias. Sustituye la tarea de retención pendiente del 2026-12-14.
- [x] Procedimiento manual de borrado y verificación en el README; ADR-0029 y diseño actualizados.
- [ ] En la migración definitiva: anotar su fecha en el acta y, dentro de los 30 días, borrar los informes restringidos y anotar quién y cuándo.
- [ ] Validación jurídica de los plazos de conservación por la responsable de protección de datos (#504); no la sustituye la aprobación de Producto.

## 2026-12-21 · Catálogo de tipos de recurso y simulación (#793, sigue a #594)

- [x] Catálogo de siete tipos con definiciones y correspondencias LRMI en `resource-types.ts`; tipos anteriores válidos y visibles, fuera de los formularios.
- [x] Taxonomía `resource-type` del filtro con los tipos nuevos (migración 0050).
- [x] Clasificador determinista con pruebas de cada tipo, valores múltiples, repetidos, contradictorios, vacíos y desconocidos, metodologías, multimedia, Webquest y Cuestionario.
- [x] Comando `simulate:legacy-resource-types`, de solo lectura, con informe, cuadre y muestras reproducibles; pruebas de idempotencia y de que no escribe en la base.
- [x] Pruebas de que cambiar solo el tipo conserva sello, estado, versiones, autoría, contenido y traza de importación.
- [ ] Ejecutar la simulación con la exportación de producción (@jacoboAlcantara u otro operador autorizado).
- [ ] Revisión del informe y de las muestras por @alejandrocolegiocuba-ctrl; ajustar reglas si hace falta.
- [ ] Integrar el clasificador en el importador y reclasificar lo ya importado sin pisar la curación manual.
- [ ] Decidir si el cambio de tipo hecho por el propio autor de un recurso validado debe conservar el sello (hoy lo quita, regla de #420).

## 2026-12-22 · Diagnóstico de los valores desconocidos (#793)

- [x] La simulación dice cuántos recursos quedan pendientes solo por tener un valor desconocido y cuántos seguirían pendientes por otro motivo.
- [x] Frecuencia de cada valor desconocido por campo de origen, con recursos y apariciones.
- [x] Certificados de cada grupo y, con `--compare-db`, validados en la base.
- [x] Decidido: el cambio de tipo hecho por el propio autor sigue quitando el sello. Cierra la tarea pendiente del 2026-12-21.
- [ ] Siguen pendientes la ejecución con la exportación de producción y la revisión del informe y las muestras.
