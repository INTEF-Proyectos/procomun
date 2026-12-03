# ADR-0052 Colecciones relacionadas en la ficha de colección

* Estado: Aceptado
* Fecha: 2026-12-03
* Agentes Implicados: [@.agents/skills/busqueda-y-descubrimiento], [@.agents/skills/backend-api-servicios], [@.agents/skills/frontend-ux-accesibilidad], [@.agents/skills/qa-validacion]
* Issue: #610

## Contexto y Problema

La ficha de recurso recomienda otros recursos (ADR-0036), pero la ficha de colección no recomendaba nada. Con #611 las colecciones tienen áreas de conocimiento, palabras clave, etapa educativa e idioma, así que ya hay con qué compararlas.

Negocio (Jacobo, en #610) aprobó el criterio:

1. Colecciones que comparten **áreas de conocimiento o etapa educativa**.
2. Colecciones que comparten **palabras clave**.
3. Otras colecciones del **mismo autor**.

Hasta seis relacionadas y hasta cuatro más del mismo autor, como en los recursos. Si no hay parecidas, se rellena con las más visitadas. Solo publicadas y nunca la actual. Las importadas de itinerarios se tratan igual que el resto.

## Opciones Consideradas

* **A. Reutilizar la puntuación ponderada de ADR-0036.** Mezcla señales con pesos: una colección con muchas palabras clave en común podría adelantar a otra que comparte área, lo que contradice el orden aprobado.
* **B. Orden por escalones en PostgreSQL + TypeScript (elegida).** La consulta calcula las señales de cada candidata y una función pura ordena por escalón (áreas o etapa → palabras clave → autor) y, dentro de cada escalón, por número de coincidencias y visitas.
* **C. Motor externo o embeddings.** Descartado por las mismas razones que en ADR-0036.

## Decisión

Opción B. Se reutiliza el módulo `apps/api/src/recommendations` (límites de ADR-0036 y patrón señales SQL + orden puro), con un orden por escalones propio de las colecciones:

* Escalón 1: comparte al menos un área de conocimiento o una etapa educativa (la categoría de la categorización educativa).
* Escalón 2: comparte al menos una palabra clave del catálogo, con las mismas equivalencias (`canonical_tag_id`) que el filtro del listado.
* Escalón 3: mismo `curator_id`.
* Desempate: áreas + etapas en común, palabras clave en común, mismo autor, visitas, fecha de actualización y slug.
* Relleno: si no llegan a seis, las más visitadas que no estén ya en la lista (`reason: "popular"`).
* «Más del mismo autor»: hasta cuatro del mismo `curator_id` que no estén en la lista general.

El usuario de sistema del importador (`LEGACY_IMPORT_SYSTEM_USER_ID`) no cuenta como autor: dos itinerarios sin propietario no son «del mismo autor».

Endpoint público: `GET /api/v1/collections/:slug/related` → `{ data, sameAuthor, limit }`. 404 si la colección no existe o no está publicada.

## Consecuencias

### Positivas
* El orden es el que pidió negocio y se puede explicar.
* Sin infraestructura nueva ni migración.
* El bloque nunca sale vacío si hay otras colecciones publicadas.

### Negativas / Riesgos
* La consulta calcula señales para todas las colecciones publicadas; con miles de itinerarios importados puede hacer falta un índice o caché.
* El idioma no entra en el criterio (no se pidió).
* El relleno por visitas favorece a las ya populares.

## Notas de Implementación

* `apps/api/src/recommendations/collection-score.ts`: orden puro y relleno.
* `apps/api/src/recommendations/collection-service.ts`: señales en SQL.
* `apps/frontend/src/islands/collections/PublicCollectionsIsland.tsx`: bloques «También te puede interesar» y «Más del mismo autor» bajo la valoración.
