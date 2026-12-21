# Design — Épica 006: comunidades

## Estado
Propuesta (2026-11-16). Modelo en [ADR-0050](../../negocio/decisiones/0050-modelo-de-comunidades.md). No hay código todavía; los nombres de tablas y rutas son propuestos y se fijan al implementar.

## Resumen
Una comunidad es una entidad propia con metadatos descriptivos, una modalidad (pública o privada), un estado y una lista de miembros con rol de comunidad. Enlaza recursos ya existentes, entre ellos los artículos, que en esta plataforma son recursos de tipo «Artículo» (#517). Reutiliza las taxonomías, las etiquetas y el contador de visitas de los recursos, y no toca los roles globales.

## Qué se reutiliza
| Necesidad | Pieza existente | Cómo |
|---|---|---|
| Etiquetas | `tags` (ADR-0034, ADR-0042) | Tabla de unión `community_tags` |
| Áreas de conocimiento | `knowledge_areas` (ADR-0045) | Tabla de unión `community_knowledge_areas`, máximo 3 como en recursos |
| Contexto educativo | Categorización de dos niveles (ADR-0043, `resource_educational_areas`) | Tabla `community_educational_areas` con la misma forma |
| Visitas | ADR-0044 (`resource_view_counts`, `resource_view_sessions`) | `community_view_counts` y `community_view_sessions` con el mismo mecanismo y `legacy_view_count` |
| Recursos y artículos | `resources` (los artículos son `resource_type = articulo`) | Tabla de unión `community_resources` |
| Imagen | Portada de colecciones (`collections.cover_image_url`) y subidas existentes | `cover_image_url` y la misma validación de imágenes |
| Idempotencia de importación | Patrón `import_source` + `external_id` de `resources` y `collections` (#573) | Mismas columnas e índice único parcial |
| Cuentas importadas | `legacy-procomun:user:<uid>` (#488) y búsqueda por correo (#508) | Resolución de miembros y administradores |
| Autorización | RBAC de Better Auth (ADR-0008) | Rol global solo para `admin`; el resto, por pertenencia |

No se reutiliza `collections` como base: ver ADR-0050, opción B.

## Modelo de datos

```mermaid
erDiagram
  user ||--o{ communities : "crea (created_by)"
  communities ||--o{ community_members : tiene
  user ||--o{ community_members : es
  communities ||--o{ community_join_requests : recibe
  communities ||--o{ community_invitations : emite
  communities ||--o{ community_resources : enlaza
  resources ||--o{ community_resources : "está en"
  communities ||--o{ community_tags : ""
  communities ||--o{ community_knowledge_areas : ""
  communities ||--o{ community_educational_areas : ""
  communities ||--|| community_view_counts : ""
  communities ||--o{ community_legacy_relations : "pendientes de importación"
```

### `communities`
| Columna | Tipo | Notas |
|---|---|---|
| `id` | text PK | |
| `slug` | varchar(512) único | Alias de URL; del título si no se indica |
| `title` | text not null | Metadato «Título» |
| `description` | text not null | Metadato «Texto». Texto plano con párrafos; el HTML legacy se limpia |
| `cover_image_url` | text | Metadato «Imagen» |
| `visibility` | varchar `public` \| `private` | Modalidad. Check constraint |
| `status` | varchar `pending` \| `rejected` \| `draft` \| `published` | Estado. Check constraint |
| `created_by` | text FK `user.id` `on delete set null` | Metadato «Usuario» (creador). Nulo si la cuenta no existe o se borra |
| `created_at` | timestamp | Metadato «Fecha». En importadas, `metadata.communityDate` si existe |
| `published_at` | timestamp | Primera publicación (`metadata.publicationDate` en importadas) |
| `reviewed_by`, `reviewed_at`, `rejection_reason` | | Decisión del `admin` sobre la solicitud |
| `import_source`, `external_id` | text | `legacy-procomun` + ID Drupal. Índice único parcial como en `resources` |
| `legacy_search_id` | text | `idElasticSearch` |
| `legacy_urls` | text[] | `urlDrupal`, para redirecciones futuras |
| `search_vector` | tsvector | Título (A), etiquetas (A), descripción (B), config `es_unaccent` |
| `updated_at`, `deleted_at` | timestamp | Borrado lógico como en recursos |

Campos técnicos adicionales a los nueve de #493, y por qué: `slug` (URL amigable, pedido en el formulario legacy), `visibility` y `status` (modalidad y flujo de aprobación), `reviewed_*` y `rejection_reason` (trazabilidad de la decisión), `published_at`, `import_source`, `external_id`, `legacy_search_id` y `legacy_urls` (trazabilidad de #495), `search_vector` (búsqueda del listado) y `deleted_at`.

### `community_members`
| Columna | Notas |
|---|---|
| `community_id` FK `on delete cascade` | |
| `user_id` FK `user.id` `on delete cascade` | Borrar la cuenta borra la membresía (#504) |
| `role` | `admin` \| `member` |
| `joined_at` | |
| `added_by` | Quién aceptó, invitó o importó (nulo si se unió solo a una pública) |
PK (`community_id`, `user_id`); índice por `user_id` para «Mis comunidades».

### `community_join_requests`
`id`, `community_id`, `user_id`, `status` (`pending` \| `accepted` \| `rejected` \| `cancelled`), `message` (opcional, corto), `decided_by`, `decided_at`, `created_at`. Índice único parcial (`community_id`, `user_id`) `where status = 'pending'`.

### `community_invitations`
`id`, `community_id`, `email` (normalizado) o `user_id`, `role` (`member` por defecto; ver Q-4), `token_hash` (SHA-256; el token en claro solo va en el enlace), `status` (`pending` \| `accepted` \| `declined` \| `revoked` \| `expired`), `invited_by`, `expires_at`, `created_at`, `decided_at`. Al aceptarse, caducar o revocarse se borra el correo (minimización).

> **Revisado el 2026-11-18 (#578):** las solicitudes se borran en cualquier cierre y el correo de las invitaciones también al rechazarlas. Ver «Revisión del 2026-11-18», R-3.

### `community_resources`
`community_id`, `resource_id` FK `on delete cascade`, `added_by`, `added_at`. PK compuesta. No guarda orden: el contenido se lista por fecha o relevancia (las comunidades no son secuencias, a diferencia de los itinerarios).

### Taxonomías y visitas
- `community_tags` (`community_id`, `tag_id`).
- `community_knowledge_areas` (`community_id`, `area_id`), máximo 3 en la aplicación.
- `community_educational_areas` (`community_id`, `category_id`, `option_id`), con los mismos índices únicos parciales que `resource_educational_areas`.
- `community_view_counts` (`community_id` PK, `view_count`, `legacy_view_count`) y `community_view_sessions` (`community_id`, `session_hash`), purgadas como las de recursos.

### `community_legacy_relations`
Relaciones del JSON que el importador no pudo resolver: `community_id`, `kind` (`member` \| `admin` \| `ode` \| `post`), `legacy_id`, `reason`, `last_attempt_at`. Permite reintentar sin el JSON y que la administración vea qué falta. No guarda correos.

### Invariantes en base de datos
- Check de `visibility` y `status`.
- Unicidad de miembro, de solicitud pendiente, de enlace y de `(import_source, external_id)`.
- «Publicada ⇒ al menos un administrador»: lo garantiza el servicio dentro de una transacción con bloqueo de la fila de la comunidad (alta, baja y cambio de rol de miembros, cambio de estado). Se valora además un trigger de restricción diferido; ver «Riesgos».

## Estados

```mermaid
stateDiagram-v2
  [*] --> pending: usuario solicita
  pending --> published: admin aprueba (creador = administrador)
  pending --> rejected: admin rechaza con motivo
  rejected --> pending: el solicitante corrige y reenvía (propuesta, Q-6)
  [*] --> draft: importada con published=0 o sin administrador
  draft --> published: admin de comunidad o de plataforma publica, si hay administrador
  published --> draft: despublicar, o se queda sin administrador
```

- `pending` y `rejected` solo los ve el solicitante y los `admin`.
- `draft` solo lo ven sus administradores y los `admin`. Una comunidad en `draft` sin administrador solo la ven los `admin`, en una lista «Sin administrador».
- Una comunidad pasa sola de `published` a `draft` si se queda sin administrador por una causa ajena (cuenta borrada). Las acciones de usuario que la dejarían sin administrador se rechazan (RF-017, RF-018).
- Al asignar un administrador a un borrador no se publica sola; la publica un administrador (propuesta, Q-7).
- Modalidad y estado son independientes: una privada puede estar publicada y una pública en borrador (casos 328 y 520 de #495).

## Permisos

Actores: anónimo, autenticado, miembro, administrador de comunidad (AC) y `admin` de la plataforma. Los roles globales `reader`, `author`, `editor` y `curator` no dan permisos sobre comunidades: cuenta la pertenencia (#493: no modificar los permisos globales).

| Acción | Anónimo | Autenticado | Miembro | AC | `admin` |
|---|:-:|:-:|:-:|:-:|:-:|
| Ver listado y descripción de publicadas | ✓ | ✓ | ✓ | ✓ | ✓ |
| Ver contenido de una pública | ✓ | ✓ | ✓ | ✓ | ✓ |
| Ver contenido de una privada | — | — | ✓ | ✓ | ✓ |
| Ver lista de miembros (propuesta, Q-3) | — | — | ✓ | ✓ | ✓ |
| Solicitar creación | — | ✓ | ✓ | ✓ | ✓ |
| Aprobar o rechazar creación | — | — | — | — | ✓ |
| Unirse a una pública | — | ✓ | | | |
| Solicitar ingreso a una privada | — | ✓ | | | |
| Aceptar o rechazar solicitudes de ingreso | — | — | — | ✓ | ✓ |
| Invitar | — | — | — (Q-4) | ✓ | ✓ |
| Nombrar o retirar AC, expulsar miembros | — | — | — | ✓ | ✓ |
| Editar metadatos | — | — | — | ✓ | ✓ |
| Enlazar recursos publicados | — | — | propios (Q-2) | cualquiera | cualquiera |
| Desenlazar recursos | — | — | los que enlazó (Q-2) | cualquiera | cualquiera |
| Publicar o despublicar | — | — | — | ✓ (Q-7) | ✓ |
| Borrar | — | — | — | — | ✓ |

Funciones de autorización propuestas, al estilo de `canViewResource` y `canManageCollection`: `canViewCommunity`, `canViewCommunityContent`, `canManageCommunity` (AC o `admin`) y `canReviewCommunityRequest` (`admin`). Para quien no puede ver una comunidad no publicada se responde 404, no 403, para no revelar que existe.

Una cuenta bloqueada no actúa en comunidades. Si un AC está bloqueado, sigue contando como administrador para la invariante (la cuenta existe); ver Q-8.

## Flujos principales

### Crear una comunidad
1. Un usuario autenticado rellena el formulario (título, descripción, imagen, etiquetas, áreas, contexto, modalidad, alias).
2. `POST` crea la comunidad en `pending` con `created_by` = el usuario. No crea membresía todavía.
3. Los `admin` la ven en la cola «Solicitudes de comunidad» del panel de administración.
4. Aprobar: en una transacción, `status = published`, `published_at`, `reviewed_*` y el creador como `admin` de la comunidad. Si el creador ya no existe, no se puede aprobar sin asignar otro administrador.
5. Rechazar: `status = rejected` con motivo obligatorio. El solicitante lo ve en «Mis comunidades».

Errores: alias repetido (409), metadatos inválidos (400), aprobar algo que no está en `pending` (409), quien no es `admin` (403).

### Unirse
- Pública: `POST …/membership` crea la membresía `member` al momento. **Provisional** hasta que se confirme en #493 (R-4).
- Privada: el mismo `POST` crea una solicitud `pending` (409 si ya hay una). Los AC la ven en su panel; aceptar crea la membresía y cierra la solicitud en la misma transacción.

### Invitar
1. Un AC indica el correo de la persona invitada.
2. Se crea la invitación con token y caducidad (propuesta: 14 días).
3. La persona, con sesión iniciada con ese correo, la acepta o la rechaza desde el enlace o desde «Mis comunidades».
4. La respuesta de la API es la misma exista o no una cuenta con ese correo, para no permitir averiguar quién está registrado.

### Enlazar contenido
`PUT …/resources/:resourceId` comprueba que el recurso está publicado y que quien enlaza puede hacerlo (tabla de permisos). Un recurso despublicado sigue enlazado pero no se lista.

### Quedarse sin administrador
Borrar una cuenta borra sus membresías por cascada. Tras borrar una cuenta, el servicio de usuarios pasa a `draft` las comunidades publicadas que se han quedado sin administrador y lo registra en `activity_events`. Además, un comando de diagnóstico (`communities:check`, feature F1) lista cualquier comunidad publicada sin administrador.

> **Revisado el 2026-11-18 (#578):** la baja actual es lógica (`softDeleteUser` conserva la fila y la membresía) y la purga de #577 llega a los 30 días. El cambio a `draft` tiene que ocurrir en la baja lógica, no en el borrado físico. Ver R-2.

## Contratos API (propuestos)

Públicos, en `/api/v1` (sesión opcional):
- `GET /communities?q=&tags=&admin=&from=&to=&visibility=&page=`: publicadas.
- `GET /communities/:slug`: descripción, recuentos, administradores y, si `canViewCommunityContent`, indicador de acceso al contenido.
- `GET /communities/:slug/resources?q=&type=&page=`: contenido publicado. 404 si no se puede ver; 403 en privada para quien no es miembro.
- `GET /communities/:slug/members`: solo miembros, AC y `admin`.
- `POST /communities/:slug/views`: visita (ADR-0044).

Con sesión, en `/api/admin` (patrón actual de gestión):
- `POST /communities` · `GET /communities?scope=mine|pending|all` · `PATCH /communities/:id`.
- `POST /communities/:id/approve` · `POST /communities/:id/reject`.
- `PATCH /communities/:id/status` (`draft` ↔ `published`).
- `POST /communities/:id/membership` (unirse o solicitar) · `DELETE /communities/:id/membership` (abandonar).
- `GET /communities/:id/requests` · `POST /communities/:id/requests/:rid/accept|reject`.
- `POST /communities/:id/invitations` · `DELETE /communities/:id/invitations/:iid` · `POST /community-invitations/:token/accept|decline`.
- `PATCH /communities/:id/members/:userId` (rol) · `DELETE /communities/:id/members/:userId`.
- `PUT|DELETE /communities/:id/resources/:resourceId`.
- `PUT /communities/:id/admins` (solo `admin`: asignar administrador a una sin él).

Todas las respuestas usan los códigos y el formato de error actuales de la API.

## Navegación e interfaz
- Enlace «Comunidades» en `PublicLayout` (navegación superior y pie), después de «Colecciones», con el mismo estado activo por ruta.
- Rutas: `/comunidades` (listado con buscador y filtros), `/comunidades/:slug` (ficha), `/comunidades/nueva` (solicitud), `/comunidades/:slug/gestionar` (panel del AC: metadatos, solicitudes, invitaciones, miembros y contenido).
- «Mis comunidades» en el perfil: a las que pertenezco, mis solicitudes de creación e ingreso y mis invitaciones.
- Panel de administración: cola de solicitudes de creación y lista «Sin administrador».
- En la ficha del recurso, «Está en las comunidades…» con las públicas publicadas (propuesta, Q-1).
- Componentes del design system actual (tarjetas, pills, paginación, formularios de colecciones), textos en Paraglide (es, en, ca, gl, eu), WCAG 2.1 AA: estados anunciados con `aria-live`, botones con nombre accesible, foco tras cada acción, sin color como único indicador de modalidad o estado.

## Importador (#495)

Comando `import:legacy-communities --source-file <comunidades.json> [--dry-run] [--limit <n>] [--only <id>] [--report-dir <ruta>]`, con el patrón de `import:legacy-users` y `import:legacy-itineraries` (#573). Se ejecuta a mano (D6). Orden previo: usuarios (#488), recursos ODE y artículos (#517).

| JSON | Destino |
|---|---|
| `id` | `external_id` (con `import_source = legacy-procomun`) |
| `label` (o `metadata.titleStr`) | `title` |
| `description` | `description` en texto plano, misma limpieza que #573 |
| `type` | `visibility`: `community` → `public`, `community_private` → `private` |
| `published` (nivel superior) | `published` si hay administrador; si no, `draft`. `0` → `draft`. Se ignora `metadata.published` |
| `idElasticSearch` | `legacy_search_id` |
| `urlDrupal` | `legacy_urls` |
| `metadata.communityDate` | `created_at` |
| `metadata.publicationDate` | `published_at` |
| `metadata.labelsStr` | etiquetas, con la normalización del catálogo (ADR-0042) |
| `admins` | miembros con rol `admin` |
| `miembros` | miembros con rol `member` (un administrador que también figure como miembro queda como `admin`) |
| `odes`, `posts` | `community_resources` |
| `metadata.certified`, `metadata.communityAdminSupsStr`, resto | Sin destino por ahora; se cuentan en el informe (Q-9, Q-10) |

Reglas:
- `-` o cadena vacía = sin relaciones. Las listas se separan por comas y se recortan.
- Usuarios: primero por el correo que añadirá el exportador (D8), con la regla de #508; si no viene, por el ID `legacy-procomun:user:<uid>`. Las cuentas dadas de baja no cuentan.
- Recursos y artículos: el JSON los da por ID Drupal (`38341`, `19648`), pero los recursos importados se identifican por `idODE` y los artículos por su ID de Elasticsearch. Hace falta una correspondencia (Q-11).
- Lo que no se resuelve se guarda en `community_legacy_relations` y sale en el informe. Reimportar reintenta lo pendiente.
- Una comunidad falla sola (registro inválido o error de base de datos) sin parar el lote; cada comunidad va en su propia transacción.
- Idempotencia: por (`import_source`, `external_id`). Reimportar actualiza título, descripción y fechas, añade relaciones nuevas y no borra las añadidas a mano. No toca el alias, el estado cambiado a mano ni los administradores asignados a mano.

> **Revisado el 2026-11-18 (#578):** estas reglas no impiden que una reimportación devuelva a alguien expulsado o restaure un rol degradado, y chocan con el flujo de estados en el caso 607. Las reglas que valen son las de R-1.
- Sin administrador resuelto: `draft`, `created_by` nulo y aviso `no_admin` en el informe. Se lista en «Sin administrador» del panel.
- Informe sin correos ni nombres (#543); los errores de base de datos pasan por `summarizeDbStepError`.

Resultado esperado con `Prueba_montar_comunidades.json` (depende de lo importado antes):

| ID | Modalidad | Estado esperado | Miembros | Admins | ODE | Artículos |
|---|---|---|---|---|---|---|
| 328 | privada | `published` | 1 (el admin 3848) | 1 | 3 | 0 |
| 520 | pública | `draft`, sin administrador | 0, 1 sin resolver | 0, 1 sin resolver | 0 | 0 |
| 607 | pública | `draft`, sin administrador (aunque `published` = 1) | 8, 17 sin resolver | 0, 1 sin resolver | 0 | 4, 1 sin resolver (19660) |
| 654 | pública | `published` | 2, 1 sin resolver (27287) | 1 | 0 | 0 |
| 829 | pública | `draft` con administrador | 1 | 1 | 0 | 0, 1 sin resolver (101331) |

## Búsqueda y descubrimiento
- Listado de comunidades con FTS propio (`search_vector`, `websearch_to_tsquery('es_unaccent', …)`), filtros por etiquetas, administrador, fecha y modalidad. Índice GIN parcial sobre las publicadas.
- Las comunidades no entran en la búsqueda general de recursos en esta épica (fuera de alcance). El buscador interno de la ficha filtra los recursos enlazados con el FTS de recursos ya existente.
- Pertenecer a una comunidad no cambia la posición de un recurso en el catálogo.
- Feeds y sitemap: solo comunidades publicadas, si se añaden (no es requisito).

## Moderación
- La creación pasa siempre por la aprobación de un `admin` (cola en el panel).
- Los AC moderan su comunidad: miembros, solicitudes y contenido enlazado.
- Los `admin` hacen de respaldo: asignan administradores, despublican y borran.
- Un recurso enlazado sigue su propio flujo editorial; si se retira, desaparece de la comunidad.
- El texto y la imagen de la comunidad no pasan por el flujo editorial de recursos; los revisa el `admin` al aprobar. Las ediciones posteriores del AC no se revisan (propuesta, Q-5).
- Auditoría: aprobaciones, rechazos, cambios de estado, altas y bajas de administradores y expulsiones van a `activity_events`.

## Datos personales (#504)
- Responsable: INTEF; tratamiento «Red social docente», base 6.1.e RGPD (respuesta en #504). Las comunidades entran en ese tratamiento.
- La membresía revela la afiliación de una persona a un grupo. Minimización propuesta (Q-3): el público ve el número de miembros y el nombre público de los administradores (necesario para saber a quién se pide el ingreso); la lista nominal solo la ven miembros, AC y `admin`. Nunca se publica el correo.
- Las invitaciones guardan el correo solo mientras están pendientes.
- Borrar la cuenta borra membresías, solicitudes e invitaciones (cascada); las comunidades que se queden sin administrador pasan a `draft`.
- El derecho de acceso y portabilidad de #504, si se implementa en la aplicación, debe incluir las comunidades del usuario y su rol.
- El informe del importador y `community_legacy_relations` no guardan correos ni nombres; solo IDs legacy.
- Los adjuntos de #495 con usuarios incluyen DNI, fecha de nacimiento y hash de contraseña: se usan solo en local y no se copian a fixtures del repositorio. Los tests usan datos sintéticos.

## Observabilidad
- Eventos de actividad listados arriba.
- Métricas: solicitudes de creación pendientes y su antigüedad, comunidades sin administrador, miembros y recursos por comunidad, visitas.
- Informe JSON del importador en `--report-dir`.

## Estrategia de pruebas
- Unitarias de permisos (`canViewCommunity`, `canViewCommunityContent`, `canManageCommunity`) con cada actor y cada combinación de modalidad y estado.
- Unitarias de la invariante del administrador: quitar, expulsar, abandonar y degradar al último AC; borrar su cuenta.
- Integración (PGlite) del flujo de creación y aprobación, de unirse, solicitar e invitar, y de las llamadas directas a la API que intentan saltarse la aprobación o ver contenido privado.
- Mapeo puro del importador y prueba de integración con un JSON sintético que reproduce los cinco casos de #495 (sin datos personales reales).
- Componentes de interfaz con Testing Library y comprobaciones de accesibilidad; e2e del flujo principal.

## Riesgos
- La invariante «publicada ⇒ administrador» repartida en el servicio puede romperse con una escritura directa; mitigación: comprobación periódica y, si hace falta, trigger diferido en PostgreSQL (verificar que PGlite lo soporta).
- La correspondencia de IDs Drupal de ODE y artículos no existe hoy en `resources` (Q-11). Sin ella el importador no asocia contenido.
- Volumen: comunidades con cientos de miembros o artículos (351 tiene 49 miembros y 107 artículos); paginar siempre.
- Spam de solicitudes de creación: limitar las pendientes por usuario (propuesta: 3).
- Dependencia de #504 para los textos legales y la exportación de datos.

## Preguntas abiertas (2026-11-16)
- Q-1: en una privada, ¿qué es contenido interno para quien no es miembro? Propuesta: la lista de recursos enlazados y la de miembros. ¿La ficha del recurso dice en qué comunidades privadas está?
- Q-2: ¿puede un miembro enlazar recursos? Propuesta: sus propios recursos publicados, y desenlazar los que él enlazó.
- Q-3: ¿quién ve la lista de miembros? Propuesta: solo miembros, AC y `admin`; el público ve el número y los administradores.
- Q-4: invitaciones: ¿solo los AC o también los miembros? ¿Por correo a cualquiera o solo a cuentas existentes? ¿Se puede invitar como administrador? ¿Caducidad?
- Q-5: moderación: ¿denuncias de comunidades? ¿Se revisan las ediciones posteriores de la descripción o la imagen?
- Q-6: ¿se puede corregir y reenviar una solicitud rechazada?
- Q-7: ¿puede el AC despublicar y volver a publicar su comunidad, o solo el `admin`? ¿Se publica sola al asignarle administrador si en el origen estaba publicada?
- Q-8: un AC con la cuenta bloqueada, ¿cuenta como administrador?
- Q-9: `metadata.certified`: ¿hay sello en comunidades?
- Q-10: `metadata.communityAdminSupsStr` trae 25 correos en la 607 (tantos como miembros) y un nombre de usuario en la 654: ¿qué es?
- Q-11: el exportador da los ODE y artículos por ID Drupal; ¿puede dar `idODE` y el ID de Elasticsearch, como los itinerarios de #573?
- Q-12: faltan en la exportación imagen, áreas de conocimiento, contexto educativo y visitas.

## Revisión del 2026-11-18 (#578)

Ajustes tras la revisión de #578. Prevalecen sobre lo anterior donde lo contradigan; el texto previo se conserva para que quede la trazabilidad.

### R-1. Reimportación: respetar lo decidido en la plataforma

**Una sola regla de estado**: la importación solo decide el estado al **crear** la comunidad (`published` = 1 y administrador resuelto → `published`; si no, `draft`). Al reimportar una comunidad que ya existe, nunca cambia `status`. Coincide con el flujo de estados y con la propuesta de Q-7: un borrador que recibe administrador no se publica solo.

**Relaciones ya aplicadas.** `community_legacy_relations` deja de guardar solo lo no resuelto y pasa a registrar todas las relaciones del JSON (`member`, `admin`, `ode`, `post`), cada una con un estado:

| Estado | Significado |
|---|---|
| `pending` | No se pudo resolver (cuenta o recurso aún no importado). Se reintenta en cada reimportación |
| `applied` | Se aplicó una vez. No se vuelve a aplicar aunque la membresía o el enlace ya no existan |

Siguen sin guardarse correos ni nombres: solo IDs legacy y el ID interno resuelto.

Reglas de la reimportación:

1. Una relación `applied` no se vuelve a aplicar. Respeta así las expulsiones, los abandonos, los recursos desenlazados y las cuentas borradas después de la primera importación.
2. Nunca cambia el rol de una membresía que ya existe. Respeta las degradaciones y los ascensos hechos en la plataforma.
3. Solo intenta las relaciones `pending` y las que aparezcan nuevas en el JSON.
4. Un administrador `pending` que se resuelve (caso 607) entra como administrador de la comunidad, pero la comunidad sigue en `draft`. El informe lo señala con el aviso `admin_resolved_draft` y la comunidad pasa de la lista «Sin administrador» a los borradores de su administrador, que la publica (o la publica un `admin`).

Pruebas de integración que se añaden a F4:

- Reimportar tras expulsar a un miembro importado: no vuelve.
- Reimportar tras degradar a `member` a un administrador importado: sigue siendo `member`.
- Reimportar tras abandonar la comunidad o desenlazar un recurso: no vuelve.
- Caso 607: la primera importación deja `draft` sin administrador. Se importa después la cuenta del administrador y se reimporta: queda como administrador, la comunidad sigue en `draft` y aparece el aviso `admin_resolved_draft`.
- Reimportar dos veces sin cambios: ninguna escritura.

### R-2. Baja lógica del último administrador

La baja actual (`softDeleteUser`) marca `deleted_at`, desactiva la cuenta, la banea y borra sus sesiones, pero conserva la fila de `user` y por tanto la membresía. Con la purga a los 30 días de #577, una comunidad podría seguir publicada todo ese tiempo sin nadie que la gestione.

- **Cuándo deja de contar**: un administrador cuenta para la invariante mientras su cuenta no esté dada de baja (`user.deleted_at IS NULL`). Deja de contar en el momento de la baja lógica, no en la purga.
- La invariante pasa a ser «publicada ⇒ al menos un administrador con cuenta no dada de baja». `communities:check` usa la misma condición.
- **Misma transacción**: la baja lógica (la de administración que ya existe y la del propio usuario de #577) marca `deleted_at` y, en la misma transacción, bloquea las filas de las comunidades donde la cuenta es administradora. Las publicadas que se quedan sin administrador pasan a `draft` y lo registran en `activity_events`. Si algo falla, no se aplica ni la baja ni el cambio de estado. Hoy `softDeleteUser` hace dos escrituras sin transacción; hay que envolverlas.
- La membresía se conserva hasta la purga, que la borra en cascada. La purga ya no cambia el estado de ninguna comunidad.
- Si un `admin` deshace la baja dentro de los 30 días (#577), la persona recupera el rol, pero la comunidad sigue en `draft` hasta que alguien la publique, igual que en R-1.
- **Pruebas**: baja lógica sin purga del único administrador → la comunidad pasa a `draft` y la fila de membresía sigue; baja de un administrador cuando hay otro → la comunidad sigue publicada; fallo forzado en el cambio de estado → la cuenta no queda dada de baja; deshacer la baja → sigue en `draft`.

**Cuenta bloqueada (Q-8, revisada).** Bloquear (`is_active = false`, sin `deleted_at`) es distinto de dar de baja. En el Procomún antiguo, bloquear solo impide entrar y el contenido sigue igual (#504). Hay dos opciones:

- **A (propuesta)**: el administrador bloqueado no puede actuar, pero sigue contando para la invariante. La comunidad sigue publicada y aparece en una lista «Con administración bloqueada» del panel para que un `admin` asigne a otra persona. Es lo más parecido al antiguo.
- **B**: el bloqueo cuenta como una baja para la invariante. En la misma transacción del bloqueo, las comunidades publicadas que se quedan sin administrador activo pasan a `draft`.

Hace falta decisión de negocio. Si se elige B, se aplican al bloqueo las mismas pruebas que a la baja.

### R-3. Regla común con #577 (épica 007)

**Propuesta pendiente de validar con negocio y con la responsable legal (DPD).** Se aplica igual en #577 (`design.md` §12.4 de la épica 007) y en #578:

- **Visibilidad**: el público, también en las comunidades públicas, ve el número de miembros y el nombre para mostrar de quienes administran, para saber a quién pedir el ingreso. La lista nominal de miembros solo la ven los miembros, los administradores de la comunidad y los `admin`. El correo no se muestra nunca. Al aceptar el rol de administrador se avisa de que su nombre se verá en la ficha.
- **Invitaciones**: caducan a los **14 días**.
- **Correo de la invitación**: se borra en cualquier estado de cierre (`accepted`, `declined`, `expired` o `revoked`), junto con `token_hash`. La fila queda sin correo, con el estado y las fechas. Las caducadas las limpia el proceso programado de la purga de #577.
- **Solicitudes de ingreso**: `community_join_requests` solo guarda solicitudes pendientes. Al aceptar, rechazar o retirar la solicitud se borra la fila, con su mensaje, en la misma transacción. Si se acepta, se crea la pertenencia. La decisión queda en `activity_events` sin el mensaje. Así desaparecen `accepted`, `rejected` y `cancelled` del modelo y la contradicción con el apartado «Datos personales».
- El contador de visitas de las comunidades (RF-026) depende de la misma decisión que el de recursos en #577 (§12.3 de la épica 007).

**Pruebas**: un test de integración por cada estado de cierre de la invitación (aceptada, rechazada, caducada y revocada) que compruebe que no quedan ni el correo ni el hash del token. Otro por cada cierre de la solicitud (aceptada, rechazada y retirada) que compruebe que no queda la fila ni el mensaje.

### R-4. Incorporación directa a las comunidades públicas: provisional

RF-014 (unirse sin aprobación a una pública, como en el antiguo) está **pendiente de confirmar** en [#493](https://github.com/INTEF-Proyectos/procomun/issues/493#issuecomment-6920285810). Hasta que haya respuesta se trata como provisional en los requisitos, en la ADR-0050 y en la validación. Si la respuesta es que también necesitan aprobación, las públicas usan el mismo flujo de solicitud que las privadas (RF-015): `POST …/membership` crea una solicitud y el modelo no cambia.

### Preguntas abiertas que se añaden o cambian (2026-11-18)
- Q-8 (revisada): cuenta bloqueada de un administrador, opción A o B de R-2.
- Q-13: ¿se confirma la incorporación directa a las comunidades públicas (R-4)?
- Q-14: ¿se valida con negocio y con la responsable legal la regla común de R-3 (visibilidad de quienes administran, 14 días y borrado al cerrar)?

## Segunda revisión del 2026-11-18 (#578)

Dos ajustes de acceso tras la revisión de `e85b78d`. Prevalecen sobre lo anterior donde lo contradigan; el texto previo se conserva.

### R-5. Identidad de miembros y administradores: el UID legado manda

Sustituye la regla de usuarios de «Importador» (que buscaba primero por correo y usaba el UID solo si faltaba el correo). Un correo institucional puede haberse reasignado y estar verificado por otra persona, así que no puede decidir quién recibe una membresía ni la administración.

- **Referencia principal**: `legacy-procomun:user:<uid>` (#488), o una correspondencia validada de ese UID con una cuenta. Si resuelve a una cuenta activa, se usa esa.
- **El correo del exportador (D8) no resuelve por sí solo.** Solo sirve para detectar conflictos: se compara con la cuenta que resuelve el UID, sin guardarlo.
- **Conflicto**: si el UID resuelve a una cuenta y el correo a otra distinta, o el UID no resuelve pero el correo sí a una cuenta no vinculada a ese UID, la relación queda `pending` en `community_legacy_relations` con `reason = identity_conflict` y sale en el informe como aviso. No se asigna ni la membresía ni el rol de administrador a ninguna de las dos. El informe lleva solo IDs legacy y el ID interno; **nunca el correo**.
- **Sin UID resuelto ni conflicto** (UID sin cuenta y correo sin cuenta): `pending` como hasta ahora (`unresolved_user`).
- Las cuentas dadas de baja siguen sin contar. Una relación en conflicto solo se aplica tras revisión manual (vincular el UID a la cuenta correcta) y en la siguiente reimportación; sigue las reglas de R-1.
- Si la comunidad se queda sin administrador por un conflicto, queda en `draft` con `no_admin` (RF-032).
- **Regla común con #577 (épica 007)**: la identidad de una persona entre el Procomún antiguo y esta plataforma se resuelve por UID, nunca por correo. #577 no se edita desde esta rama; se propone allí la misma regla y se anota como remisión en Q-15.

**Pruebas previstas (F4, PGlite)**: (1) UID y correo en cuentas distintas: ni miembro ni administrador asignados a ninguna, relación `pending` con `identity_conflict`, informe sin correo; (2) caso de administrador en conflicto: la comunidad queda en `draft` con `no_admin`; (3) UID resuelto y correo coincidente o ausente: se asigna a la cuenta del UID; (4) correo que coincide con una cuenta sin vínculo y UID sin cuenta: no se asigna; (5) tras vincular el UID, la reimportación aplica la relación una sola vez.

### R-6. Invitaciones: solo desde una cuenta activa con el correo verificado

La configuración actual permite iniciar sesión con un correo sin verificar (`.env.example`), así que la coincidencia de direcciones no demuestra el control del buzón. Sustituye el paso 3 de «Invitar».

- Una invitación dirigida a un correo solo **se muestra y se puede aceptar o rechazar** desde una cuenta **activa** (sin `deleted_at` ni bloqueo) cuyo correo coincide con el de la invitación **y está verificado** (`email_verified = true`).
- **Misma regla en las dos vías**, aplicada en el servidor en una única función compartida: el enlace con token (`…/invitations/<token>`) y «Mis comunidades» (`GET …/me/invitations`, `POST …/invitations/<id>/accept|decline`). La interfaz no decide nada.
- Una cuenta con el correo sin verificar: «Mis comunidades» no lista la invitación y aceptar devuelve la misma respuesta que una invitación inexistente o de otra persona (404 genérico), sin revelar que existe. La página del enlace puede ofrecer reenviar el correo de verificación, sin confirmar la invitación.
- Invitaciones por `user_id` (cuenta ya existente): se mantiene la comprobación de que la sesión es esa cuenta y está activa; no hay correo que verificar.
- La verificación se comprueba en el momento de aceptar, no solo al listar: aceptar es una escritura y repite la comprobación dentro de la transacción.

**Pruebas previstas (F3)**: (1) correo coincidente **sin verificar**: no aparece en «Mis comunidades», aceptar por el enlace y por la API devuelve el 404 genérico y no se crea la membresía; (2) cuenta **verificada** con el correo coincidente: puede listar, aceptar y rechazar por las dos vías; (3) cuenta verificada con otro correo: 404; (4) cuenta dada de baja o bloqueada con el correo verificado: no puede; (5) la respuesta de una invitación a una dirección sin cuenta es idéntica a la de una con cuenta (RF-016, punto 4).

### Preguntas abiertas que se añaden (segunda revisión)
- Q-15: confirmar con #577 que la regla de identidad por UID (R-5) es común a ambas épicas. Sin respuesta, esta épica la aplica igualmente al importador.

## Tercera revisión del 2026-11-18 (#578)

Un ajuste de R-5 tras la revisión de `c0a2949a`. Prevalece sobre R-5 donde lo contradiga; el texto previo se conserva.

### R-7. Resolución manual de una relación en `identity_conflict`

**Problema.** Con R-5, si el UID legado ya está vinculado a la cuenta correcta pero el correo del JSON se ha reasignado a otra persona, vincular el UID no basta: en cada reimportación el UID y el correo siguen apuntando a cuentas distintas y la relación vuelve a salir en `identity_conflict`. Si era el único administrador, la comunidad seguiría en `draft` sin salida.

**Qué se registra.** Una resolución manual autorizada sobre una relación concreta de `community_legacy_relations`. Se guarda en una tabla propia, `community_legacy_resolutions`:

- `id`, `community_id`, `kind` (`member` \| `admin`), `legacy_id` (UID legado, `legacy-procomun:user:<uid>`), `user_id` (cuenta confirmada), `resolved_by` (usuario `admin` que la registra), `resolved_at`, `note` (texto libre corto, opcional, sin correos; se valida que no contenga una dirección) y `revoked_at` (nulo mientras vale).
- Índice único parcial sobre (`community_id`, `kind`, `legacy_id`) donde `revoked_at` es nulo: una sola resolución vigente por relación.
- **No guarda el correo** ni en la tabla ni en la nota. La resolución dice «para esta relación, el UID manda y la cuenta es esta»; no necesita saber qué correo había.

**Quién y cómo.** Solo un usuario con rol global `admin` (no un administrador de comunidad), desde la herramienta de revisión de relaciones pendientes (API `POST /api/admin/communities/:id/legacy-relations/:relationId/resolve`, F4; antes, el comando `import:legacy-communities resolve`). Requisitos del servidor:

1. La relación está `pending` con `reason = identity_conflict`.
2. El UID está vinculado (#488) a una cuenta **activa** y esa es la `user_id` que se confirma; si el UID no está vinculado, se rechaza («vincula primero el UID»).
3. Quien resuelve ve la cuenta del UID y los IDs internos, **nunca el correo del JSON**; confirma de forma explícita que la cuenta del UID es la correcta.
4. En la misma transacción se inserta la resolución y se escribe en `activity_events` el evento `community_legacy_resolution_created` con actor, comunidad, `kind`, `legacy_id` y `user_id`, y sin correo.

Se puede revocar (`revoked_at` más evento `…_revoked`): una revocación no deshace lo ya aplicado, solo impide que la resolución se use en otra ejecución.

**Cómo la usa el importador.** En la siguiente ejecución, al evaluar una relación `member` o `admin`:

1. Resuelve el UID a su cuenta (R-5).
2. Si hay una resolución vigente para (`community_id`, `kind`, `legacy_id`) y su `user_id` es la cuenta que resuelve el UID, **no abre `identity_conflict`**, aunque el correo apunte a otra cuenta. El correo del JSON se ignora para esa relación y no se asigna nada a la cuenta del correo.
3. Aplica la relación a la cuenta confirmada por UID con las reglas de R-1: una sola vez (la relación pasa a `applied`), sin cambiar el rol de una membresía existente y sin volver a aplicar lo ya aplicado.
4. Si la cuenta del UID cambió desde que se registró la resolución (ya no coincide con `user_id`) o está dada de baja, la resolución no vale: vuelve `identity_conflict` y hay que resolver de nuevo.
5. El informe cuenta la relación como `applied_by_resolution` con IDs legacy e internos, sin correo.

**Estado de la comunidad (sigue R-1).** La importación solo decide el estado al crear la comunidad. Si el administrador resuelto era el único y la comunidad estaba en `draft` con `no_admin`, tras reimportar el administrador existe, pero la comunidad **sigue en `draft`** (aviso `admin_resolved_draft`) hasta que un administrador la publica de forma explícita. Nunca se publica sola.

**Descartado**: guardar el correo «aprobado» (sería guardar el dato que se quiere evitar y se invalidaría al reasignarse otra vez); asignar a la cuenta del correo (es el fallo que R-5 evita); permitir que el administrador de la comunidad resuelva (el conflicto es de identidad de cuenta, no de la comunidad).

**Pruebas previstas (F4, PGlite)**: ver la tabla en `validation.md`, «Resolución manual de `identity_conflict`».

### Preguntas abiertas que se añaden (tercera revisión)
- Q-16: confirmar que solo el rol global `admin` registra resoluciones y que basta una sola persona, sin doble confirmación. Sin respuesta, se aplica así.

## Respuestas de #493 e implementación de F1 — 2026-12-09

Prevalece sobre lo anterior donde lo contradiga; el texto previo se conserva.

### Respuestas de #493

- **Q-13:** las comunidades públicas también piden el ingreso, y lo aprueba un administrador de la comunidad. El flujo es el de las privadas: `POST …/membership` crea siempre una solicitud (F3). Desaparece la incorporación directa de R-4.
- **Q-4:** invitan los miembros y los administradores. La invitación va por correo, caduca a los 14 días y siempre es como miembro.
- **Q-8:** opción B de R-2. El bloqueo cuenta como una baja para la invariante.
- **Q-6:** una solicitud rechazada se corrige y se reenvía.
- **Se confirman** Q-1, Q-2, Q-3, Q-5 y Q-7 tal como se propusieron.
- **Q-9 a Q-12 (importador):** IDs como `[idDrupal: idElasticSearch]`, también para los itinerarios. De `metadata`, solo `labelsStr`. Imagen por ruta relativa. Sin áreas, sin contexto y sin visitas antiguas.

### Implementación de F1

**Migración `0040_communities`** (el 0038 y el 0039 los tienen #661 y #667). Crea `communities`, `community_members`, `community_join_requests`, `community_invitations`, `community_resources`, `community_tags`, `community_knowledge_areas` y `community_view_sessions`. Cambios respecto al modelo propuesto:

| Propuesto | Implementado | Motivo |
|---|---|---|
| `community_educational_areas` | `communities.educational_areas` JSONB | Igual que las colecciones (#611). El listado no filtra por contexto |
| `community_view_counts` con `legacy_view_count` | `communities.view_count` y `community_view_sessions` | Igual que las colecciones (#608). El Procomún antiguo no contaba visitas de comunidades |
| `search_vector` con índice GIN | Búsqueda sin tildes en título y descripción | Igual que las colecciones. Son unas decenas; el FTS se añade si crece el volumen |
| `deleted_at` | Borrado físico por un `admin` | Borra en cascada miembros, solicitudes, invitaciones, enlaces y visitas. No conserva datos personales de comunidades retiradas |
| `community_join_requests.status` | Sin estado: solo hay filas pendientes, con unicidad por comunidad y usuario | R-3 |
| `community_invitations` con `email` o `user_id` y rol | Solo `email`, rol fijo `member` | Q-4. Dos `CHECK` obligan a que una pendiente tenga correo y token y a que una cerrada no tenga ninguno de los dos (R-3) |
| `community_legacy_relations` en F1 | Pasa a F4 con `community_legacy_resolutions` | Solo la usa el importador y su forma la fijan R-1, R-5 y R-7 |

**Invariante «publicada ⇒ al menos un administrador activo».** Una cuenta cuenta como activa con `deleted_at` nulo e `is_active = true`. Se mantiene en transacción, con la fila de la comunidad bloqueada:

- `setCommunityMemberRole` y `removeCommunityMember` rechazan con 409 degradar, expulsar o dejar salir al último administrador activo de una publicada. En un borrador sí se permite.
- `setCommunityStatus` no publica un borrador sin administrador activo.
- `approveCommunity` publica y hace administrador a quien la pidió en la misma transacción. Si esa cuenta ya no está activa, no aprueba.
- `softDeleteUser` y `setUserBlocked` (también por `updateUser`) van ahora en una transacción. Esa transacción pasa a `draft` las publicadas que se quedan sin administrador activo y lo registra en `activity_events` (`community_unpublished_without_admin`). Si algo falla, no se aplica nada. La membresía se conserva. Desbloquear o deshacer la baja no vuelve a publicar.
- `communities:check` lista las publicadas sin administrador activo y sale con error si hay alguna.

**Alias.** Si no se indica, se genera desde el título con un sufijo, como en las colecciones. Solo admite minúsculas sin tildes, cifras y guiones. Se puede cambiar mientras la solicitud está pendiente o rechazada; una vez aprobada no cambia, para no romper enlaces.

**Contratos de la API.** Sustituyen a los propuestos en «Contratos API».

Sin sesión o con ella, en `/api/v1/communities`:

| Ruta | Qué hace |
|---|---|
| `GET /?q=&visibility=&tag=&admin=&from=&to=&limit=&offset=` | Listado de publicadas, con recuentos y administradores activos, sin correos |
| `GET /:slug` | Ficha según `canViewCommunity`, más un bloque `viewer` con el rol y lo que se puede hacer. El motivo del rechazo solo lo ven quien la pidió y quien la gestiona |
| `GET /:slug/resources?q=&type=` | Contenido publicado y recuento por tipo. 403 si la comunidad es visible pero el contenido no |
| `GET /:slug/members` | Lista nominal sin correos. 403 si no se es miembro ni `admin` |
| `POST /:slug/view` | Visita (ADR-0044) |

Con sesión, también en `/api/v1/communities`:

| Ruta | Qué hace |
|---|---|
| `POST /` | Solicitud de creación en `pending` |
| `GET /mine` | Comunidades propias con el rol, y solicitudes de creación pendientes o rechazadas |
| `PATCH /:slug` | Metadatos: quien gestiona la comunidad, o quien la pidió mientras está pendiente o rechazada |
| `POST /:slug/resubmit` | Reenviar una solicitud rechazada |
| `PATCH /:slug/status` | `draft` ↔ `published` |
| `PATCH /:slug/members/:userId` | Rol: `admin` o `member` |
| `DELETE /:slug/members/:userId` | Expulsar, o abandonar si es la propia cuenta |
| `PUT /:slug/resources/:resourceId` | Enlazar un recurso |
| `DELETE /:slug/resources/:resourceId` | Quitar un enlace |

Solo `admin`, en `/api/admin/communities`:

| Ruta | Qué hace |
|---|---|
| `GET /?status=&withoutAdmin=true` | Cola de solicitudes y lista «Sin administrador» |
| `POST /:id/approve` | Aprobar |
| `POST /:id/reject` | Rechazar; el motivo es obligatorio |
| `PUT /:id/admins` | Asignar administrador. No publica la comunidad |
| `DELETE /:id` | Borrar |

Los errores usan el formato de la API: `{ error }`, con `details` en los 400 de validación.

**Auditoría.** Estos eventos van a `activity_events` en la misma transacción que el cambio, sin correos ni mensajes:

- `community_requested`, `community_resubmitted`, `community_approved`, `community_rejected` y `community_deleted`;
- `community_status_changed` y `community_unpublished_without_admin`;
- `community_admin_added`, `community_member_role_changed`, `community_member_removed` y `community_left`.

**Otros cambios.** `thumbnails:prune` conserva las portadas de las comunidades, igual que las de las colecciones.

**Queda para F3.** Unirse por solicitud (Q-13), las solicitudes de ingreso, las invitaciones y el límite de solicitudes de creación pendientes por usuario. Las tablas ya existen.

## Implementación de F3 — 2026-12-09

Solicitudes de ingreso e invitaciones. Prevalece sobre lo anterior donde lo contradiga; el texto previo se conserva. Sin migración nueva: las tablas `community_join_requests` y `community_invitations` son las de `0040_communities`.

### Rutas

Todas en `/api/v1/communities` y con sesión obligatoria (401 sin ella). Están en `apps/api/src/routes/community-membership.ts`, montado antes de `communities.ts`.

| Ruta | Quién | Qué hace |
|---|---|---|
| `POST /:slug/membership` `{ message? }` | Cuenta activa que no es miembro | Solicitud de ingreso a una publicada, pública o privada (Q-13). 201 `{ requestId, status: "pending" }`; 409 si ya es miembro o ya la pidió; 404 si no está publicada; 400 si el mensaje pasa de 1000 caracteres |
| `DELETE /:slug/membership` | Quien la pidió | Retira su solicitud. 404 si no hay |
| `GET /:slug/join-requests` | Administradores de la comunidad y `admin` | Pendientes con nombre, imagen y mensaje, sin correo. 403 al resto |
| `POST /:slug/join-requests/:requestId/accept` | Igual | Crea la membresía como `member` y borra la solicitud en la misma transacción |
| `POST /:slug/join-requests/:requestId/reject` | Igual | Borra la solicitud |
| `POST /:slug/invitations` `{ email }` | Miembros (publicada), administradores y `admin` (también en borrador) | 201 `{ id, status, expiresAt }`, igual exista o no una cuenta con ese correo. 409 si ya hay una pendiente para ese correo en la comunidad |
| `GET /:slug/invitations` | Administradores de la comunidad y `admin` | Pendientes con su correo. Es la única respuesta con correos |
| `DELETE /:slug/invitations/:invitationId` | Quien invitó, administradores y `admin` | Revoca una pendiente |
| `GET /mine/invitations` | La cuenta | Invitaciones que puede responder (R-6), sin correos |
| `POST /invitations/by-token` `{ token }` | La cuenta | Datos de la invitación del enlace (comunidad y caducidad), si R-6 la deja verla |
| `POST /invitations/by-token/accept` y `/decline` `{ token }` | La cuenta | Aceptar o rechazar por el enlace |
| `POST /invitations/:invitationId/accept` y `/decline` | La cuenta | Aceptar o rechazar desde «Mis comunidades» |

`GET /:slug` añade al bloque `viewer` `pendingJoinRequest`, `canInvite` y `canDecideJoinRequests`. `GET /mine` añade `joinRequests`, las solicitudes de ingreso pendientes de la cuenta.

### Reglas aplicadas

- **R-3, solicitudes.** Aceptar, rechazar y retirar bloquean la fila de la comunidad y borran la solicitud con su mensaje en la misma transacción. Aceptar crea la membresía ahí mismo; si la cuenta ya no está activa responde 409 y no toca nada. Los eventos `community_join_requested`, `community_join_request_accepted`, `community_join_request_rejected` y `community_join_request_withdrawn` no llevan el mensaje.
- **R-3, invitaciones.** El token son 32 bytes aleatorios en base64url; solo se guarda su SHA-256. Aceptar, rechazar, revocar y caducar dejan la fila con estado y `decided_at`, sin correo ni hash. Eventos `community_invitation_sent`, `…_accepted`, `…_declined` y `…_revoked`, con el ID de la invitación y sin correo.
- **Caducidad.** Perezosa: al listar, ver, responder, revocar o crear se cierran las vencidas del ámbito. `expireCommunityInvitations` las cierra todas y la usa `communities:expire-invitations`, pensado para un cron diario. Una caducada no impide invitar de nuevo al mismo correo.
- **R-6.** `eligibleInvitations` (en `packages/db/src/repository/community-invitations.ts`) es la única consulta que decide qué invitaciones ve y responde una cuenta: pendiente, sin caducar, `lower(trim(user.email))` igual al correo guardado, `email_verified = true`, `is_active = true` y sin `deleted_at`. La usan las dos vías. Responder la repite dentro de la transacción, con la comunidad bloqueada, y cierra la fila solo si sigue `pending`. Todo lo que no cumple devuelve el mismo `404 { error: "Invitación no encontrada" }` que un token inexistente.
- **Sin enumeración de cuentas.** Invitar no mira si el correo tiene cuenta ni si ya es miembro; la respuesta tiene siempre el mismo código y los mismos campos, y el correo se envía sin esperar al SMTP (`sendWithoutWaiting`). Si quien acepta ya era miembro, se cierra la invitación sin duplicar la membresía.
- **Límite de solicitudes de creación.** Tres pendientes por cuenta (`COMMUNITY_PENDING_REQUESTS_LIMIT`); la cuarta da 409. Cuenta también al reenviar una rechazada. La fila de la cuenta se bloquea para que dos peticiones simultáneas no pasen a la vez.

### Desviaciones

- **Enlace del correo.** `FRONTEND_URL/comunidades/invitacion#token=<token>`, con el token en el fragmento y no en la ruta, como la recuperación de contraseña (#551): así no llega a los registros de nginx. La pantalla lo manda a la API en el cuerpo de un POST (`/invitations/by-token…`), no en la URL. Si no hay transporte de correo, la invitación se crea igual y se responde desde «Mis comunidades».
- **Alias reservados.** `mine` e `invitations` ya no se aceptan como alias de una comunidad, para que no los tapen `/mine`, `/mine/invitations` e `/invitations/…`.
- **Rutas de la cuenta.** «Mis invitaciones» es `GET /mine/invitations`, junto al `GET /mine` de F1, en lugar del `…/me/invitations` del diseño.
- **Invitar a un borrador.** Los administradores y el `admin` pueden invitar mientras la comunidad está en `draft`; los miembros, solo cuando está publicada.

### Riesgos y deuda

- No hay límite de invitaciones por persona ni por día. Un miembro podría mandar muchas; queda en `activity_events` quién las envía. Si hace falta, se limita como las solicitudes de creación.
- La pantalla del enlace, «Mis comunidades» y la bandeja de solicitudes son de F2.
- La página del enlace puede ofrecer reenviar la verificación del correo (R-6); también es de F2.

## Implementación de F2 — 2026-12-09

Rutas del frontend, cargadas a demanda en `App.tsx`:

| Ruta | Página | Qué hace |
|---|---|---|
| `/comunidades` | `ComunidadesPage` | Listado público con el estado en la URL (`q`, `visibility`, `tag`, `admin`, `from`, `to`, `page`) |
| `/comunidades/nueva` | `NuevaComunidadPage` | Solicitud; con `?editar=<alias>`, corrección y reenvío |
| `/comunidades/invitacion` | `InvitacionComunidadPage` | Enlace del correo; lee `#token=` |
| `/comunidades/:slug` | `ComunidadPage` | Ficha |
| `/comunidades/:slug/gestionar` | `GestionarComunidadPage` | Gestión para quien administra o `admin` |

Decisiones:

- La interfaz no calcula permisos: pinta lo que dice el bloque `viewer` de `GET /api/v1/communities/:slug` (`canManage`, `canViewContent`, `canViewMembers`, `canEditRequest`, `pendingJoinRequest`, `canInvite`, `canDecideJoinRequests`). `communityActions()` en `lib/communities.ts` traduce ese bloque a botones y tiene sus pruebas.
- Cliente propio en `lib/community-api.ts`, con `CommunityApiError` para que cada pantalla muestre el mensaje del 409.
- Se reutilizan las clases de las colecciones (portada, buscador, rejilla, paginación) y los campos `KeywordCatalogField`, `KnowledgeAreaField` y `EducationalClassificationEditor`. Los estilos nuevos están en `islands/communities/Communities.css` y solo usan *tokens*.
- La modalidad se muestra con icono (`public` o `lock`) y texto; el color es un refuerzo.
- El token de la invitación se guarda en `sessionStorage` y se borra de la URL con `history.replaceState`, para que no quede en el historial ni en el `Referer`. Viaja a la API en el cuerpo, como en F3.
- `safeReturnPath` solo acepta rutas internas: rechaza `//`, barras invertidas y caracteres de control. Lo usan el inicio de sesión y el enlace de invitación.
- Endpoint nuevo `GET /api/v1/resources/:slug/communities`: 404 si el recurso no está publicado; devuelve como mucho 20 comunidades públicas y publicadas, sin correos. Nada de las privadas sale en la ficha del recurso (Q-1).
- Los alias `nueva` e `invitacion` quedan reservados en `community-access.ts`.
- El panel de administración gana la sección `communities` (`SECTION_MIN_ROLE.communities = admin`). Asignar administrador busca con `GET /api/admin/users?q=` y solo ofrece cuentas activas.

## Implementación de F4 — 2026-12-09

Importador de comunidades (#495). Prevalece sobre «Importador (#495)» donde lo contradiga; R-1, R-5 y R-7 se aplican tal cual salvo lo que se indica.

### Uso

```bash
make cli ARGS="import:legacy-communities --source-file <comunidades.json> [--dry-run] [--limit <n>] [--only <id>] [--report-dir <ruta>]"
make cli ARGS="import:legacy-communities resolve --community <id> --kind <admin|member> --uid <uid> --user <cuenta> --by <admin> [--note <texto>]"
make cli ARGS="import:legacy-communities revoke --resolution <id> --by <admin>"
```

- `--only` y `--community` usan el ID de Drupal de la comunidad.
- `--by` admite el ID o el correo de la cuenta `admin` que resuelve o revoca. Es la cuenta de quien opera, no un dato del JSON.
- `--user` es la cuenta que se confirma. Tiene que ser la del UID (`legacy-procomun:user:<uid>`) y estar activa: se pide de forma explícita para que quien resuelve confirme la cuenta (R-7, punto 3).
- El informe `informe_comunidades-[dryrun-]<runId>.json` va a `--report-dir` (por defecto `local-data/legacy-import-reports/`). Por comunidad: resultado, ID interno, estado, modalidad, `published` de origen, recuentos por tipo de relación (aplicadas ahora, ya aplicadas y pendientes), pendientes con su `relationId` y motivo, aplicadas por resolución, avisos (`no_admin`, `admin_resolved_draft`), etiquetas sin correspondencia y avisos del mapeo. Sale con código 1 si hay registros bloqueados o con error.

### Ficheros

| Pieza | Fichero |
|---|---|
| Mapeo puro | `packages/db/src/legacy-import/community.ts` |
| Repositorio (importación, resoluciones) | `packages/db/src/repository/legacy-communities.ts` |
| CLI | `apps/cli/src/commands/import-legacy-communities.ts`, registrado en `apps/cli/src/index.ts` |
| Fixture sintético con los cinco casos de #495 | `apps/cli/src/test-fixtures/legacy-communities/comunidades.json` |
| Migración | `packages/db/migrations/0041_community_legacy_relations.sql` y `COMMUNITY_LEGACY_SCHEMA` en `setup.ts` |

### Tablas (migración 0041)

`community_legacy_relations`: `id`, `community_id` (cascada), `kind` (`member` \| `admin` \| `ode` \| `post`), `legacy_id`, `legacy_search_id`, `status` (`pending` \| `applied`), `reason`, `target_id`, `resolution_id`, `created_at`, `updated_at` y `applied_at`. Única por (`community_id`, `kind`, `legacy_id`). Un `CHECK` obliga a que una pendiente tenga motivo y una aplicada no. Para miembros y administradores, `legacy_id` es `legacy-procomun:user:<uid>`; para ODE y artículos, el ID de Drupal, con el `idElasticSearch` en `legacy_search_id`.

Motivos de una pendiente: `unresolved_user` (ni cuenta del UID ni otra con el correo), `inactive_user` (la cuenta del UID está de baja o bloqueada), `identity_conflict` (R-5), `missing_search_id` (el JSON no trae el `idElasticSearch`), `not_imported` y `deleted_resource`.

`community_legacy_resolutions`: la tabla de R-7, más `revoked_by`. Índice único parcial sobre (`community_id`, `kind`, `legacy_id`) con `revoked_at` nulo. Un `CHECK` rechaza una nota de más de 500 caracteres o con algo que parezca un correo; el repositorio lo comprueba antes con un 400.

### Reglas aplicadas

- **Modalidad y estado:** `type` → `visibility`; un `type` desconocido bloquea el registro, para no publicar como pública una privada. El estado solo se decide al crear: `published` = 1 del nivel superior y algún administrador resuelto → `published`, con `published_at` en ese momento; si no, `draft`. `metadata.published` se ignora.
- **`-`:** sin relaciones, igual que la cadena vacía, `null` o un objeto vacío. También se acepta la lista antigua de UIDs separados por comas, sin correo.
- **Q-11:** se aceptan `[idDrupal: idES], …`, `[idDrupal: idES, …]`, una lista o un objeto `{ idDrupal: idES }`. El recurso se busca por `external_id` = `idES` e `import_source` = `legacy-procomun`, como en los itinerarios. Un ID de Drupal sin `idES` queda pendiente con `missing_search_id`. Se enlazan los recursos no dados de baja aunque estén en borrador: el contenido de la comunidad solo lista los publicados (RF-022).
- **Metadatos:** de `metadata` solo `labelsStr`, sin las comillas que deja Elasticsearch (`"\"tic\""` → `tic`) y separadas por comas. Se cruzan con el catálogo de palabras clave como en los itinerarios (ADR-0042), hasta 5; las que no coinciden se cuentan en `tagIssues`.
- **Descripción:** la misma limpieza que los itinerarios (`cleanLegacyItineraryDescription`): sin etiquetas, con las entidades decodificadas y párrafos separados por una línea en blanco. Vacía, se usa el título.
- **Administradores que también son miembros:** solo cuenta la relación `admin`. En la 520 y la 829 del ejemplo hay una sola relación por persona.
- **Identidad (R-5):** la cuenta del UID, si está activa (sin `deleted_at` y con `is_active`, la misma condición que la invariante de F1). El correo solo se compara: si resuelve a otra cuenta, `identity_conflict`; si el UID no tiene cuenta activa y el correo lleva a una cuenta que no es la del UID, también. El correo no se guarda ni sale en el informe ni en la consola. El usuario de sistema del importador nunca cuenta.
- **Resoluciones (R-7):** al evaluar una relación en conflicto, una resolución vigente cuya cuenta es la que resuelve ahora el UID la aplica a esa cuenta, una vez. Si la cuenta del UID está de baja o bloqueada, la resolución no vale. Si la cuenta se purga, la resolución se borra en cascada: otra cuenta que reciba después el mismo ID no hereda la resolución.
- **Reimportación (R-1):** solo se evalúan las relaciones nuevas y las pendientes; una pendiente solo se reescribe si cambia su motivo o su `legacy_search_id`. Reimportar sin cambios no escribe nada.
- **Lo que se fija al crear y no se toca después:** título, descripción, modalidad, alias, etiquetas y estado. Al reimportar solo se actualizan `legacy_search_id` y `legacy_urls`. Así no se deshacen las ediciones de los administradores de la comunidad.
- **Creador:** `created_by` es el primer administrador resuelto al crear; sin administrador, nulo.
- **Membresías y enlaces importados:** `added_by` es el usuario de sistema del importador. La importación no escribe eventos en `activity_events`; sí lo hacen `resolve` (`community_legacy_resolution_created`) y `revoke` (`community_legacy_resolution_revoked`), con IDs y sin correos.
- **Transacciones:** cada comunidad va en su propia transacción y, si ya existe, con su fila bloqueada. Un registro bloqueado o con error no detiene el lote; el error pasa por `summarizeDbStepError`.

### Diferencias con el diseño

| Diseño | Implementado | Motivo |
|---|---|---|
| `community_legacy_relations.last_attempt_at` | `created_at`, `updated_at` y `applied_at` | R-1 pide que reimportar sin cambios no escriba nada; una fecha del último intento se escribiría en cada pasada |
| `metadata.communityDate` → `created_at` y `metadata.publicationDate` → `published_at` | `created_at` es la fecha de importación y `published_at`, la de la primera publicación en la plataforma | Respuesta de #493 del 2026-12-09: de `metadata` solo `labelsStr` |
| Reimportar actualiza título, descripción y fechas | Solo `legacy_search_id` y `legacy_urls` | R-1: lo decidido en la plataforma no se deshace, y el título y la descripción se pueden editar desde F1 |
| Endpoint `POST /api/admin/communities/:id/legacy-relations/:relationId/resolve` | Subcomandos `resolve` y `revoke` de la CLI | `tasks.md` admite endpoint o subcomando; la migración es manual (D6). El repositorio devuelve el 403, 404, 409 o 400 que usaría la API |
| Imagen por ruta relativa | Se lee `image` (ruta que empieza por `/`) y se avisa en el informe; no se descarga | El exportador aún no la incluye y la descarga de rutas del portal llega con #521 (#668, abierto) |
| Informe restringido como en #543 | No hay | Nadie necesita el correo del JSON: R-7 prohíbe enseñárselo a quien resuelve |

### Queda pendiente

- Descargar la imagen cuando el exportador la incluya y #521 esté integrado.
- Endpoint de administración y pantalla para revisar las relaciones pendientes (F3 o una feature aparte).
- Q-15 y Q-16 siguen abiertas; se aplica lo propuesto.

## Confirmación de #493 y permisos de invitación — 2026-12-14

Prevalece sobre lo anterior donde lo contradiga; el texto previo se conserva.

### Quién invita

`canInviteToCommunity` (en `packages/db/src/community-access.ts`) queda así:

| Comunidad | Quién invita |
|---|---|
| Privada, `published` o `draft` | Sus administradores y el `admin` de la plataforma |
| Pública, `published` | Además, sus miembros |
| Pública, `draft` | Sus administradores y el `admin` |
| `pending` o `rejected` | Nadie |

La fila «Invitar» de la tabla de permisos se lee con esta revisión: un miembro solo invita en las públicas publicadas. La interfaz no añade reglas: `viewer.canInvite` y `communityActions().invite` salen de la misma función. `canViewCommunityInvitations` y `canRevokeCommunityInvitation` no cambian: solo quien gestiona ve la bandeja con correos, y quien envió una invitación puede revocarla.

### Resto de decisiones

Las demás respuestas del 2026-12-14 coinciden con lo implementado y no cambian el diseño: visibilidad y acceso de los no miembros, lista de miembros solo para miembros, solicitudes rechazadas corregibles, enlace de recursos propios por miembros y de cualquiera por administradores, sin denuncias de comunidades y comunidad en borrador si no quedan administradores activos. La comprobación está en `validation.md`.

### Permisos de invitación dentro de la transacción (#747)

La ruta de invitación comprueba `canInviteToCommunity` antes de llamar al repositorio, pero esa comprobación queda fuera de la transacción: entre una cosa y otra la comunidad puede pasar a privada o cambiar el rol de quien invita. `createCommunityInvitation` repite la regla dentro de su transacción, con la fila de la comunidad bloqueada (`lockCommunity`), que es la que ya ordena los cambios de visibilidad, estado y membresía. Un rechazo es un `CommunityError` 403: no se crea la invitación ni su evento, y el correo solo se envía cuando la creación termina bien.

## Contenidos por ID de Drupal en la exportación real — 2026-12-19 (#493)

Prevalece sobre la respuesta a Q-11 de «Implementación de F4» donde lo contradiga; el texto previo se conserva.

Con la exportación real, la importación crea comunidades y membresías, pero ninguna comunidad recibe recursos. La comunidad 328 trae `"odes": "38341, 54004, 85199"`: solo IDs de Drupal, sin el `idElasticSearch` acordado. El importador busca el recurso por `external_id`, que es el `idODE` (o el `id` del artículo), y el recurso importado no guarda su ID de Drupal. Cada uno de esos ODE quedaba pendiente con `missing_search_id`.

Que esos números son IDs de Drupal lo confirman los `.json` de la exportación de ODE y artículos: llevan `idDrupal` (`33832`, `64758`, `125101`) aparte de `idODE` (`es_…` o un número de 13 cifras), y este diseño ya los describía así (sección «Importador»).

**Decisión.** `import:legacy-communities` admite `--resources-dir <ruta>`: la carpeta de `.json` que usa `import:legacy-procomun` como `--source-dir`. Se leen solo los `.json` y se construye la correspondencia `idDrupal` → `idODE` (o `id`). Un ID de Drupal sin `idElasticSearch` en el JSON de comunidades se traduce con esa correspondencia y después se resuelve como hasta ahora.

- Las parejas `[idDrupal: idElasticSearch]` siguen valiendo y su `idElasticSearch` manda sobre la correspondencia.
- Un ID de Drupal que en la exportación apunta a dos recursos distintos es ambiguo: no se resuelve, queda `missing_search_id` y la comunidad lleva un aviso. El mismo `.json` repetido no es ambiguo.
- Un `.json` ilegible se cuenta y se salta.
- Recurso exportado pero aún no importado: `not_imported`, con su `idODE` en el informe. Se enlaza al reimportar cuando ya esté.
- Sin `--resources-dir`, el comportamiento es el anterior y la consola avisa de cuántos contenidos solo traen el ID de Drupal.
- No cambia el modelo: no se guarda el ID de Drupal en `resources`. La relación pendiente ya guarda `legacy_search_id`, y al cambiar se reescribe (R-1).

**Reimportar sobre una base ya importada.** Las comunidades existentes no se saltan: se reevalúan sus relaciones pendientes y solo se escriben las que cambian. Título, descripción, modalidad, estado y lo enlazado o retirado a mano no se tocan. `community_resources` no admite duplicados. Orden recomendado:

1. `import:legacy-communities --source-file <comunidades.json> --resources-dir <carpeta> --dry-run` y revisar el informe (`a_actualizar`, `relaciones_pendientes` y los motivos).
2. La misma orden sin `--dry-run`.
3. Si después se importan más recursos, repetir la orden: enlaza los que antes eran `not_imported`.

Los demás campos de relación no tenían el mismo fallo: `admins` y `miembros` ya aceptaban un UID suelto o una lista separada por comas (`"3848"`), y `-`, vacío o solo espacios son «sin valores» en los cuatro campos. La exportación no trae itinerarios ni imagen de la comunidad.

## Q-15, Q-16 y validación con la exportación real — 2026-12-21 (#493)

Prevalece sobre lo anterior donde lo contradiga; el texto previo se conserva.

### Q-15 y Q-16 cerradas

Juanda aprobó las dos propuestas tal como se explicaron en #493 ([propuesta](https://github.com/INTEF-Proyectos/procomun/issues/493#issuecomment-7875979996), [respuesta](https://github.com/INTEF-Proyectos/procomun/issues/493#issuecomment-7908026418)). No hay mecanismo nuevo: el importador ya funciona así.

- **Q-15 (R-5):** la identidad de una persona del Procomún antiguo se resuelve por su UID de Drupal (`legacy-procomun:user:<uid>`), nunca por el correo. El correo solo sirve para comprobar: si apunta a otra cuenta, la relación queda en `identity_conflict` y no se asigna a nadie. Es la regla común con #577 y la que siguen todos los importadores (usuarios, recursos, itinerarios y comunidades).
- **Q-16 (R-7):** solo el rol global `admin` registra y revoca resoluciones de `identity_conflict` (`import:legacy-communities resolve` y `revoke`). Basta una persona, sin segunda confirmación, y queda registrado quién lo hizo (`resolved_by` y el evento `community_legacy_resolution_created`).

Siguen abiertas: Q-14 con la responsable legal, la imagen de la comunidad (la exportación no trae ese campo) y la pantalla de administración para las relaciones pendientes.

### Validación con la exportación real

Jacobo repitió la importación de todas las comunidades del Procomún antiguo con `--resources-dir` (#777) y los recursos importados ya salen asociados a su comunidad ([comentario](https://github.com/INTEF-Proyectos/procomun/issues/493#issuecomment-7907384561)). Tenía en local todos los usuarios y todas las comunidades, pero solo unos 1000 recursos: la validación cubre el enlace de esos recursos, no el del corpus completo. Cuando se importe el resto, se repite la misma orden y se revisan las relaciones pendientes que queden.
