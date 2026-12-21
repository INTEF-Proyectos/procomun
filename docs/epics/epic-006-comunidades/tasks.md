# Tasks — Épica 006: comunidades

## Estado: En planificación (2026-11-16)

Fuente: #493 y #495. Diseño en `design.md`; modelo en [ADR-0050](../../negocio/decisiones/0050-modelo-de-comunidades.md). Cada feature se entrega en su propio PR, con su test rojo → verde, y añade aquí una sección fechada al cerrarse.

## F0 — Documentación y decisiones (#493, #495)
- [x] Leer #493 y #495 con todos los comentarios y las decisiones del 2026-11-16.
- [x] Revisar lo que ya existe: colecciones, etiquetas, áreas, categorización, visitas, importadores legacy, roles.
- [x] `requirements.md`, `design.md`, `tasks.md` y `validation.md` de la épica.
- [x] ADR-0050 «Modelo de comunidades» con las alternativas evaluadas.
- [x] Resolver las preguntas abiertas Q-1 a Q-12 del diseño con INTEF y pasar la ADR-0050 a «Aceptado» (2026-12-09).

## F1 — Modelo de datos y API (#493)
Depende de F0 (al menos Q-1, Q-2 y Q-3).
- [x] Migración con el siguiente número libre al implementar (hoy la 0023; revisar los PR abiertos): `communities`, `community_members`, `community_join_requests`, `community_invitations`, `community_resources`, `community_tags`, `community_knowledge_areas`, `community_educational_areas`, `community_view_counts`, `community_view_sessions`, `community_legacy_relations`. Esquema Drizzle, `createTables` y test de migraciones.
- [x] Repositorio de comunidades con transacciones y bloqueo de fila en altas, bajas, cambios de rol y de estado.
- [x] Permisos: `canViewCommunity`, `canViewCommunityContent`, `canManageCommunity`, `canReviewCommunityRequest`. Tests con cada actor, modalidad y estado.
- [x] Invariante «publicada ⇒ al menos un administrador»: rechazar las acciones que la rompen y pasar a `draft` al borrar la cuenta del último administrador. Comando de diagnóstico `communities:check`.
- [x] Rutas públicas `/api/v1/communities…` y de gestión `/api/admin/communities…` del diseño. Tests de llamadas directas que intentan saltarse la aprobación o ver contenido privado.
- [x] Búsqueda del listado: `search_vector`, índice GIN parcial, filtros por etiquetas, administrador, fecha y modalidad.
- [x] Visitas con el mecanismo de ADR-0044.
- [x] Eventos en `activity_events`.
- [x] Adenda fechada en ADR-0008 con los permisos de comunidad.

## F2 — Interfaz pública y de gestión (#493)
Depende de F1.
- [x] «Comunidades» en la navegación superior y en el pie de `PublicLayout`.
- [x] `/comunidades`: listado con buscador, filtros y paginación; modalidad visible sin depender del color.
- [x] `/comunidades/:slug`: ficha con los nueve metadatos, recuentos, administradores, contenido con buscador y filtro por tipo, y botón «Unirme» o «Solicitar ingreso» según la modalidad.
- [x] `/comunidades/nueva`: formulario de solicitud reutilizando los selectores de etiquetas, áreas y contexto educativo de los recursos.
- [x] `/comunidades/:slug/gestionar`: metadatos, solicitudes, invitaciones, miembros y contenido.
- [x] «Mis comunidades» en el perfil.
- [x] Textos en Paraglide (es, en, ca, gl, eu), WCAG 2.1 AA y tests de componentes; e2e del flujo principal.

## F3 — Solicitudes, aprobación e invitaciones (#493)
Depende de F1; la interfaz se apoya en F2.
- [x] Cola «Solicitudes de comunidad» en el panel de administración: aprobar (el creador pasa a administrador) y rechazar con motivo.
- [x] Límite de solicitudes de creación pendientes por usuario.
- [x] Solicitudes de ingreso a privadas: crear, cancelar, aceptar y rechazar.
- [x] Invitaciones con token, caducidad y respuesta igual exista o no la cuenta; borrado del correo al cerrarse.
- [ ] Lista «Sin administrador» en el panel y asignación de administrador por un `admin`.
- [x] Tests de integración de cada flujo, incluidos los 403/404 por API directa.

