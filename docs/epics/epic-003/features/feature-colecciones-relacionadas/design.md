# Design — Colecciones relacionadas

* Issue: #610
* Fecha: 2026-12-03
* ADR: ADR-0052

## API

`GET /api/v1/collections/:slug/related` (pública).

```json
{
  "data": [{ "id": "…", "slug": "…", "title": "…", "description": "…",
             "coverImageUrl": null, "curatorId": "…", "curatorName": "…",
             "resourceCount": 3, "viewCount": 10, "updatedAt": "…",
             "reason": "similar", "signals": { "sharedKnowledgeAreas": 1,
             "sharedStages": 0, "sharedKeywords": 2, "sameAuthor": false } }],
  "sameAuthor": [],
  "limit": 6
}
```

404 si la colección no existe o no está publicada. `reason` es `similar` o `popular` (relleno).

## Señales (SQL)

Por cada colección publicada distinta de la actual:

* `sharedKnowledgeAreas`: filas comunes en `collection_knowledge_areas`.
* `sharedStages`: `categoryId` comunes en `collections.educational_areas`.
* `sharedKeywords`: palabras clave comunes en `collection_keywords`, con las equivalencias de `canonical_tag_id`.
* `sameAuthor`: mismo `curator_id`, salvo el usuario del importador.

Solo vuelven las que tienen alguna señal y las diez más visitadas (para el relleno).

## Orden (TypeScript puro)

`collection-score.ts`: escalón (1 áreas o etapa, 2 palabras clave, 3 autor), coincidencias, visitas, fecha y slug. Relleno por visitas hasta seis. «Más del mismo autor»: hasta cuatro con `sameAuthor` fuera de la lista.

## Frontend

`CollectionDetailContent` recibe `related` y pinta dos secciones con la misma tarjeta del listado (`CollectionCard`, extraída del listado). La isla pide las relacionadas cuando cambia el slug, sin bloquear la ficha; si falla, no se muestra nada. Títulos reutilizados de la ficha de recurso y una descripción nueva (`collection_related_desc`) en los cinco idiomas.

## Accesibilidad

Cada bloque es una `section` con `aria-labelledby` a su `h2`. Las tarjetas son enlaces reales (se pueden abrir en otra pestaña); el clic normal navega dentro de la isla y sube al principio.
