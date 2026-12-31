# ADR-0058 PostgreSQL 18 en PRE, PRO y el resto de entornos

* Estado: Aceptado
* Fecha: 2026-12-31
* Agentes Implicados: [@.agents/skills/devops-sre], [@.agents/skills/evaluacion-tecnologica]

## Contexto y Problema

Sistemas va a instalar la base de datos de PRE y PRO y necesita saber con antelación qué versión (#837). Todavía no hay datos en ninguno de los dos entornos: elegir ahora no cuesta nada y cambiar después exige una parada y una migración.

El repositorio usaba tres versiones distintas: la 17 en los dos Docker Compose, la 15 en el de E2E y la 19 en PGlite 0.6.4, el motor de desarrollo y de casi todas las pruebas. La CI no probaba con ningún PostgreSQL real: las pruebas que lo necesitan se saltaban.

## Opciones Consideradas

| | Última versión (2026-12-31) | Publicada | Fin de soporte |
|---|---|---|---|
| PostgreSQL 17 | 17.12 | 2024-09-26 | 2029-11-08 |
| PostgreSQL 18 | 18.7 | 2025-09-25 | 2030-11-14 |
| PostgreSQL 19 | 19.0 | 2026-11-19 | 2031-11-19 |

Fuente: [política de versiones de PostgreSQL](https://www.postgresql.org/support/versioning/).

Las 69 pruebas con PostgreSQL real (instalación desde cero, migraciones y concurrencia) pasan en las tres. Ninguna funcionalidad del proyecto necesita una en concreto.

## Decisión

**PostgreSQL 18** en PRE, PRO, los Docker Compose, las E2E y la CI.

* Frente a la 17, da un año más de soporte sin coste, porque no hay nada que migrar.
* Frente a la 19, cede un año a cambio de más de un año de uso y siete versiones correctivas. La 19 lleva seis semanas publicada y sigue en la 19.0.

### Qué hay que pedir a Sistemas

* PostgreSQL 18, con la última versión correctiva disponible, y aplicar las siguientes.
* Una base de datos en UTF-8 cuyo propietario sea el usuario de la aplicación. No hace falta que sea superusuario: comprobado en la 18.
* Los módulos adicionales (`contrib`), por la extensión `unaccent`. La crea la aplicación. Si falta, la búsqueda sigue funcionando, pero distingue las tildes.
* `pg_dump` y `pg_restore` de la 18 para las copias. Un `pg_dump` anterior no puede leer un servidor más nuevo.

## Consecuencias

### Positivas
* Se prueba con la misma versión que se despliega. Un test comprueba que los Docker Compose y la CI no se separan.
* Las pruebas de concurrencia e instalación desde cero pasan a ejecutarse en cada PR.

### Negativas / Riesgos
* Un servidor que ya funcione con la 17 en Docker no arranca con el Compose nuevo hasta migrar los datos. La imagen se detiene con un error y no los modifica. Pasos en [versiones y actualización](../../operaciones/versiones-y-actualizacion.md#pasar-de-postgresql-17-a-18).
* PGlite va por delante (19). Una consulta con sintaxis exclusiva de la 19 pasaría las pruebas con PGlite y fallaría al desplegar. Lo cubre en parte la CI con la 18.
* La guía de copias usa el contenedor `db`. En PRE y PRO la base estará fuera de Docker, y falta acordar con Sistemas quién hace las copias y cómo se restauran.

## Notas de Implementación

* Desde la 18, la imagen oficial guarda los datos en `/var/lib/postgresql/<versión>/docker`: el volumen se monta en `/var/lib/postgresql`, no en `/var/lib/postgresql/data`.
* De los [cambios incompatibles de la 18](https://www.postgresql.org/docs/18/release-18.html), el único que toca al código es que las claves `ON DELETE RESTRICT` dan el error `23001` en lugar de `23503`. La aplicación trata igual todos los `23xxx`.
* Antes de abrir PRO, validar en PRE la instalación, las migraciones y una restauración completa.
* Actualiza la versión indicada en la ADR-0015.

## Actualización (2026-12-31, #847)

Las E2E de la CI pasan de PGlite a PostgreSQL 18, para probar el mismo motor y el mismo cliente que se despliegan. PGlite sigue en el desarrollo local y en las pruebas unitarias.
