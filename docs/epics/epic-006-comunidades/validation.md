# Validation — Épica 006: comunidades

## Estado
Plan de validación (2026-11-16, revisado el 2026-11-18 tras la revisión de #578). Todavía no hay código; las pruebas se escriben en cada feature, primero en rojo.

## Criterios
| Requisito | Cómo se valida | Feature |
|---|---|---|
| RF-001 «Comunidades» en la navegación, escritorio y móvil | Test de `PublicLayout` (enlace, estado activo) y e2e en viewport móvil | F2 |
| RF-002, RF-004 Solo publicadas en listado, API pública, feeds y sitemap | Integración: una comunidad de cada estado; solo sale la publicada | F1 |
| RF-003 Búsqueda y filtros | Integración del repositorio: texto con y sin tildes, etiquetas, administrador, fechas, modalidad | F1 |
| RF-005, RF-006 Nueve metadatos y recuentos | Test de la ficha con una comunidad completa. Integración: el público ve el recuento de miembros y los nombres de quienes administran, nunca la lista ni correos | F1, F2 |
| RF-007, RF-009 Privada: descripción sí, contenido no, también por API | Integración: anónimo, autenticado no miembro, miembro, AC y `admin` contra `GET …/resources` y `…/members` | F1 |
| RF-010 a RF-013 Solicitud y aprobación | Integración: crear (`pending`), aprobar solo `admin` (403 al resto), creador como AC, rechazo con motivo, `PATCH status` directo a `published` rechazado | F1, F3 |
| RF-014 Unirse a una pública (**provisional**, Q-13) | Integración: una pública une al momento. Si #493 responde que hace falta aprobación, el test pasa a esperar una solicitud, como RF-015 | F3 |
| RF-015 Solicitar ingreso | Integración: privada crea solicitud única; AC acepta y rechaza; no miembro no puede aceptar. Al aceptar, rechazar o retirar no queda la fila ni el mensaje | F3 |
| RF-016 Invitaciones | Integración: token válido, caducado (14 días), revocado, otra cuenta; misma respuesta exista o no la cuenta. Un test por estado de cierre (aceptada, rechazada, caducada y revocada): no quedan correo ni `token_hash` | F3 |
| RF-017, RF-018, RF-024 Administrador obligatorio | Unitarias e integración: quitar, degradar, expulsar o abandonar el último AC → 409; publicar sin AC → 409 | F1 |
| RF-024 Baja lógica del último administrador | Integración sin purga: la baja lógica del único AC pasa la comunidad a `draft` en la misma transacción y la membresía sigue; con otro AC sigue publicada; un fallo forzado en el cambio de estado deja la cuenta sin dar de baja; deshacer la baja no la vuelve a publicar. Cuenta bloqueada según la respuesta a Q-8 | F1 |
| RF-019 Roles globales intactos | Test: ser AC no da permisos sobre recursos ni colecciones; un `curator` sin pertenencia no gestiona comunidades | F1 |
| RF-020 a RF-022 Contenido | Integración: enlazar publicado sí, borrador no; despublicar el recurso lo oculta sin borrar el enlace; el recurso no cambia de estado | F1 |
| RF-026 Visitas | Unitarias con el patrón de ADR-0044: una por sesión, solo publicadas, sin usuario ni IP. Sujeto a la decisión sobre el contador de #577 | F1 |
| RF-027 a RF-036 Importador | Mapeo puro y PGlite con un JSON sintético de los cinco casos de #495: estados, modalidades, relaciones asociadas y no resueltas, `draft` sin administrador, informe, `--dry-run`, reimportación sin cambios | F4 |
| RF-037 Reimportación | PGlite: reimportar tras expulsar, tras degradar, tras abandonar y tras desenlazar no deshace nada; caso 607 con el administrador importado después: AC asignado, sigue en `draft` y aviso `admin_resolved_draft` | F4 |
| Accesibilidad | Tests de componentes (roles, nombres accesibles, `aria-live`), revisión con teclado y lector de pantalla, contraste con los tokens | F2 |
| Datos personales | Test: ninguna respuesta pública lleva correos; informe del importador sin correos ni nombres; invitación cerrada sin correo | F1, F3, F4 |

## Casos del importador (#495)
La tabla «Resultado esperado» de `design.md` es el oráculo de la prueba de integración de F4. Los datos reales de los adjuntos se usan solo en local; el fixture del repositorio es sintético y reproduce la misma forma.

## Comprobaciones de cada PR
`bun run paraglide:compile`, `bun run check-types`, `bun run check-coverage`, `bun run check-test-files`, `bun run check-tracking` y `bun run lint` (desde la copia principal o en el CI).

## Validación de esta entrega (F0, 2026-11-16)
Solo documentación: `bun run check-tracking` valida `status.yaml` y `decision-log.yaml`.

## Segunda revisión de #578 — 2026-11-18
| Requisito | Prueba prevista | Feature |
|---|---|---|
| RF-038 Identidad por UID | PGlite: UID y correo en cuentas distintas no asignan miembro ni administrador, relación `pending` con `identity_conflict`, informe sin correo, comunidad en `draft` con `no_admin` si era el único administrador; UID resuelto asigna a su cuenta; tras vincular el UID, la reimportación aplica una sola vez | F4 |
| RF-039 Invitación con correo verificado | Integración: correo coincidente sin verificar no ve ni acepta (404 genérico, sin membresía) por enlace y por «Mis comunidades»; cuenta verificada acepta y rechaza por ambas vías; otro correo, cuenta de baja o bloqueada, no; respuesta idéntica exista o no la cuenta | F3 |

## Tercera revisión de #578 — 2026-11-18

### Resolución manual de `identity_conflict` (RF-040, F4, PGlite)
Caso: el UID legado `legacy-procomun:user:<uid>` ya está vinculado a la cuenta A (activa), el correo del JSON pertenece a la cuenta B y era el único administrador de la comunidad.

| # | Paso | Resultado esperado |
|---|---|---|
| 1 | Primera importación | Relación `pending` con `identity_conflict`; ni A ni B reciben el rol; comunidad en `draft` con `no_admin`; informe sin correo |
| 2 | Reimportar el mismo JSON sin resolución | Sigue `identity_conflict`; nada cambia |
| 3 | Un usuario sin rol `admin` (incluido el administrador de la comunidad) intenta registrar la resolución | Rechazado (403); no se crea fila |
| 4 | Registrar la resolución con el UID aún sin vincular | Rechazado; no se crea fila |
| 5 | Un `admin` registra la resolución confirmando la cuenta A | Una fila en `community_legacy_resolutions` con `resolved_by`, UID y `user_id` = A, sin correo ni en la nota; un evento en `activity_events` sin correo; segunda resolución vigente para la misma relación: rechazada |
| 6 | Reimportar el mismo JSON (UID ya vinculado, correo todavía en B) | A recibe el rol de administrador **una sola vez**; B no recibe nada; relación `applied`; informe `applied_by_resolution` sin correo; la comunidad **sigue en `draft`** con `admin_resolved_draft` |
| 7 | Reimportar de nuevo | Sin cambios: no hay segundo rol ni segundo evento; la comunidad sigue en `draft` |
| 8 | Un administrador publica la comunidad de forma explícita | Pasa a `published`; solo entonces |
| 9 (sustituido) | Resolución revocada antes de reimportar (ver los casos independientes de abajo) | Vuelve `identity_conflict`; no se asigna |
| 10 (sustituido) | La cuenta del UID cambia o se da de baja tras la resolución (ver el caso independiente de abajo) | La resolución no vale: `identity_conflict` otra vez |
| 11 | Inspección de tablas, informe y logs | Ningún correo del JSON aparece en `community_legacy_resolutions`, `community_legacy_relations`, `activity_events`, informe ni logs |

El mismo escenario con `kind = member` asigna la membresía de miembro a A una sola vez y no cambia el estado de la comunidad.

### Revocación e invalidación de R-7 — revisión del 2026-11-19

Cada caso usa sus propios datos. El UID identifica a A y el correo del mismo JSON sigue apuntando a B.

| Estado inicial | Acción | Resultado al reimportar el mismo JSON |
|---|---|---|
| Relación pendiente en `identity_conflict`, con resolución vigente registrada y aún sin aplicar | Revocar la resolución | Sigue en `identity_conflict`. A y B siguen sin el rol |
| Relación `applied`, con el rol ya concedido a A por la resolución | Revocar la resolución | A conserva el rol y B sigue sin él. La relación sigue en `applied`, sin segunda aplicación ni nuevo conflicto |
| Relación pendiente, con resolución vigente aún sin aplicar | Cambiar la cuenta vinculada al UID o dar de baja a A (una prueba por cada acción) | La resolución previa queda invalidada. La relación queda pendiente en `identity_conflict` sin conceder el rol |

## Validación de F1 — 2026-12-09

| Requisito | Prueba | Fichero |
|---|---|---|
| Permisos de cada actor, estado y modalidad (RF-007, RF-009, RF-019, Q-2, Q-3) | Unitarias de `canViewCommunity`, `canViewCommunityContent`, `canViewCommunityMembers`, `canManageCommunity`, `canLinkCommunityResource` y `canUnlinkCommunityResource` | `packages/db/src/community-access.unit.test.ts` |
| RF-002 a RF-004, RF-010 a RF-013, RF-020 a RF-022, RF-026, RF-041 | PGlite: solicitud en `pending` sin miembros; alias repetido 409; catálogos inválidos 400 sin escribir nada; aprobar hace administrador a quien la pidió; no se aprueba con su cuenta inactiva; rechazo con motivo y reenvío; listado solo con publicadas, recuentos y administradores activos sin correos; filtros; enlaces solo de publicados; visitas | `packages/db/src/repository/communities.unit.test.ts` |
| RF-017, RF-018, RF-024 (R-2, Q-8 B) | PGlite: el último administrador activo no se degrada, no se expulsa ni se va; un administrador bloqueado no cuenta; la baja lógica y el bloqueo del único administrador pasan a `draft` y conservan la membresía; con otro administrador sigue publicada; un fallo forzado deja la cuenta sin dar de baja; desbloquear no vuelve a publicar; `communities:check` | `packages/db/src/repository/community-members.unit.test.ts` |
| RF-009, RF-013 por API directa | Sin sesión 401; quien la pidió no la publica con `PATCH …/status` ni con `…/approve` (403); un `curator` tampoco aprueba; pendiente invisible (404) para otros; privada: 403 en contenido y miembros para quien no es miembro; ninguna respuesta lleva correos | `apps/api/src/routes/communities.unit.test.ts`, `apps/api/src/routes/admin/communities.unit.test.ts` |
| Migración | Mismas sentencias en `0040_communities.sql` y en `setup.ts`; se aplica dos veces; los `CHECK` rechazan modalidad, estado y rol inválidos y una invitación cerrada con correo | `packages/db/src/migrations.unit.test.ts` |
| Diagnóstico | `communities:check` sale bien sin incumplimientos y falla listando solo IDs, alias y títulos | `apps/cli/src/commands/communities-check.unit.test.ts` |

## Validación de F3 — 2026-12-09

| Requisito | Prueba | Fichero |
|---|---|---|
| Permisos de F3 por actor | `canDecideJoinRequest`, `canInviteToCommunity`, `canViewCommunityInvitations` y `canRevokeCommunityInvitation` con anónimo, sin pertenencia, `curator`, miembro, administrador de la comunidad, quien invitó y `admin`; correo normalizado; mensaje opcional; alias reservados | `packages/db/src/community-access.unit.test.ts` |
| RF-014, RF-015, R-3 (solicitudes) | PGlite: pública y privada crean una solicitud y no una membresía; 409 si ya es miembro o ya la pidió; 404 si no está publicada; 409 con la cuenta inactiva; **aceptada**, **rechazada** y **retirada** no dejan la fila ni el mensaje, tampoco en `activity_events`; aceptar con la cuenta dada de baja da 409; «Mis comunidades» lista las pendientes; la bandeja no lleva correos | `packages/db/src/repository/community-join-requests.unit.test.ts` |
| RF-016, R-3 (invitaciones) | PGlite: correo normalizado, solo el SHA-256 del token, 14 días; **aceptada**, **rechazada**, **caducada** (al usarla y con el barrido) y **revocada** quedan sin correo ni `token_hash`; 409 con otra pendiente al mismo correo; una caducada no impide invitar de nuevo; quien ya es miembro la acepta sin duplicar | `packages/db/src/repository/community-invitations.unit.test.ts` |
| RF-039, R-6 | PGlite y API: (1) correo sin verificar: no la lista y aceptar por el enlace y por la API da el 404 genérico, sin membresía; (2) cuenta verificada: lista, ve, acepta y rechaza por las dos vías; (3) otro correo: 404; (4) cuenta dada de baja o bloqueada: no; (5) la respuesta al invitar es idéntica con cuenta, sin cuenta y siendo ya miembro. Además, perder la verificación entre listar y aceptar da 404 | `packages/db/src/repository/community-invitations.unit.test.ts`, `apps/api/src/routes/community-membership.unit.test.ts` |
| Llamadas directas a la API | Sin sesión 401; un miembro, un `curator` sin pertenencia y quien pidió el ingreso no ven ni aceptan ni rechazan solicitudes (403); una solicitud de otra comunidad no se acepta desde la mía (404); invitar sin ser miembro 403; solo quien gestiona ve las invitaciones con correo; otro miembro no revoca la invitación ajena | `apps/api/src/routes/community-membership.unit.test.ts` |
| Límite de solicitudes de creación | La cuarta pendiente da 409, también al reenviar una rechazada; no afecta a otra cuenta | `packages/db/src/repository/communities.unit.test.ts` |
| Correo de invitación | Enlace con el token en el fragmento; el registro del transporte lo tacha; sin transporte no se envía | `apps/api/src/email/community-invitation.unit.test.ts` |
| Caducidad programada | `communities:expire-invitations` cierra solo las vencidas, sin correo ni hash, e imprime solo el recuento | `apps/cli/src/commands/communities-expire-invitations.unit.test.ts` |

## Validación de F2 — 2026-12-09

| Requisito | Prueba | Fichero |
|---|---|---|
| Q-1: «Está en las comunidades…» solo con públicas y publicadas | API con PGlite: solo salen las públicas publicadas y sin correos; lista vacía sin comunidades; 404 con el recurso en borrador o inexistente (en rojo antes de crear el endpoint) | `apps/api/src/routes/communities.unit.test.ts` |
| Alias reservados `nueva` e `invitacion` | Unitarias (en rojo antes del cambio) | `packages/db/src/community-access.unit.test.ts`, `apps/frontend/src/lib/communities.unit.test.ts` |
| Estado del listado en la URL, filtros activos, botones según `viewer`, formulario, token del fragmento y `safeReturnPath` | 17 unitarias | `apps/frontend/src/lib/communities.unit.test.ts` |
| Cliente de la API | 10 unitarias: rutas, cuerpos, 404 como `null` y errores con mensaje | `apps/frontend/src/lib/community-api.unit.test.ts` |
| Ficha: metadatos, modalidad con texto e icono, botones por actor, privada para quien no es miembro, miembros solo si se pueden ver, motivo del rechazo, idioma | 13 pruebas de componente | `apps/frontend/src/islands/communities/CommunityDetailIsland.unit.test.tsx` |
| Listado, filtro por tipo, formulario, gestión (sin expulsarse), «Mis comunidades», enlace de invitación, ficha del recurso | 20 pruebas de componente | `apps/frontend/src/islands/communities/CommunityIslands.unit.test.tsx` |
| Panel: solo `admin`; cola de solicitudes; «Sin administrador»; rechazo con motivo obligatorio | 5 pruebas de componente y 1 de `admin-sections` | `apps/frontend/src/islands/admin/AdminCommunitiesSection.unit.test.tsx`, `admin-sections.unit.test.ts` |
| Navegación | «Comunidades» tras «Colecciones», activa por ruta, también en el pie | `apps/frontend/src/islands/app/AppShellIslands.unit.test.tsx` |
| Flujo principal | e2e: una editora solicita una privada, el admin la aprueba, sale en el listado con «Privada», quien no es miembro ve la explicación, una lectora pide el ingreso, quien la administra lo acepta y la lectora ve el contenido | `e2e/tests/public/communities.e2e.ts` |

Revisión manual con la base PGlite de desarrollo y capturas de escritorio y móvil (390 px). En las capturas se vio que la paginación con `hidden` seguía visible por el `display: flex` de las colecciones; se corrigió con `.community-pagination[hidden]`.

## Validación de F4 — 2026-12-09

Todo con datos sintéticos: UIDs, correos `@ejemplo.es` y títulos inventados con la forma del JSON de #495.

| Requisito | Prueba | Fichero |
|---|---|---|
| RF-027 a RF-030 Mapeo | `type` → modalidad; tipo desconocido bloquea; `published` del nivel superior manda sobre `metadata.published`; valor desconocido → no publicada con aviso; `-`, vacío y `null` sin relaciones; `{uid: correo}` y lista antigua; `[idDrupal: idES]` en sus variantes; HTML limpio como en los itinerarios; solo `labelsStr`, sin comillas; imagen solo como ruta relativa; ningún aviso con correos | `packages/db/src/legacy-import/community.unit.test.ts` |
| RF-031, RF-032 Creación | PGlite: privada publicada con administrador, trazabilidad, miembros y etiquetas; `published` = 1 sin administrador → `draft`, sin creador y `no_admin`; `published` = 0 con administrador → `draft` sin aviso; administrador bloqueado no cuenta; ODE y artículos por `idElasticSearch` con `not_imported`, `deleted_resource` y `missing_search_id`; `--dry-run` sin escrituras | `packages/db/src/repository/legacy-communities.unit.test.ts` |
| RF-033, RF-037 Reimportación (R-1) | Dos reimportaciones sin cambios no escriben nada; no vuelven el expulsado, quien se fue ni el recurso desenlazado; no se restaura el rol degradado; no se pisan título, modalidad ni estado; se actualizan `urlDrupal` e `idElasticSearch`; caso 607 (administrador importado después: entra, sigue en `draft` y `admin_resolved_draft`); un recurso importado después se enlaza | `packages/db/src/repository/legacy-communities.unit.test.ts` |
| RF-038 Identidad por UID (R-5) | Las cinco pruebas de R-5: conflicto UID/correo sin asignar y sin correo en el resultado; administrador en conflicto → `draft` con `no_admin`; correo coincidente o ausente → cuenta del UID; correo de una cuenta sin vínculo y UID sin cuenta → conflicto; tras vincular el UID se aplica una sola vez y no vuelve tras irse | `packages/db/src/repository/legacy-communities.unit.test.ts` |
| RF-040 Resolución manual (R-7) | Pasos 1 a 8 y 11 de la tabla en una prueba; paso 4 (UID dado de baja o sin cuenta → 409); solo relaciones en `identity_conflict` y para la cuenta del UID; nota con correo → 400; variante `member` | `packages/db/src/repository/legacy-communities.unit.test.ts` |
| R-7 revocación e invalidación | Revocada antes de aplicarse → sigue en conflicto; revocada después → A conserva el rol, sin segunda aplicación; solo un `admin` revoca; la cuenta del UID se da de baja → conflicto; la cuenta del UID cambia (purga y nueva cuenta con el mismo ID) → conflicto | `packages/db/src/repository/legacy-communities.unit.test.ts` |
| RF-034, RF-035 CLI e informe | Argumentos de importación, `resolve` y `revoke`; registros bloqueados y errores sin parar el lote ni filtrar el correo del error; `--only` y `--limit`; recuentos; informe en `--report-dir` y código 1 con bloqueados | `apps/cli/src/commands/import-legacy-communities.unit.test.ts` |
| Los cinco casos de #495 | PGlite con el fixture sintético: la tabla «Resultado esperado» del diseño (328, 520, 607, 654 y 829); reimportación y `--dry-run` sin cambios; caso 607 con el administrador importado después; comando completo con `identity_conflict`, `resolve` rechazado a un `editor` (403) y aceptado a un `admin`, y aplicación al reimportar. Ni el informe ni la consola llevan correos ni nombres | `apps/cli/src/commands/import-legacy-communities.integration.test.ts` |
| Migración | Mismas sentencias en `0041_community_legacy_relations.sql` y `COMMUNITY_LEGACY_SCHEMA`; se aplica dos veces; una relación por clave; una resolución vigente; nota con correo rechazada; la purga de la cuenta borra su resolución | `packages/db/src/migrations.unit.test.ts` |
| Ayuda de la CLI | `import:legacy-communities`, `resolve` y `revoke` en la lista y en la ayuda | `apps/cli/src/index.unit.test.ts` |

## Revisión de F1 — 2026-12-12

| Requisito | Prueba | Fichero |
|---|---|---|
| RF-024: ninguna vía de Better Auth bloquea cuentas sin pasar por `setUserBlocked` | `ban-user`, `unban-user`, `remove-user` y `update-user` devuelven 404. `update-user` cambiaba `banned` sin actualizar `isActive` ni pasar a `draft` la comunidad cuyo único administrador quedaba bloqueado | `apps/api/src/auth/user-blocking.integration.test.ts` |

## Revisión de #693 — 2026-12-14

Tres problemas señalados en la revisión del importador de F4. Los dos de concurrencia se reproducen con PostgreSQL real y dos conexiones (`legacy-communities-race.integration.test.ts`); PGlite serializa las transacciones y no puede.

| Requisito | Prueba | Fichero |
|---|---|---|
| R-2, RF-031: publicar no deja la comunidad sin administrador activo | La importación queda a medias antes de insertar la membresía; con ella esperando, se bloquea al único administrador. Sin el arreglo la comunidad termina `published` con cero administradores activos; con el arreglo, el importador toma el mismo cerrojo que la baja y el bloqueo, revalida la cuenta dentro de la transacción y la comunidad queda en `draft` | `packages/db/src/repository/legacy-communities-race.integration.test.ts` |
| R-7: una resolución revocada no se aplica | La importación espera el bloqueo de la fila de la comunidad después de cargar la resolución vigente; se revoca y confirma; al soltar, sin el arreglo se asignaba el rol de administrador, con el arreglo la relación sigue `pending` en `identity_conflict` y no hay membresía. La revalidación bloquea la resolución con `FOR SHARE` en la misma transacción de escritura | `packages/db/src/repository/legacy-communities-race.integration.test.ts` |
| #543: sin correos en los diagnósticos | Un ID de comunidad y un `idElasticSearch` con forma de correo: ninguno aparece en la consola ni en el JSON del informe; se muestran como `[omitido]` | `apps/cli/src/commands/import-legacy-communities.unit.test.ts` |

Los tres casos fallan sin el arreglo y pasan con él. Validación: `bun test packages/db` con PostgreSQL 17 (677 pruebas), `bun test apps/cli` (244 pruebas) y tipos limpios.

## Confirmación de #493 y permisos de invitación — 2026-12-14

Cambia quién puede invitar en una comunidad privada (RF-016). El resto de las decisiones del 2026-12-14 se ha comprobado contra la implementación y no requería cambios.

### Pruebas del cambio

| Requisito | Prueba | Fichero |
|---|---|---|
| RF-016: en una privada solo invitan sus administradores y el `admin`; en una pública publicada, también sus miembros | `canInviteToCommunity` con anónimo, sin pertenencia, `curator`, miembro, administrador de la comunidad y `admin`, en pública y privada, publicada y en borrador (en rojo antes del cambio) | `packages/db/src/community-access.unit.test.ts` |
| Llamadas directas a la API | Miembro de una privada: 403 al invitar. Miembro de una pública: 201. El `admin`: 201 en ambas. El bloque `viewer.canInvite` coincide con lo que permite cada ruta | `apps/api/src/routes/community-membership.unit.test.ts` |
| Interfaz | Sin reglas propias: `communityActions().invite` copia `viewer.canInvite` | `apps/frontend/src/lib/communities.unit.test.ts` |

### Verificación del resto de decisiones

| Decisión | Dónde se cumple | Resultado |
|---|---|---|
| Pública: cualquiera consulta lo público y solicita el ingreso | `canViewCommunity` deja ver toda publicada; `POST /:slug/membership` crea la solicitud en públicas y privadas | Cumple |
| Privada: el no miembro no ve contenido ni miembros | `canViewCommunityContent` y `canViewCommunityMembers`; la lista nominal solo para miembros y `admin` | Cumple |
| Solicitud rechazada corregible y reenviable | `PATCH /:slug` para quien la pidió en `rejected` y `POST /:slug/resubmit` | Cumple |
| Miembro enlaza sus recursos publicados; administradores, cualquiera | `canLinkCommunityResource` y `canUnlinkCommunityResource` | Cumple |
| Sin denuncias de moderación | No hay rutas ni tabla de denuncias de comunidades; `reports` es de recursos | Cumple |
| Sin administradores activos: borrador | Invariante en transacción (`draftCommunitiesWithoutActiveAdmin`; 409 al degradar o expulsar al último) y `communities:check` | Cumple |
| Invitaciones por correo | `POST /:slug/invitations { email }`; el enlace va en el correo | Cumple |

Validación de la rama: `bun test packages/db/src/community-access.unit.test.ts` (28 pruebas), `bun test apps/api/src/routes/community-membership.unit.test.ts` (23 pruebas), `bun test apps/frontend/src/lib/communities.unit.test.ts` (17 pruebas), `bun run check-types` y el lint de los ficheros cambiados. Las suites completas de `packages/db` (673 pruebas) y de `apps/api/src/routes` (484) pasan. El lint global del repositorio tiene un error previo en `apps/api/src/routes/communities.unit.test.ts`, ajeno a esta rama.

## Revisión de #715 — 2026-12-14

Una cuenta bloqueada podía seguir contando como administradora activa: el alta administrativa de Better Auth guardaba `banned = true` sin tocar `is_active`, y el criterio de comunidades solo miraba `is_active` y la baja lógica.

| Requisito | Prueba | Fichero |
|---|---|---|
| El alta mantiene coherentes `banned` e `is_active` | Crear con `data.banned` guarda `is_active = false`; crear con `data.isActive = false` guarda `banned = true`; el alta normal queda activa y sin bloquear. El panel de Procomún sigue creando cuentas activas | `apps/api/src/auth/registration.unit.test.ts` |
| Una cuenta ya incoherente no cuenta como administradora | `banned = true` con `is_active = true` escrito directo en la base: 0 administradores activos, no se le asigna el rol, no se publica ni se aprueba la comunidad, y la membresía no cambia | `packages/db/src/repository/community-members.unit.test.ts` |
| `communities:check` lo detecta | Con la única administradora bloqueada y `is_active = true`, el diagnóstico falla y lista la comunidad | `apps/cli/src/commands/communities-check.unit.test.ts`, `packages/db/src/repository/community-members.unit.test.ts` |
| Sin caminos con el criterio antiguo | La ficha, el filtro por administrador y la lista «Sin administrador» usan `activeAccountSql` | `packages/db/src/repository/communities.unit.test.ts` |

Validación: `bun run test:unit` (2829 pruebas), `bun run test:integration` (118 pruebas, 8 omitidas), `bun run lint` y `bun run check-types` limpios.

## Revisión de #747: permisos de invitación dentro de la transacción

La revisión de #747 señaló que la ruta comprobaba rol y visibilidad antes de llamar a `createCommunityInvitation`, y que la transacción del repositorio solo miraba el estado editorial: una invitación que empezaba con la comunidad pública podía confirmarse después de que otro cambio la hiciera privada, y el correo salía igual.

| Requisito | Prueba | Fichero |
|---|---|---|
| La decisión se repite dentro de la transacción, con la visibilidad y la membresía vigentes | Carrera determinista con PostgreSQL real: se sujeta la fila de la comunidad, la invitación de un miembro de una pública espera al bloqueo, se cambia la visibilidad a privada y se suelta. Sin el arreglo se crea la invitación; con él, 403 y sin invitación ni evento. Repetida 5 veces | `packages/db/src/repository/community-invitation-race.integration.test.ts` |
| Un miembro de una privada no crea la invitación: 403 sin fila ni evento | `createCommunityInvitation` con un miembro de una privada | `packages/db/src/repository/community-invitations.unit.test.ts` |
| Las reglas no cambian: el admin de la plataforma invita en una privada y el miembro en una pública publicada | Misma matriz en el repositorio y en la ruta (`admin` y `ana`: 201 en la privada; `miembro`: 201 en la pública) | `packages/db/src/repository/community-invitations.unit.test.ts`, `apps/api/src/routes/community-membership.unit.test.ts` |
| El 403 del repositorio llega a la API como 403 | `communityErrorResponse` con un `CommunityError` 403 | `apps/api/src/routes/communities.unit.test.ts` |

El correo solo se envía después de que `createCommunityInvitation` termine bien, así que un rechazo no lo manda. El bloqueo que ordena la decisión es el de la fila de la comunidad: los cambios de visibilidad (`updateCommunity`), de estado y de membresía lo toman primero, y no se toma el asesor porque aquí no se toca ninguna cuenta.

Validación: `TEST_DATABASE_URL=postgres://… bun test packages/db/src/repository/community-invitation-race.integration.test.ts` (3 pruebas, 5 repeticiones), `bun test` de las suites afectadas de `packages/db`, `apps/api` y `apps/cli`, `bun run check-types`, `bun run lint` y `bun run check-test-files`.

## Contenidos por ID de Drupal en la exportación real (#493) — 2026-12-19

| Requisito | Prueba | Fichero |
|---|---|---|
| IDs de Drupal sueltos, con espacios, se traducen con la exportación de recursos; el ambiguo no se resuelve | `buildLegacyDrupalIdIndex` y `mapLegacyCommunity` con `"38341, 54004 ,  85199, 1"` | `packages/db/src/legacy-import/community.unit.test.ts` |
| Sin `--resources-dir` quedan pendientes y la consola lo avisa | Comunidad 328 con la forma real | `apps/cli/src/commands/import-legacy-communities.integration.test.ts` |
| Importación parcial, reimportación que enlaza lo que llega después, sin duplicados | Dos de tres ODE importados; se importa el tercero y se reimporta dos veces | ídem |
| Comunidad ya importada sin enlaces: el dry-run no escribe y la reimportación los añade sin pisar el título editado | Primera pasada sin índice, título editado, dry-run y pasada real con `--resources-dir` | ídem |
| Las parejas `[idDrupal: idElasticSearch]` siguen funcionando | `"[38341: …],[54004 : …]"` sin índice | ídem |

## Validación con la exportación real y cierre de Q-15 y Q-16 (#493) — 2026-12-21

| Qué | Resultado | Fuente |
|---|---|---|
| Importación de todas las comunidades del Procomún antiguo con `--resources-dir` (#777) | Correcta: los recursos que estaban importados salen asociados a su comunidad | [Jacobo, 2026-12-21](https://github.com/INTEF-Proyectos/procomun/issues/493#issuecomment-7907384561) |
| Alcance | Usuarios y comunidades de la exportación real completos; en local solo unos 1000 recursos. El enlace del corpus completo de recursos queda por comprobar al importar el resto | ídem y su prueba del 2026-12-19 |
| Q-15: identidad por UID de Drupal, nunca por correo; correo discrepante → `identity_conflict` | Aprobada tal como se propuso. Cubierta por «identidad por UID (R-5)», pruebas (1) a (5) | `packages/db/src/repository/legacy-communities.unit.test.ts` |
| Q-16: solo un `admin` global resuelve o revoca, una sola persona, queda quién lo hizo | Aprobada tal como se propuso. Cubierta por «pasos 1 a 8 y 11…» (403 a una cuenta `editor`), «solo un admin revoca» y «resolve busca la comunidad por su id de Drupal y la cuenta de quien resuelve» | `packages/db/src/repository/legacy-communities.unit.test.ts`, `apps/cli/src/commands/import-legacy-communities.unit.test.ts` |

Validación: `bun test` de los cuatro ficheros de pruebas del importador de comunidades, 49 pruebas en verde (las 6 de `legacy-communities-race.integration.test.ts` se saltan sin `TEST_DATABASE_URL`).
