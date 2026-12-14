# Mantenimiento automático de recursos y cuentas (#664)

* Fecha: 2026-12-14
* Épica: 007, protección de datos
* ADR relacionadas: ADR-0044 (visitas), ADR-0051 (baja de cuentas)

## Problema

Un catálogo de recursos abiertos acumula recursos publicados que ya no se usan y cuentas que nadie vuelve a abrir. Sin una política automática se conservan indefinidamente datos de uso y cuentas inactivas, y el catálogo pierde calidad. La retirada y la baja tienen que avisar antes, poder republicarse o reactivarse, y ejecutarse sin dañar nada si fallan.

## Decisiones acordadas (comentarios de #664, 2026-12-14)

- Los 12 meses sin visitas de un recurso importado cuentan desde la puesta en producción.
- Los 6 meses de una cuenta sin accesos, también desde la puesta en producción.
- Una republicación reinicia el plazo de 12 meses.
- Solo entran en la eliminación de 90 días los recursos retirados automáticamente y los que nunca se publicaron; un recurso que el autor pasa a borrador a mano no entra. Los recursos en revisión tampoco.
- Al eliminar un recurso se borra todo y solo queda una línea sin datos personales en el registro de la ejecución (identificador, motivo y fecha).
- La baja automática sigue ADR-0051, con registro de bajas sin nombre ni correo durante 3 años.
- Se avisa por correo 30 días antes de la baja de una cuenta inactiva.
- La fase de bajas está desactivada hasta que la active un administrador desde el panel.
- Se ejecuta una vez al día, con modo de simulación.

## Reglas y orden de la pasada

1. **Recursos publicados sin visitas válidas en 12 meses** → pasan a `draft`. Se guarda `auto_withdrawn_at`, el motivo `inactivity` y se retira el sello «Validado», como en cualquier vuelta a borrador. Se envía un correo al titular con el motivo, el enlace al recurso y la fecha límite.
2. **Recursos retirados automáticamente que siguen en borrador 90 días** → se eliminan con el servicio de baja de recursos.
3. **Borradores que nunca se publicaron, 90 días desde su alta** → se eliminan igual.
4. **Registros de baja de cuenta fuera de retención** → se purgan (3 años, ADR-0051).
5. **Solo si un administrador activó la fase:** cuentas con más de 6 meses sin accesos y sin recursos en cualquier estado → aviso por correo con 30 días de plazo. Al vencer, se revalida todo y se dan de baja y se suprimen sus datos personales.

La elegibilidad se vuelve a comprobar bajo bloqueo de fila justo antes de cada cambio o eliminación: una visita o un acceso que llegue durante el lote cancela la acción.

## Fechas de referencia

- **Recurso:** la visita válida más reciente (`resource_view_counts.last_viewed_at`) o, si no hay, la última publicación (`resources.published_at`). Sin ninguna de las dos, la puesta en producción. `published_at` nulo distingue un borrador que nunca se publicó.
- **Cuenta:** el último acceso autenticado (`user.last_login_at`) o, si no hay, la puesta en producción, nunca antes de su alta (`user.created_at`). Así una cuenta recién creada no es «inactiva» aunque la plataforma lleve años en producción.
- La puesta en producción se configura en `platform_settings.maintenance_launch_date` (o `PRODUCTION_LAUNCH_DATE` en el entorno). Sin ella, no se retira nada por inactividad: no se inventa una fecha.

Límites: el recurso se retira al cumplir 12 meses exactos; la cuenta necesita **más** de 6 meses (a los 6 meses justos no entra).

## Modelo de datos (migración 0046)

En `resources`: `published_at`, `auto_withdrawn_at`, `auto_withdrawal_reason`, `auto_withdrawal_notified_at`. En la migración se rellena `published_at` desde `curated_at` de lo ya publicado.

Tablas nuevas:
- `maintenance_runs`: una fila por pasada (`dry_run`, `status`, `counts` JSONB). Un índice único parcial sobre `status = 'running'` impide dos pasadas a la vez; una pasada caída se marca abandonada a las 6 horas.
- `maintenance_account_notices`: aviso enviado por cuenta (`user_id`, `notified_at`, `remove_after`, `completed_at`). El plazo de 30 días empieza cuando el correo se ha enviado.

