# Validación — Filtros y ficha de detalle de usuarios (#719)

## Pruebas automatizadas

| Requisito | Caso | Fichero |
|---|---|---|
| RF-1 | El listado filtra por cuenta bloqueada y por activa | `apps/api/src/routes/admin.unit.test.ts` |
| RF-3 | La ficha incluye el último acceso autenticado | `apps/api/src/routes/admin.unit.test.ts` |
| RF-4 | Los recursos de la cuenta salen paginados y sin los de otras cuentas | `apps/api/src/routes/admin.unit.test.ts` |
| RF-5 | La actividad se pagina de la más reciente a la más antigua | `packages/db/src/repository/analytics.unit.test.ts` |
| RF-2 | Un curator no accede a la actividad ni a los recursos de otra cuenta | `apps/api/src/routes/admin.unit.test.ts` |
| RF-1 | El cliente envía `status` en el listado | `apps/frontend/src/lib/http-api-client-users.unit.test.ts` |
| RF-4, RF-5 | El cliente pide actividad y recursos de la cuenta | `apps/frontend/src/lib/http-api-client-users.unit.test.ts` |
| RF-3 | La ficha muestra el último acceso o dice que no hay | `apps/frontend/src/islands/admin/AdminUsersSection.unit.test.tsx` |
| RF-4 | La ficha lista recursos con enlace a edición | `apps/frontend/src/islands/admin/AdminUsersSection.unit.test.tsx` |
| RF-5 | La ficha lista la actividad disponible | `apps/frontend/src/islands/admin/AdminUsersSection.unit.test.tsx` |

## Resultado

* Rojo comprobado antes de implementar: exportaciones inexistentes
  (`listUserActivity`, `UserDetailContent`) y rutas 404.
* Verde: 163 pruebas entre los cuatro ficheros afectados, 0 fallos.
* `bun run check-types`: sin errores.
* `bun run lint`: sin errores (solo avisos previos).
* `bun run check-test-files`: todos los ficheros tienen su pareja de test.
