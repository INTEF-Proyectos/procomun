# Diseño — Informes en el panel de administración (#717)

## Decisión de conjunto

Se añade una sección «Informes» (`analytics`) al backoffice, separada de
«Denuncias» (`reports`). La API vive en `/api/admin/analytics` y exige rol
`admin` en el router y en `admin/index.ts`. La isla solo se ofrece a admin.

## Modelo de datos (migración 0043)

| Elemento | Para qué |
|---|---|
| `resource_view_counts.last_viewed_at` | Última visita válida al recurso. Nula en lo anterior: no se deduce del acumulado |
| `resource_view_daily (resource_id, day, view_count)` | Agregación diaria en UTC. PK `(resource_id, day)`, índice por `day` |
| `account_removals` | Registro de bajas de ADR-0051 §9: `user_id`, `requested_at`, `purged_at`, `origin`, `case_reference`, `resources_choice`, `attribution_withdrawal_requested`, `purge_after`. Sin nombre ni correo ni clave ajena al usuario |
| Índices en `user(last_login_at, created_at, deleted_at)` y `resources(created_at, license)` | Filtros de los informes a escala |

`user.last_login_at` ya existía; ahora se escribe al crear la sesión. Las
visitas históricas siguen en `resource_view_counts.legacy_view_count` y en
`resource_view_counts.view_count`: no se reparten en días ni reciben fecha.

## Reutilización por #664

* `user.last_login_at`: cuentas inactivas sin acceso en 6 meses.
* `resource_view_counts.last_viewed_at` y `resource_view_daily`: recursos sin
  visitas en 12 meses, sin depender del acumulado.
* `account_removals.purge_after`, `markAccountRemovalPurged` y
  `purgeExpiredAccountRemovals`: retención y purga de las bajas.

## API

| Ruta | Informe |
|---|---|
| `GET /resources[/export]` | Recursos. `from`, `to`, `license`, `tag`, `collectionId`, `resourceType`, paginación |
| `GET /users/registrations[/export]` | Altas por fecha |
| `GET /users/last-access[/export]` | Último acceso por fecha |
| `GET /users/most-active[/export]` | Usuarios más activos (eventos de `activity_events`) |
| `GET /users/removals[/export]` | Bajas por fecha |

Las consultas devuelven `{ data, total, limit, offset }`. Las exportaciones
recorren el resultado por páginas del tope de paginación de la API y lo emiten
como `text/csv` en streaming. Cada exportación deja un evento
`admin_report_exported` en `activity_events`, además del registro de
`api_access_logs`.

## Protección de datos

* Solo administración; los informes de usuarios no incluyen correo.
* Las bajas solo llevan el identificador interno y metadatos del expediente.
* La neutralización de fórmulas (`= + - @`, tabulador y CR) se aplica a toda
  celda del CSV.

## Fechas

El rango de fechas filtra la fecha de alta del recurso y, en los informes de
usuarios, la fecha del dato que corresponda (alta, último acceso, actividad o
baja). Una fecha sin hora cubre el día completo en UTC. En los recursos, las
visitas del periodo se suman de la agregación diaria para ese mismo rango.

## 2026-12-19: recuentos de recursos por etiqueta, colección y tipo (#774)

Parte de #655 (apartados 3.1 y 3.4). Nueva pestaña «Recuentos» en «Informes»,
con un selector de informe y, en los dos primeros, un selector de orden.

| Ruta | Informe |
|---|---|
| `GET /resource-counts/tags[/export]` | Recursos por etiqueta. `from`, `to`, `sort`, paginación |
| `GET /resource-counts/collections[/export]` | Recursos por colección. `from`, `to`, `sort`, paginación |
| `GET /resource-counts/types[/export]` | Global por tipo. `from`, `to`; sin paginación |

