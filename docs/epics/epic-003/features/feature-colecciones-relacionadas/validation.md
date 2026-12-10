# Validation — Colecciones relacionadas

* Issue: #610
* Fecha: 2026-12-03

## Automatizada

1. `bun test apps/api/src/recommendations/collection-score.unit.test.ts`: orden por escalones, desempate por visitas, relleno, límites de seis y cuatro, sin repetir.
2. `bun test apps/api/src/recommendations/collection-service.unit.test.ts`: señales reales en PGlite, borradores y la actual fuera, usuario del importador, endpoint y 404.
3. `bun test apps/frontend/src/islands/collections/PublicCollectionsIsland.unit.test.tsx`: bloques en la ficha y sin bloque si no hay datos.
4. `bun test apps/frontend/src/lib/http-api-client-signup.unit.test.ts`: URL del cliente y respuesta vacía si falla.
5. `bun run check-types`.

## Manual (smoke)

1. Publicar tres colecciones: dos con la misma área de conocimiento y otra sin metadatos.
2. Abrir la primera: la segunda sale la primera en «También te puede interesar»; la tercera, como relleno.
3. Publicar otra del mismo usuario: aparece en la lista o en «Más del mismo autor».
4. Pasar una a borrador: deja de salir.
