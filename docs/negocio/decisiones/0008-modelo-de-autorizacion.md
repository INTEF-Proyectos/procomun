# ADR-0008 Modelo de autorización (RBAC)

* Estado: Aceptado
* Fecha: 2026-03-25
* Agentes Implicados: [@.agents/skills/seguridad-privacidad-legal/SKILL.md, @.agents/skills/backend-api-servicios/SKILL.md, @.agents/skills/empresa-y-producto/SKILL.md]

## Contexto y Problema

La plataforma tiene dos áreas diferenciadas:

- **Vista pública**: búsqueda, navegación y consulta de recursos — sin autenticación.
- **Vista admin/editorial**: creación, edición, curación, moderación y gestión de usuarios — requiere autenticación y permisos por rol.

El modelo de dominio define cuatro roles: `admin`, `curator`, `author`, `reader`. Se necesita un sistema de autorización que:

1. Proteja las rutas admin/editorial.
2. Aplique permisos granulares según el rol del usuario.
3. Sea declarativo y auditable (no lógica ad-hoc dispersa en handlers).
4. Se integre con Better Auth (ADR-0007).

## Opciones Consideradas

* Better Auth admin plugin con `createAccessControl`
* CASL (librería de permisos isomórfica)
* Middleware custom con tabla de permisos propia

### Better Auth admin plugin

**Pros**
- Integrado con la librería de auth ya elegida (ADR-0007).
- API declarativa: `createAccessControl` define statements y roles en un solo lugar.
- Los permisos se evalúan server-side sin dependencias adicionales.
- Soporta roles custom con herencia de permisos.

**Contras**
- Acoplado a Better Auth.
- Menos expresivo que CASL para políticas muy complejas (condiciones por campo, ownership).

### CASL

**Pros**
- Muy expresivo: soporta condiciones por campo, ownership, y políticas complejas.
- Isomórfico (puede usarse en frontend y backend).

**Contras**
- Añade una dependencia adicional sobre la ya existente (Better Auth).
- Sobreingeniería para el nivel actual de complejidad de permisos.
- Requiere sincronización manual con el sistema de sesiones.

### Middleware custom

**Pros**
- Control total, sin dependencias.

**Contras**
- Contradice regla 8 (desarrollo propio innecesario).
- Mayor superficie de código y riesgo de errores.
- Sin estructura declarativa ni auditable.

## Decisión

Se adopta el **plugin admin de Better Auth con `createAccessControl`** para el modelo de autorización.

Justificación:

1. **Integración directa** con el sistema de auth ya decidido — sin capas adicionales.
2. **Declarativo**: los permisos se definen en un fichero central (`permissions.ts`), auditable y versionable.
3. **Suficiente expresividad** para los cuatro roles y los recursos del dominio actual.
4. **Mínima complejidad**: no añade dependencias ni abstracciones sobre lo ya elegido.

## Modelo de permisos

### Entidades y acciones

| Entidad | Acciones |
|---------|----------|
| resource | create, read, update, delete, curate, moderate |
| collection | create, read, update, delete |
| user | create, read, update, delete, ban |

### Permisos por rol

| Acción | reader | author | curator | admin |
|--------|--------|--------|---------|-------|
| resource:read | ✓ | ✓ | ✓ | ✓ |
| resource:create | | ✓ | ✓ | ✓ |
| resource:update | | ✓ (propios) | ✓ | ✓ |
| resource:delete | | | | ✓ |
| resource:curate | | | ✓ | ✓ |
| resource:moderate | | | | ✓ |
| collection:read | ✓ | ✓ | ✓ | ✓ |
| collection:create | | ✓ | ✓ | ✓ |
| collection:update | | ✓ (propias) | ✓ | ✓ |
| collection:delete | | | ✓ | ✓ |
| user:read | | | | ✓ |
| user:create | | | | ✓ |
| user:update | | | | ✓ |
| user:delete | | | | ✓ |
| user:ban | | | | ✓ |

### Separación de vistas

```
/api/v1/*       → Vista pública (sin auth) — solo lectura
/api/admin/*    → Vista admin/editorial (auth + RBAC)
/api/auth/*     → Endpoints de autenticación (Better Auth handler)
```

El middleware de sesión se ejecuta en todas las rutas. Los guards de RBAC se aplican solo en `/api/admin/*`, verificando rol y permisos antes de ejecutar el handler.

## Consecuencias

