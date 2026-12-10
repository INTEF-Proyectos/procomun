# Tasks — Épica 001: MVP de recursos y metadatos mínimos

## Fecha
2026-03-25

## Estado de la épica
En desarrollo

## Documentación
- [x] Crear artefactos base de la épica (`requirements.md`, `design.md`, `tasks.md`, `validation.md`).
- [x] Crear ADR de perfil mínimo de metadatos usando plantilla `.templates/adr-template.md`.
- [ ] Alinear `docs/producto/roadmap.md` con fecha de inicio de la épica.

## Backend
- [x] Implementar servicio `resourcesService` con operaciones CRUD.
- [x] Sustituir placeholders de rutas `/api/admin/resources` por persistencia real.
- [x] Exponer lectura pública de recursos publicados en `/api/v1/resources`.
- [x] Añadir validación de payload y códigos de error consistentes.

## Base de datos
- [x] Definir esquema Drizzle para `resources` y migración inicial.
- [x] Añadir índices para `slug`, `status` y `resource_type`.
- [x] Implementar soft delete (`deleted_at`) y auditoría mínima (`created_at`, `updated_at`).

## Frontend
- [x] Crear vista editorial mínima para crear/editar recurso.
- [x] Mostrar errores de validación accesibles en formulario.
- [x] Añadir listado mínimo de recursos en dashboard.

## Testing
- [x] Corregir configuración para que `bun test` no ejecute accidentalmente Playwright E2E.
- [x] Añadir test automatizado TypeScript para validar separación unit/e2e.
- [x] Añadir tests unitarios de servicio de recursos (casos válidos e inválidos).
- [x] Añadir tests de rutas admin/públicas con persistencia real (PGlite en test).
- [x] Ejecutar `bun test` en cada cambio de feature y registrar resultados.

## Trazabilidad de ejecución
- 2026-03-25: se prepara la épica y se corrige la separación de tests unitarios vs E2E.
- 2026-03-25: implementación completa de Épica 001:
  - Schema: añadido `deleted_at` a tablas PG, cambiado default status a `draft`, añadidos índices.
  - Validación: módulo `validation.ts` con funciones puras (26 tests).
  - Repository: soft delete, filtro `deleted_at IS NULL`, `getResourceById`, status en inglés.
  - Rutas admin: GET list/detail, POST con validación por campo, PATCH, soft DELETE.
  - Rutas públicas: filtrado exclusivo de recursos `published` no eliminados.
  - Frontend: formularios con accesibilidad WCAG AA (aria-describedby, aria-invalid, role=alert), vista de edición, listado en dashboard.
  - Tests: 73 tests pasando (validación, admin CRUD+RBAC, integración pública, filtrado).
  - ADR-0009: perfil mínimo de metadatos documentado.

## Actualización 2026-03-26

- Se alinea `docs/producto/roadmap.md` con el estado real de la épica y del catálogo público.
- La capacidad pública derivada del MVP ya incluye:
  - listado de recursos publicados,
  - ficha pública de recurso,
  - búsqueda por texto libre,
  - paginación navegable,
  - filtros básicos por tipo, idioma y licencia.
- El entregable funcional base de la Épica 001 queda materializado en código y validado por tests automatizados.
- El siguiente tramo recomendado sale ya fuera del núcleo mínimo de esta épica:
  - flujo editorial de recursos,
  - facetas de búsqueda más ricas,
  - colecciones públicas reales.

## Actualización 2026-03-26 — Flujo editorial de recursos

### Backend
- [x] Añadir reglas de transición editorial (`TRANSITION_RULES`, `validateTransition`) en `packages/db/src/validation.ts`.
- [x] Actualizar endpoint `PATCH /api/admin/resources/:id/status`: abrir a `author` (antes solo `curator`), validar transiciones por rol.
- [x] Añadir campo `createdBy` al schema de recursos (FK a `user.id`) con migración automática.
- [x] Inyectar `createdBy` automáticamente al crear recurso desde la API.
- [x] Resolver `createdByName` via LEFT JOIN con tabla `user` en listados y detalle.