## Avisos e idempotencia

Dos plantillas localizadas con el catálogo de la API (es, en, ca, gl, eu), en el idioma de la cuenta (#570): retirada de recurso y aviso de baja de cuenta. Las fechas se formatean en hora peninsular. Solo se marca el aviso como enviado después del envío; si falla, queda pendiente y se reintenta en la pasada siguiente. Nunca se envía dos veces el mismo aviso.

## Baja de cuentas

- Apagada por defecto (`maintenance_account_removal_enabled`). Solo `true` la enciende.
- Se excluyen administradores y cuentas bloqueadas o ya dadas de baja.
- El aviso de 30 días se guarda y la baja solo se ejecuta al vencer, con nueva comprobación de acceso y de recursos.
- La baja reutiliza la baja existente (`softDeleteUser`) y añade la supresión de correo, nombre, imagen, último acceso, credenciales, sesiones y perfil. El registro de bajas conserva solo el identificador interno, las fechas, el origen `maintenance` y la retención de ADR-0051.

## Ejecución

- `bun run cli maintenance:run [--dry-run]`, pensado para un cron diario de madrugada.
- Procesa por lotes (100 por defecto) y en el orden de las reglas.
- `--dry-run` cuenta candidatos sin escribir, borrar ni enviar correos.
- Un fallo deja la ejecución como `failed`; la siguiente pasada se reintenta sin duplicar transiciones ni avisos.

## Fuera de alcance

- La redacción de los textos legales, que valida el INTEF (el requisito queda en `requirements.md`).
- La purga completa de todas las tablas que referencian la cuenta por identificador interno; esta entrega suprime los datos personales principales y deja el registro mínimo de ADR-0051.
- Programar el cron en el despliegue: se documenta en `docs/operaciones/operaciones.md`.

## Revisión independiente (2026-12-14)

- **Eliminación solo con aviso.** Un recurso retirado automáticamente no se elimina mientras no se haya enviado el aviso al titular. El plazo de 90 días se cuenta desde la retirada o desde el aviso, el que sea posterior: un aviso tardío no acorta el plazo anunciado. Queda por decidir qué hacer con recursos cuyo titular ya no se puede avisar (cuenta dada de baja y correo suprimido).
- **Latido del bloqueo.** `maintenance_runs` guarda `heartbeat_at`. Una pasada viva lo renueva por lote y ya no se marca abandonada a las 6 horas; cada lote comprueba que la pasada sigue siendo dueña del bloqueo antes de seguir. Un lote colgado más de 6 horas aún puede solaparse.
- **Orden de bloqueos.** La baja automática toma el guardián global de administradores de comunidad antes de la fila de la cuenta, como `setUserBlocked`, y el acceso autenticado no repuebla `last_login_at` de una cuenta dada de baja.
- **Visitas concurrentes.** La retirada bloquea el contador de visitas para no decidir con una visita a medio confirmar. Una primera visita (sin fila todavía) sigue fuera de esa protección.
- **Pendiente de negocio.** La «eliminación» de recursos sigue usando la baja lógica existente: no se borran versiones, ficheros, valoraciones, favoritos ni presencia en colecciones, al contrario de la decisión aceptada en #664.

### Entrega de avisos: al menos una vez, no exactly-once (2026-12-14)

La afirmación «Nunca se envía dos veces el mismo aviso» de la sección anterior no se puede garantizar con el transporte SMTP actual: nodemailer y SMTP no ofrecen clave de idempotencia ni acuse que distinga «no entregado» de «entregado pero sin respuesta».

Comportamiento real:

- La entrega es **al menos una vez**. Se marca el aviso (`auto_withdrawal_notified_at` o la fila de `maintenance_account_notices`) solo después del envío; si el transporte entrega y luego falla, o el proceso muere entre el envío y la marca, la pasada siguiente vuelve a enviarlo.
- También se envía el correo si el recurso se republica o la cuenta vuelve a entrar entre la selección y el envío. En el recurso, la marca no se pone (la republicación borra las marcas); en la cuenta, la baja posterior revalida y no se ejecuta.
- Lo que mitiga el sistema: la marca va después del envío, el aviso único por recurso y por cuenta (fila única y condición `notified_at IS NULL`), el reenvío va al mismo destinatario y ninguna acción destructiva depende de la entrega: la eliminación exige la marca y la baja de cuenta se revalida bajo bloqueo.
- Lo que no mitiga: el duplicado en el buzón. Para exactly-once haría falta un transporte con idempotencia o un buzón de salida con identificador estable de mensaje, fuera del alcance de esta entrega.

## Purga física, datos de cuenta, concurrencia y programación (2026-12-14, segunda entrega)

Esta sección sustituye lo que las anteriores dejaban como pendiente.

### Purga física de recursos (decisión aceptada en #664)

- **Qué se borra.** El recurso entero y todo lo que cuelga de él: versiones, proyectos elpx y sus extracciones, sesiones de subida y sus ficheros, miniaturas, valoraciones, favoritos, etiquetas (`resource_tags`), presencia en colecciones y comunidades, visitas, descargas, denuncias y eventos de actividad. Las claves ajenas se recorrieron en una base PostgreSQL 17 real: la única con `RESTRICT` es `resource_versions.elpx_project_id`, así que las versiones se borran antes que los proyectos elpx.
- **Qué queda.** Una fila de `maintenance_resource_purges` con identificador del recurso, motivo y fecha (y las fechas de la purga de ficheros). Sin nombres, correos ni contenido. Es el registro mínimo aprobado.
- **Ficheros.** La transacción de base de datos guarda en el diario las referencias de almacenamiento (ids de subida, rutas de extracción y miniaturas) y borra los datos. Después, la API retira los ficheros y cierra el diario. Si el proceso cae entre medias, la pasada siguiente reanuda lo pendiente: `unlink`/`rm` de lo que ya no está no falla.
- **Almacenamiento compartido.** Antes de borrar una miniatura se comprueba que no la referencien otros recursos, proyectos elpx, colecciones o comunidades; las extracciones se comprueban contra el resto de proyectos. Las miniaturas se guardan por hash de contenido y pueden ser compartidas.
- **Contadores.** Los `tags.usage_count` de las etiquetas del recurso se recalculan en la misma transacción.
- **Revalidación.** Bajo `SELECT … FOR UPDATE` del recurso se vuelven a comprobar estado, retirada, aviso y plazo justo antes del borrado irreversible; una republicación concurrente espera al bloqueo y, si llega antes, cancela la purga.
- **Resto de flujos.** La baja lógica de la administración y de la API se mantiene; solo el mantenimiento purga físicamente.

### Inventario de datos personales tras la baja (ADR-0051)

Se suprime en la baja (ya implementado): correo, nombre, imagen, último acceso, credenciales, sesiones (con IP y agente de usuario), perfil importado, tokens de API, valoraciones, favoritos, puntuaciones de colecciones, actividad, descargas asociadas, membresías y solicitudes de comunidad, invitaciones pendientes dirigidas a su correo (se revocan y se borran correo y token) y tokens de verificación ligados a su correo. La propiedad de recursos y colecciones conservados pasa a la cuenta de sistema (`SYSTEM_ACCOUNT_USER_ID`), y las referencias opcionales (curator asignado, sello, versiones, denuncias, comunidades, etiquetas, áreas) quedan sin vínculo.

Se conserva por integridad o por mandato legal, sin datos identificativos directos: la fila lápida de `user` (id interno, rol, idioma, fechas, estado), el registro de `account_removals` (id interno, fechas, origen, expediente y elección, 3 años) y los registros de auditoría de la API (`api_access_logs`, con IP y agente de usuario) mientras la política institucional fije su retención.

Pendiente de decisión institucional: plazo de retención de `api_access_logs` (IP y agente de usuario con finalidad de auditoría ENS) y qué hacer con los avisos de recursos cuyo titular ya no tiene correo entregable.

También se purgan los datos personales de cualquier cuenta con baja lógica a los 30 días (retención de ADR-0051), no solo las dadas de baja por el mantenimiento, y se purgan físicamente sus recursos no publicados («se borra siempre todo lo que no está publicado», ADR-0051).

### Concurrencia

- **Primera visita sin fila de contador.** `recordResourceView` bloquea la fila del recurso (`FOR SHARE`) antes de tocar el contador. La retirada bloquea el recurso (`FOR UPDATE`) y después el contador: mismo orden, así que una primera visita a medio confirmar también cancela la retirada. Probado en PostgreSQL 17 con una puerta en el `INSERT` del contador.
- **Pasada viva más de 6 h.** El latido se renueva por elemento destructivo, y cada transacción destructiva vuelve a comprobar que la pasada sigue siendo la dueña (`maintenance_runs` bajo bloqueo). Una pasada abandonada ya no purga ni da de baja. Residual: un elemento concreto ya empezado antes de la marca de abandono puede terminar; no se empieza ninguno nuevo.
- **Aviso de retirada tras republicar.** El correo se envía dentro de la transacción que bloquea el recurso y revalida que sigue retirado y sin aviso; una republicación concurrente espera y, si llega antes, no se envía.
- **Aviso a cuenta no elegible.** Igual, con la fila de la cuenta bloqueada y la elegibilidad revalidada dentro de la transacción.
- **Verificación de propiedad antes de acciones irreversibles.** La purga de recursos y la baja de cuentas reciben el identificador de la pasada y abortan con `MaintenanceLeaseLostError` si ya no es la dueña.

### Avisos

La entrega sigue siendo **al menos una vez** (SMTP no da idempotencia). Un titular sin correo entregable (cuenta dada de baja, correo lápida) se cuenta como no entregable y no se elimina su recurso: no se borra lo que su titular no puede saber que va a perderse. Los avisos se pagan por cursor, sin repetir filas dentro de una pasada. El plazo de 90 días se cuenta desde la retirada o desde el aviso, el que sea posterior.

### Programación automática

`MAINTENANCE_SCHEDULER_ENABLED=true` arranca el programador diario en la API (`maintenance/scheduler.ts`), con hora UTC, reintentos y simulación configurables. Está apagado por defecto. Varias réplicas se coordinan por el bloqueo de `maintenance_runs`; el programador no arranca en `NODE_ENV=test`. El CLI `maintenance:run` sigue disponible para cron o ejecución manual.

## Orden de migraciones y despliegue (2026-12-14)

El migrador de Drizzle solo aplica entradas con `when` mayor que el máximo ya
registrado en `drizzle.__drizzle_migrations`; una entrada con `when` menor o
igual se salta **en silencio**. Por eso las migraciones en vuelo se mezclan y
se despliegan en orden ascendente:

| Orden | PR | Migración | `when` |
|---|---|---|---|
| 1 | #712 | 0042_legacy_area_reviews | 1795100000000 |
| 2 | #727 | 0043_admin_reports_activity | 1795200000000 |
| 3 | #728 | 0044_user_language | 1795300000000 |
| 4 | #729 (o #718, misma 0045) | 0045_editorial_review | 1795400000000 |
| 5 | #737 | 0046_maintenance_policy | 1795500000000 |
| 5 | #737 | 0048_maintenance_resource_purges | 1795600000000 |
| 6 | #735 | 0049_activity_events_user_index | 1795800000000 |

Reglas:

- Desplegar `main` tras cada merge, en ese orden. Nunca desplegar una rama
  apilada (por ejemplo #737 antes que #729) que traiga un `when` mayor que una
  migración pendiente de otra rama: la pendiente quedaría por debajo del máximo
  y no se aplicaría nunca.
- Esta rama traía una copia de la 0043 con `when` 1795100000000 (el de la
  0042). Ya está corregida a 1795200000000: mismo SQL byte a byte que la
  canónica de #727.
- Una base de desarrollo que haya aplicado una rama apilada fuera de orden
  puede tener el journal por delante del de main. Se recrea, o se borran de
  `drizzle.__drizzle_migrations` las filas de las migraciones que se saltaron
  antes de volver a desplegar.

Validado en PostgreSQL 17: upgrade desde la 0041 desplegando tras cada merge,
repetición de cada despliegue sin cambios, y presencia real de tablas,
columnas, índices y restricciones (no solo filas del journal).
