# Tasks — Épica 002: subidas resumibles y adjuntos

## Estado
En desarrollo

## Backend
- [x] Añadir `upload_sessions` al esquema compartido y setup de tablas.
- [x] Integrar rutas `/api/uploads` con protocolo resumable.
- [x] Persistir estado de upload y crear `media_items` al completar.
- [x] Exponer endpoints admin para config, uploads recientes, adjuntos y descarga autenticada.

## Frontend
- [x] Extender `ApiClient` con contratos de uploads.
- [x] Añadir panel de uploads en edición de recursos.
- [x] Soportar cola multiarchivo, progreso, cancelación y listado de adjuntos.
- [x] Redirigir la creación de recurso al editor para adjuntar archivos.

## Documentación
- [x] Registrar ADR de subidas resumibles.
- [x] Documentar variables de entorno y operación básica en README.
- [x] Actualizar `status.yaml` con el estado de la entrega.

## Validación
- [x] Tests unitarios de configuración de uploads.
- [x] Tests de integración del flujo `tus` básico (crear, completar, cancelar).
- [x] `env -u DATABASE_URL bun run check-coverage`

## Actualización 2026-04-12 — propuesta ADR-0020

### Descubrimiento y decisión
- [x] Formalizar issue #120 como decisión arquitectónica pendiente.
- [x] Redactar ADR-0020 y dejarla aceptada.
- [x] Alinear la épica 002 con la aceptación de ADR-0020.

### Implementación futura si ADR-0020 se acepta
- [ ] Clasificar adjuntos homogéneos por familia MIME renderizable.
- [ ] Introducir plantillas especializadas para imagen única y galería.
- [ ] Introducir plantillas especializadas para audio único y colección reproducible.
- [ ] Introducir plantillas especializadas para vídeo único y colección reproducible.
- [ ] Mantener fallback genérico para adjuntos mixtos o no soportados.
- [ ] Verificar que las URLs directas de `media_items` siguen funcionando como contrato estable.

## Actualización 2026-05-25 — issue #160 / DEF-009

### Corrección del flujo de alta con `.elpx`
- [x] Sustituir la precarga basada en `refs` de `NuevoPage` por estado React controlado para evitar la carrera de montaje tras `setShowForm(true)`.
- [x] Aplicar los metadatos analizados del `.elpx` sobre el estado del formulario antes del render visible.
- [x] Añadir test TypeScript para la función de aplicación de metadatos del `.elpx`.

## Actualización 2026-05-25 — issue #157 / DEF-006

### Corrección del flujo manual para `editor`
- [x] Alinear permisos de uploads resumables para que `editor` pueda adjuntar ficheros a recursos creados por el propio editor.
- [x] Añadir regresión TypeScript en el helper `canManageResourceUpload()`.
- [x] Añadir test de integración TUS para alta manual + subida PDF con rol `editor`.

## Actualización 2026-11-27 — issue #653

### Estilos de eXeLearning en el `.elpx` generado
- [x] Copiar al paquete generado el estilo elegido, `libs/`, `content/css/base.css` e `idevices/text/` desde el editor eXeLearning de la imagen.
- [x] Montar `index.html` con la estructura del export web de eXeLearning y declarar `pp_theme` en `content.xml`.
- [x] `GET /api/admin/elpx/themes` y `theme` opcional en `POST /api/admin/elpx/generate/:id` (sin él se conserva el estilo actual o `base`).
- [x] Selector «Estilo del recurso» en la edición; al cambiarlo se regenera el paquete.
- [x] Tests TypeScript del generador (editor simulado) y de la ruta.

## Actualización 2026-11-30 — revisión de #654

### Regeneración del `.elpx` al cambiar de estilo
- [x] La vista previa aparece tras la primera regeneración sin recargar: se pinta desde el estado de React y no cambiando el `src` de un `iframe` ya montado.
- [x] El selector de estilo se bloquea (`aria-disabled`, conserva el foco) mientras se regenera y vuelve al último estilo confirmado si falla.
- [x] El paquete anterior se retira cuando el nuevo ya está publicado: un `413` por cuota no toca el listado de adjuntos.
- [x] Tests: dos en `elpx-versioning.unit.test.ts` (sustitución y fallo de cuota) y `e2e/tests/author/elpx-theme.e2e.ts`.

### Deuda abierta
- Una subida que termina mientras se aplica un estilo lanza otra regeneración en paralelo. El selector solo evita que se crucen dos cambios de estilo.

## Actualización 2026-11-30 — el cambio de estilo no crea versión

- [x] Cambiar el estilo de un paquete generado sustituye el paquete de la versión vigente: no alarga el historial ni ocupa más cuota. Decisión en la adenda 2026-11-30 de ADR-0039; tareas en la épica 005.

## Actualización 2026-12-02 — integración de #654 con main

- [x] Unificar la regeneración. Retira el sello «Validado» después de reservar cuota y conserva los adjuntos anteriores hasta publicar el paquete nuevo.
- [x] Añadir una regresión para el sello en la regeneración rechazada por cuota y en el cambio de estilo que sí se publica.
- [ ] Identificar los paquetes generados por su procedencia. Una entrega subida con el nombre `recurso-generado.elpx` puede confundirse con un paquete generado.
- [ ] Comprobar bajo el bloqueo de la transacción que la versión vigente sigue siendo la prevista antes de sustituirla al cambiar de estilo.

## Actualización 2026-12-03 — segunda revisión de #654

- [x] Identificar los paquetes generados por su procedencia: el servidor marca `origin: "procomun-generated"` en `elpx_metadata` al generarlos. Una entrega subida con el nombre `recurso-generado.elpx` crea versión y conserva su archivo.
- [x] Comprobar bajo el bloqueo de la transacción que la versión vigente sigue siendo la prevista antes de sustituirla. Si una subida en paralelo la ha cambiado, la API responde `409` y retira el paquete provisional y su reserva de cuota.
- [x] Subir o quitar un adjunto regenera el paquete una sola vez (`regenerate()`), con la vista previa y el aviso del sello actualizados desde ahí.
- [x] Tests: `elpx-metadata.unit.test.ts` (origen), `resource-versions.integration.test.ts` (conflicto y origen desconocido), `elpx-versioning.unit.test.ts` (entrega con el nombre del generado y subida intercalada) y `elpx-theme.e2e.ts` (una sola petición al quitar un adjunto).

### Deuda abierta
- Los paquetes generados antes de este cambio no llevan la marca de origen: un cambio de estilo sobre ellos crea versión en vez de sustituir. Desaparece con la siguiente regeneración.