### Frontend
- [x] Stepper visual en `editar.astro`: 3 pasos (Borrador / En revisión / Aprobado) con colores semafóricos (rojo / naranja / verde).
- [x] Botones de acción dinámicos según estado y rol del usuario (Enviar a revisión, Aprobar, Devolver, Archivar, Restaurar).
- [x] Mostrar nombre del creador del recurso en vista de edición, dashboard y listado público.
- [x] Botón "Editar" en ficha pública de recurso (solo si logueado como author+).
- [x] Colores de badges de estado actualizados: draft=rojo, review=naranja, published=verde.

### API Client
- [x] Nuevo método `updateResourceStatus` en interfaz `ApiClient`, `HttpApiClient` y `PreviewApiClient`.

### Testing
- [x] 18 tests unitarios de reglas de transición (`validateTransition`).
- [x] Tests de API actualizados: author puede draft→review, author NO puede review→published, curator puede review→published, 404 para recurso inexistente.
- [x] Cobertura reforzada tras el soporte de seed sobre PostgreSQL real: 159 tests pasando y 91.13% de cobertura de líneas.

### Transiciones permitidas
| Desde | Hacia | Rol mínimo |
|-------|-------|------------|
| draft | review | author |
| review | draft | curator |
| review | published | curator |
| published | archived | curator |
| archived | draft | curator |

## Actualización 2026-03-28 — Bootstrap React islands (ADR-0013)

### Frontend
- [x] Integrar React en Astro mediante `@astrojs/react`.
- [x] Crear `src/islands/` como frontera explícita para componentes hidratados.
- [x] Migrar `admin/categorias` a una island React como piloto reutilizable.

### Testing
- [x] Añadir `@testing-library/react` compatible con `bun test`.
- [x] Crear prueba automatizada del flujo CRUD de categorías sobre la island.

### Documentación
- [x] Crear artefactos de feature en `features/feature-react-islands-bootstrap/`.
- [ ] Registrar validación final y cierre de la iteración.

### Cierre
- [x] Registrar validación final y cierre de la iteración.

## Denuncias de colecciones (#539) — 2026-11-16

- [x] Migración `0025_reports_collections`: una denuncia apunta a un recurso o a una colección (CHECK `reports_target_check`); la denuncia se borra con la colección.
- [x] `POST /api/v1/collections/:slug/report`: con sesión, solo colecciones publicadas y con los mismos motivos que los recursos.
- [x] `/api/admin/reports`: las denuncias de colecciones salen en la misma cola, se filtran por `collectionId` y se resuelven con `collection_edited`, `collection_deactivated` (archiva) o `collection_deleted`.
- [x] Botón «Reportar» en la ficha pública de la colección y columna «Contenido» en la cola de administración.
- [x] Textos de `ReportButton` y `AdminReportsSection` con Paraglide (es, en, ca, gl, eu).
- [ ] Pendiente de producto: motivos propios para colecciones y si un curator puede resolver denuncias de sus propias colecciones.

## Renumeración de la migración — 2026-11-19

`0025_reports_collections` pasa a `0030_reports_collections` tras integrar la 0027 de «Artículo». Se conserva el orden de integración #586, #585 y #587.

## Licencias de alta y edición — 2026-11-19 (#597)

- [x] Derivar las opciones de alta y edición de las licencias válidas de la API.
- [x] Cubrir que editar el título conserva las licencias CC BY-ND y CC BY-NC-ND.

## Visitas de colecciones públicas — 2026-11-20 (#608)