## F4 — Importador de comunidades (#495)
Depende de F1, de #488 (usuarios), #517 (artículos) y de Q-11 (correspondencia de IDs Drupal).
- [x] Mapeo puro `packages/db/src/legacy-import/community.ts` con las reglas del diseño: modalidad, estado por `published` del nivel superior, `-` como vacío, HTML a texto, fechas y etiquetas.
- **Sustituida por la tarea de F4 de la segunda revisión (R-5).** Resolución de usuarios por correo (regla de #508) y, si no hay correo, por `legacy-procomun:user:<uid>`.
- [x] Resolución de ODE y artículos según la respuesta a Q-11.
- [x] `community_legacy_relations` para lo no resuelto y reintento al reimportar.
- [x] Sin administrador resuelto: `draft` y aviso `no_admin`.
- [x] CLI `import:legacy-communities --source-file … [--dry-run] [--limit] [--only] [--report-dir]`, registrado en `apps/cli/src/index.ts` y en la ayuda.
- [x] Informe por comunidad sin correos ni nombres.
- [x] Test de integración con un JSON sintético que reproduce los cinco casos de #495 y la tabla de resultados del diseño; reimportación sin cambios.
- [x] Adenda en la ADR-0029 o en `docs/epics/epic-004-migracion-legacy-procomun/` con el orden de importación: usuarios, ODE, artículos, itinerarios, comunidades.

## Deuda y riesgos abiertos
- [ ] Trigger diferido para la invariante del administrador, si la comprobación en el servicio no basta.
- [ ] Denuncias de comunidades (fuera de alcance; Q-5).
- [ ] Comunidades en la búsqueda general y faceta «comunidad» en el catálogo.
- [ ] Redirecciones desde las URL antiguas (`/comunidades/<id>`) con `legacy_urls`.

## Revisión de #578 — 2026-11-18
- [x] Reimportación que respeta expulsiones, degradaciones, abandonos y enlaces quitados, y regla única de estado para el caso 607 (`design.md` R-1, RF-037).
- [x] Baja lógica del último administrador: deja de contar en la baja, no en la purga, y el cambio a `draft` va en la misma transacción (`design.md` R-2, RF-024). Q-8 revisada con las opciones para la cuenta bloqueada.
- [x] Regla común con #577: el público ve el recuento y quién administra, invitaciones a 14 días y borrado del correo y de la solicitud en cualquier cierre (`design.md` R-3). Propuesta pendiente de validar con negocio y la responsable legal.
- [x] Incorporación directa a las públicas marcada como provisional en requisitos, ADR-0050 y validación (`design.md` R-4).
- [ ] Resolver Q-8, Q-13 y Q-14 con negocio (y Q-14 con la responsable legal).
- [x] F1: envolver `softDeleteUser` en una transacción que también pase a `draft` las comunidades sin administrador, con sus pruebas.
- [x] F3: borrado del correo y del token en cada estado de cierre de las invitaciones, y de la solicitud al cerrarse, con sus pruebas.
- [x] F4: `community_legacy_relations` con estado `pending`/`applied` y pruebas de reimportación de R-1.

## Segunda revisión de #578 — 2026-11-18
- [x] Identidad por UID legado y conflicto UID/correo pendiente de revisión sin guardar el correo (`design.md` R-5, RF-038).
- [x] Invitaciones solo con cuenta activa y correo verificado, en ambas vías y en el servidor (`design.md` R-6, RF-039).
- [x] F4: resolver por UID, `identity_conflict` en `community_legacy_relations` y las cinco pruebas de R-5.
- [x] F3: función de servidor única para listar y aceptar invitaciones con correo verificado y las cinco pruebas de R-6.
- [x] Q-15: confirmar con #577 la regla común de identidad por UID.

## Tercera revisión de #578 — 2026-11-18
- [x] Resolución manual autorizada de `identity_conflict`: registro, auditoría sin correo y uso por el importador (`design.md` R-7, RF-040).
- [x] F4: tabla `community_legacy_resolutions`, endpoint o subcomando `resolve`, uso en el importador y las pruebas de «Resolución manual de `identity_conflict`» de `validation.md`.
- [x] Q-16: confirmar quién puede registrar resoluciones.

## Cuarta revisión de #578 — 2026-11-19

- [x] La tarea vigente de F4 resuelve por UID (R-5, RF-038). Si el correo apunta a otra cuenta, la relación queda en `identity_conflict` sin conceder membresía ni administración automáticamente.
- [x] F4: ejecutar los escenarios independientes de revocación e invalidación de R-7 en `validation.md`.

## F1 entregada — 2026-12-09

Estado de la épica: **F1 en revisión**. F2, F3 y F4 pendientes.

- [x] Migración `0040_communities` con su copia en `setup.ts` y la prueba de que coinciden. Los cambios respecto al modelo propuesto están en «Implementación de F1» de `design.md`: contexto educativo en JSONB, visitas como las colecciones, búsqueda sin FTS y borrado físico. `community_legacy_relations` pasa a F4.
- [x] `packages/db/src/community-access.ts`, `repository/communities.ts` y `repository/community-members.ts`, con sus pruebas.
- [x] La baja lógica y el bloqueo pasan a borrador, en su misma transacción, las comunidades que se quedan sin administrador activo (Q-8, opción B).
- [x] Rutas en `/api/v1/communities` para cualquier cuenta y en `/api/admin/communities` solo para `admin`.
- [x] `communities:check` en el CLI y en el README.
- [x] `thumbnails:prune` conserva las portadas de las comunidades.
- [x] ADR-0050 aceptada con las respuestas de #493 y adenda en ADR-0008.

Pendiente, y cambia por las respuestas de #493:

- [x] F3: unirse a una pública también es por solicitud (Q-13). Lo resuelve el mismo `POST …/membership` de las privadas.
- [x] F3: los miembros también invitan (Q-4).
- [x] F2: «Está en las comunidades…» en la ficha del recurso, solo con las públicas (Q-1).
- [x] F4: IDs `[idDrupal: idElasticSearch]` de recursos, artículos e itinerarios (Q-11); solo `labelsStr` de `metadata`; imagen por ruta relativa.
- [ ] Q-14 con la responsable legal; Q-15 y Q-16.

Deuda: si crece el número de comunidades, FTS con `search_vector` en el listado.


## F3 — 2026-12-09

Estado de la épica: **F1 y F3 en revisión** (F3 va sobre la rama de F1). F2 y F4 pendientes.

- [x] `POST …/membership` crea siempre una solicitud, también en las públicas (Q-13). Retirar con `DELETE …/membership`; la bandeja y la decisión en `…/join-requests`.
- [x] Al aceptar, rechazar o retirar se borra la fila con su mensaje en la misma transacción; aceptar crea la membresía ahí mismo (R-3).
- [x] Invitaciones por correo de miembros, administradores y `admin`, como miembro y a 14 días (Q-4). Solo el SHA-256 del token; el token va en el enlace del correo, en el fragmento.
- [x] Cerrar una invitación (aceptada, rechazada, revocada o caducada) borra el correo y el hash; un test por cada estado.
- [x] Una sola función de servidor aplica R-6 en el enlace y en «Mis comunidades», y se repite dentro de la transacción al responder. Las cinco pruebas de R-6.
- [x] La respuesta al invitar es la misma exista o no una cuenta con ese correo, o sea ya miembro.
- [x] Límite de tres solicitudes de creación pendientes por cuenta, también al reenviar.
- [x] `canDecideJoinRequest`, `canInviteToCommunity`, `canViewCommunityInvitations` y `canRevokeCommunityInvitation`, con pruebas por actor. Ampliación en ADR-0008.
- [x] `communities:expire-invitations` en el CLI, la ayuda y el README.
- [x] Alias `mine` e `invitations` reservados.
- [x] Cola «Solicitudes de comunidad» y lista «Sin administrador» en el panel: la API está desde F1; la interfaz va en F2.
- [x] Interfaz del enlace de invitación, «Mis comunidades» y bandeja de solicitudes (F2).
- [ ] Programar `communities:expire-invitations` en el cron del despliegue.

Riesgos y deuda: sin límite de invitaciones por persona; Q-14 sigue pendiente con la responsable legal.

## F2 — 2026-12-09

Estado de la épica: **F1, F3 y F2 en revisión** (F2 va sobre la rama de F3). F4 pendiente.

- [x] «Comunidades» tras «Colecciones» en la cabecera y en el pie, con `aria-current` por ruta. Bajo 768 px la cabecera oculta los enlaces y queda el pie, como con Colecciones.
- [x] `/comunidades`: buscador, filtros (modalidad, palabra clave, fechas y administración) y paginación en la URL. La modalidad lleva icono y texto.
- [x] `/comunidades/:slug`: los nueve metadatos, recuentos, administradores, contenido con buscador y filtro por tipo con recuentos, explicación en las privadas para quien no es miembro, visita con `trackViewOnce` y botones según el bloque `viewer` de la API. Por Q-13 el botón es siempre «Solicitar ingreso», con mensaje opcional; no hay «Unirme».
- [x] `/comunidades/nueva`, y `/comunidades/nueva?editar=<alias>` para corregir una pendiente o rechazada (con el motivo) y reenviarla.
- [x] `/comunidades/:slug/gestionar`: publicación, datos, solicitudes de ingreso, invitaciones, miembros (sin expulsarse a sí mismo) y contenido. Los 409 se anuncian en una región con `role="alert"`.
- [x] «Mis comunidades» en el perfil y en el menú de la cuenta: invitaciones, pertenencias, solicitudes de creación y de ingreso.
- [x] `/comunidades/invitacion#token=…`: guarda el token en `sessionStorage`, lo quita de la URL y, sin sesión, manda a iniciarla y volver.
- [x] Panel: sección «Comunidades» solo para `admin`, con la cola «Solicitudes de comunidad» (rechazo con motivo obligatorio) y «Sin administrador» (asignar con buscador de cuentas activas, o borrar).
- [x] Ficha del recurso: «Está en las comunidades…» con `GET /api/v1/resources/:slug/communities` y `listPublicCommunitiesForResource`, solo públicas y publicadas (Q-1).
- [x] El inicio de sesión con contraseña respeta `?volver=` si es una ruta interna (`safeReturnPath`).
- [x] Alias `nueva` e `invitacion` reservados: las rutas del frontend los taparían.
- [x] 227 textos en Paraglide (es, en, ca, gl, eu), pruebas de componentes y e2e `e2e/tests/public/communities.e2e.ts`.

Deuda y riesgos:

- El acceso con OIDC no conserva `?volver=`: tras entrar por la cuenta institucional se llega al perfil y hay que volver al enlace de la invitación (el token sigue en `sessionStorage`).
- La portada es una URL, como en las colecciones; no hay subida de imagen.
- La lista de miembros de la ficha carga hasta 100 y resume el resto.
- Las pruebas de componentes renderizan el HTML estático: no cubren el foco ni los envíos, que cubre el e2e.

### 2026-12-11 · Revisión #691

- [x] Borrar la solicitud al aceptar la invitación y permitir retirarla por titularidad en borrador.
- [x] Ejecutar el barrido al arrancar el contenedor de la API y cada 24 horas desde docker-entrypoint.sh.

### 2026-12-11 · Revisión #692

- [x] Mostrar Colecciones y Comunidades a 390 px.
- [x] Permitir que un miembro enlace recursos propios publicados y quite solo sus enlaces.
- [x] Paginar la gestión y probar el cambio de rol de la página 2 con 101 miembros.

### 2026-12-14 · Revisión #716

- [x] Aceptar o rechazar una invitación toma primero el bloqueo asesor de comunidades y bloquea la fila de la cuenta: el cambio de cuenta (bloqueo, baja, correo o verificación) ya no puede confirmarse entre la comprobación de R-6 y el alta de la membresía. Regresión concurrente en PostgreSQL real.
- [x] El barrido de invitaciones caducadas usa la misma programación en la imagen y en `reset-on-update.sh`: `communities:expire-invitations --loop`, al arrancar y cada 24 h. Prueba del bucle con una invitación vencida que nadie consulta: pasa a `expired` y pierde correo y hash.

## F4 — 2026-12-09

Estado de la épica: **F1 y F4 en revisión** (F4 va sobre la rama de F1, #689). F2 y F3 pendientes.

- [x] Mapeo puro en `packages/db/src/legacy-import/community.ts`: modalidad, estado por el `published` del nivel superior, `-` como vacío, HTML a texto como los itinerarios, `[idDrupal: idElasticSearch]` y solo `labelsStr`.
- [x] Migración `0041_community_legacy_relations` con `community_legacy_relations` y `community_legacy_resolutions`, su copia en `setup.ts` y la prueba de que coinciden.
- [x] `packages/db/src/repository/legacy-communities.ts`: importación por comunidad en su transacción, identidad por UID con `identity_conflict` (R-5), relaciones `pending`/`applied` (R-1), resoluciones y revocaciones con su evento (R-7).
- [x] CLI `import:legacy-communities` con `--dry-run`, `--limit`, `--only` y `--report-dir`, y los subcomandos `resolve` y `revoke`, registrados en `apps/cli/src/index.ts` y en la ayuda.
- [x] Informe por comunidad sin correos ni nombres.
- [x] Pruebas: mapeo, repositorio con PGlite (R-1, las cinco de R-5, la tabla de R-7 y sus revocaciones), CLI y la integración con el fixture sintético de los cinco casos de #495.
- [x] Orden de importación en la épica 004 (`design.md`, sección del 2026-12-09).
- [x] README y `design.md` («Implementación de F4»), con las diferencias respecto al diseño.

Pendiente:

- [ ] Descargar la imagen de la comunidad cuando el exportador la incluya y esté #521.
- [ ] Endpoint y pantalla de administración para revisar relaciones pendientes y registrar resoluciones (hoy, por la CLI).
- [x] Probar con el JSON real de #495 en local, sin copiarlo al repositorio.
- [x] Q-15 y Q-16 siguen sin respuesta; se aplica lo propuesto.

Deuda: el formato exacto de `odes` y `posts` con `[idDrupal: idElasticSearch]` no está en ningún ejemplo de #495; el mapeo admite las variantes razonables y se ajusta cuando llegue un JSON real.

## 2026-12-19 · Listado completo en el panel (#775)

- [x] `GET /api/admin/communities` admite `q` (título y descripción, sin mayúsculas ni tildes), `visibility` y `sort=newest`, además del `status` que ya tenía. Reutiliza `listCommunitiesForReview`: una consulta por página más la del total.
- [x] Pestaña «Todas las comunidades» en la sección del panel, junto a «Solicitudes de comunidad» y «Sin administrador».
- [x] Cada fila: modalidad, estado, miembros activos, administración, fecha de alta y acciones según el estado: «Gestionar» (enlace a `comunidades/:slug/gestionar`, como «Editar» en recursos y colecciones) y asignar administrador en borradores y publicadas; aprobar y rechazar en pendientes; borrar en todas.
- [x] Pruebas de API (acceso, búsqueda, filtros, paginación, recuento de miembros, administración, número de consultas) y de la sección.

Decisión: no se hace un segundo editor en el panel. Jacobo pidió que fuera como recursos y colecciones, y allí la fila enlaza a la página de edición; el `admin` de la plataforma ya puede gestionar cualquier comunidad (`canManageCommunity`).

## Contenidos por ID de Drupal (#493) — 2026-12-19
- [x] `buildLegacyDrupalIdIndex` y `mapLegacyCommunity(json, { drupalIndex })`: un ID de Drupal suelto se traduce al `idODE` o `id`; ambiguo, queda pendiente con aviso.
- [x] CLI: `--resources-dir <ruta>` lee los `.json` de la exportación de ODE y artículos; sin la opción, aviso en consola.
- [x] Pruebas: forma real de la comunidad 328, importación parcial, reimportación que enlaza lo que llega después, comunidad ya importada sin enlaces que los recibe sin pisar lo editado, dry-run sin escrituras, sin duplicados y parejas `[idDrupal: idElasticSearch]`.
- [x] README y `design.md` con cómo reimportar sobre una base existente.
- [ ] Repetir la importación con la exportación real (Jacobo) y revisar las relaciones pendientes que queden.

## Q-15, Q-16 y validación con la exportación real (#493) — 2026-12-21

- [x] Q-15 y Q-16 aprobadas tal como se propusieron ([Juanda, 2026-12-21](https://github.com/INTEF-Proyectos/procomun/issues/493#issuecomment-7908026418)). No hace falta ningún mecanismo nuevo: es lo que ya hace el importador (R-5 y R-7).
- [x] Importación real de todas las comunidades del Procomún antiguo con `--resources-dir` (#777) ([Jacobo, 2026-12-21](https://github.com/INTEF-Proyectos/procomun/issues/493#issuecomment-7907384561)): los recursos ya importados salen asociados a su comunidad.

La tarea «Q-14 con la responsable legal; Q-15 y Q-16» de F1 se queda sin marcar: Q-15 y Q-16 están cerradas, pero Q-14 sigue pendiente de la responsable legal.

Alcance de la validación: exportación real completa de usuarios y comunidades, pero en local solo había unos 1000 recursos importados. Se ha comprobado el enlace de los recursos que estaban importados; el corpus completo de recursos no se ha probado. Al importar el resto basta con repetir `import:legacy-communities` con `--resources-dir`, que enlaza los que antes salían como `not_imported`.

Por eso la tarea «Repetir la importación con la exportación real (Jacobo) y revisar las relaciones pendientes que queden» del 2026-12-19 sigue sin marcar: falta repetirla con todos los recursos importados y revisar entonces las relaciones pendientes.
