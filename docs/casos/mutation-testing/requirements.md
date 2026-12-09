# Caso: pruebas de mutación (issue #674)

## Problema

La cobertura de líneas (umbral del 90 %) dice qué código se ejecuta durante los tests, no si los tests comprobarían un fallo en ese código. Un test sin aserciones o con aserciones débiles cubre igual que uno bueno. En autenticación, permisos, subida de archivos, sello de validación o procesamiento de `.elpx`, un hueco así deja pasar regresiones de seguridad o de integridad de datos.

## Usuario principal

El equipo que mantiene la plataforma: decide dónde reforzar los tests y detecta código que los tests no defienden.

## Requisitos

1. Medir la eficacia de los tests con pruebas de mutación sin cambiar de runtime ni de runner (Bun), sin bajar TypeScript 7 y sin tocar la arquitectura del monorepo.
2. Herramienta mantenida (no un motor propio). Si hay incompatibilidades, aislarlas fuera de los workspaces y de las imágenes Docker.
3. Un fallo de infraestructura (proceso caído, memoria, sin tests) no puede contar como mutante detectado.
4. Comandos por componente (`make test-mutation-api|db|frontend|cli|thumbnailer`) y uno general (`make test-mutation`).
5. Workflow propio en CI, manual y programado, que no bloquee PR ni la publicación de imágenes. Informes HTML/JSON como artefacto y resumen Markdown en la ejecución.
6. Métricas oficiales de Stryker (`mutation-testing-metrics`), por componente y por fichero.
7. Línea base real antes de cualquier umbral obligatorio. Los valores del issue (60 / 80 / 95 %) son referencias.
8. Reforzar tests donde los supervivientes muestren deficiencias reales, comprobando comportamiento observable.
9. Documentación de uso, ADR de la decisión y validación con resultados medidos.

## Fuera de alcance

* Umbral obligatorio de puntuación (se decide con la línea base y en otra iteración).
* Mutar e2e, el editor estático de eXeLearning, migraciones, esquemas declarativos y código generado.
* Ejecutar las pruebas de mutación en cada PR.

Diseño y decisión: [ADR-0053](../../negocio/decisiones/0053-pruebas-de-mutacion-strykerjs.md). Uso: [`docs/operaciones/mutation-testing.md`](../../operaciones/mutation-testing.md). Resultados: [`validation.md`](validation.md).
