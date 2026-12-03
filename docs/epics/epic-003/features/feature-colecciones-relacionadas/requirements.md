# Requirements — Colecciones relacionadas

* Issue: #610
* Fecha: 2026-12-03
* ADR: ADR-0052

## Problema

La ficha de un recurso recomienda otros recursos («También te puede interesar»), pero la de una colección no recomienda otras colecciones. Quien llega a una colección no tiene un camino para seguir descubriendo.

## Usuario principal

Docentes que exploran colecciones públicas.

## Criterios de aceptación (aprobados en #610)

1. La ficha de colección muestra «También te puede interesar» con hasta seis colecciones.
2. Orden: primero las que comparten áreas de conocimiento o etapa educativa, después las que comparten palabras clave y después las del mismo autor.
3. Si no hay bastantes parecidas, se rellena con las más visitadas.
4. Bloque «Más del mismo autor» con hasta cuatro colecciones que no estén ya en la lista anterior.
5. Solo colecciones publicadas y nunca la que se está viendo.
6. Las colecciones importadas se tratan igual que el resto.
