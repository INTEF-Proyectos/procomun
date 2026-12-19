# Validación: mantenimiento de recursos y cuentas (#664)

* Fecha: 2026-12-14

## Pruebas automatizadas (reloj fijo, PGlite)

| Caso | Prueba |
| --- | --- |
| Límites exactos de 12 meses, 90 días y 6 meses | `packages/db/src/maintenance-policy.unit.test.ts` |
| Visita reciente mantiene publicado; 12 meses justos retiran | `packages/db/src/repository/maintenance.unit.test.ts` |
| Republicación reinicia el plazo | `maintenance-policy.unit.test.ts` y `maintenance.unit.test.ts` |
| Visita durante el lote cancela la retirada al recomprobar | `packages/db/src/repository/maintenance.unit.test.ts` |
| Retirado a los 90 días eliminado; republicado, en revisión o manual no | `packages/db/src/repository/maintenance.unit.test.ts` |
| Borrador nunca publicado a los 90 días; recién creado no | `packages/db/src/repository/maintenance.unit.test.ts` |
| Aviso único e idempotente | `apps/api/src/maintenance/service.unit.test.ts` |
| Fallo de correo: no marca el aviso y reintenta | `apps/api/src/maintenance/service.unit.test.ts` |
| Fase de cuentas apagada por defecto | `apps/api/src/maintenance/service.unit.test.ts` |
| Aviso 30 días antes; baja solo al vencer, con supresión de datos | `apps/api/src/maintenance/service.unit.test.ts` |
| Acceso durante el plazo cancela la baja | `apps/api/src/maintenance/service.unit.test.ts` |
| Simulación sin cambios ni correos | `apps/api/src/maintenance/service.unit.test.ts` |
| Bloqueo: dos pasadas a la vez; pasada caída no bloquea | `service.unit.test.ts` y `maintenance.unit.test.ts` |
| Correos localizados y enlaces con idioma | `apps/api/src/email/maintenance.unit.test.ts` |
| Catálogos es/en/ca/gl/eu con las mismas claves | `apps/api/src/email/i18n.unit.test.ts` |
| Argumentos del comando CLI | `apps/cli/src/commands/maintenance-run.unit.test.ts` |

Ninguna prueba toca datos reales: se usa PGlite en memoria y un transporte de correo de prueba.

## Validación manual

1. `bun run paraglide:compile`, `bun run check-types`, `bun run lint` y `bun run check-test-files`.
2. En el panel de administración, activar o desactivar la baja de cuentas y guardar.
3. `bun run cli maintenance:run --dry-run` sobre una base de desarrollo: revisar los recuentos sin cambios.
4. Revisar que el registro de la ejecución (`maintenance_runs`) no contiene nombres ni correos.

## Revisión independiente (2026-12-14)

| Caso | Prueba |
| --- | --- |
| Sin aviso enviado no se elimina el recurso retirado | `apps/api/src/maintenance/service.unit.test.ts` |
| Un aviso tardío da 90 días desde el aviso | `packages/db/src/maintenance-policy.unit.test.ts` |
| Una pasada larga pero viva no se abandona (latido) | `packages/db/src/repository/maintenance.unit.test.ts` |
| Una visita a medio confirmar cancela la retirada | `packages/db/src/repository/maintenance-race.integration.test.ts` (PostgreSQL 17) |
| Guardián de comunidades antes de la fila de la cuenta | `packages/db/src/repository/maintenance-race.integration.test.ts` (PostgreSQL 17) |
| Un acceso tardío no repuebla `last_login_at` de una baja | `packages/db/src/repository/maintenance-race.integration.test.ts` (PostgreSQL 17) |

Nota (2026-12-14): la prueba de «aviso único e idempotente» cubre la secuencia normal (una pasada, sin fallos). No cubre exactly-once: con SMTP, si se pierde la marca después de entregar, el aviso se reenvía (entrega al menos una vez; ver `design.md`).

## Segunda entrega: purga física, datos de cuenta, concurrencia y programador (2026-12-14)

