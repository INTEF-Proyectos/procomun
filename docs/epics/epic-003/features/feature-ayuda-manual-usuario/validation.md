# Validation — Feature Ayuda y Manual de Usuario

## Fecha
2026-03-29

## Validaciones previstas
- `cd apps/frontend && bun test`
- `cd apps/frontend && bun run build`

## Criterios de aceptación
- El header público muestra un acceso visible a ayuda.
- El backoffice editorial muestra un acceso contextual a ayuda para roles `author+`.
- La ruta `/ayuda` existe y contiene secciones navegables en español.
- Los enlaces del footer apuntan a secciones reales de la página de ayuda.

## Resultado de validación — 2026-03-29
- `cd apps/frontend && bun test` ✅
- `cd apps/frontend && bun run build` ✅

## Observaciones
- La build estática genera correctamente la nueva ruta `/ayuda/index.html`.
- Se mantienen warnings previos de build relacionados con `@electric-sql/pglite` en navegador y un import no usado de `drizzle-orm`; no son introducidos por esta feature.

## Preguntas frecuentes administrables — 2026-12-22 (#807)

- Suite completa: 3467 pruebas unitarias y de integración y 442 de interfaz, sin fallos. Hay 69 omitidas en esta máquina. Lint, formato y tipos, correctos.
- e2e de la sección del panel en Chromium, Firefox, WebKit y Chrome móvil. Los de la página de Ayuda, además, en Safari móvil.
- PostgreSQL 17: una base con la migración 0050 recibe las tres preguntas al migrar. Tras borrar una y editar otra, volver a migrar no cambia nada; tampoco después de borrarlas todas ni en una base nueva.
- PGlite: igual al reiniciar la aplicación con una pregunta borrada y otra editada.
- axe (WCAG A y AA) sin incidencias en la lista, el formulario y el apartado de la Ayuda. A 390 px no hay desplazamiento horizontal.