### Positivas
* Modelo de permisos explícito, centralizado y versionable en un solo fichero.
* Separación clara entre vista pública y admin/editorial a nivel de rutas.
* Escalable: añadir nuevos roles o entidades es declarativo.
* Sin dependencias adicionales sobre las ya elegidas.

### Negativas / Riesgos
* Ownership ("author solo puede editar sus propios recursos") requiere lógica adicional en el handler, ya que `createAccessControl` no soporta condiciones por campo de forma nativa.
* Si los requisitos de permisos crecen mucho (multi-tenant, permisos por recurso individual), puede ser necesario migrar a CASL o similar.
* Acoplamiento al API de Better Auth admin plugin.

## Notas de Implementación

1. **Fichero de permisos**: `apps/api/src/auth/permissions.ts` — define statements, roles y access control.
2. **Middleware RBAC**: `apps/api/src/auth/middleware.ts` — factory `requireRole("curator")` y `requirePermission("resource", "curate")`.
3. **Ownership**: para acciones de author sobre sus propios recursos, el handler verifica `resource.authorId === session.userId` tras pasar el guard de rol.
4. **Rutas admin**: `apps/api/src/routes/admin.ts` — cada endpoint aplica el guard de permiso correspondiente.
5. **Rutas públicas**: `apps/api/src/routes/public.ts` — solo lectura, sin guards.

6. **Criterios de revisión**
   Reabrir esta decisión si:
   (a) Se necesitan permisos condicionales complejos (por campo, por tenant) de forma recurrente.
   (b) El frontend necesita evaluar permisos client-side de forma sofisticada (CASL sería más adecuado).
   (c) Se introducen más de 6 roles o políticas con herencia compleja.

## Actualización 2026-10-26 — borradores privados frente al curator (#460)

