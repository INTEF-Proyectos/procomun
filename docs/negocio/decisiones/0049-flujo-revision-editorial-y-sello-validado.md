# ADR-0049 Flujo de revisión editorial, comentarios privados y sello «Validado»

* Estado: Propuesto
* Fecha: 2026-11-03
* Agentes Implicados: [@.agents/skills/metadatos-y-curacion, @.agents/skills/arquitectura-solucion, @.agents/skills/evaluacion-tecnologica, @.agents/skills/backend-api-servicios, @.agents/skills/frontend-ux-accesibilidad, @.agents/skills/seguridad-privacidad-legal, @.agents/skills/busqueda-y-descubrimiento, @.agents/skills/ingestas-y-migraciones]

## Contexto y Problema

Issues #496 (flujo de validación, correcciones y comunicación autor-curator) y #420 (recursos validados del Procomún antiguo). #496 pide pensar el flujo antes de implementarlo.

Cuando un autor envía un recurso a revisión, el curator solo puede publicarlo o devolverlo a borrador. No puede pedir correcciones concretas, rechazarlo con un motivo ni hablar con el autor, y no queda rastro de por qué se decidió algo. Además, un editor puede publicar sin revisión (ADR-0016), así que «publicado» no garantiza que un curator haya revisado el recurso. Por eso #420 pide un sello «Validado».

### Ya decidido (2026-11-03, @juanda)

* **#496:** sin IA por ahora (se quitó ese punto de la issue). Criterios mínimos de calidad: los campos obligatorios de #408 más licencia y accesibilidad.
* **#420:** llevan el sello «Validado» los recursos que un curator publica tras revisarlos. Los que publica directamente un editor quedan publicados, pero sin sello. Los importados con `certified` activo también lo llevan. El sello se ve en la ficha del recurso.

### Propuesto y pendiente de confirmar

* **#420** (se aplica si no se dice otra cosa): el admin cuenta como curator; el sello también sale en las tarjetas de los listados y el filtro «Solo validados» llega más adelante; si edita un curator o un admin, el recurso conserva el sello, y si lo edita su autor, lo pierde hasta que se revise de nuevo.
* **Cuestiones de #496:** las correcciones sobre un recurso publicado se hacen sobre una versión nueva y la publicada sigue a la vista hasta que se aprueba; publicar directamente sigue siendo de editor o superior; rechazar definitivamente es de curator y admin, siempre con motivo; un admin reasigna revisiones entre curators; notificaciones dentro de la aplicación y por correo si está activo, una por cambio de estado.

### Cambio de roles del 2026-11-03 (#506, #507 y #515)

Tres requisitos nuevos de @jacoboAlcantara cambian a quién se aplica este flujo:

* **#515:** las cuentas que se crean con el registro reciben el rol `editor`, y lo impone el servidor. Hoy Better Auth da `defaultRole: "author"` (`apps/api/src/auth/config.ts`), también con OIDC. No cambia el rol de las cuentas que ya existen.
* **#507:** los usuarios importados del Procomún antiguo pasan a ser `editor` en lugar de `author`. Las reglas de `admin` y `curator` no cambian. El importador de `main` (`legacy-import/users.ts`) ya da `admin` o `editor`. El de #488 (PR abierto) da `author` a los perfiles `-`, vacío, `bm_documentalista` y `gestor_de_odes`, y eso es lo que corrige #507, también para las cuentas ya importadas.
* **#506:** los editores publican directamente. No ven «Enviar a revisión» y la API rechaza que un editor envíe un recurso a revisión. Los demás roles conservan sus transiciones.

**Quién sigue siendo `author`:** solo las cuentas registradas antes de #515 que no vienen del Procomún antiguo, las que un admin cambie a mano a `author` (Administrar → Usuarios) y los usuarios de demostración del seed (`packages/db/src/seed-data.ts`). Es un rol residual. Pueden seguir enviando a revisión el `author` y, con lo suyo, el curator y el admin.

**Consecuencia para el sello.** Casi todas las cuentas serán `editor` y publicarán sin revisión. La regla literal de #420, sello cuando un curator publica tras revisar, solo se cumpliría en `review → published`, un camino que casi nadie va a recorrer. Si el sello solo se pone ahí, casi ningún recurso nuevo lo tendrá y el distintivo quedaría prácticamente para los 877 importados con `certified`. Por eso la decisión añade una vía para validar lo que ya está publicado (opciones H, más abajo) y el equipo tiene que confirmar que «revisado por un curator después de publicarse» también cuenta para el sello (pregunta R1).

Además, #506 rompe la jerarquía de roles de ADR-0016 («el editor hereda todas las capacidades del author»): un editor ya no puede hacer algo que un `author` sí puede. Las reglas de transición tienen que usar listas de roles explícitas y dejar de comparar con `minRole` mediante `ROLE_LEVELS`.

### Lo que hay hoy en el código

