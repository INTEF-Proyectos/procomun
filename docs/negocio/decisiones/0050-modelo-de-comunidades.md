# ADR-0050 Modelo de comunidades

* Estado: Aceptado (2026-12-09, respuestas de #493; ver la adenda de esa fecha)
* Fecha: 2026-11-16
* Agentes Implicados: [@.agents/skills/empresa-y-producto, @.agents/skills/arquitectura-solucion, @.agents/skills/evaluacion-tecnologica, @.agents/skills/seguridad-privacidad-legal, @.agents/skills/ingestas-y-migraciones, @.agents/skills/documentacion-y-roadmap]

## Contexto y Problema

#493 pide recuperar las comunidades del Procomún antiguo (unas 55): espacios de docentes, públicos o privados, con miembros, administradores y contenido enlazado, y crear comunidades nuevas con aprobación de la administración. #495 pide importarlas desde el JSON del exportador.

Decisiones de negocio del 2026-11-16 (jacoboAlcantara, en #493 y #495):

- No hay foros, comentarios ni avisos dentro de las comunidades.
- Los recursos son siempre públicos; la comunidad solo los enlaza.
- Las solicitudes de ingreso las aprueban los administradores de la comunidad, con los `admin` de la plataforma de respaldo.
- Toda comunidad tiene al menos un administrador, quien la crea. Sin administrador, queda en borrador y sin publicar.
- La migración se hace a mano con un comando de terminal (el importador de #495), no programada.
- Hay que crear comunidades nuevas y añadir «Comunidades» a la navegación.

Restricciones: no modificar los roles globales (`reader`, `author`, `editor`, `curator`, `admin`) para resolver necesidades de las comunidades (#493); autorización en el servidor; datos personales mínimos (#504); reutilizar taxonomías, etiquetas y visitas.

AGENTS.md pide evaluar antes si hay una solución de mercado.

## Opciones Consideradas

* **A. Plataforma de comunidades externa** (HumHub, Discourse, Open Social sobre Drupal o grupos de Moodle) integrada por SSO.
* **B. Ampliar `collections`** con un tipo «comunidad», visibilidad y miembros.
* **C. Plugin `organization` de Better Auth**, que la plataforma ya usa para la autenticación (1.7.18).
* **D. Tablas propias de comunidad** en PostgreSQL con Drizzle, reutilizando las taxonomías, etiquetas, visitas y patrones de importación existentes.

### A. Plataforma externa
* A favor: membresía, roles e invitaciones resueltos; algunas tienen grupos privados con solicitud.
* En contra: lo que traen de más (foros, muros, mensajería) es justo lo que se ha descartado y añade moderación. Los recursos viven en Procomún, así que el enlace, el contador, el buscador interno y el filtro por tipo habría que programarlos igual, ahora entre dos sistemas. Supone otro servicio que desplegar, actualizar y acreditar en el ENS (ADR-0015), una segunda copia de datos personales de los docentes (#504) y una navegación fuera del diseño y la accesibilidad de la plataforma. Lock-in alto en datos y en interfaz.

### B. Ampliar colecciones
* A favor: ya existen la tabla, el enlace con recursos, la portada y una interfaz de listado; el importador de itinerarios (#573) usa el mismo patrón.
* En contra: una colección es una selección ordenada de un propietario con su propio flujo editorial (borrador, revisión, publicación) y permisos de `curator` (#433, #538, #573). Una comunidad no tiene orden, sí miembros, solicitudes, invitaciones, modalidad pública o privada y una aprobación distinta (`admin` aprueba la creación). Mezclarlas llenaría `collections` de columnas que solo usa un tipo y complicaría los permisos recién ajustados en #538 y #573.

### C. Plugin `organization` de Better Auth
Documentación de la 1.7 consultada: organizaciones con `name`, `slug`, `logo` y `metadata`; roles `owner`, `admin` y `member`; invitaciones por correo; `allowUserToCreateOrganization` para limitar quién crea; organización activa en la sesión.
* A favor: misma librería; miembros, roles e invitaciones hechos.
* En contra: está pensado para multiinquilino (la organización activa de la sesión limita lo que ve el usuario), que aquí no aplica. No ofrece en la documentación consultada solicitudes de ingreso con aprobación, modalidad pública o privada, cola de aprobación de la creación ni metadatos con FK a etiquetas, áreas o contexto educativo; habría que programarlos a su lado. Mete las comunidades en el esquema de autenticación, cuyas migraciones controla la librería, y ata el modelo a sus actualizaciones. La pertenencia a comunidades se mezclaría con los permisos del plugin `admin` que ya define los roles globales.

### D. Tablas propias
* A favor: modela solo lo pedido; integridad con FK y restricciones; reutiliza `tags`, `knowledge_areas`, la categorización educativa, el contador de visitas de ADR-0044, el patrón `import_source`/`external_id` y la resolución de cuentas legacy de #488 y #508; permisos por pertenencia sin tocar los globales; sin servicios nuevos ni datos personales fuera.
* En contra: hay que programar membresía, solicitudes e invitaciones (unas cinco tablas y sus rutas) y mantenerlas.

## Decisión

Se elige **D, tablas propias de comunidad**. Las opciones A y C resuelven lo que menos cuesta (miembros e invitaciones) y dejan sin resolver lo específico (enlace con recursos, modalidad, aprobación, taxonomías, importación), con más dependencias y más datos personales fuera. B reutiliza poco y complica las colecciones.

El modelo:

1. `communities` con los nueve metadatos de #493 más los campos técnicos justificados en el diseño: `slug`, `visibility` (`public`/`private`), `status` (`pending`/`rejected`/`draft`/`published`), datos de revisión y trazabilidad legacy (`import_source`, `external_id`, `legacy_search_id`, `legacy_urls`).
2. Modalidad y estado son independientes: «privada» no es «no publicada».
3. `community_members` con rol de comunidad `admin` o `member`, independiente de los roles globales. Solo el `admin` global actúa sobre cualquier comunidad.
4. `community_join_requests` y `community_invitations` para el acceso a las privadas; las públicas se unen al momento (**provisional**, pendiente de confirmar en #493; si se pide aprobación, usan el mismo flujo de solicitud). Las invitaciones caducan a los 14 días. El correo de la invitación y la solicitud con su mensaje se borran en cualquier estado de cierre.
5. `community_resources` enlaza recursos publicados, artículos incluidos (son recursos de tipo «Artículo» desde #517). Enlazar no cambia la visibilidad ni el estado del recurso.
6. Invariante: una comunidad publicada tiene al menos un administrador con cuenta no dada de baja. Sin él, `draft`. Lo garantiza el servicio en transacción, con comprobación de diagnóstico. La baja lógica de una cuenta pasa a `draft`, en la misma transacción, las comunidades que se quedan sin administrador; no se espera a la purga. Qué pasa con una cuenta bloqueada depende de Q-8.
7. La creación pasa por `pending` y solo un `admin` la aprueba; al aprobar, el creador es su primer administrador.
8. Etiquetas, áreas, contexto educativo y visitas con tablas de unión a las taxonomías existentes.
9. Importador `import:legacy-communities` de ejecución manual, idempotente por (`import_source`, `external_id`). `community_legacy_relations` registra cada relación del JSON como pendiente o aplicada. Reimportar no vuelve a aplicar las ya aplicadas, no cambia roles existentes y no cambia el estado de una comunidad ya importada: un administrador que aparece después entra, pero la comunidad sigue en borrador.
10. Datos personales, regla común con ADR-0051 (#577) y pendiente de validar con negocio y la responsable legal: el público ve el número de miembros y el nombre de quienes administran; la lista de miembros, solo los miembros, sus administradores y los `admin`.

Detalle en `docs/epics/epic-006-comunidades/design.md`. Revisión del 2026-11-18 (#578): puntos 4, 6, 9 y 10; detalle en el apartado «Revisión del 2026-11-18» del diseño.

## Consecuencias

### Positivas
* Sin servicios nuevos ni datos fuera de la plataforma.
* Las comunidades usan las mismas etiquetas, áreas y contexto que los recursos, así que los filtros y la calidad del metadato son coherentes.
* Los roles globales no cambian; los permisos de comunidad se prueban por separado.
* El importador sigue el mismo patrón que los de usuarios, recursos e itinerarios.

### Negativas / Riesgos
* Membresía, solicitudes e invitaciones son desarrollo propio que hay que mantener.
* La invariante del administrador vive en el servicio; una escritura directa en la base podría romperla. Se mitiga con el comando de diagnóstico y, si hace falta, un trigger diferido.
* Las listas de miembros son datos personales: su visibilidad depende de #504 y de la respuesta a Q-3.
* El importador necesita una correspondencia entre los IDs Drupal de ODE y artículos y los recursos importados, que hoy no se guarda (Q-11 del diseño).

## Notas de Implementación

* Features F1 (modelo y API), F2 (interfaz), F3 (solicitudes e invitaciones) y F4 (importador) en `docs/epics/epic-006-comunidades/tasks.md`.
* Migración con el siguiente número libre al implementar; revisar antes los PR abiertos.
* Al implementar F1, adenda fechada en ADR-0008 con las funciones de autorización de comunidad.
* Esta ADR pasa a «Aceptado» cuando INTEF responda las preguntas abiertas del diseño (Q-1 a Q-14), o se actualiza con lo que respondan.

## Adenda 2026-11-18 (segunda revisión de #578)

5. **Identidad en el importador**: los miembros y administradores se resuelven por el UID legado; el correo solo detecta conflictos. Si UID y correo apuntan a cuentas distintas, la relación queda pendiente de revisión y no se asigna nada (`design.md` R-5, RF-038).
6. **Invitaciones**: solo se muestran y se aceptan desde una cuenta activa con el correo verificado, con la misma comprobación en el servidor en ambas vías (`design.md` R-6, RF-039).

## Adenda 2026-11-18 (tercera revisión de #578)

7. **Resolución manual de `identity_conflict`**: un usuario `admin` registra en `community_legacy_resolutions` (comunidad, tipo, UID, cuenta confirmada, quién y cuándo, sin correo) la confirmación de que la cuenta vinculada al UID es la correcta. Queda auditada en `activity_events`. En la siguiente ejecución el importador no abre el conflicto para esa relación, la aplica una sola vez a la cuenta del UID e ignora el correo del JSON. La comunidad no se publica sola: sigue en `draft` hasta una publicación explícita (`design.md` R-7, RF-040).

## Adenda 2026-12-09 (respuestas de #493 y F1)

Respuestas de jacoboAlcantara y de los exportadores en #493. Prevalecen sobre lo anterior donde lo contradigan:

1. **Comunidades públicas (Q-13, cambia el punto 4).** No se entra al momento: se solicita el ingreso y lo aprueba un administrador de la comunidad, igual que en las privadas. RF-014 deja de ser provisional y sigue el flujo de RF-015.
2. **Invitaciones (Q-4, cambia el punto 4).** Pueden invitar los miembros, no solo los administradores. Siempre por correo, con caducidad de 14 días y como miembro; nunca como administrador.
3. **Administrador bloqueado (Q-8, punto 6).** Opción B de R-2: una cuenta bloqueada deja de contar como administradora. Si quedan otros administradores activos, siguen ellos; si no, la comunidad pasa a `draft` en la misma transacción del bloqueo. Desbloquear no la vuelve a publicar.
4. **Solicitud rechazada (Q-6).** Quien la pidió la corrige y la reenvía.
5. **Se confirman las propuestas** de Q-1 (en una privada, quien no es miembro ve descripción, etiquetas, recuentos y administradores, no los recursos ni los miembros; la ficha de un recurso solo dice en qué comunidades públicas está), Q-2 (un miembro enlaza sus recursos publicados y quita los que enlazó), Q-3 (la lista de miembros solo la ven los miembros), Q-5 (sin denuncias de comunidades y sin revisar ediciones posteriores) y Q-7 (un borrador no se publica solo; lo publica un administrador).
6. **Importador (Q-9 a Q-12).** Recursos, artículos e itinerarios llegan como `[idDrupal: idElasticSearch]`, así que no hace falta guardar el ID de Drupal (Q-11). De `metadata` solo se usa `labelsStr`; `certified` y `communityAdminSupsStr` se ignoran porque no hay sello de comunidades. La imagen llegará como ruta relativa. Las importadas no tienen áreas de conocimiento ni contexto educativo, y el Procomún antiguo no contaba sus visitas.

Siguen abiertas: la validación de la regla común de R-3 por la responsable legal (Q-14), Q-15 y Q-16. Mientras tanto se aplican las propuestas del diseño.

Decisiones de implementación de F1, con el detalle en el apartado «Implementación de F1» de `design.md`:

- Las acciones de cualquier cuenta (solicitar, editar la solicitud, gestionar la comunidad, enlazar recursos) van en `/api/v1/communities`, no en `/api/admin`, que exige el rol `author`: un `reader` también puede pedir una comunidad. Lo exclusivo del `admin` (aprobar, rechazar, asignar administrador, borrar) va en `/api/admin/communities`.
- El contexto educativo se guarda como en las colecciones (#611), en una columna JSONB, y las visitas en `communities.view_count` con `community_view_sessions`, como las colecciones (#608). Sin `legacy_view_count`, porque no hay visitas antiguas.
- La búsqueda del listado compara título y descripción sin tildes, como las colecciones. Son unas decenas de comunidades; el FTS se añade si el volumen lo pide.
- Borrar una comunidad es físico y solo lo hace un `admin`: se van en cascada miembros, solicitudes, invitaciones, enlaces y visitas.
- `community_legacy_relations` y `community_legacy_resolutions` pasan a F4, que es quien las usa y cuya forma fijan R-1, R-5 y R-7.

## Adenda 2026-12-14 (confirmación de #493)

Alejandro confirmó el 2026-12-14 las decisiones recogidas en la épica 006. Una cambia lo anterior; el resto confirma lo ya implementado.

1. **Invitaciones en comunidades privadas (cambia el punto 2 de la adenda del 2026-12-09).** En una comunidad privada solo invitan quienes la administran y el `admin` de la plataforma. En una comunidad pública y publicada se mantiene la regla anterior: también invitan sus miembros. Siempre por correo, con caducidad de 14 días y como miembro; nunca como administrador.
2. **Se confirma lo implementado** donde ya coincide con las decisiones de #493:
   - En las públicas, cualquiera consulta la información pública y pide el ingreso; en las privadas, quien no es miembro no ve el contenido ni la lista de miembros, y la lista nominal solo la ven los miembros (puntos 5 y 10).
   - Una solicitud rechazada se corrige y se reenvía (punto 4 de la adenda del 2026-12-09).
   - Un miembro enlaza sus propios recursos publicados y retira los que enlazó; los administradores de la comunidad enlazan y retiran cualquiera.
   - No hay denuncias de comunidades ni revisión de las modificaciones posteriores.
   - Si una comunidad se queda sin administradores activos pasa a borrador, y para volver a publicarla tiene que intervenir un administrador (punto 3 de la adenda del 2026-12-09).
3. **Importador (#495).** Se mantiene lo de la adenda del 2026-12-09: IDs `[idDrupal: idElasticSearch]`, de `metadata` solo `labelsStr`, sin áreas ni contexto educativo y con las visitas a 0. Queda pendiente validar una importación real.

## Adenda 2026-12-21 (Q-15, Q-16 y exportación real, #493)

1. **Q-15 cerrada.** La identidad de una persona del Procomún antiguo se resuelve por su UID de Drupal (`legacy-procomun:user:<uid>`), nunca por el correo, que solo sirve para detectar un `identity_conflict`. Es la regla común con #577 y la del punto 5 de la adenda del 2026-11-18.
2. **Q-16 cerrada.** Solo un `admin` global registra o revoca una resolución de `identity_conflict`, basta una sola persona y queda registrado quién lo hizo (punto 7 de la adenda del 2026-11-18).

Las dos las aprobó Juanda tal como se propusieron ([#493](https://github.com/INTEF-Proyectos/procomun/issues/493#issuecomment-7908026418)), sin cambios en la implementación.

3. **Exportación real.** Jacobo importó todas las comunidades del Procomún antiguo con `--resources-dir` (#777) y los recursos que tenía importados quedaron asociados a su comunidad ([#493](https://github.com/INTEF-Proyectos/procomun/issues/493#issuecomment-7907384561)). Solo había unos 1000 recursos en local, así que falta comprobarlo con el corpus completo.

Sigue abierta la validación de la regla común de R-3 por la responsable legal (Q-14).

