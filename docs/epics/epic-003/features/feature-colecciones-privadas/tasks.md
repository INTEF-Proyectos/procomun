# Tasks — Colecciones privadas para cualquier usuario (#613)

## Fecha
2026-12-01

## Estado
En curso

## Implementación
- [x] Migración 0038 `collection_visibility` y `setup.ts`, con relleno a `public` de lo que ya existe.
- [x] Reglas en `validation.ts`: `isPublicCollection`, `canManageCollection`, `canSetCollectionVisibility`, `collectionDeleteError` y `collectionStatusChangeError`.
- [x] Repositorio: `visibility` en alta, edición y listados; `publicCollectionWhere`; `hidePrivateOf`.
- [x] API: puerta de `/collections` a `reader`, alta para todos, borrado de las privadas propias, visibilidad solo para curator y admin.
- [x] Superficies públicas filtradas: listado, detalle, portada, feeds, valoraciones, visitas, denuncias y recomendaciones.
- [x] Frontend: «Mis colecciones» para todos, campo «Visibilidad», distintivo, borrar las privadas propias y «Enviar a revisión» solo en las públicas.
- [x] Textos en los cinco idiomas.
- [x] Adenda 2026-12-01 en ADR-0008.

## Testing
- [x] Migración: relleno, idempotencia y `CHECK`.
- [x] Reglas puras por rol.
- [x] API: alta y edición por rol, 403 al cambiar la visibilidad, curator sin acceso a privadas ajenas, borrado.
- [x] API pública: una privada publicada no sale en ninguna superficie.
- [x] Frontend: campo deshabilitado para quien no es curator y pestaña para `reader`.
- [x] `bun run test`, `bun run check-types` y lint.

## Implementación 2026-12-01

Hecho en `feat/issue-613-colecciones-privadas`. Lo que no estaba en el diseño o se decidió al implementar:

- **Migración.** `0038_collection_visibility` crea la columna con `DEFAULT 'public'` y en el mismo bloque `DO` la pasa a `DEFAULT 'private'` y añade el `CHECK`; solo corre si la columna no existía, así que el relleno no se repite. En el journal va justo detrás de la 0036 (`idx` 26, `when` 1794700000000). `setup.ts` usa las mismas sentencias (`COLLECTION_VISIBILITY_SCHEMA`) y un test comprueba que coinciden.
- **Visibilidad desconocida.** `canManageCollection` trata como privada una colección sin `visibility` (falla cerrado). En la base la columna es `NOT NULL`, así que solo afecta a objetos incompletos.
- **Puerta del backoffice.** El suelo `author` de `/api/admin` deja pasar `/api/admin/collections` (función `isCollectionsPath`), que tiene su propia puerta `reader`.
- **`crud-builder`.** Dos ganchos nuevos que responden 403: `forbiddenUpdate` (cambio de visibilidad) y `forbiddenRemove` (borrado de una pública por quien no es curator). `validateUpdateWith` sigue dando 400, como hasta ahora con el estado: mandar a revisión una privada da 400.
- **Estado en el alta.** Quien no es curator crea siempre en `draft`, aunque mande otro estado.
- **Importador de itinerarios (#432) y seed de demo.** Crean colecciones `public`, como las que ya existían, para que lo publicado se siga viendo.
- **Permisos declarativos (`permissions.ts`).** `reader` gana `collection: create, update`. `delete` sigue solo en curator y admin: el borrado de las privadas propias es condicional y lo decide `collectionDeleteError`.
- **Feeds.** El test va en `apps/api/src/feeds/collection-feed-visibility.unit.test.ts` y no en el de rutas, porque `routes/feeds.unit.test.ts` sustituye el servicio con `mock.module` y la sustitución alcanza a los ficheros que se cargan después.
- **Ayuda.** `help-content.ts` explica que las colecciones se crean desde «Mis colecciones», que nacen privadas y que el lector también las crea.
- **e2e.** Nuevo escenario para el lector en `e2e/tests/public/my-collections.e2e.ts`. No se ha ejecutado en local: queda para el CI.

### Tests cambiados porque cambia el comportamiento
- `admin.unit.test.ts`: «reader no puede acceder a colecciones» pasa a «reader entra en colecciones y solo ve las suyas»; «el editor no puede crear colecciones ni borrar la suya» pasa a «el editor crea colecciones privadas pero no borra su itinerario público»; «un reader no entra aunque figure como propietario» pasa a «un reader entra en la suya».
- `auth/roles.unit.test.ts`: el curator gestiona la ajena solo si es pública; el reader dueño gestiona la suya.
- `PublicDashboardIsland.unit.test.tsx`: la pestaña «Mis colecciones» sale también al lector.
- `CollectionsCrudIsland.unit.test.tsx`: «oculta el alta y el borrado para propietarios sin rol de curación» pasa a «quien no es curator crea colecciones y solo borra sus privadas».
- Fixtures que crean colecciones que deben verse en público, o que ve otro curator, ahora dicen `visibility: "public"`: `admin.unit.test.ts` (#538, #432, #611 y el del curator), `social.unit.test.ts` (#608, #609), `index.unit.test.ts`, `app/routes.unit.test.ts` (#625), `admin/reports.unit.test.ts` (#539), `recommendations/service.unit.test.ts`, `legacy-collections.unit.test.ts` y los e2e `collections.e2e.ts` y `my-collections.e2e.ts`.

### Riesgos y deuda
- Una denuncia abierta sobre una colección que después pasa a privada sigue en la cola de moderación; el curator ya no puede actuar sobre ella (403), solo el admin.
- La condición pública está en `publicCollectionWhere` y, en SQL crudo, en `recommendations/service.ts`: si cambia, hay que tocar los dos sitios.

## Integración con main (2026-12-03)

- [x] Registrar la 0038 después de la 0037 del sello «Validado», con índice 27 y el timestamp reservado.
- [x] Validar las actualizaciones desde la 0036 y la 0037, y declarar pública la colección de prueba del descubrimiento de recursos sin validar.

## Revisión de #661 (2026-12-03)

- [x] **Denuncias de una colección que pasa a privada.** El listado y su total, el detalle y toda actualización de la denuncia aplican `canManageCollection`: un curator ajeno deja de verla y de atenderla (403), y su dueño y el admin la conservan. La actualización bloquea la colección en la transacción aunque no lleve acción. El listado usa `listReports({ collectionManagerId })`, que repite en SQL la regla del curator (la suya, o pública que no esté en borrador). Tests en `admin/reports.unit.test.ts`, bloque «colección que pasa a privada (#613)».
- [x] **La edición no revierte la visibilidad.** Quien no es curator nunca escribe `visibility`: el formulario no la envía (`editPayload`) y el servidor la descarta aunque coincida con la que leyó.
- [x] **Reglas sobre la fila bloqueada.** `buildCrudRoutes` acepta `lockForWrite`: la edición y el borrado de colecciones vuelven a comprobar el permiso, el paso a revisión y el borrado de privadas sobre la fila bloqueada, en la transacción que escribe. Tests con guardados intercalados en `admin.unit.test.ts`.

### Riesgos y deuda
- Sustituye al riesgo anterior: la denuncia de una colección que pasa a privada sigue en la cola, pero solo la ven su dueño y el admin.
- La regla del curator sobre colecciones está ahora en `canManageCollection`, en `listCollections({ hideOthersDraftsFor, hidePrivateOf })` y en `listReports({ collectionManagerId })`.

## Segunda revisión de #661 (2026-12-03)

- [x] **Recursos de una colección que pasa a privada.** Añadir, quitar y reordenar recursos vuelven a comprobar `canManageCollection` sobre la colección bloqueada, en la transacción que escribe (`withLockedManageableCollection` en `admin/guards.ts`). Tests intercalados en `admin.unit.test.ts`: el curator ajeno recibe 403 y no cambia nada; el dueño sigue reordenando.
- [x] **Feeds de colección sin copia pública en caché.** Los feeds Atom y RSS de colecciones responden `Cache-Control: public, no-cache`: la caché revalida y recibe el 404 en cuanto la colección es privada. Test en `feeds.unit.test.ts`.