* Un borrador es trabajo privado de su autor. Un curator no ve ni gestiona borradores ajenos hasta que se envían a revisión: ni en el listado de Administrar (incluidos búsqueda y contadores del panel), ni en la ficha, ni por acceso directo a la API.
* El curator conserva el acceso a sus propios borradores y a los recursos ajenos en cualquier otro estado que ya podía ver (revisión, publicados, archivados). El admin lo ve todo.
* Si un curator devuelve un recurso ajeno de revisión a borrador, pierde el acceso aunque quede como curator asignado. Esto sustituye, solo para el estado `draft`, lo que se decidió en DEF-009 (#205); al publicar o archivar lo sigue conservando.
* La regla vive en un solo sitio, `packages/db/src/validation.ts`: `isOthersPrivateDraft`, `canViewResource` (lectura) y `canManageResource` (gestión). El listado aplica la misma regla en SQL (`listResources({ hideOthersDraftsFor })`) y las subidas la usan en `canManageResourceUpload`. El frontend importa las mismas funciones, así que el botón «Eliminar recurso» (#454) sigue la regla sin cambios.
* Las etiquetas de un recurso (`GET`/`PUT /api/admin/tags/resources/:id`) siguen la misma regla: la lectura usa `canViewResource` (404 a un borrador ajeno) y la escritura `canManageResource` (403). Antes cualquier curator las cambiaba en cualquier recurso.

## Adenda 2026-10-27 — permiso en la URL para el contenido .elpx no publicado (#466)

El contenido de un `.elpx` se ve en un iframe de origen opaco (ADR-0026), donde la cookie de sesión no acompaña a los subrecursos. Para ese caso la autorización no se comprueba en cada petición, sino al emitir el enlace:

* `canViewResource` (ficha) y `requireManageableResource` (administración) deciden quién recibe un enlace firmado de vista previa para un recurso no publicado.
* El enlace (`/api/v1/elpx/preview/<hash>/<token>/`) es un permiso al portador limitado a ese hash y a 2 horas, firmado con el secreto de better-auth.
* Sin enlace firmado, el contenido de un recurso no publicado responde 404 a todo el mundo, también a quien tiene sesión.

Detalle técnico y validación en la adenda 2026-10-27 de la [ADR-0026](0026-apertura-segura-elpx.md).

## Adenda 2026-11-03 — vista previa de versiones históricas (#482)

La vista previa de una versión histórica sigue la regla de la adenda anterior. `requireManageableResource` comprueba el acceso en la ruta de administración, que redirige al enlace firmado del hash de esa versión. Quien no gestiona el recurso recibe 403 y no obtiene enlace. Detalle en la adenda 2026-11-03 de la [ADR-0026](0026-apertura-segura-elpx.md).

## Actualización 2026-11-03 — el editor publica directamente y no envía a revisión (#506)

* El editor ya no puede pasar un borrador a revisión (`draft → review`). Publica directamente (`draft → published`) cuando el recurso cumple las validaciones de publicación (#408). Precisa lo que decía [ADR-0016](0016-rol-editor-publicacion-directa.md): el editor hereda las capacidades del author salvo esta transición.
* Author, curator y admin conservan sus transiciones: el author envía a revisión y no publica; curator y admin envían a revisión, publican, devuelven a borrador, archivan y restauran.
* La regla vive en `TRANSITION_RULES` (`packages/db/src/validation.ts`): la transición `draft → review` lleva `excludedRoles: ["editor"]`. `validateTransition` la aplica además del rol mínimo; `canTransition` y `transitionExclusionError` se apoyan en la misma regla.
* La API rechaza con 403 la petición directa del editor sin cambiar el estado: `PATCH /api/admin/resources/:id/status` y el alta en revisión de `POST /api/v1/publish/resources` (ADR-0024), donde el editor sigue creando borradores.
* La interfaz filtra los botones con `canTransition`, la misma función que usa la API: la edición del recurso (`EditorialActions`, `/editar`) y `ResourceEditorIsland` ya no repiten la tabla de transiciones por rol.

## Adenda 2026-11-04 — el borrador de una colección es privado de su curator (#538)

**Problema.** Desde #460 un recurso en borrador es trabajo de quien lo crea: solo lo ven él y el admin, no otro curator (`isOthersPrivateDraft`, `canManageResource` y `listResources({ hideOthersDraftsFor })`). Las colecciones se quedaron fuera: `canManageCollection` no inspeccionaba la colección y concedía gestión completa a cualquier curator, así que un curator veía y editaba los borradores de otro. Al decidirse en #433 que las colecciones solo las crean admin y curator, la asimetría quedó a la vista (#484, ADR-0047).

**Decisión.** Misma regla que en los recursos, con `curatorId` como dueño en lugar de `createdBy`:

- el **admin** gestiona cualquier colección, en cualquier estado;
- el **curator** gestiona las suyas y las que no están en borrador: la cola de curación (`review`), las publicadas y las archivadas;
- un curator no ve ni edita el **borrador ajeno**, aunque sea del admin, igual que pasa con los recursos.

**Implementación.** `isOthersPrivateCollectionDraft` y `canManageCollection` en `apps/api/src/auth/roles.ts`, y el filtro `hideOthersDraftsFor` de `listCollections` (`packages/db/src/repository/collections.ts`), para que el listado y la comprobación por entidad no se desalineen. Las subrutas `/:id/resources` y `/:id/resources/reorder` ya pasan por `requireManageableCollection`, así que quedan cubiertas sin tocarlas.

**Validación.** `apps/api/src/routes/admin.unit.test.ts`, bloque «borradores de coleccion ajenos (#538)»: el dueño gestiona su borrador; otro curator recibe 403 en `GET /:id`, `PATCH`, `DELETE` y `GET /:id/resources`, y el borrador no sale en su listado; en revisión, publicada y archivada las ve cualquier curator; el admin ve y edita el borrador de cualquiera.

**Test ajustado.** «curator puede listar y gestionar colecciones existentes» esperaba que el curator viera el **borrador del admin**. Esa expectativa ya no vale por diseño: ahora la colección del admin pasa a revisión dentro del propio test para seguir comprobando lo que comprobaba.

## Adenda 2026-11-16 — el autor de un itinerario importado gestiona su colección (#432)

**Contexto.** Los itinerarios del Procomún antiguo pasan a ser colecciones (#432). Los crearon usuarios normales, que aquí son `editor` o `author`, y en #433 se decidió que las colecciones solo las crean `curator` y `admin`. En #432 se acordó con el INTEF que la colección importada siga siendo de su autor: puede verla y editarla aunque su rol no le deje crear colecciones. No gana permisos globales ni acceso a colecciones ajenas, y la colección no se reasigna a un curator.

**Decisión.**

- **Propietario.** Es `collections.curatorId`, el mismo campo que ya marca de quién es una colección (#538). El importador pone ahí la cuenta del autor (`publicatorEmailStr`).
- **Rol mínimo: `author`.** `canManageCollection` deja gestionar la colección propia a partir de `author`, igual que `canManageResource` con el creador de un recurso. Bastaría con `editor` para los usuarios importados (#507 y #525 los dejan en `editor`), pero un `author` puede ser autor de un itinerario si alguien le cambió el rol, y pedir `editor` le quitaría su colección sin motivo. El `reader` no entra: el backoffice exige `author` (`adminRoutes`).
- **Qué puede hacer el propietario que no es curator.** Ver su colección (`GET /:id`), listar las suyas (`GET /`, filtrado por `curatorId`), editar título, descripción, portada y orden, añadir, quitar y reordenar recursos (las subrutas pasan por `requireManageableCollection`) y mandar su borrador a revisión (`draft → review`).
- **Qué no puede hacer.** Crear colecciones (`POST /`, `roles.create: "curator"`). Borrar (`DELETE /:id`, `roles.remove: "curator"`). Publicar, archivar o devolver a borrador. Cambiar el propietario: `updateCollection` no acepta `curatorId`, y el test lo comprueba. Ver o editar colecciones ajenas, aunque estén publicadas: reciben 403 y no salen en su listado.
- **Por qué no publica.** Las colecciones no tienen máquina de estados propia: hasta ahora solo las tocaban curator y admin, que cambian el estado libremente. Para el propietario se aplica la regla del autor de un recurso (`TRANSITION_RULES`): manda a revisión y el curator publica. Así una colección que el Procomún antiguo tenía en borrador no se publica sin revisión editorial. Lo que ya estaba publicado sigue publicado, y el propietario puede corregir su contenido sin despublicarla, como el creador de un recurso publicado. La regla está en `collectionStatusChangeError` (`apps/api/src/auth/roles.ts`) y la aplica `validateUpdateWith`. Mandar el estado que ya tiene no cuenta como cambio.
- **Curator y admin** siguen como en la adenda de #538. El borrador del autor es suyo: otro curator no lo ve hasta que lo manda a revisión.

**Implementación.** `apps/api/src/auth/roles.ts` (`canManageCollection`, `collectionStatusChangeError`), `apps/api/src/routes/admin/collections.ts` (`baseRole: "author"`, `roles`, `listFilters`, `validateUpdateWith`), `apps/api/src/routes/admin/index.ts` (la puerta de `/collections` baja de `curator` a `author`) y `apps/api/src/routes/crud-builder.ts` (`validateUpdateWith` recibe también el usuario).

**Validación.** `apps/api/src/routes/admin.unit.test.ts`, bloque «colecciones de su autor no curator (#432)», y `apps/api/src/auth/roles.unit.test.ts`. El test «author no puede acceder a colecciones» pasa a «author sin colecciones propias no ve ninguna»: el author entra en `/collections`, pero el listado le sale vacío.

**Riesgos.** Las colecciones que se quedan sin cuenta, a nombre del usuario de sistema y en borrador, solo las ve el admin, por la regla de #538. La pantalla «Mis colecciones» para el autor va en otra issue: hoy la interfaz sigue mostrando la gestión de colecciones solo a curator y admin.

## Adenda 2026-12-01 — cualquier usuario crea colecciones privadas (#613)

**Contexto.** En #433 se reservó la creación de colecciones a `curator` y `admin`. En #613 el negocio lo amplía (Alejandro García, 2026-12-01): cualquier usuario crea colecciones, pero solo el equipo editorial puede hacerlas públicas. El usuario precisó cuatro puntos el mismo día.

**Decisión.**

- **Crear.** Cualquier usuario autenticado, `reader` incluido. El alta de quien no es curator nace privada y en borrador. Si la petición trae otro estado u otra visibilidad, se ignoran.
- **Visibilidad.** Columna nueva, `collections.visibility` (`private` | `public`), separada del estado editorial. Solo `curator` y `admin` la cambian; el resto recibe 403. Lo que ya existía pasa a `public`, también los itinerarios importados de autores (#432).
- **Qué es público.** Una colección sale al público si es `public` y `published`. Vale para el listado y el detalle públicos, la portada, los feeds, las valoraciones, las visitas, las denuncias y las recomendaciones.
- **Quién ve una privada.** Su dueño (`curatorId`) y `admin`. Un curator no ve ni edita una privada ajena: recibe 403 y no sale en su listado. Es la misma idea que el borrador ajeno de #538, pero la privada no deja de serlo al cambiar de estado.
- **Borrar.** Curator y admin, lo que gestionan. El resto, solo sus colecciones privadas: una pública solo la borra el equipo editorial.
- **Enviar a revisión.** Se mantiene para las colecciones públicas de autores (#575). Una privada no se manda a revisión: el flujo para proponerla queda para una fase posterior.

**Sustituye** a lo que decían la adenda de #432 («Crear colecciones (`POST /`, `roles.create: "curator"`). Borrar (`DELETE /:id`, `roles.remove: "curator"`)») y la nota de que el `reader` no entra en `/collections`.

**Implementación y validación.** Ver `docs/epics/epic-003/features/feature-colecciones-privadas/`.

## Adenda 2026-12-09 — permisos de comunidad (#493, ADR-0050)

**Contexto.** Las comunidades (#493) tienen sus propios roles: `admin` y `member` de cada comunidad. #493 pide no tocar los roles globales para resolverlo.

**Decisión.** Los permisos de comunidad se deciden por pertenencia, no por rol global. `reader`, `author`, `editor` y `curator` no dan ningún permiso sobre comunidades. Solo el `admin` de la plataforma actúa sobre cualquiera. Ser administrador de una comunidad no da permisos sobre recursos ni colecciones.

| Función | Devuelve `true` |
|---|---|
| `canViewCommunity` | La comunidad está publicada. Si no lo está: el `admin`, sus administradores en `draft`, y en `pending` o `rejected` quien la pidió |
| `canViewCommunityContent` | Puede verla y además es pública y publicada, o es miembro, o es el `admin` |
| `canViewCommunityMembers` | Puede verla y es miembro o `admin` (Q-3), también en las públicas |
| `canManageCommunity` | El `admin`, o un administrador de la comunidad si está en `draft` o `published` |
| `canReviewCommunityRequest` | El `admin` |
| `canLinkCommunityResource` | El recurso está publicado y quien enlaza gestiona la comunidad, o es miembro, la comunidad está publicada y el recurso es suyo (Q-2) |
| `canUnlinkCommunityResource` | Gestiona la comunidad, o es miembro y añadió él el enlace |

Lo que alguien no puede ver responde 404, no 403. Una vez visible la comunidad, el contenido o la lista de miembros que no le corresponden responden 403.

Una cuenta bloqueada o dada de baja no actúa, porque pierde sus sesiones, y deja de contar como administradora (Q-8, opción B).

**Implementación.** `packages/db/src/community-access.ts`, compartido por la API y la interfaz. Las rutas `apps/api/src/routes/communities.ts` y `apps/api/src/routes/admin/communities.ts` llaman a estas funciones antes de cada acción. `/api/admin/communities` exige además `requireRole("admin")`.

**Validación.** `packages/db/src/community-access.unit.test.ts` prueba cada actor con cada estado y modalidad. `apps/api/src/routes/communities.unit.test.ts` y `apps/api/src/routes/admin/communities.unit.test.ts` prueban las llamadas directas a la API que intentan saltarse la aprobación o ver contenido privado.

### Ampliación 2026-12-09 — solicitudes de ingreso e invitaciones (#493, F3)

Mismo criterio: pertenencia, no rol global. Un `curator` sin pertenencia no decide nada.

| Función | Devuelve `true` |
|---|---|
| `canDecideJoinRequest` | Gestiona la comunidad (`canManageCommunity`) y está en `draft` o `published`. Un miembro no |
| `canInviteToCommunity` | Lo anterior, o es miembro y la comunidad está publicada (Q-4) |
| `canViewCommunityInvitations` | Igual que `canDecideJoinRequest`. Es lo único que muestra correos: los de las invitaciones pendientes |
| `canRevokeCommunityInvitation` | Gestiona la comunidad, o envió esa invitación |

Responder a una invitación no depende de una función de permisos sino de R-6: la cuenta está activa y su correo coincide y está verificado. Lo comprueba una sola consulta del repositorio (`community-invitations.ts`), compartida por el enlace y por «Mis comunidades».

### Revisión 2026-12-14 — invitaciones en comunidades privadas (#493, ADR-0050)

Cambia la fila de `canInviteToCommunity` de la tabla anterior; el resto sigue igual:

| Función | Devuelve `true` |
|---|---|
| `canInviteToCommunity` | Lo mismo que `canDecideJoinRequest`, o es miembro, la comunidad está **publicada y es pública** (Q-4, decisión de #493 del 2026-12-14). En una privada solo invitan sus administradores y el `admin` de la plataforma |

La interfaz no añade reglas propias: el botón de invitar sale de `viewer.canInvite`, que calcula esta misma función en la API.