- [x] Mostrar el total en la ficha pública y registrar una visita por pestaña, también en colecciones importadas.
- [x] Aplicar la migración `0032_collection_views` a bases existentes y mantener el arranque de PGlite.
- [ ] Incorporar el histórico del origen cuando esté disponible (#574).

### 2026-11-21 · Valoraciones de colecciones públicas (#609)

- [x] Reutilizar la escala de una a cinco estrellas, el resumen y los controles de las fichas de recursos.
- [x] Permitir un voto editable por cuenta y colección publicada. Las colecciones importadas empiezan con cero valoraciones.
- [x] Comprobar permisos, media, distribución y sustitución de votos con datos de prueba.

## Metadatos técnicos de colecciones — 2026-11-23 (#611)

- [x] Guardar idioma, palabras clave, áreas de conocimiento y clasificación educativa en la colección (migración `0034_collection_metadata`).
- [x] Editar los cuatro campos desde la edición de colecciones y mostrarlos en la ficha pública.
- [x] Mover las palabras clave de las colecciones al fusionar o reasignar una palabra clave del catálogo.
- [ ] Alta con metadatos (#614), filtros del listado público (#612) e importación desde el JSON legado (#615).

## Filtros avanzados de colecciones — 2026-11-23 (#612)

- [x] `GET /api/v1/collections` combina el texto con idioma, palabra clave, áreas de conocimiento y etapa, programa o ámbito educativo.
- [x] El listado público guarda los filtros en la URL al paginar, abrir una ficha y volver.
- [x] «Limpiar filtros» devuelve el texto y los filtros a su estado inicial.
- [x] El filtro de palabra clave sugiere solo términos del catálogo, porque las colecciones no tienen etiquetas libres.
- [ ] Las colecciones importadas aprovechan los filtros cuando el importador guarde sus metadatos (#615).

## Revisión de la PR #623 — 2026-11-24 (#611)

- [x] El PATCH de edición lleva solo los campos modificados; vaciar un campo se envía de forma explícita.
- [x] El panel de etiquetas cuenta las colecciones que usan cada palabra clave y lo indica en la confirmación de borrado.
- [x] Los rótulos de los detalles técnicos de la ficha pública usan mensajes de Paraglide.

## Revisión de la reasignación de etiquetas — 2026-11-24 (#623)

- [x] Conservar las pruebas de autoría y de traducción de los detalles técnicos al integrar la PR #643.
- [x] Revertir la fusión y el borrado con reasignación si falla una escritura, con pruebas sobre recursos y colecciones.

## Revisión de la PR #626 — 2026-11-24 (#614)

- [x] Alta con metadatos (#614): el formulario de alta cataloga la colección con los mismos controles que la edición.
- [x] Si falla el catálogo de áreas de conocimiento, el alta y la edición muestran un aviso accesible con un botón «Reintentar» que no borra lo escrito.
- [x] Prueba E2E con un primer fallo del catálogo y una respuesta válida al reintentar.

## Revisión de la PR #629 — 2026-11-24 (#612)

- [x] Si falla el catálogo de áreas, el panel de filtros lo avisa y ofrece «Reintentar» sin tocar los filtros ni el texto de búsqueda.
- [x] El encabezado del panel dice cuántos filtros hay activos y «Limpiar filtros» queda fuera del panel, visible aunque esté cerrado.
- [x] `listPublicCollections` rechaza ante un error HTTP y el listado muestra su aviso de error.

## Ficha pública de colección: metadatos enlazados — 2026-12-09 (#646)

- [x] Idioma, palabras clave, áreas de conocimiento y contexto educativo salen como píldoras (`MetaTagLinks`, las mismas de la ficha de recurso) dentro de pares `dt`/`dd`; los campos vacíos no se muestran.
- [x] Cada píldora abre el listado de colecciones filtrado: `language`, `tag` (slug), `knowledgeAreas` (id), `educationalCategory` y, si hay etapa, `educationalOption`.
- [x] La autoría enlaza a la ficha pública solo si la cuenta la tiene (`curatorHasProfile`, misma condición que `getPublicAuthor`).
- [ ] Formulario de edición de colección como página propia: pendiente de la decisión del autor de la issue.