| Caso | Prueba |
| --- | --- |
| Borrado completo del recurso y de sus versiones, ficheros, valoraciones, favoritos, etiquetas, colecciones y comunidades | `packages/db/src/repository/resource-purge.unit.test.ts` (PGlite) |
| Se conservan los recursos, colecciones, comunidades y etiquetas no relacionados; el contador de la etiqueta se recalcula | `resource-purge.unit.test.ts` |
| No se purga si se republicó, si no hay aviso o si no venció el plazo | `resource-purge.unit.test.ts` y `maintenance.unit.test.ts` |
| El diario de purga pendiente se completa y se puede reintentar tras un fallo | `resource-purge.unit.test.ts`, `apps/api/src/maintenance/service.unit.test.ts` |
| Un fallo de almacenamiento deja la purga pendiente y la pasada siguiente la reanuda | `apps/api/src/maintenance/service.unit.test.ts` |
| La simulación no purga ni deja diario | `apps/api/src/maintenance/service.unit.test.ts` |
| Una miniatura compartida no se borra hasta la última referencia | `apps/api/src/maintenance/storage.unit.test.ts` |
| No se borra una extracción aún referenciada por otro proyecto | `storage.unit.test.ts` |
| Un fallo parcial de ficheros se reintenta y es idempotente | `storage.unit.test.ts` |
| Se suprimen los datos personales de la cuenta y la propiedad pasa a la cuenta de sistema | `packages/db/src/repository/users.unit.test.ts` |
| La purga de datos personales espera 30 días y es idempotente | `users.unit.test.ts` |
| Una primera visita sin fila de contador cancela la retirada | `packages/db/src/repository/maintenance-race.integration.test.ts` (PostgreSQL 17) |
| Una pasada viva más de 6 h no se marca abandonada | `maintenance-race.integration.test.ts` (PostgreSQL 17) |
| Una pasada abandonada no sigue purgando ni dando de baja | `maintenance-race.integration.test.ts` (PostgreSQL 17) |
| La purga no borra un recurso republicado mientras espera el bloqueo | `maintenance-race.integration.test.ts` (PostgreSQL 17) |
| No se envía el aviso de retirada si se republicó antes del bloqueo | `maintenance-race.integration.test.ts` (PostgreSQL 17) |
| No se envía el aviso de baja si la cuenta vuelve a entrar antes del bloqueo | `maintenance-race.integration.test.ts` (PostgreSQL 17) |
| Programador: apagado por defecto, franja diaria, reintentos con límite, sin solaparse y con apagado seguro | `apps/api/src/maintenance/scheduler.unit.test.ts` |

Las pruebas de concurrencia necesitan `TEST_DATABASE_URL` (PostgreSQL 17); sin ella se saltan. Ninguna toca datos reales.

## Tercera revisión: marca exacta de cuenta anonimizada (2026-12-16)

La lápida de una cuenta purgada es exactamente `deleted-<id>@invalid.local`. El listado de candidatas y la revalidación bajo bloqueo usaban condiciones distintas (patrón `LIKE` frente a prefijo `deleted-`): una cuenta real con correo `deleted-ejemplo@example.org` entraba en la pasada, se le purgaban los borradores y después se la descartaba sin anonimizar. Ahora ambas usan la misma marca exacta: un correo real con ese prefijo se anonimiza y una cuenta ya anonimizada no se vuelve a procesar.

| Caso | Prueba |
| --- | --- |
| Un correo real que empieza por `deleted-` entra en la pasada y se anonimiza (correo, perfil y credenciales) | `packages/db/src/repository/users.unit.test.ts` |
| Una cuenta ya anonimizada no se lista ni se vuelve a purgar | `users.unit.test.ts` |
| Pasada completa: purga del borrador, anonimización y segunda pasada idempotente que no toca la cuenta ya anonimizada | `apps/api/src/maintenance/service.unit.test.ts` |

## Cuarta revisión: purga fallida de un recurso de una baja (2026-12-17)

Si la purga de un recurso no publicado de una cuenta dada de baja abortaba antes de confirmar (por ejemplo, porque otra versión referencia su proyecto elpx), la pasada seguía: anonimizaba la cuenta y pasaba todos sus recursos a la cuenta de sistema, también ese borrador. La cuenta ya anonimizada no vuelve a entrar y el borrador perdía el vínculo con ella, así que no se reintentaba nunca.

Ahora la anonimización solo pasa a la cuenta de sistema lo que se conserva (publicado o ya dado de baja). Lo no publicado sigue ligado a la lápida, sin datos personales, hasta que se purga. Cada pasada, antes de purgar cuentas nuevas, reintenta una vez los recursos no publicados de cuentas ya anonimizadas, cuenta el fallo en `errors` y lo registra en el log. Si uno se publicó entretanto, pasa a la cuenta de sistema. La anonimización de la cuenta no espera: los datos personales se suprimen a los 30 días aunque falle un recurso. Si la pasada pierde el bloqueo mientras purga los recursos de una cuenta, ya no la anonimiza. Sin migraciones nuevas.

| Caso | Prueba |
| --- | --- |
| Fallo de base en la primera pasada: la cuenta se anonimiza, el borrador sigue en la lápida y sin diario a medias; el fallo persistente se reintenta y se cuenta; al quitarlo se purga; la pasada siguiente no hace nada; lo ajeno y la miniatura compartida se conservan | `apps/api/src/maintenance/service.unit.test.ts` (PGlite, fallo inyectado con un trigger) |
| La anonimización deja lo no publicado en la lápida y pasa lo publicado a sistema; si se publica antes de purgarse, pasa a sistema | `packages/db/src/repository/users.unit.test.ts` |
| Lo mismo contra PostgreSQL real: la purga aborta, la cuenta se anonimiza, el borrador sigue listado y el reintento lo purga y deja diario | `packages/db/src/repository/maintenance-race.integration.test.ts` |
