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
