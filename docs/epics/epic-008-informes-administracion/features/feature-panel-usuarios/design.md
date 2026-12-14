# Diseño — Filtros y ficha de detalle de usuarios (#719)

## Reutilización del seguimiento de #717

No se añade ningún campo ni tabla. La ficha lee lo que ya existe:

* `user.last_login_at`: último acceso autenticado, escrito al crear la sesión.
* `activity_events`: actividad de la cuenta (tipo, descripción, recurso y fecha).
* `resources.created_by`: recursos asociados a la cuenta.

## API

Rutas bajo `/api/admin/users` (el router ya exige sesión y, para estas rutas,
rol `admin` en su interior):

| Ruta | Uso |
|---|---|
| `GET /?status=active\|blocked` | Filtro del listado por estado de la cuenta |
| `GET /:id` | Ficha de la cuenta, ahora con `lastLoginAt` |
| `GET /:id/activity?limit&offset` | Actividad paginada |
| `GET /:id/resources?limit&offset` | Recursos creados por la cuenta |

El filtro de estado se traduce a `isActive` en el repositorio, que ya lo
soportaba. La actividad se pagina en la base de datos con
`listUserActivity` (repositorio de analítica, #717). Los recursos usan
`listResources` con `createdBy`, así que la administración ve también los
borradores. La respuesta de recursos se recorta a los campos que pinta la ficha.

Una cuenta dada de baja no aparece: `getUserById` y `listUsers` excluyen las
bajas lógicas, y las rutas de la ficha responden 404.

## Sin migración de datos

El esquema de #717 (0043) ya tiene `last_login_at`, `activity_events` y
`resources.created_by`, así que no se añade ninguna tabla ni columna nueva.

## Migración 0049 (actualizado 2026-12-14)

Sí se añade una migración, pero solo de índice:
`0049_activity_events_user_index.sql` crea
`idx_activity_events_user_created ON activity_events(user_id, created_at DESC)`,
que existía solo en `setup.ts` (PGlite) y faltaba en PostgreSQL real. La ficha
de usuario y el informe de cuentas más activas filtran y ordenan por cuenta y
fecha.

Nació como 0047 con el mismo `when` que la 0048 de #737, así que una de las dos
se saltaba en silencio según el orden de despliegue. Se renumera a 0049 con
`when` 1795800000000, por detrás de todas las migraciones en vuelo (la última es
la 0048 de #737, 1795600000000). Es idempotente (`CREATE INDEX IF NOT EXISTS`),
así que una base de desarrollo que ya la aplicara como 0047 no se rompe.

## Frontend

`AdminUsersSection` gana dos piezas:

* Píldoras de estado (Todos, Activos, Bloqueados), que viajan como `status` en
  la petición del listado.
* Un botón «Ver ficha» por fila que abre un diálogo con `UserDetailContent`.
  Este componente es puro y recibe los datos ya cargados, para poder probarlo
  sin navegador. Las listas de actividad y recursos se paginan de cinco en
  cinco.

Al bloquear o desbloquear desde el listado se recarga con los filtros actuales:
si el filtro es «Bloqueados» y la cuenta se desbloquea, la fila debe
desaparecer.

## Accesibilidad

El diálogo usa `role="dialog"`, `aria-modal` y etiqueta, como el resto de
diálogos del panel. Los botones de paginación tienen nombre accesible y se
deshabilitan en los extremos. La ficha no depende solo del color: el estado va
escrito («Activo» / «Bloqueado»).

## Orden global de migraciones (2026-12-14)

Ascendente por `when`, desplegando `main` tras cada merge: 0042 (#712,
1795100000000) → 0043 (#727, 1795200000000) → 0044 (#728, 1795300000000) →
0045 (#729/#718, 1795400000000) → 0046 y 0048 (#737, 1795500000000 y
1795600000000) → 0049 (#735, 1795800000000).

La regla es la del migrador de Drizzle: solo aplica `when` mayor que el máximo
registrado, así que cualquier migración que llegue después con un `when` menor
se salta sin error. Por eso esta rama va la última y no se despliega antes que
las demás.
