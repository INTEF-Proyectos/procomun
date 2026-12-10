# Design — Colecciones privadas para cualquier usuario (#613)

## Fecha
2026-12-01

## Opción elegida
Una columna nueva, `collections.visibility`, separada del estado editorial. Se descartó reutilizar el estado: `draft` ya significa «trabajo en curso» y lo ve `admin`, y `review`, `published` y `archived` los ve cualquier curator. «Privada» es otra cosa: solo la ve su dueño.

Una colección sale al público si es pública **y** está publicada.

## Datos
Migración `0038_collection_visibility` (`when` 1794700000000; la 0037 la reserva #587):

```sql
ALTER TABLE collections ADD COLUMN IF NOT EXISTS visibility varchar(20) NOT NULL DEFAULT 'private';
UPDATE collections SET visibility = 'public' WHERE <columna recién creada>;  -- solo en la primera ejecución
CHECK (visibility IN ('private', 'public'))
```

- Las colecciones que ya existen pasan a `public`, sea cual sea su estado. Hasta ahora toda colección estaba pensada para publicarse: las de curator y admin y los itinerarios importados de autores (#432). Así lo publicado se sigue viendo, y lo que está en revisión o en borrador se verá cuando se publique, como hasta ahora.
- Para que el relleno no se repita, la migración lo hace dentro de un bloque que solo corre si la columna no existía.
- El alta nueva nace `private` salvo que un curator o un admin elija «Pública».
- También va en `packages/db/src/setup.ts`.

## Reglas (`packages/db/src/validation.ts`)
- `isPublicCollection(c)`: `visibility === 'public' && editorialStatus === 'published'`. Para el SQL, una condición equivalente en el repositorio (`publicCollectionWhere`).
- `canManageCollection(user, c)`:
  - `admin`: todas.
  - Su dueño (`curatorId === user.id`): las suyas, sea cual sea su rol (ahora también `reader`).
  - `curator`: las ajenas **públicas** que no estén en borrador. Las privadas ajenas, nunca.
  - El resto: nada más.
- `canSetCollectionVisibility(user)`: curator o superior.
- `collectionDeleteError(user, c)`: curator y admin borran lo que gestionan; el resto, solo sus privadas.
- `collectionStatusChangeError(user, c, next)`: lo de #432, y además quien no es curator no manda a revisión una colección privada (RF7).

## API (`apps/api/src/routes/admin/collections.ts` e `index.ts`)
- `index.ts`: la puerta de `/collections` baja a usuario autenticado (`reader`). La puerta global `author` del backoffice deja pasar solo esa ruta.
- `crud-builder`: `roles.create` pasa a `reader`. `remove` deja de exigir `curator` y lo decide `collectionDeleteError`.
- `prepareCreate`: quien no es curator recibe siempre `visibility = 'private'` y `editorialStatus = 'draft'`. Se cierra así el hueco de poder mandar `editorialStatus` en el alta.
- `validateUpdateWith`: 403 si quien no es curator intenta cambiar `visibility`. Mandar el mismo valor no cuenta como cambio.
- `listFilters`: el curator no ve las privadas ajenas (`hidePrivateOf: user.id`, junto a `hideOthersDraftsFor`).

## Superficies públicas
Todas pasan por `publicCollectionWhere`:
- `GET /api/v1/collections` y `GET /api/v1/collections/:slug` (404 si no es pública).
- Portada (usa el listado público).
- Feeds Atom y RSS.
- Valoraciones, visitas y denuncias.
- Recomendaciones (coocurrencia en colecciones, `recommendations/service.ts`).

## Frontend
- «Mis colecciones» (`PublicDashboardIsland`): pestaña para todos los roles por debajo de curator, `reader` incluido, con el botón «Nueva colección».
- `CollectionsCrudIsland`:
  - Formulario de alta para cualquiera.
  - Campo «Visibilidad» (radio «Privada» / «Pública») en el alta y en la edición. Para quien no es curator se ve deshabilitado, con el valor actual y una nota: «Solo el equipo editorial puede hacer pública una colección».
  - Columna o distintivo de visibilidad en el listado.
  - Botón de borrar en las privadas propias.
  - «Enviar a revisión» solo en colecciones públicas.
- Textos en es, en, ca, gl y eu.

## Fuera de alcance
- El flujo para proponer una colección privada para publicación (fase posterior, según #613).
- Compartir una colección privada con otras personas.
