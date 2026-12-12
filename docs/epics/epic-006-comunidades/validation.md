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

## Revisión de F1 — 2026-12-12

| Requisito | Prueba | Fichero |
|---|---|---|
| RF-024: ninguna vía de Better Auth bloquea cuentas sin pasar por `setUserBlocked` | `ban-user`, `unban-user`, `remove-user` y `update-user` devuelven 404. `update-user` cambiaba `banned` sin actualizar `isActive` ni pasar a `draft` la comunidad cuyo único administrador quedaba bloqueado | `apps/api/src/auth/user-blocking.integration.test.ts` |
