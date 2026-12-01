# Tasks — Colecciones privadas para cualquier usuario (#613)

## Fecha
2026-12-01

## Estado
En curso

## Implementación
- [ ] Migración 0038 `collection_visibility` y `setup.ts`, con relleno a `public` de lo que ya existe.
- [ ] Reglas en `validation.ts`: `isPublicCollection`, `canManageCollection`, `canSetCollectionVisibility`, `collectionDeleteError` y `collectionStatusChangeError`.
- [ ] Repositorio: `visibility` en alta, edición y listados; `publicCollectionWhere`; `hidePrivateOf`.
- [ ] API: puerta de `/collections` a `reader`, alta para todos, borrado de las privadas propias, visibilidad solo para curator y admin.
- [ ] Superficies públicas filtradas: listado, detalle, portada, feeds, valoraciones, visitas, denuncias y recomendaciones.
- [ ] Frontend: «Mis colecciones» para todos, campo «Visibilidad», distintivo, borrar las privadas propias y «Enviar a revisión» solo en las públicas.
- [ ] Textos en los cinco idiomas.
- [ ] Adenda 2026-12-01 en ADR-0008.

## Testing
- [ ] Migración: relleno, idempotencia y `CHECK`.
- [ ] Reglas puras por rol.
- [ ] API: alta y edición por rol, 403 al cambiar la visibilidad, curator sin acceso a privadas ajenas, borrado.
- [ ] API pública: una privada publicada no sale en ninguna superficie.
- [ ] Frontend: campo deshabilitado para quien no es curator y pestaña para `reader`.
- [ ] `bun run test`, `bun run check-types` y lint.
