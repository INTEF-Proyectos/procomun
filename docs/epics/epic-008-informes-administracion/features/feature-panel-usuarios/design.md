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

## Sin migración

La 0048 estaba reservada para esta issue, pero no se usa: el esquema de #717
(0043) ya tiene `last_login_at`, `activity_events` y `resources.created_by`.
Añadir una migración vacía solo complicaría el journal de Drizzle.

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