* **Estados y transiciones.** `VALID_STATUSES` (`packages/db/src/validation.ts`) son `draft`, `review`, `published` y `archived`. `TRANSITION_RULES`: `draft→review` (author), `draft→published` (editor), `review→draft` y `review→published` (curator), `published→archived` (curator) y `archived→draft` (curator). `PATCH /api/admin/resources/:id/status` comprueba `validateTransition` y, para `review` y `published`, `validateResourceForStatus` (#408: título, descripción, idioma, licencia, tipo de recurso y autor).
* **Reglas duplicadas en el frontend.** `TRANSITION_RULES` está copiada en `apps/frontend/src/pages/EditarPageBase.tsx` y en `islands/resources/ResourceEditorIsland.tsx`, con etiquetas distintas («Publicar» y «Aprobar» para lo mismo). `lib/types/editorial.ts` usa `in_review` en vez de `review`. ADR-0016 ya avisaba de esta duplicación.
* **Acceso.** `canManageResource`: el admin gestiona todo; el creador (author o superior), su recurso en cualquier estado, y el curator, lo que está en `review` o tiene como `assignedCuratorId`, salvo los borradores ajenos (#460, `isOthersPrivateDraft`, que solo mira `draft`). El editor solo gestiona lo suyo. `listResources({ hideOthersDraftsFor })` filtra con `ne(editorial_status, 'draft')`, así que el curator vería cualquier estado nuevo que no sea `draft`.
* **`assignedCuratorId` y `curatedAt` no sirven como sello.** `updateEditorialStatus` (`packages/db/src/repository/resources.ts`) pone como `assignedCuratorId` a quien hace cualquier cambio de estado, también al autor que envía a revisión y al editor que publica directamente. `curatedAt` se fija al publicar o archivar, lo haga quien lo haga. La moderación de denuncias (`routes/admin/reports.ts`) archiva con el mismo método. El importador legacy no rellena ninguno de los dos (ADR-0029) y `--fix-published` los usa como señal de «hubo revisión».
* **Sin motivo, comentarios, historial ni notificaciones.** Al cambiar de estado solo se llama a `logActivity` (`apps/api/src/activity/log.ts`), que escribe en `activity_events` el feed personal del panel («Cambiaste el estado de…»). Es «dispara y olvida»: los errores se ignoran, las filas se borran en cascada con el usuario y no hay motivo. `api_access_logs` registra peticiones HTTP para el ENS, sin semántica editorial. No hay tabla de comentarios, ni públicos ni privados, ni de notificaciones.
* **Correo.** `EmailPort` con `SmtpEmailTransport` y `LogEmailTransport` (ADR-0031, `apps/api/src/email/transport.ts`). Hoy solo se usa para verificar el correo del registro.
* **Versionado (ADR-0039).** Cada `.elpx` nuevo crea una versión y pasa a ser la vigente (`current_version_id`) en ese mismo momento. Los cambios de metadatos escriben directamente en `resources` y no crean versión. Si el recurso está publicado, la ficha usa esa proyección y `current_version_id`. No hay `published_version_id`: era la hipótesis de ADR-0028, que sigue en Propuesto. Hoy el autor de un recurso publicado lo edita en vivo y el cambio se ve en la ficha nada más guardar.
* **`certified`.** El JSON legacy lo trae como número (en los fixtures, `null` y `0`). `LegacyOdeJson` (`packages/db/src/legacy-import/types.ts`) lo declara y el mapeo no lo usa. Hay 877 recursos validados en el Procomún antiguo (#420).
* **Accesibilidad.** `resources` tiene `accessibility_features`, `accessibility_hazards` y `access_mode`, pero no los rellenan ni el editor ni la API.
* **Visibilidad pública.** Todo lo público filtra `editorial_status = 'published'`: ficha, listados, FTS, feeds y contenido `.elpx` (`routes/public.ts`, `routes/elpx-content.ts`, `social/*`). Un estado nuevo que no sea `published` queda oculto sin tocar esas consultas.
* El glosario (`docs/negocio/glosario.md`) y el mapa de capacidades ya prevén «validado» y «rechazado» como estados editoriales, y la capacidad «curador asignado».

## Opciones Consideradas

Hay ocho preguntas separables.

### A. Estados

* **A1. Seguir con los cuatro estados y pedir motivo al devolver a borrador.** Cuesta poco, pero el autor no distingue su borrador de un recurso devuelto con correcciones, no hay rechazo y la cola no muestra lo pendiente del autor.
* **A2. Dos estados nuevos, `changes_requested` y `rejected` (recomendada).** «Pendiente de revisión» y «En revisión» son el mismo estado `review`, con o sin curator asignado. Es lo que distingue la issue sin multiplicar transiciones.
* **A3. Los seis estados de la issue, con `pending_review` e `in_review` separados.** Duplica transiciones para expresar algo que ya dice `assigned_curator_id`.
* **A4. Entidad de revisión aparte (`resource_reviews`) con su propio estado, como las rondas de OJS.** Más flexible, pero para un recurso sin publicar habría dos fuentes de verdad del estado. Su idea sí sirve para la fase 2 (G2): los cambios pendientes de un recurso publicado llevan su propio estado.

### B. Motor del flujo

* **B1. Propio: `TRANSITION_RULES` ampliado con acciones y tablas en PostgreSQL (recomendada).** Son una docena de transiciones, el patrón ya existe y se prueba con `bun test` y PGlite.
* **B2. Máquina de estados con XState.** Formaliza el grafo, pero añade una dependencia para una tabla que cabe en 30 líneas. No resuelve permisos, motivos ni historial.
* **B3. Motor de procesos BPMN (Camunda 8, Flowable) o de ejecución duradera (Temporal).** Infraestructura nueva, en Java en los dos primeros casos, para un flujo corto y síncrono. Descartada.
* **B4. Adoptar la capa editorial de un producto: Drupal (Content Moderation y Workflows), WordPress con PublishPress, OJS/PKP, DSpace (flujo configurable) o Strapi (Review Workflows, de pago).** Cubren estados, roles y comentarios, pero obligarían a sacar los recursos de la plataforma o a sincronizarlos. Descartada como solución. De ellos se toman patrones: las decisiones de OJS («Aceptar», «Solicitar revisiones», «Rechazar») con discusiones privadas por envío, la bolsa de tareas que el revisor reclama en DSpace y las revisiones pendientes de Drupal, con la publicada a la vista mientras se trabaja en otra (G2).

### C. Conversación privada

* **C1. Tabla propia de comentarios de revisión, solo bajo `/api/admin/` (recomendada).**
* **C2. Comentarios públicos con una marca de «privado».** No existen en el backend y mezclar público y privado en la misma tabla facilita filtrar comentarios internos a la ficha. Descartada.
* **C3. Fuera de la plataforma (correo, helpdesk tipo OTRS o Zammad, issues).** Se pierde el vínculo con el recurso y su estado, y los datos salen de la plataforma. Descartada.

### D. Historial y auditoría

* **D1. Tabla propia `resource_editorial_events`, append-only y escrita en la misma transacción que el cambio (recomendada).**
* **D2. Reutilizar `activity_events`.** Es el feed personal: se pierde si falla, se borra con el usuario y no guarda motivo ni versión. Se mantiene para el panel, pero no sirve como auditoría.
* **D3. `api_access_logs`.** Solo registra peticiones HTTP. Descartada.
* **D4. Event sourcing del recurso (opción C de ADR-0028).** Excesivo para lo que se pide.

### E. Notificaciones

* **E1. Tabla propia `notifications`, avisos dentro de la aplicación y correo por `EmailPort` con bandeja de salida (recomendada).** El correo pendiente se envía en un bucle de la API, con el mismo patrón que ADR-0046 (B1).
* **E2. Novu, plataforma abierta de notificaciones, alojada por nosotros.** Trae bandeja y plantillas, pero necesita MongoDB y Redis y es un servicio más para cuatro tipos de aviso.
* **E3. SaaS de notificaciones (Knock y similares).** Datos personales y de la Administración fuera de nuestra infraestructura (ENS, ADR-0015) y dependencia de un proveedor. Descartada.
* **E4. Solo correo.** Si no hay SMTP, el autor no se entera. No cumple «notificaciones dentro de la aplicación».

### F. Cómo se guarda el sello

* **F1. Deducirlo de `assignedCuratorId` y `curatedAt`.** Descartada: hoy los rellena quien haga cualquier cambio de estado, también el autor y el editor, y no existen en los importados.
* **F2. Columnas propias en `resources`: `validated_at`, `validated_by` y `validation_source` (recomendada).** Se lee sin coste en listados y filtros, y cada cambio queda en el historial.
* **F3. Deducirlo del historial de eventos.** Es correcto, pero obliga a consultar eventos en cada tarjeta y en el filtro. El historial sigue siendo la prueba, y la columna, la proyección.
* **F4. Una etiqueta o taxonomía «validado».** Sin control de quién la pone ni rastro. Descartada.

### G. Correcciones sobre un recurso ya publicado

* **G1. Edición en vivo, como hoy, más el sello.** El autor edita el recurso publicado y el cambio se ve al guardar. Si no es curator ni admin, el recurso pierde el sello. Para recuperarlo pide una validación. Cuesta poco y aplica la regla de #420 tal cual.
* **G2. Cambios pendientes (la propuesta de #496).** Mientras el autor corrige, la ficha sigue con la versión publicada, y la nueva se publica al aprobarla. Hace falta lo que hoy no existe: un puntero `published_version_id` distinto de `current_version_id` y una copia de trabajo de los metadatos, porque los cambios de metadatos no crean versión (ADR-0039). Cambia todas las rutas de escritura del editor y los puntos 2 y 3 de ADR-0039. Con #506, para un editor solo puede ser opcional: si sus cambios esperasen siempre a un curator, dejaría de publicar directamente.

### H. Cómo se gana el sello si casi todos publican directamente (#506, #507 y #515)

* **H1. Solo con revisión previa, la regla literal de #420.** El sello sale de `review → published`. Tras el cambio de roles, ese camino solo lo usan las cuentas `author` residuales y los curators y admins con lo suyo. Casi ningún recurso nuevo tendría sello. Descartada como vía única.
* **H2. Cola de validación de lo publicado, por iniciativa del curator.** Curators y admins revisan recursos ya publicados sin sello y los validan o piden correcciones sin despublicarlos. No frena la publicación y el sello sigue diciendo lo mismo: un curator revisó lo que se ve. El problema es el volumen: entra todo lo que publican los editores, más unos 78.000 importados sin `certified` (ADR-0029). Sin filtros y sin prioridades, la cola no se puede trabajar.
* **H3. El editor pide la validación de su recurso publicado.** «Solicitar validación» no cambia el estado: el recurso sigue publicado y nunca pasa a `review`, así que no choca con #506. La cola se llena con lo que a sus autores les importa validar. Por sí sola depende de que el editor lo pida.
* **H4. La revisión previa solo para el rol `author`.** Es lo que queda tras #506: el flujo de #496 sigue para `author` y para curators y admins con lo suyo. Por sí sola no da sello a lo que publican los editores, que será casi todo.
* **H5. Dejar que el editor envíe a revisión de forma opcional antes de publicar.** Contradice #506. Descartada.

## Decisión

Propuesta: **A2 + B1 + C1 + D1 + E1 + F2**, con **G1 en la fase 1 y G2 en la fase 2**, y **H2 + H3 sobre H4** para el sello. La validación de lo publicado pasa a ser la vía principal del sello. La revisión previa queda para `author` y para curators y admins que la elijan, y sus herramientas (motivos, hilo, historial y notificaciones) son las mismas en las dos vías. Lo marcado como «pendiente» depende de las preguntas abiertas del final.

### 1. Estados

`VALID_STATUSES` pasa a ser `draft`, `review`, `changes_requested`, `rejected`, `published` y `archived`.

| Estado | Etiqueta | Público |
|---|---|---|
| `draft` | Borrador | No (privado del autor, #460) |
| `review` sin curator asignado | Pendiente de revisión | No |
| `review` con curator asignado | En revisión | No |
| `changes_requested` | Correcciones solicitadas | No |
| `rejected` | Rechazado | No |
| `published` | Publicado (y, si tiene sello, «Validado») | Sí |
| `archived` | Archivado | No |

### 2. Transiciones por rol (fase 1)

| Desde | Acción | Hacia | Quién | Motivo | Sello |
|---|---|---|---|---|---|
| `draft` | Enviar a revisión | `review` | creador con rol `author`; curator o admin, con lo suyo. **Nunca un `editor`** (#506): la API responde 403 y el estado no cambia | — | — |
| `draft` | Publicar directamente | `published` | creador con rol `editor` o superior; admin | — | No |
| `review` | Revisar (asignármelo) | `review` | curator, admin | — | — |
| `review` | Reasignar | `review` | admin | opcional | — |
| `review` | Aprobar y publicar | `published` | curator, admin ¹ | lista de comprobación | Sí |
| `review` | Solicitar correcciones | `changes_requested` | curator, admin | obligatorio | — |
| `review` | Rechazar | `rejected` | curator, admin | obligatorio | — |
| `review` | Retirar de revisión | `draft` | creador | opcional | — |
| `changes_requested` | Reenviar a revisión | `review` | creador con rol `author`; curator o admin, con lo suyo. **Nunca un `editor`** (#506) | opcional (respuesta) | — |
| `changes_requested` | Publicar directamente | `published` | creador con rol `editor` o superior ² | — | No |
| `rejected` | Reabrir | `draft` | admin | obligatorio | — |
| `published` | Solicitar validación | `published` | creador (`editor` o `author`), si no tiene sello ni solicitud abierta | — | — |
| `published` | Retirar la solicitud | `published` | creador | — | — |
| `published` | Revisar (asignármelo) | `published` | curator, admin | — | — |
| `published` | Validar | `published` | curator, admin ¹, con solicitud o sin ella | lista de comprobación | Sí |
| `published` | Solicitar correcciones | `published` | curator, admin | obligatorio | — |
| `published` | Denegar la validación | `published` | curator, admin | obligatorio | — |
| `published` | Archivar | `archived` | curator, admin | obligatorio | se conserva, no se ve |
| `archived` | Restaurar a borrador | `draft` | curator, admin | — | se pierde |

¹ Pendiente: si un curator o un admin puede aprobar o validar su propio recurso (pregunta 6). La propuesta es que no.

² Un `editor` solo llega a `changes_requested` si un admin le cambió el rol mientras era `author`. Puede publicar, pero no reenviar.

* Desaparece «Devolver a borrador» del curator (`review→draft`). Lo sustituye «Solicitar correcciones», que exige motivo.
* «Enviar a revisión», «Reenviar a revisión», «Aprobar y publicar» y «Publicar directamente» siguen pasando por `validateResourceForStatus` (#408). `changes_requested` y `rejected` no exigen nada.
* «Revisar» y «Aprobar» en `review` los puede hacer cualquier curator. Aprobar se asigna el recurso a quien aprueba. Solo el admin reasigna uno que ya tiene curator.
* Cada regla lista los roles que pueden usarla, sin `minRole` jerárquico, porque #506 quita al `editor` algo que el `author` sí puede hacer. #506 se puede implementar ya sobre las reglas actuales, excluyendo al `editor` de `draft→review` en `validation.ts` y en los dos componentes del frontend, y esta ADR lo mantiene.
* Las acciones sobre `published` no cambian el estado: llevan su propio subestado, la validación (punto 11).

### 3. Curator asignado

`assigned_curator_id` pasa a ser el curator responsable de la revisión en curso. Lo cambian solo «Revisar», «Reasignar» y las decisiones de un curator o un admin, no el envío del autor ni la publicación directa del editor. `curated_at` queda como fecha de la última decisión de un curator. El acceso que hoy da `assignedCuratorId` (DEF-009, #205) se mantiene. En un recurso publicado es el curator que lleva su validación (punto 11).

### 4. Quién edita en cada estado

| Estado | Creador | Curator o admin |
|---|---|---|
| `draft` | edita | solo el admin (#460) |
| `review` | solo lectura; puede retirarlo | edita correcciones menores y comenta |
| `changes_requested` | edita, comenta y reenvía | lee y comenta |
| `rejected` | lee; puede borrarlo | el admin lo reabre |
| `published` | edita en vivo (G1); si no es curator ni admin, el recurso pierde el sello | edita y el recurso conserva el sello |
| `archived` | lee | edita y restaura |

El bloqueo del creador en `review` está pendiente (pregunta 7). Se aplica con una función nueva, `canEditResource`. `canManageResource` sigue decidiendo quién lee y gestiona.

### 5. Criterios mínimos de calidad

* **Automáticos.** Bloquean el envío y ya existen (#408): título, descripción, idioma, licencia, tipo de recurso y autor. El área de conocimiento se añade cuando entre #448 (PR #513).
* **Lista de comprobación del curator.** Se marca al aprobar o validar: (1) los metadatos describen bien el recurso; (2) la licencia es coherente con el contenido, incluidas la licencia y la procedencia de las imágenes y los materiales de terceros; (3) accesibilidad básica: texto alternativo en las imágenes, subtítulos o transcripción en vídeo y audio, y contraste y estructura legibles. Para aprobar hay que marcarlos todos. Lo marcado se guarda en el evento. Si falla alguno, el curator pide correcciones y señala el aspecto. La lista la cierra el equipo editorial.

### 6. Hilo privado de revisión

* Tabla `resource_review_comments`, con un hilo por recurso que dura todas las rondas. Cada comentario guarda autor, rol en ese momento, fecha, versión vigente, estado y, si se quiere, un aspecto: `content`, `accessibility`, `license`, `metadata`, `sources` u `other`.
* Texto plano, de 1 a 5000 caracteres, que se muestra como texto y nunca como HTML. No se edita ni se borra.
* Leen y escriben el creador, el admin y los curators que pueden ver el recurso fuera de borrador (`canAccessReviewThread`, con la misma regla que `canViewResource` sin la parte pública).
* **Nunca es público.** Solo se sirve bajo `/api/admin/`. No entra en la ficha, la API v1, los feeds, el `search_vector`, las exportaciones ni el `.elpx`. Los tests lo comprueban.
* El motivo de cada decisión (corregir, rechazar, archivar, reabrir) se guarda en el evento y sale en la misma línea de tiempo que los comentarios. El autor lee el motivo donde está la conversación.

### 7. Historial para auditoría

* Tabla `resource_editorial_events`, append-only, que se escribe en la misma transacción que el cambio: si falla el evento, falla el cambio. Guarda acción, estado de origen y de destino, actor, rol en ese momento, motivo, versión vigente (`current_version_id`), detalles (lista de comprobación, curator asignado, causa) y fecha.
* En los envíos, las aprobaciones y las validaciones guarda además una instantánea de los metadatos, con la forma de `resource_versions.metadata_snapshot`. Así el curator ve qué cambió entre una ronda y la siguiente aunque no haya `.elpx` nuevo, porque ADR-0039 no versiona los cambios de metadatos.
* Lo ven las mismas personas que el hilo. `activity_events` sigue para el panel personal.

### 8. Notificaciones

* Tabla `notifications`, con una fila por destinatario. La campana de la cabecera muestra los no leídos y hay una página «Notificaciones» para marcarlos como leídos.
* **Quién recibe qué:**

| Evento | Destinatario | Correo |
|---|---|---|
| Solicitar correcciones, aprobar y publicar, rechazar, validar, denegar la validación, archivar, reabrir | creador | sí |
| Reenviar a revisión, retirar de revisión | curator asignado, si lo hay | sí |
| Revisar o reasignar | curator que pasa a tenerlo asignado, si no es quien actúa | sí |
| Solicitar validación | curator asignado, si lo hay | sí |
| Comentario nuevo | la otra parte: el creador o el curator asignado | no |
| Envío sin curator asignado | nadie: sale en la cola y en el contador del panel | — |

* **Sin duplicados:** como mucho una notificación por evento y destinatario (`UNIQUE (user_id, event_id)` y `UNIQUE (user_id, comment_id)`), nunca a quien hace la acción y como mucho un correo por notificación.
* **Correo:** solo si hay SMTP (ADR-0031), si la variable nueva `NOTIFICATIONS_EMAIL` vale `true` (por defecto `false`) y si el usuario no lo ha desactivado en su perfil. La notificación nace en la misma transacción con `email_status = 'pending'` y un bucle de la API la envía (`FOR UPDATE SKIP LOCKED`, hasta 3 intentos), igual que ADR-0046 (B1). El correo dice qué decisión se tomó, el título del recurso y el enlace al editor. Está pendiente si incluye el texto del motivo (pregunta 5).

### 9. Sello «Validado»

* Columnas nuevas en `resources`: `validated_at` (timestamp), `validated_by` (FK a `user`, `ON DELETE SET NULL`) y `validation_source` (`review` o `legacy`). Un recurso está validado si `validated_at IS NOT NULL`.
* **Se pone** al «Aprobar y publicar» o «Validar» (curator o admin) y al importar un recurso legacy con `certified` (punto 10). Tras #506, #507 y #515, lo habitual será «Validar» un recurso ya publicado (punto 11).
* **Se quita** cuando el creador, sin rol curator ni admin, cambia el contenido o los metadatos públicos de un recurso publicado: metadatos, `.elpx` nuevo (subida, guardado desde el editor o generación), adjuntos, palabras clave y áreas. También se quita al restaurar un archivado a borrador. Cada vez queda un evento `validation_removed` con la causa. Antes de guardar, el editor avisa: «Este recurso tiene el sello Validado. Si guardas los cambios, lo perderá hasta que un curator lo revise de nuevo».
* **Se conserva** con las ediciones de un curator o un admin, al restaurar una versión (ADR-0039: solo pueden hacerlo ellos) y al archivar, aunque mientras está archivado no se ve.
* **Dónde se ve:** en la ficha, como distintivo «Validado» con su fecha y la explicación «Revisado por el equipo de curación de Procomún». En los importados, sin fecha. También en las tarjetas de los listados. La API v1 y los feeds exponen `validated` y `validatedAt`. No se muestra quién lo validó (pregunta 12).

### 10. Importados con `certified`

* `certified` se normaliza como `published` (`resolveLegacyPublicationStatus`): `1`, como número o como texto, cuenta como validado. El valor está pendiente de confirmar (pregunta 10).
* Se pone el sello (`validation_source = 'legacy'`, `validated_by` nulo) solo si el recurso entra como `published`. Los certificados que entran como borrador salen en el informe (`certifiedNotPublished`) sin sello.
* Para lo ya importado, `import:legacy-procomun --mark-certified --source-dir <ruta> [--dry-run] [--report-dir <ruta>]`, como `--fix-published` y `--link-authors`. Solo marca recursos publicados sin sello y sin cambios desde la importación. Cómo se detecta un cambio (`updated_at` frente a `imported_at`, o el historial) se decide al implementarlo. Nunca quita un sello y repetirlo no cambia nada. El informe da los totales.

### 11. Validación y correcciones de lo publicado

Tras #506, #507 y #515 es la vía principal del sello (H2 + H3).

* **Subestado de validación.** Un recurso publicado lleva `validation_status`: nulo (nadie la ha pedido), `requested`, `changes_requested` o `denied`. Lleva también `validation_requested_at`, para ordenar la cola, y `assigned_curator_id`. El sello sigue en `validated_at` (punto 9). Al validar, el subestado vuelve a nulo. El recurso no deja de estar `published` en ningún momento, así que no hay transición de editor a `review` (#506).
* **Por iniciativa del creador (H3).** «Solicitar validación» pone `requested` y lo lleva a la vista «Validación solicitada» de la cola, la primera.
* **Por iniciativa del curator (H2).** La vista «Publicados sin validar» lista los publicados sin sello ni solicitud, con filtros por fecha de publicación, área, tipo, visitas e importados o no. El curator se lo asigna y lo valida o pide correcciones aunque nadie lo haya pedido, y el creador recibe la notificación.
* **Decisiones del curator.** «Validar» pone el sello. «Solicitar correcciones» pone `changes_requested`, con motivo y aspecto: el creador corrige en vivo (G1) y vuelve a solicitar la validación. «Denegar la validación» pone `denied`, con motivo: el recurso sigue publicado sin sello. Que pueda pedirse otra vez está pendiente (pregunta R3). Si el recurso no debería estar a la vista, lo que corresponde es archivarlo (moderación), no denegar la validación.
* **Fase 1 (G1).** El recurso se sigue editando en vivo. Si lo edita el creador sin ser curator ni admin, pierde el sello. Con casi todos los creadores siendo `editor`, será la causa más habitual de que un recurso pierda el sello.
* **Fase 2 (G2, la propuesta de #496, pendiente de confirmar).** Para un `editor` (#506) solo puede ser opcional. Al guardar cambios en un recurso validado elige entre «Publicar los cambios», que se ven al momento y quitan el sello, y «Enviar los cambios a validación», en cuyo caso la versión validada sigue a la vista con su sello mientras un curator los revisa. Para un `author`, sus cambios esperan siempre a la aprobación. Los cambios pendientes van a una copia de trabajo, `resource_pending_changes`: una por recurso, con los metadatos editables, la versión candidata, su propio estado (`draft`, `review`, `changes_requested`, `rejected`) y el curator asignado. Mientras existe, el editor trabaja sobre ella. La ficha sigue con la proyección de `resources` y con `published_version_id`, un puntero nuevo. Un `.elpx` nuevo crea su versión, así que el historial de ADR-0039 no cambia, pero no pasa a la ficha hasta que se aprueba. Al aprobar, en una transacción: se aplican los metadatos, `published_version_id` y `current_version_id` pasan a la candidata, el sello se renueva, se borra la copia y queda el evento. Si un editor la publica directamente, se aplica sin sello. Hay que ajustar ADR-0039 (puntos 2 y 3) y las rutas que resuelven el `.elpx` público (`elpx-projects.ts`, `elpx-content.ts` y la cookie de vista previa de #466).

### 12. API

* `POST /api/admin/resources/:id/editorial-actions` con `{ action, reason?, checklist?, curatorId? }`. En una transacción comprueba rol, estado, motivo, lista y campos (#408), y escribe el recurso, el evento y las notificaciones. Devuelve el estado nuevo y `allowedActions`.
* `GET /api/admin/resources/:id/editorial`: estado, curator asignado, sello, `allowedActions` y línea de tiempo (eventos y comentarios).
* `POST /api/admin/resources/:id/review-comments` con `{ body, aspect? }`.
* Cola: `GET /api/admin/review-queue?view=validation_requested|published_unvalidated|unassigned|mine|changes_requested`, ordenada por antigüedad de la solicitud o del envío. `published_unvalidated` admite los filtros del punto 11.
* `GET /api/admin/notifications`, `POST /api/admin/notifications/:id/read` y `POST /api/admin/notifications/read-all`.
* `allowedActions` sale de la misma función que valida en el servidor. El frontend deja de copiar `TRANSITION_RULES` y se corrige `in_review`. `PATCH /:id/status` se mantiene mientras el frontend migra, solo para las transiciones que no piden motivo, y después se retira.

### 13. Búsqueda, metadatos y moderación

* **Búsqueda.** En la fase 1 no cambia nada público: los estados nuevos no son públicos y `validated_at` entra en la selección de listados para pintar el sello. En la fase 2 llega el filtro «Solo validados» (`?validated=true`, índice parcial sobre `validated_at IS NOT NULL` y recuento en las facetas), sin subir a los validados en la relevancia (pregunta 13). Los comentarios nunca entran en el `search_vector`.
* **Metadatos.** El sello es un dato de la plataforma, no un campo descriptivo. Cuando haya exportación LOM-ES, irá en `metaMetadata.contribute` con el rol `validator` y la organización como entidad, no una persona.
* **Moderación.** Archivar por una denuncia (`routes/admin/reports.ts`) pasa por la misma acción, con la resolución como motivo, y deja evento y notificación. «Rechazado» es una decisión de calidad. La retirada por incumplir las normas sigue siendo archivar.
* **Analítica.** Con los eventos se pueden medir el tiempo hasta la decisión, las rondas por recurso y la tasa de rechazo. Se definirá más adelante.

### 14. Accesibilidad (WCAG 2.2 AA)

* El sello y los estados se identifican por texto, no solo por color o icono. El icono lleva `aria-hidden` y el contraste usa los tokens de DESIGN.md (ADR-0022).
* «Solicitar correcciones», «Rechazar», «Archivar» y «Reabrir» abren un diálogo con foco gestionado y un campo de motivo con etiqueta, `aria-required` y el error asociado con `aria-describedby`. La lista de comprobación es un `fieldset` con `legend`.
* La línea de tiempo es una lista ordenada. Cada entrada lleva autor, rol, `<time datetime>` y aspecto en texto.
* La campana tiene nombre accesible con el número de no leídos («Notificaciones, 3 sin leer»). Los avisos no dependen solo de mensajes emergentes y el resultado de cada acción se anuncia con `role="status"`.
* El correo va en texto plano, con una versión HTML sencilla.

## Consecuencias

### Positivas

* El autor sabe por qué no se publica su recurso y qué tiene que corregir, sin salir de la plataforma.
* El sello significa una sola cosa: un curator o un admin revisó el contenido que se ve. No depende de campos que rellena cualquiera.
* Queda un historial completo y transaccional de quién decidió qué, cuándo y por qué (ENS, trazabilidad).
* Se acaba la duplicación de reglas entre el servidor y dos componentes del frontend.
* No hay servicios nuevos. Se reutilizan `EmailPort` (ADR-0031), el patrón de bucle de ADR-0046 y el versionado de ADR-0039.
* Los 877 recursos validados del Procomún antiguo conservan su reconocimiento.
* Con la validación de lo publicado, el sello no depende de que haya revisión previa. Funciona aunque casi todas las cuentas sean `editor` (#506, #507 y #515).

### Negativas / Riesgos

* **Muchas rutas de escritura.** Quitar el sello obliga a cubrir cada ruta que cambia contenido público (metadatos, `.elpx`, adjuntos, etiquetas, áreas). Si se olvida una, el sello se queda en un contenido que nadie revisó. Mitigación: un único punto de paso (`onPublicContentChanged`) y un test por ruta.
* **Cambio de significado de `assigned_curator_id`.** Quien dependa de que lo rellene cualquier transición dejará de tenerlo. Hay que revisar `canManageResource`, `keepsAccessAfterStatusChange` (frontend) y `--fix-published`.
* **Edición en vivo en la fase 1.** Hasta la fase 2, lo que cambia el autor de un recurso publicado se ve sin revisión. Sale sin sello, que es justo la señal que pide #420.
* **Coste de la fase 2.** Los cambios pendientes tocan el editor, las rutas del `.elpx` público y ADR-0039. Es la parte más cara y conviene confirmarla antes de empezarla.
* **Volumen de la validación.** Si casi todo lo publica un `editor`, el sello depende de cuánto pueda revisar el equipo de curación. «Publicados sin validar» puede tener decenas de miles de recursos. Mitigación: atender primero las solicitudes, filtrar y medir el ritmo de validación. Si no da abasto, el sello será escaso, pero seguirá significando lo mismo.
* **Jerarquía de roles.** #506 rompe la herencia «editor ⊇ author» de ADR-0016. Toda comprobación que use `hasMinRole(role, "author")` para una acción editorial hay que revisarla.
* **Ruido.** Notificar mal satura. Mitigación: tabla de destinatarios cerrada, sin correo por comentario y sin avisar a todos los curators de cada envío.
* **Datos personales.** Los comentarios y el historial son datos de actividad (`docs/epics/ens/evaluacion-rgpd.md`). Al borrar un usuario, sus comentarios quedan como «Usuario eliminado» (`ON DELETE SET NULL`). Hay que añadirlo al registro de tratamientos.
* **Lock-in.** Bajo: tablas propias en PostgreSQL y SMTP estándar.

## Notas de Implementación

* No se implementa nada hasta que el usuario cierre las preguntas abiertas. Diseño y tareas: `docs/epics/epic-001-mvp-recursos-metadatos-minimos/features/feature-revision-editorial-sello-validado/`.
* **Fases.** 1a: estados, acciones, historial y comentarios. 1b: sello, validación de lo publicado (subestado y cola) e importados. 1c: interfaz (acciones, hilo, cola y sello en la ficha y las tarjetas). 1d: notificaciones y correo. 2: filtro «Solo validados» y cambios pendientes (G2).
* **Migración.** Una para las columnas de `resources` y las tablas nuevas. Su número se elige al implementarla: en `main` la última es la `0014`, y los PR abiertos ya ocupan de la `0015` a la `0018`. También hay que añadirlas a `setup.ts` para PGlite y la vista previa.
* **Validación (regla 14).** Tests de la matriz de transiciones por rol, con los motivos obligatorios y la autoaprobación. Un test de que, si falla el evento, se deshace el cambio de estado. Tests de que los comentarios no salen en la ficha, la API v1, los feeds ni el FTS. Un test por ruta que pone o quita el sello. Tests de `certified` en el mapeo y en `--mark-certified --dry-run`, de las notificaciones sin duplicados y del correo con `LogEmailTransport`. Un e2e del recorrido completo: enviar, pedir correcciones, reenviar y aprobar con sello. axe sobre los diálogos, el hilo y el sello.
* **Relación con otras ADR e issues.** Amplía ADR-0008 (roles), ADR-0016 (publicación directa del editor; #506 quita al editor el envío a revisión y rompe la herencia de capacidades del author), ADR-0029 (`certified`) y ADR-0031 (correo). #506 se puede implementar antes que esta ADR y no la bloquea, igual que #507 y #515. La fase 2 cambia ADR-0039 y retoma `published_version_id` de ADR-0028. Toma el patrón de bucle de ADR-0046.
* **Fuera de alcance.** Revisión de colecciones, IA (decidido) y comentarios públicos.

## Preguntas abiertas para el equipo

Primero, por el cambio de roles (#506, #507 y #515):

* **R1. Sello sobre lo publicado:** ¿cuenta como «revisado por un curator» la validación de un recurso que publicó un editor? Sin eso, casi ningún recurso nuevo tendrá el sello. La propuesta es que sí (H2 + H3).
* **R2. Iniciativa:** ¿validan los curators por su cuenta lo publicado (H2), solo lo que piden los editores (H3) o las dos cosas? La propuesta es que las dos, con las solicitudes primero.
* **R3. Validación denegada:** ¿puede el editor volver a pedirla? La propuesta es que sí, después de editar el recurso.
* **R4. Rol `author`:** con #515 y #507 queda para las cuentas registradas antes de #515 que no vienen del Procomún antiguo, para las que cambie un admin y para los usuarios de demostración. ¿Se pasan también a `editor` esas cuentas registradas antes, o se quedan con la revisión previa?

Después, las del flujo:

1. **Correcciones sobre publicados:** ¿de acuerdo con edición en vivo en la fase 1 (el autor pierde el sello) y cambios pendientes en la fase 2, opcionales para el `editor`?
2. **Publicar directamente:** editor o superior, como hoy; con #506, el editor no tiene otra vía. ¿También desde «Correcciones solicitadas», el caso de un `author` al que un admin pasa a `editor`? La propuesta es que sí, sin sello.
3. **Rechazo:** curator y admin, siempre con motivo. ¿Es definitivo? La propuesta es que solo el admin lo reabra y que el autor no pueda editarlo.
4. **Reasignación:** la hace el admin. ¿Puede un curator coger un recurso ya asignado a otro?
5. **Notificaciones:** dentro de la aplicación y por correo, una por cambio de estado. ¿El correo incluye el texto del motivo o solo el enlace? ¿El correo está activado por defecto en el perfil?
6. **Autoaprobación:** ¿puede un curator o un admin aprobar o validar su propio recurso? La propuesta es que no.
7. **Edición en revisión:** ¿se bloquea al `author` mientras su recurso está en `review`? Con #506 solo afecta a ese rol y a los curators y admins que envían lo suyo.
8. **Accesibilidad como criterio:** ¿basta con la lista de comprobación del curator o se piden los metadatos de accesibilidad (`accessibility_features` y demás, hoy sin formulario)?
9. **Validar un publicado:** queda dentro de R1 y R2.
10. **`certified`:** ¿qué valor cuenta como validado? La propuesta es `1`. ¿Llevan sello los certificados que entran como borrador?
11. **Lo ya aprobado en la plataforma nueva:** ¿se recupera el sello de los recursos que un curator publicó desde `review`, a partir de `activity_events`? Es posible para lo que siga en esa tabla, con un informe previo.
12. **Quién validó:** ¿se muestra en la ficha? La propuesta es que no: solo «Validado» y la fecha.
13. **Relevancia y filtro:** ¿suben los validados en los resultados? La propuesta es que no por ahora. Si el sello va a ser escaso, ¿se adelanta el filtro «Solo validados» a la fase 1?

## Adenda 2026-11-16 — Sello «Validado» implementado (#420)

### Decidido en #420

El 2026-11-03 @jacoboAlcantara aprobó la propuesta («Veo genial la propuesta»):

* Llevan el sello los recursos que un curator o un admin publica tras revisarlos: el resultado de «Aprobar y publicar» (`review → published`).
* Los que publica directamente un editor quedan publicados, pero sin sello.
* Los importados con `certified` activo también lo llevan.
* El sello se ve en la ficha y en la tarjeta de los listados.
* Si edita un curator o un admin, el recurso lo conserva. Si lo edita su autor, lo pierde hasta que se revise de nuevo.
* El filtro «Solo validados» del buscador queda para #568.

### Qué se implementa

Es la parte del sello de la fase 1b y el distintivo de la fase 1c, sobre el flujo de estados actual. No incluye los estados nuevos, el historial, los comentarios, las notificaciones ni la validación de lo publicado (opciones H2 y H3), que siguen pendientes de R1 a R4.

* **Columnas (punto 9, opción F2).** Migración 0026: `validated_at`, `validated_by` (FK a `user`, `ON DELETE SET NULL`) y `validation_source` (`review` o `legacy`, con `CHECK`), también en `setup.ts`. Un recurso está validado si está publicado y tiene `validated_at`.
* **Reglas compartidas.** `packages/db/src/validation-seal.ts`, que usan el servidor y el frontend:
  * `validationSealOnStatusChange(desde, hacia)`: `review → published` pone el sello; volver a `draft` o a `review` lo quita (`archived → draft`); el resto lo deja igual. `draft → published` no lo pone y archivar lo conserva.
  * `keepsValidationOnEdit(rol)`: curator y admin lo conservan.
  * `isResourceValidated(recurso)`.
* **Al cambiar de estado.** `PATCH /api/admin/resources/:id/status` pasa el resultado a `updateEditorialStatus`, que guarda fecha, quien aprueba y `review`. La moderación de denuncias archiva sin tocar el sello.
* **Al editar.** `onPublicContentChanged` (`apps/api/src/resources/validation-seal.ts`) quita el sello si quien edita no es curator ni admin. Se llama en todas las rutas que cambian lo público: metadatos (`PATCH /api/admin/resources/:id` y `PUT /api/v1/publish/resources/:id`, que incluyen palabras clave, áreas y familias), etiquetas (`PUT /api/admin/tags/resources/:id`), `.elpx` (subir, guardar desde el editor y generar) y adjuntos (subida tus y borrado). Restaurar una versión solo lo pueden hacer curator y admin, así que lo conserva. No hay evento `validation_removed` porque aún no existe `resource_editorial_events` (fase 1a).
* **Lectura.** `validatedAt` y `validationSource` salen en el detalle, los listados, los recursos de una colección y los relacionados. `validated_by` no sale en ninguna respuesta pública (pregunta 12).
* **Interfaz.** Distintivo «Validado» (`ui/ValidatedBadge.tsx`) en la tarjeta de los listados (catálogo, autor, etiqueta, favoritos y relacionados) y en la cabecera de la ficha, con «Revisado por el equipo de curación de Procomún» y la fecha. En los importados no hay fecha. Se identifica por el texto; el icono va con `aria-hidden` y los colores salen de los tokens. En el editor, el autor de un recurso validado ve el aviso de que lo perderá si guarda cambios. Textos en es, en, ca, gl y eu.
* **Importados (punto 10).** `isLegacyCertified` cuenta `1`, como número o como texto. El importador pone el sello (`legacy`, sin `validated_by`) solo si el recurso entra publicado; el informe da `importedValidated` y `certifiedAsDraft`. Para lo ya importado, `import:legacy-procomun --mark-certified --source-dir <ruta> [--dry-run]`. Marca solo los certificados con `published: 1` en origen que siguen publicados, sin sello y sin editar. «Editado» es tener una fila en `resource_versions` o un `resource_updated` en `activity_events`. No se usa `updated_at`, porque también lo cambian la extracción de texto y las correcciones del importador. Nunca quita un sello y repetirlo no cambia nada.

### Decisiones tomadas al implementar

* **Autoaprobación (pregunta 6).** Si un curator o un admin aprueba su propio recurso desde `review`, también recibe el sello: es la regla literal de #420. Queda como pregunta para el equipo.
* **`validated_at` de los importados.** Es la fecha de la importación o de `--mark-certified`, porque el JSON no trae la de la validación. Por eso la ficha no la enseña.
* **Cualquier guardado del autor quita el sello**, aunque no cambie nada. Detectar cambios reales obligaría a comparar todos los campos y asociaciones. El aviso del editor lo advierte.

### Pendiente

* La fecha, el actor y el motivo de la retirada del sello, cuando exista el historial (fase 1a).
* La validación de lo publicado (H2 y H3), pendiente de R1 a R4.
* El filtro «Solo validados» y la regla de visibilidad de #568.
* `validated` en los feeds.

## Renumeración de la migración — 2026-11-19

`0026_resource_validation_seal` pasa a `0031_resource_validation_seal` tras integrar la 0027 de «Artículo». Se conserva el orden de integración #586, #585 y #587.

## Adenda 2026-11-17 — solo lo validado sale en el descubrimiento (#568)

**Decisión del equipo (#568, 2026-11-16).** Desde el primer día, sin periodo transitorio, los buscadores, Novedades, el sitemap y los listados generales de la API pública solo enseñan recursos publicados con el sello. Hay dos excepciones, que solo abarcan recursos **publicados** (nunca borradores, en revisión, archivados ni eliminados) y no cambian ningún permiso:

* **Dentro de una colección** se ven todos sus recursos publicados, validados o no.
* **La búsqueda por autor** (su ficha pública) trae todos sus publicados.

Un publicado sin sello se sigue abriendo por su enlace directo, y su creador lo ve en su espacio personal.

**Superficies.** Un único filtro `validatedOnly` (`validated_at IS NOT NULL`) en `listResources` y en la búsqueda de texto completo:

| Superficie | Regla |
| --- | --- |
| `GET /api/v1/resources` (Explorar, Novedades de la portada, filtros, paginación y total) | solo validados |
| `GET /api/v1/tags/…` (recursos de una etiqueta) | solo validados |
| `GET /api/v1/search` (texto completo) | solo validados |
| Feeds generales (`/feeds/atom/resources`, `/feeds/rss/resources`) | solo validados |
| Relacionados de la ficha (`/resources/:slug/related`), incluida la tira del mismo autor | solo validados |
| Ficha pública del autor (`/authors/:id`) y su feed | todos sus publicados |
| Colecciones (ficha, API y feed) | todos sus publicados |
| Ficha por enlace (`/resources/:slug`) | sin cambios |

* **Relacionados.** Son una superficie de descubrimiento, así que se tratan como un listado general. La tira «Más del mismo autor» sale del mismo conjunto de candidatos y hereda la regla.
* **Sitemap.** No existe todavía; cuando se haga, debe usar `validatedOnly`.
* **Semilla de desarrollo.** Los recursos publicados de `seed` y `seed:resources` llevan el sello, para que Explorar y los e2e no se queden vacíos.
* **Pérdida del sello.** Como la regla se evalúa en cada consulta, un recurso que pierde el sello (#420) desaparece de inmediato de esas superficies y sigue accesible por enlace.

**Validación.** `apps/api/src/public/validated-discovery.unit.test.ts` (listado y total, texto completo, feed general, relacionados, pérdida del sello, enlace directo, autor y su feed, colección) y los casos nuevos de `apps/cli/src/commands/seed.unit.test.ts` (demo) y `apps/api/src/routes/dev.unit.test.ts` (`seed:resources`).

## Renumeración de la migración — 2026-11-23

`0031_resource_validation_seal` pasa a `0035_resource_validation_seal`, con `when` 1794400000000. Al integrar `main` entra la `0032_collection_views` (1794100000000). Además, el stack de colecciones (#622 y #623) reserva la 0033 y la 0034. Con la marca anterior, el migrador de Drizzle se saltaría el sello en cualquier base que ya tuviera la 0032. El stack del sello (#518, #587 y #588) debe mezclarse después del de colecciones. Si se mezcla antes, la 0033 y la 0034 tendrán que pasar detrás de la 0035.

### Integración tras la migración de metadatos de itinerarios (2026-11-25)

La migración del sello de la PR #587 pasa a `0037_resource_validation_seal` con `when` 1794600000000, después de la `0036_collection_legacy_imported_metadata` ya integrada. Así Drizzle aplica el sello también en las bases que ya ejecutaron la 0036.

## Adenda 2026-11-30 — el sello lo da siempre otra persona (#420)

La adenda 2026-11-16 dejaba una duda abierta: un curator que aprueba su propio recurso también le daba el sello. Respuesta de negocio (jacoboAlcantara, 2026-11-25, en #420): no. Toda validación debe hacerla una persona distinta del autor, y eso incluye a los administradores.

* **Aprobar el recurso propio.** `review → published` hecho por quien creó el recurso lo publica sin sello, y quita el que tuviera. Vale igual para curator y admin.
* **Editar el recurso propio.** Si quien edita es su autor, el recurso pierde el sello aunque esa persona sea curator o admin. Un curator o un admin que edita un recurso ajeno lo sigue conservando.
* **Quién es el autor.** La cuenta que creó el recurso (`resources.created_by`).

Las otras dos dudas quedan como estaban: cualquier guardado del autor quita el sello, y `--mark-certified` no marca un certificado editado después de importarlo. Los importados que ya tienen el sello lo conservan.

Implementación: `validationSealOnStatusChange(from, to, byAuthor)` y `keepsValidationOnEdit(role, isAuthor)` en `packages/db/src/validation-seal.ts`; `onPublicContentChanged` y la ruta de estado en la API; `ValidatedEditWarning` en la edición.

## Adenda 2026-11-30 — «Más del mismo autor» sigue la excepción del autor (#568)

La tabla de superficies trataba los relacionados de la ficha como descubrimiento, «incluida la tira del mismo autor». Respuesta de negocio (jacoboAlcantara, 2026-11-25, en #568): la tira debe seguir la excepción del autor.

* **Relacionados** (`data` de `/resources/:slug/related`): solo validados, sin cambios.
* **«Más del mismo autor»** (`sameAuthor` de la misma respuesta): todos los publicados del autor, tengan sello o no, igual que su ficha pública.
* Un publicado sin sello de otra persona sigue sin aparecer en ninguna de las dos listas.

Implementación: `apps/api/src/recommendations/service.ts`. La consulta admite como candidatos los publicados sin sello del mismo autor y `getRelatedResourcesById` los deja fuera de la lista general.

## Adenda 2026-12-01 — revisión de #587

* **Restaurar una versión.** Cambia el contenido público, así que sigue la misma regla que editar: si quien restaura es el autor del recurso, se pierde el sello, aunque sea curator o admin. Si restaura otra persona curator o admin, se conserva. Sustituye a lo que decía la adenda 2026-11-16, según la cual restaurar conservaba siempre el sello.
* **`--mark-certified` y lo cambiado después de importar.** La columna `resources.content_changed_at` (migración 0037) anota el último cambio del contenido o de los metadatos públicos, sea quien sea quien lo hace, y la vuelta a borrador. `--mark-certified` no sella un recurso que la tenga. Tampoco sella uno con una versión nueva, un cambio de metadatos o de estado en `activity_events` o más de una subida en `upload_sessions`. Lo anterior a la columna que no deja ninguna de esas marcas (cambiar solo las etiquetas o borrar un adjunto) no se detecta.
* **Texto del aviso.** «Lo perderá hasta que vuelva a pasar por revisión». Un recurso publicado no se puede devolver a revisión directamente, así que el aviso ya no dice que lo revisará un curator.

## Adenda 2026-12-03 — `--mark-certified` sin falsos positivos (#662)

* **Elegibilidad en el propio `UPDATE`.** `markLegacyResourceCertified` lee el recurso para clasificarlo y repite las mismas condiciones (publicado, sin sello, sin borrar y sin ninguna marca de edición) en el `UPDATE … RETURNING`. Solo cuenta como `marked` si el `UPDATE` devuelve la fila. Si no la devuelve, vuelve a clasificar el recurso: lo editado entre la lectura y la escritura sale como `edited`, lo que pasó a borrador como `not_published` y lo que selló otro proceso como `already_validated`. Desde la 0037, `onPublicContentChanged` escribe `content_changed_at` tras cada edición, pero en una sentencia aparte de la propia edición. Queda una ventana mínima entre ambas; si el sello cae en ella, la edición de una persona sin rol de curator o admin lo retira justo después.
* **Lo anterior a la 0037 sin rastro.** Señales que conserva la base: `content_changed_at` (solo desde la 0037), `resource_versions`, `activity_events`, el número de subidas en `upload_sessions` y la fecha de enlace de cada etiqueta (`resource_tags.created_at`). `updated_at` no sirve (lo cambian la extracción de texto y las correcciones del importador) y quitar una etiqueta o un adjunto no deja nada. Se descartó usar la fecha de enlace de las etiquetas como indicio: el importador solo guarda `keywords` y las etiquetas libres las enlaza después la pasada masiva `migrateKeywordsToTags` (Administración › Etiquetas), así que saltaría en casi todos los recursos.
* **Pendiente de acordar en #662.** Qué hacer con los candidatos cuyo historial anterior a la 0037 no confirma que sigan intactos: aceptar el riesgo residual o revisarlos a mano. Mientras tanto, ejecutar primero con `--dry-run` y revisar el informe `sello-certificados`.
* **Sin cambios.** Repetir el comando conserva los sellos existentes (`already_validated`) y `--dry-run` no escribe.

Validación: `packages/db/src/repository/legacy-certified.unit.test.ts` (edición, vuelta a borrador y sello de otro proceso entre la lectura y la escritura) y `apps/cli/src/commands/import-legacy-procomun.integration.test.ts` (edición entre el ensayo y la ejecución real).

## Adenda 2026-12-10 — la pasada masiva no cuenta como edición (#666)

* **`migrateKeywordsToTags` conserva `content_changed_at`.** Enlazar las palabras clave ya importadas no es una edición manual y no debe impedir recuperar el sello legacy de un recurso intacto. `setResourceTagsByLabels` sigue anotando la marca por defecto (ediciones manuales de etiquetas); solo la pasada masiva pasa `markContentChanged: false`.
* **Misma transacción en todas las rutas de edición.** Etiquetas libres, borrado de adjuntos y restauración de versión anotan `content_changed_at` junto al cambio, como ya hacían los metadatos. Así `--mark-certified` no sella lo que un curator ajeno guardó justo antes de que la ruta retirara el sello.

Validación: regresión de la migración seguida de `--mark-certified` en `packages/db/src/repository/legacy-certified.unit.test.ts`, además de las de etiquetas y adjuntos.

## Adenda 2026-12-14 — el flujo de revisión previa es exclusivo del author (#496)

**Decidido por @juanda en #496 el 2026-12-14.** Sustituye en parte a lo propuesto en esta ADR y en la adenda de roles de 2026-11-03. La funcionalidad no se va a usar en INTEF por ahora (tienen otro sistema de revisión de REAs), pero se diseña e implementa lo más sencillo posible para otras instalaciones y para un futuro en el que los editores también puedan pedir revisión.

### Decisiones

* **Solo el `author` inicia la revisión.** Envía y reenvía a revisión el creador del recurso con rol `author`. Ni el `editor` (que publica directamente, #506) ni el `curator` ni el `admin` inician la revisión, tampoco con recursos propios. El flujo es exclusivo del author.
* **El editor no pide la validación de su recurso.** Se descarta la vía H3 (solicitar validación de un publicado) mientras no haya IA que compruebe la calidad. Lo que publica un editor no entra en el flujo de revisión.
* **El curator no valida por su cuenta lo publicado por un editor.** Se descarta la vía H2 tal como estaba planteada: el curator solo revisa lo que llega por el flujo de revisión del author. La validación de lo publicado (H2 + H3) queda aplazada hasta una decisión futura.
* **Correcciones y rechazo son decisiones distintas.** `Solicitar correcciones` exige motivo y lleva a `changes_requested`; el author corrige y reenvía. `Rechazar` exige motivo y lleva a `rejected`.
* **El rechazo es definitivo.** Desde `rejected` no hay transición: ni el author ni el admin vuelven a enviarlo a revisión. Antes de rechazar hay que estar seguro; una corrección mal resuelta se puede rechazar en la siguiente ronda de revisión.
* **Hilo privado entre author y equipo editorial.** Comentarios asociados al recurso, con autor, rol, fecha, aspecto opcional y el estado del recurso al comentarlos. Solo lo ven el creador, el admin y los curators que pueden ver el recurso (nunca borradores ajenos). No se edita ni se borra.
* **Historial de decisiones.** Cada cambio de estado guarda en `resource_editorial_events` el actor, su rol, el estado de origen y destino, el motivo y los detalles (lista de comprobación), en la misma transacción que el cambio.
* **Criterios mínimos.** Los campos obligatorios de #408 (que ya incluyen la licencia) más la accesibilidad. Para aprobar y publicar, el curator marca la lista de comprobación de los tres criterios: metadatos, licencia (coherente con el contenido y las fuentes) y accesibilidad básica (texto alternativo, subtítulos, contraste). Si falta alguno, no se puede publicar desde revisión.
* **Sin IA.** Se mantiene lo decidido: las recomendaciones de IA, si algún día se añaden, no sustituyen la decisión humana.
* **Roles de registro.** Las cuentas nuevas que se registran ya son `editor` (#515). Los `author` los crean o los asignan las administraciones. No se migran de forma incondicional los `author` existentes a `editor`: cada instalación decide qué hacer con sus cuentas.
* **El sello «Validado» no cambia.** Se conserva su semántica: lo pone «Aprobar y publicar» de un curator o admin que no sea el autor, y lo pierde el autor que edita. El rechazo y las correcciones no tocan el sello porque el recurso no estaba publicado en ese flujo.

### Implementación de esta fase

* Estados: `VALID_STATUSES` pasa a `draft`, `review`, `changes_requested`, `rejected`, `published` y `archived`.
* Transiciones nuevas: `review → changes_requested` (curator o admin, motivo), `review → rejected` (curator o admin, motivo), `changes_requested → review` (author creador). `review → draft` sigue disponible para retirar el envío. `rejected` no tiene salidas.
* `PATCH /api/admin/resources/:id/status` admite `reason` y `checklist`, y sigue siendo la única ruta de transición (no se crea `editorial-actions`). La tabla de reglas es la misma para el servidor y la interfaz.
* `GET /api/admin/resources/:id/editorial` devuelve el estado, el sello, las acciones permitidas y la línea de tiempo. `POST /api/admin/resources/:id/review-comments` añade un comentario al hilo privado.
* Migración `0045_editorial_review`: tablas `resource_editorial_events` y `resource_review_comments`, con índices por recurso y fecha, límite de 5000 caracteres y CHECK de los aspectos.

### Fuera de esta fase

* Notificaciones y correo al autor o al curator: se aplazan. El autor consulta el hilo y el historial.
* Cola de revisión dedicada, reasignación explícita y comparación de versiones entre rondas.
- Validación de lo publicado (H2 + H3) y cambios pendientes sobre publicados (G2).
* Filtro «Solo validados» (#568) y exportación LOM-ES del sello.

Validación de esta fase: `packages/db/src/editorial.unit.test.ts` (matriz de transiciones, motivos, lista y acceso al hilo), `packages/db/src/repository/editorial.unit.test.ts` (evento y estado en una transacción, rechazo definitivo, hilo), `apps/api/src/routes/admin/editorial-review.unit.test.ts` (permisos, motivo, lista, comentarios privados y que no salen en la ficha) y `packages/db/src/migrations.unit.test.ts` (paridad de la 0045 con `setup.ts`).

## Adenda 2026-12-19 — retirada, restauración, denuncias y edición en revisión (#496)

**Decidido por @jacoboAlcantara en #496 el 2026-12-19**, en respuesta a las seis preguntas abiertas tras #729.

### Decisiones

* **Retirar de revisión (`review → draft`).** Pueden el creador, el curator y el admin. Coincide con lo que ya hacía el código: no cambian los actores.
* **Retirar desde `changes_requested`.** «El creador (author), el admin y el curator». Se mantienen los actores de #729: el creador (también si su rol pasó a `editor`, para que el recurso no quede atrapado), el admin y el curator que pidió las correcciones (`assignedCuratorId`). Queda pendiente de confirmar si debe poder cualquier curator y si el creador que ya es `editor` conserva la salida.
* **Motivo al retirar.** Opcional para el creador y obligatorio para curator y admin, en las dos retiradas.
* **Restaurar un archivado (`archived → draft`).** Mismos actores que antes (admin y el curator que lo curó), con motivo obligatorio para todos.
* **Archivar desde una denuncia.** La resolución es obligatoria cuando la acción es `resource_deactivated`, y queda como motivo del archivo en el historial editorial. El resto de resoluciones no cambian.
* **Edición durante la revisión.** El creador no puede modificar el recurso mientras está en `review`: para editarlo, primero lo retira.

### Reglas de aplicación

* **Roles que se solapan.** Para el motivo cuenta quién creó el recurso, no su rol: si quien retira es el creador (`createdBy`), actúa como creador y el motivo es opcional, aunque hoy sea curator o admin. Es la misma relación que ya usan `creatorOnly` y el sello («Validado» nunca lo da el propio autor). Restaurar no tiene esa excepción.
* **Bloqueo de edición.** `resourceEditLockError` bloquea al creador por debajo de curator cuando el recurso está en `review`. Curator y admin ya gestionaban cualquier recurso en revisión y siguen editándolo, también si son sus creadores: el bloqueo existe para que el autor no cambie lo que se está revisando, no para impedir al equipo editorial corregir. Se aplica en todas las rutas que modifican el recurso: edición de metadatos del panel y de la API de publicación, etiquetas, borrado de adjuntos, cancelación y subida de archivos (tus), subida, guardado y regeneración del `.elpx`. La restauración de versiones y la curación de áreas ya eran solo de curator y admin. El historial de comentarios sigue abierto: el autor puede responder en el hilo mientras espera.
* **Una sola tabla.** El motivo sale de `TRANSITION_RULES` (`reason` y el nuevo `creatorReason`) y de `transitionReasonRequirement(from, to, isCreator)`. Lo usan el cambio individual, el masivo, la revalidación con la fila bloqueada y las acciones que devuelve `GET /:id/editorial`, así que la interfaz pide el motivo en los mismos casos que el servidor.

### Recursos rechazados

Sin cambios en esta fase. Hoy un recurso `rejected` no tiene transiciones de salida, pero su creador, el admin y el curator que lo rechazó pueden seguir editándolo y borrarlo (borrado lógico). No hay borrado automático ni plazo de retención: el mantenimiento de #664 solo actúa sobre publicados sin visitas y borradores, y la baja de una cuenta borra todo lo que no esté publicado, rechazados incluidos (ADR-0051). Se ha propuesto en #496 que un rechazado quede de solo lectura para su creador, sin borrado automático; queda pendiente de confirmar.

## Adenda 2026-12-22 — cualquier curator puede retirar desde «Correcciones solicitadas» (#496)

**Decidido por @juanda en #496 el 2026-12-22.** Cierra las dos preguntas que dejó abiertas la adenda 2026-12-19 y sustituye lo que decía sobre los actores de `changes_requested → draft`.

### Decisiones

* **Cualquier curator** puede devolver a borrador un recurso con correcciones solicitadas, no solo quien las pidió. El motivo sigue siendo obligatorio para curator y admin, y opcional para el creador.
* **El creador que pasa de `author` a `editor`** conserva la salida a borrador. Desde el borrador puede publicarlo, como cualquier editor con lo suyo. No hay paso directo de `changes_requested` a `published`, y lo que publica así no lleva sello.

### Quién puede hacer qué en `changes_requested`

| Persona | Volver a borrador | Motivo | Editar, archivos y borrar |
| --- | --- | --- | --- |
| Creador (`author`) | sí, y también reenviar a revisión | opcional | sí |
| Creador que ahora es `editor` | sí, y después publicar | opcional | sí |
| Curator que pidió las correcciones | sí | obligatorio | sí |
| Otro curator | sí (nuevo) | obligatorio | no |
| Admin | sí | obligatorio | sí |
| `editor` o `author` ajenos | no | — | no |

### Cómo se aplica

* **Decidir no es gestionar.** `canReviewResource` dice quién puede abrir el recurso en el panel y cambiar su estado: quien ya lo gestiona (`canManageResource`) y, solo en `changes_requested`, cualquier curator. `canManageResource` no cambia, así que otro curator no gana la edición, los archivos, las versiones ni el borrado, ni puede restaurar un archivado que no curó.
* **La misma regla en todas partes.** La usan el cambio individual, el masivo, la comprobación con la fila bloqueada, las acciones de `GET /:id/editorial` y la interfaz. Con la fila bloqueada se vuelve a mirar el permiso, por si el recurso cambió de estado entretanto. `GET /:id/editorial` ya no anuncia a un curator acciones que el servidor le negaba, como archivar un publicado que curó otra persona.
* **En la interfaz.** El listado de Administrar ofrece «Revisar» a ese curator. La página se abre en solo lectura, con un aviso y el botón «Volver a borrador». Los archivos y las versiones no se muestran ahí; el contenido se consulta en la ficha.
* **Después de retirarlo**, el recurso vuelve a ser un borrador privado de su autor (#460): el curator deja de verlo. Queda anotado como curator asignado quien lo retiró, igual que al retirar desde `review`.

### Sigue pendiente

Si un recurso rechazado queda de solo lectura para su creador. Las notificaciones continúan aplazadas.
