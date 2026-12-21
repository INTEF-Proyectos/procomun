# Validación — Informes en el panel de administración (#717)

## Pruebas automatizadas

| Área | Fichero | Qué comprueba |
|---|---|---|
| CSV | `apps/api/src/http/csv.unit.test.ts` | Fórmulas (`= + - @`, tab, CR, LF), números negativos, comillas, comas, saltos y CRLF |
| Fechas | `apps/api/src/http/date-range.unit.test.ts` | Día completo en UTC, instantes, rango invertido y fecha inválida |
| Repositorio | `packages/db/src/repository/analytics.unit.test.ts` | Filtros combinados, paginación, visitas diarias, altas, último acceso, más activos, bajas y retención |
| Migración | `packages/db/src/migrations.unit.test.ts` | 0043 en el journal, paridad con `setup.ts`, doble aplicación y CHECK de origen |
| Visitas | `apps/api/src/social/resource-views-service.unit.test.ts` | `last_viewed_at`, agregación diaria e histórico intacto |
| Último acceso | `apps/api/src/auth/access-tracking.integration.test.ts` | El inicio de sesión escribe `last_login_at` |
| API | `apps/api/src/routes/admin/analytics.unit.test.ts` | 403 para curator/author, filtros, 400, CSV, exportación de más de una página, informe inexistente y bajas sin PII |
| Isla | `apps/frontend/src/islands/admin/AdminAnalyticsSection.unit.test.tsx` | Sección distinta de Denuncias, filtros, exportación y formatos |
| Navegación | `.../AdminSidebar.unit.test.tsx`, `.../admin-sections.unit.test.ts` | «Informes» visible y accesible solo para admin |
| Cliente | `apps/frontend/src/lib/http-api-client-analytics.unit.test.ts` | Parámetros de consulta, rutas de usuarios y nombre del CSV |

## Comprobaciones de entrega

* `bun run check-types`
* `bun run lint`
* `bun run check-test-files`
* Pruebas dirigidas con `bun test` (rojo → verde documentado en el PR).

## E2E

No se ejecutan e2e: la isla cambia en el backoffice y haría falta levantar API y
frontend con datos; la validación cubre la isla con render estático, el cliente
HTTP con fetch simulado y la API con PGlite.

## 2026-12-19: recuentos de recursos por etiqueta, colección y tipo (#774)

| Ámbito | Test | Qué comprueba |
|---|---|---|
| Repositorio | `packages/db/src/repository/resource-count-reports.unit.test.ts` | Todos los estados, sinónimos y enlaces repetidos sin duplicar, borrados fuera, filas a cero, límites inclusivos del rango, orden por total, publicados y nombre, paginación, tipos fuera del catálogo y «sin tipo», sumas por estado iguales al total y total global |
| API | `apps/api/src/routes/admin/analytics-resource-counts.unit.test.ts` | 401 sin sesión, 403 para author, curator y editor, 200 para admin, 400 con rango inválido, CSV con las mismas filas que la consulta, fórmulas neutralizadas y fila total del CSV por tipo |
| Isla y cliente | `apps/frontend/src/islands/admin/AdminResourceCountReport.unit.test.tsx` | Pestaña «Recuentos», orden de columnas (total, publicados, resto), formato de cifras, fila «Todos los tipos», «Sin tipo», rutas de consulta y exportación con rango y orden |

## 2026-12-19: informe de comunidades (#773)

| Ámbito | Test | Qué comprueba |
|---|---|---|
| Repositorio | `packages/db/src/repository/community-report.unit.test.ts` | Solo publicados y no borrados, límites inclusivos, borradores y publicadas con cero, pendientes y rechazadas fuera, sin duplicados entre comunidades, paginación |
| API | `apps/api/src/routes/admin/analytics-communities.unit.test.ts` | 401 sin sesión, 403 para author, curator y editor, filas del periodo, 400 con rango inválido, CSV con las mismas filas que la consulta y fórmulas neutralizadas |
| Isla y cliente | `apps/frontend/src/islands/admin/AdminCommunityReport.unit.test.tsx` | Pestaña «Comunidades», etiquetas de modalidad y estado, ceros, rutas de consulta y exportación |