* Se cuentan los recursos de todos los estados editoriales (respuesta de
  Jacobo en #774): una columna de total y otra por estado, primero
  «Publicado» y después el resto, en el orden de `VALID_STATUSES`. La lista
  de estados sale de esa constante: si cambia, cambian las columnas.
* Los recursos con `deleted_at` no son un estado y no cuentan, igual que en
  el informe de recursos. Las sumas por estado coinciden con el total.
* El rango filtra la fecha de alta del recurso (`resources.created_at`), la
  misma que el informe de recursos. En los importados es la fecha de origen
  del Procomún antiguo. No se usa la fecha de enlace a la colección.
* Se cuenta con `count(distinct)`: un recurso con una etiqueta y su sinónimo,
  o enlazado dos veces a la misma colección, cuenta una vez.
* Etiquetas: una fila por etiqueta canónica, como el listado de etiquetas del
  panel, incluidas las que no tienen recursos. Los sinónimos se suman a su
  canónica, igual que el filtro por etiqueta del informe de recursos.
* Colecciones: una fila por colección, también las vacías, privadas o en
  borrador, con su visibilidad y su estado. Las colecciones no tienen borrado
  lógico.
* Orden (`sort`): `total` (por defecto), `published` o `name`; empata por
  nombre sin tildes ni mayúsculas. Un valor desconocido usa el orden por
  defecto.
* Global por tipo: una fila por valor guardado en `resources.resource_type`,
  con la etiqueta del catálogo actual (`RESOURCE_TYPES`) o el valor tal cual
  si no está en él, y «Sin tipo» si está vacío. No hay tabla de
  correspondencias: cuando #594 cierre el catálogo y se reclasifiquen los
  recursos, el informe lo reflejará sin cambios. Primero va la fila «Todos
  los tipos», que es el total de la plataforma.
* CSV: códigos internos (estados, tipo, visibilidad) como el resto de
  exportaciones; cabeceras `total` y el código de cada estado. El CSV por tipo
  termina con la fila `total`. Cada exportación se audita con
  `admin_report_exported`.
* Rendimiento: cada página agrega en la base de datos con una sola consulta,
  sin N+1. La exportación por etiqueta repite la agregación por cada página
  de 100; si el catálogo de etiquetas crece mucho, se puede exportar de una
  sola consulta.

## 2026-12-19: informe de comunidades (#773)

Parte de #655 (apartado 3.2). Nueva pestaña «Comunidades» en «Informes».

| Ruta | Informe |
|---|---|
| `GET /communities[/export]` | Contenidos publicados en comunidades. `from`, `to`, paginación |

* Una fila por comunidad en `draft` o `published`, aunque tenga cero. Las
  `pending` y `rejected` son solicitudes de creación, no comunidades: no
  tienen miembros que enlacen recursos y no se listan.
* Columnas: título, modalidad (Pública o Privada), estado (Borrador o
  Publicada) y recursos publicados en el periodo. El CSV lleva además `id` y
  `slug`, con los códigos internos de modalidad y estado, como el resto de exportaciones.
* Se cuentan recursos distintos (`count(distinct)`) con `editorial_status =
  'published'` y sin `deleted_at`. Los artículos son recursos de tipo
  «Artículo» (#517) y cuentan igual; una comunidad no enlaza itinerarios ni
  otras publicaciones (ADR-0050, punto 5).
* La fecha es `community_resources.added_at`, el momento en que el recurso se
  enlazó a la comunidad, con los mismos límites inclusivos y en UTC que el
  resto de informes. No se usa la fecha de alta de la comunidad ni la de
  publicación del recurso.
* Los enlaces que crea el importador legacy (#495) llevan como `added_at` la
  fecha de la importación: la exportación del Procomún antiguo no trae la
  fecha en que se añadió cada contenido.
* Orden: más recursos primero, después por título.

## 2026-12-22 · Nombre del tipo en informes y listado (#655)

El informe de recursos, los dos CSV con columna `tipo` y el listado de recursos del panel muestran el nombre del catálogo («Guía docente») y no el identificador (`guia-docente`), como ya hacía la tabla de recursos por tipo. Un valor que no está en el catálogo se muestra tal cual. Un recurso sin tipo, o con solo espacios, aparece como «Sin tipo» en todos ellos. Los filtros y los datos guardados no cambian.
