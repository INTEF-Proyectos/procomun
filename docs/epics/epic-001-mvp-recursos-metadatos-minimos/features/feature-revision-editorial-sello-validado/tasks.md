# Tasks — Revisión editorial y sello «Validado»

* Issues: #496 y #420
* ADR: ADR-0049
* Fecha: 2026-11-03

## 2026-11-03 — Análisis y propuesta (sin código)

- [x] Revisar el código actual: estados y transiciones (`validation.ts`), `canManageResource` y #460, `updateEditorialStatus` y `assignedCuratorId`, `activity_events`, `api_access_logs`, correo (ADR-0031), versionado (ADR-0039) y `certified` en el importador legacy
- [x] ADR-0049 en estado Propuesto, con opciones (incluidas soluciones de mercado), recomendación y preguntas abiertas
- [x] requirements.md + design.md
- [ ] Decisión del equipo sobre las preguntas abiertas de ADR-0049 (#496 y #420)

## Pendiente tras la decisión

### Fase 1a — Estados, acciones, historial y comentarios

- [ ] Migración: columnas nuevas de `resources` y tablas `resource_editorial_events`, `resource_review_comments` y `notifications`, también en `setup.ts` (PGlite). El número se elige al implementarla, revisando los PR abiertos
- [ ] `packages/db/src/editorial-rules.ts`: tabla de acciones, `allowedActions`, `validateEditorialAction`, `canEditResource` y `canAccessReviewThread`, con tests de la matriz por rol
- [ ] `applyEditorialAction` en una transacción (estado, curator, evento y notificaciones), con un test de que todo se deshace si algo falla
- [ ] `assigned_curator_id`: solo lo cambian «Revisar», «Reasignar» y las decisiones de un curator o un admin. Revisar `keepsAccessAfterStatusChange` y `--fix-published`
- [ ] Rutas `editorial-actions`, `editorial`, `review-comments` y `review-queue`, con tests de 400, 403 y 409
- [ ] `PATCH /:id/status` como envoltorio de las acciones sin motivo
- [ ] Test: los comentarios no salen en la ficha, la API v1, los feeds ni el FTS

### Fase 1b — Sello e importados

- [ ] Poner el sello al aprobar o validar y conservarlo con las ediciones de un curator o un admin
- [ ] `onPublicContentChanged` en cada ruta de escritura de contenido (metadatos, `.elpx`, adjuntos, etiquetas y áreas), con un test por ruta
- [ ] `validatedAt` en las lecturas de listados y detalle, y `validated` en la API v1 y los feeds
- [ ] `resolveLegacyCertified` y sello al importar, con tests sobre los fixtures
- [ ] `import:legacy-procomun --mark-certified [--dry-run]` con informe
- [ ] Si se aprueba la pregunta 11: relleno del sello desde `activity_events`, con informe en seco

### Fase 1c — Interfaz

- [ ] Botones del editor desde `allowedActions` y sin las copias de `TRANSITION_RULES`
- [ ] Diálogos de motivo y lista de comprobación, y aviso de pérdida del sello
- [ ] Pestaña «Revisión» con la línea de tiempo y los comentarios
- [ ] Cola de revisión en Administrar → Recursos
- [ ] Distintivo «Validado» en la ficha y las tarjetas (DESIGN.md, `design:lint`)
- [ ] Mensajes en Paraglide y `in_review` → `review` en `lib/types/editorial.ts`
- [ ] `PreviewApiClient` con los métodos nuevos
- [ ] e2e del recorrido completo y axe sobre los componentes nuevos

### Fase 1d — Notificaciones y correo

- [ ] `recipientsFor` según la tabla de ADR-0049, con tests sin duplicados
- [ ] Campana, contador y página «Notificaciones»
- [ ] Bucle de correo (`NOTIFICATIONS_EMAIL`), plantillas y preferencia en el perfil, con tests sobre `LogEmailTransport`
- [ ] Documentar la variable en `docs/operaciones/` y las comunicaciones editoriales en `docs/epics/ens/evaluacion-rgpd.md`

### Fase 2

- [ ] Filtro y faceta «Solo validados» en el buscador y la API v1
- [ ] Cambios pendientes sobre recursos publicados (`published_version_id` y `resource_pending_changes`), con adenda a ADR-0039
- [ ] Sello en la exportación LOM-ES (`metaMetadata.contribute`, rol `validator`) cuando exista

### Cierre

- [ ] ADR-0049 a Aceptado con las decisiones, y status.yaml
- [ ] validation.md con los resultados de las pruebas

## 2026-11-03 — Cambio de roles (#506, #507 y #515)

Las cuentas nuevas y las importadas pasan a ser `editor` y el editor ya no envía a revisión. El sello se gana sobre todo validando lo publicado (ADR-0049, opciones H y punto 11).

- [x] ADR-0049, requirements y design actualizados: quién sigue siendo `author`, opciones H1 a H5, tabla de transiciones sin `editor → review` y preguntas R1 a R4
- [ ] Decisión del equipo sobre R1 a R4

Se añade a la fase 1:

- [ ] Reglas con listas de roles explícitas, sin `hasMinRole`, y test de que un `editor` no tiene `submit`, ni para enviar ni para reenviar (si #506 entra antes, se conserva su test)
- [ ] `validation_status` en `resources`, con las acciones `request_validation`, `withdraw_validation_request`, `validate`, `request_changes` y `deny_validation` sobre publicados
- [ ] Vistas «Validación solicitada» y «Publicados sin validar» en la cola, con sus filtros
- [ ] e2e de la validación de lo publicado: el editor publica y pide la validación, y el curator la valida

## 2026-11-16 — Sello «Validado» (#420)

Decidido en #420 (propuesta del 2026-11-03, aprobada por @jacoboAlcantara): sello al «Aprobar y publicar» de un curator o un admin, sin sello en la publicación directa del editor, sello en los importados con `certified`, visible en la ficha y en las tarjetas, se conserva con las ediciones de curator y admin y se pierde con las del autor. El filtro «Solo validados» va en #568. Detalle en la adenda 2026-11-16 de ADR-0049.

- [x] Migración 0026 (`validated_at`, `validated_by`, `validation_source`) y `setup.ts`
- [x] `packages/db/src/validation-seal.ts`: `validationSealOnStatusChange`, `keepsValidationOnEdit` e `isResourceValidated`
- [x] Sello al «Aprobar y publicar» (`review → published`), que se conserva al archivar y se quita al volver a borrador
- [x] `onPublicContentChanged` en metadatos (admin y API v1), etiquetas, `.elpx` (subir, guardar y generar) y adjuntos (subir y borrar), con un test por ruta
- [x] `validatedAt` y `validationSource` en el detalle, los listados, las colecciones, los relacionados y los favoritos, sin `validated_by`
- [x] Distintivo «Validado» en la ficha y en las tarjetas, y aviso en el editor, en los cinco idiomas
- [x] `isLegacyCertified` y sello al importar, con `importedValidated` y `certifiedAsDraft` en el informe
- [x] `import:legacy-procomun --mark-certified [--dry-run]` con informe
- [ ] Evento `validation_removed` cuando exista `resource_editorial_events` (fase 1a)
- [ ] `validated` en los feeds
- [ ] Filtro «Solo validados» (#568)

## Actualización 2026-11-30 — el sello lo da siempre otra persona (#420)

- [x] Aprobar el recurso propio lo publica sin sello, también si quien aprueba es curator o admin.
- [x] Editar el recurso propio quita el sello, también si quien edita es curator o admin; el aviso del editor lo tiene en cuenta.
- [x] Pruebas en `packages/db/src/validation-seal.unit.test.ts` y `apps/api/src/routes/admin/validation-seal.unit.test.ts`.
- [x] Adenda 2026-11-30 en ADR-0049.

## Actualización 2026-11-30 — «Más del mismo autor» sigue la excepción del autor (#568)

- [x] La tira «Más del mismo autor» muestra todos los publicados del autor, con sello o sin él; los relacionados siguen solo con validados.
- [x] Prueba en `apps/api/src/recommendations/service.unit.test.ts`.
- [x] Adenda 2026-11-30 en ADR-0049.

## Actualización 2026-12-01 — revisión de #587

- [x] Restaurar una versión de un recurso propio quita el sello, también a curator y admin; si la restaura otra persona, lo conserva.
- [x] `content_changed_at` (migración 0037) anota cada cambio de contenido o metadatos públicos y la vuelta a borrador. `--mark-certified` no sella lo que la tenga, ni lo que tenga un cambio de estado o más de una subida.
- [x] El sello se quita antes del primer cambio en las rutas del `.elpx` (subir, guardar y generar) y al terminar una subida por tus: un fallo a medias ya no lo deja puesto.
- [x] El aviso del editor desaparece tras guardar, y el texto ya no promete una revisión que no hay forma de pedir.
- [x] Distintivo «Validado» en las tarjetas de la página de una colección.
- [x] El servidor tus se rehace si cambia `UPLOAD_STORAGE_DIR`; los tests ya no dependen del orden de los ficheros.
- [x] Nota: las menciones a la migración 0026 de este fichero y de `status.yaml` corresponden a la `0037_resource_validation_seal` actual.

## Actualización 2026-12-03 — `--mark-certified` sin falsos positivos (#662)

- [x] La elegibilidad se comprueba en el propio `UPDATE`; `marked` cuenta solo filas actualizadas.
- [x] Prueba de regresión: edición entre la lectura y la escritura, sin sello y con `edited` en el informe.
- [x] Repetir conserva los sellos y `--dry-run` no escribe (pruebas existentes y nueva del ensayo seguido de edición).
- [ ] Acordar el criterio para los candidatos anteriores a la 0037 cuyo historial no confirma que sigan intactos (#662). Se descartó un indicio por fecha de enlace de etiquetas: el importador no enlaza etiquetas y las enlaza después la pasada masiva `migrateKeywordsToTags`, así que saltaría en casi todos.
- [x] Adenda 2026-12-03 en ADR-0049.

## Actualización 2026-12-10 — revisión de #666

- [x] Las etiquetas libres, el borrado de adjuntos y la restauración de versión anotan `content_changed_at` en la misma transacción que el cambio; `--mark-certified` ya no sella lo que un curator ajeno acababa de guardar.
- [x] La pasada masiva `migrateKeywordsToTags` conserva `content_changed_at`: enlazar las palabras clave ya importadas no es una edición y no impide recuperar el sello legacy. Regresión en `legacy-certified.unit.test.ts`.

## Actualización 2026-12-14 — flujo de revisión previa del author (#496)

Decisiones de @juanda del 2026-12-14 (adenda de ADR-0049). Se implementa la revisión previa del `author`, sin validación de lo publicado.

- [x] Estados `changes_requested` y `rejected` en `VALID_STATUSES`, con transiciones por listas explícitas de roles
- [x] `creatorOnly` para enviar y reenviar: solo el `author` creador; el editor nunca; curator y admin tampoco
- [x] Motivo obligatorio al pedir correcciones y al rechazar, y rechazo definitivo sin salidas
- [x] Lista de comprobación obligatoria al aprobar: metadatos (#408), licencia y accesibilidad
- [x] Historial `resource_editorial_events` escrito en la misma transacción que el cambio de estado
- [x] Hilo privado `resource_review_comments` y acceso limitado a author, admin y curators que ven el recurso
- [x] `GET /:id/editorial` y `POST /:id/review-comments`; `PATCH /:id/status` amplía el cuerpo con `reason` y `checklist`
- [x] Migración `0045_editorial_review` y `EDITORIAL_REVIEW_SCHEMA` en `setup.ts`
- [x] Interfaz: acciones nuevas con motivo y lista, estados en las etiquetas y pestaña «Revisión editorial»
- [x] Pruebas: `packages/db/src/editorial.unit.test.ts`, `packages/db/src/repository/editorial.unit.test.ts`, `apps/api/src/routes/admin/editorial-review.unit.test.ts`, `apps/frontend/src/pages/EditorialActions.unit.test.tsx` y `ReviewThread.unit.test.tsx`, y `packages/db/src/migrations.unit.test.ts`
- [ ] Notificaciones y correo (fase posterior)
- [ ] Cola de revisión dedicada, reasignación y comparación de versiones entre rondas
- [ ] Validación de lo publicado y cambios pendientes (G2), si se decide retomarlos

## Actualización 2026-12-19 — datos de las transiciones (#767)

- [x] `applyEditorialTransition` descarta el motivo cuando la transición no lo pide y la lista cuando no la exige. Lo aplican igual el cambio individual y el masivo, y el historial ya no guarda datos ajenos a la transición.
- [x] Un motivo de 5001 caracteres en una transición sin motivo ya no provoca un 500 por el CHECK de la 0045.
- [x] `EditorialActions` deduce de `TRANSITION_RULES` qué acciones piden motivo o lista; `editorialTransitionOptions` construye y valida la petición.
- [x] Se retira `ResourceEditorIsland`, que ninguna ruta montaba y repetía las acciones editoriales sin motivo ni lista.
- [x] Pruebas: `editorial-review.unit.test.ts`, `resources-bulk.unit.test.ts` y `EditorialActions.unit.test.tsx`.

## Actualización 2026-12-19 — decisiones de retirada, restauración y edición (#496)

Respuestas de @jacoboAlcantara del 2026-12-19 (adenda de ADR-0049).

- [x] Motivo opcional para el creador y obligatorio para curator y admin al retirar desde `review` y desde `changes_requested` (`creatorReason` en `TRANSITION_RULES`)
- [x] Motivo obligatorio para todos al restaurar un archivado
- [x] Resolución obligatoria al archivar desde una denuncia (`validateArchiveResolution`), guardada como motivo del evento
- [x] El creador no edita un recurso en revisión (`resourceEditLockError`) en ninguna ruta de modificación; la página de edición deshabilita los campos y explica cómo retirarlo
- [x] La interfaz pide el motivo y la resolución en los mismos casos que el servidor
- [x] Pruebas: `apps/api/src/routes/admin/editorial-decisions.unit.test.ts`, `packages/db/src/editorial.unit.test.ts`, `apps/frontend/src/pages/EditorialActions.unit.test.tsx` y `apps/frontend/src/islands/admin/AdminReportsSection.unit.test.tsx`, y el e2e `e2e/tests/author/review-edit-lock.e2e.ts`
- [ ] Confirmar los actores de `changes_requested → draft`: cualquier curator o solo el que pidió las correcciones, y si el creador que pasó a `editor` conserva la salida
- [ ] Confirmar si un rechazado queda de solo lectura para su creador y si necesita alguna depuración

## Actualización 2026-12-22 — cualquier curator retira desde correcciones (#496)

Respuesta de @juanda del 2026-12-22 (adenda de ADR-0049). Cierra la tarea pendiente «Confirmar los actores de `changes_requested → draft`» del 2026-12-19.

- [x] Cualquier curator devuelve a borrador un recurso con correcciones solicitadas, con motivo, sin ganar edición ni borrado (`canReviewResource`)
- [x] La misma regla en el cambio individual, el masivo, la fila bloqueada, `allowedActions` y la interfaz
- [x] El creador que pasa a `editor` conserva la salida a borrador y después puede publicar (ya funcionaba; queda cubierto por una prueba)
- [x] El listado de Administrar ofrece «Revisar» y la página se abre en solo lectura con la acción disponible
- [x] Pruebas en `packages/db/src/editorial.unit.test.ts`, `packages/db/src/repository/editorial.unit.test.ts`, `apps/api/src/routes/admin/editorial-decisions.unit.test.ts`, `AdminResourcesSection.unit.test.tsx`, `EditorialActions.unit.test.tsx` y `EditarPageBase.unit.test.ts`
