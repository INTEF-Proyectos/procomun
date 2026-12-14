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
