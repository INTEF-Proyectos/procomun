# Tasks — Épica 005: versionado de recursos

## MVP — issue #31 / ADR-0039
- [x] Crear `resource_versions` y `resources.current_version_id`.
- [x] Permitir varios `elpx_projects` por recurso y proteger los referenciados por historial.
- [x] Crear automáticamente una versión en upload, save y generate de `.elpx`.
- [x] Mantener historial con número, fecha, autor, vigente y descarga.
- [x] Implementar restauración no destructiva para curador/admin.
- [x] Resolver la ficha pública mediante la versión vigente.
- [x] Eliminar notas de versión y la acción/API manual de «publicar nueva versión».
- [x] Mover la migración de versionado a `0007_resource_versions.sql` para convivir con `0006_user_email_case_insensitive` de `main`.
- [x] Actualizar ADR-0039 y pruebas al flujo automático.

## Posterior
- [ ] Política configurable de retención y GC.
- [ ] Purgado administrativo explícito.
- [ ] Diff visual opcional.

## Corrección de renderizado — 2026-08-12
- [x] Integrar el panel de historial directamente en el editor para evitar que su montaje previo al estado `ready` lo deje sin destino.
- [x] Cubrir la edición existente y el alta inicial con una prueba de composición de página.

## Corrección de restauración en el editor — 2026-08-12
- [x] Hacer que el editor resuelva el ELPX de `current_version_id` después de restaurar una versión histórica.
- [x] Cubrir por API que el editor recibe el ELPX restaurado, no el proyecto creado más recientemente.

## Previsualización de versiones históricas — 2026-08-12
- [x] Exponer una URL de previsualización solo para versiones cuyo ELPX conserva contenido renderizable.
- [x] Añadir junto a «Restaurar» la acción «Ver», que abre el ELPX histórico en una modal aislada y accesible.
- [x] Cubrir la URL de previsualización de la API y el iframe seguro de la modal.

## Afinado de acciones del historial — 2026-08-12
- [x] Diferenciar visualmente «Ver» como acción principal y «Restaurar» como acción secundaria, con iconos, foco visible y estados de interacción.

## Corrección de etiquetas al restaurar — 2026-08-12
- [x] Sincronizar también las etiquetas cuando el snapshot restaurado no tiene palabras clave, para eliminar las heredadas de la versión posterior.
- [x] Cubrir la restauración de una versión sin etiquetas después de otra que sí las tenía.

## Acceso público solo a la versión vigente — 2026-08-13 (issue #323)
- [x] Impedir la descarga pública de un upload referenciado solo por versiones históricas.
- [x] Impedir la previsualización pública `/api/v1/elpx/:hash/` de hashes históricos.
- [x] Servir la previsualización histórica desde un endpoint admin autenticado con el mismo sandbox.
- [x] Mantener descarga admin y restauración no destructiva.
- [x] Añadir regresiones de repositorio, API pública y panel de historial.

## Vista previa histórica con estilos y subpáginas — 2026-11-03 (issue #482)
- [x] La ruta de vista previa histórica comprueba el acceso y redirige al enlace firmado de #466; el enlace firmado acepta hashes históricos.
- [x] Regresión rojo → verde en `apps/api/src/routes/version-preview-access.unit.test.ts` (autora, curator y admin; CSS, script, imagen y subpágina sin cookies; 403 sin acceso).
- [x] Adendas fechadas en ADR-0026 y ADR-0008, y entrada en `status.yaml`.

## Cambio de estilo sin versión nueva — 2026-11-30 (PR #654)
- [x] `publishResourceVersion` acepta `replaceCurrent`: la versión vigente conserva su número y apunta al paquete nuevo.
- [x] La ruta de generación lo usa solo cuando la petición lleva `theme` y la versión vigente es un paquete generado; después retira el paquete sustituido.
- [x] Pruebas de repositorio (`resource-versions.integration.test.ts`) y de ruta (`elpx-versioning.unit.test.ts`): sustitución, regeneración sin estilo y entrega subida.
- [x] Adenda fechada en ADR-0039 y entrada en `status.yaml`.

## Sustitución protegida — 2026-12-03 (revisión de #654)
- [x] `publishResourceVersion` cambia `replaceCurrent` por `replaceElpxProjectId`: con el recurso bloqueado comprueba que la versión vigente apunta a ese proyecto y que es un paquete generado; si no, lanza `ResourceVersionConflictError` (409 en la ruta).
- [x] El origen del paquete generado se registra en `elpx_metadata.origin`, no se deduce del nombre del archivo.
