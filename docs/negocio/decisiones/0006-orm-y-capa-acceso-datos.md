# ADR-0006 ORM y capa de acceso a datos

* Estado: Aceptado
* Fecha: 2026-03-25
* Agentes Implicados: [@.agents/skills/evaluacion-tecnologica/SKILL.md, @.agents/skills/backend-api-servicios/SKILL.md, @.agents/skills/direccion-de-plataforma/SKILL.md]

## Contexto y Problema

Tras decidir PostgreSQL como base de datos principal (ADR-0005), se necesita definir la capa de acceso a datos. Con la adopción de PGlite (ADR-0010), todos los entornos usan PostgreSQL (real o WASM), por lo que solo se necesita soporte para un dialecto SQL.

Se evalúan dos alternativas:

1. **Usar un ORM/query builder** que gestione esquema, migraciones y consultas tipadas.
2. **No usar ORM** y trabajar directamente con los drivers nativos de Bun (`bun:sql` para PostgreSQL).

La opción "sin ORM" implicaría construir un sistema de migraciones propio y renunciar a tipado automático de consultas, lo que contradice el principio de "antes de desarrollo propio, evaluar si existe solución de mercado adecuada" (AGENTS.md, regla 8). Se descarta como opción principal y se evalúan los ORM/query builders disponibles.

Restricciones:

- Stack fijo: TypeScript strict + Bun.
- Soporte PostgreSQL en todos los entornos (producción vía PostgreSQL real, dev/preview vía PGlite).
- Migraciones versionadas y auditables (ADR-0005, nota de implementación 3).
- Simplicidad y menor fricción posible con el runtime Bun.

## Opciones Consideradas

* Drizzle ORM
* Prisma
* Kysely
* TypeORM

## Análisis comparativo

| Criterio | Drizzle | Prisma | Kysely | TypeORM |
|---|---|---|---|---|
| Compatibilidad nativa Bun | Excelente: drivers oficiales `drizzle-orm/bun-sql` y `drizzle-orm/bun-sqlite` | Parcial: funciona en Bun pero SQLite requiere workaround con `@prisma/adapter-libsql` (Bun no soporta `better-sqlite3`) | Buena: instalable con Bun, dialectos para PostgreSQL y SQLite | Sin integración específica con Bun |
| Soporte dual PostgreSQL + SQLite | Nativo en ambos con drivers dedicados para Bun | Soporta ambos motores, pero SQLite en Bun requiere adapter adicional | Soporta ambos mediante dialectos | Soporta ambos, pero sin optimización para Bun |
| Migraciones | `drizzle-kit generate` + `drizzle-kit migrate`, SQL plano versionado | Sistema propio (`prisma migrate`), genera SQL | Requiere librería externa o sistema propio | Sistema de migraciones integrado |
| Tipado TypeScript | SQL-like type-safe desde el esquema, inferencia directa | Cliente generado con tipado fuerte desde schema Prisma | Query builder con tipado fuerte | Decoradores, tipado menos estricto |
| Peso y dependencias | Ligero (~7.4kb min+gzip), zero dependencies | Pesado: incluye engine binario (Rust), cliente generado, CLI | Ligero, pocas dependencias | Pesado, muchas dependencias |
| Enfoque | Cercano a SQL, control explícito | Abstracción alta, DX guiada (modelo → cliente → studio) | Query builder puro, máximo control SQL | ORM clásico con patrón Active Record/Data Mapper |
| Madurez | Buena y creciente, comunidad activa, documentación de alta calidad | Muy alta, amplia adopción enterprise | Buena, nicho más reducido | Alta pero percibida como legacy en stack moderno |
| Lock-in | Bajo: esquemas son TypeScript estándar, SQL portable | Medio: schema propio (`.prisma`), engine binario, CLI específico | Bajo: query builder sobre SQL estándar | Medio: decoradores y patrones específicos |

### Síntesis por opción

#### Drizzle ORM

**Pros**
- Integración nativa con Bun para ambos motores de base de datos sin workarounds.
- Esquema definido en TypeScript puro, sin lenguaje propietario.
- Migraciones generan SQL plano, auditable y versionable.
- Ligero y sin dependencias binarias.
- API SQL-like que mantiene control explícito sobre las consultas.

**Contras**
- Menos "magia" y herramientas visuales que Prisma (no tiene equivalente a Prisma Studio).
- Ecosistema de integraciones enterprise menor que Prisma.
- Requiere más conocimiento de SQL que Prisma para consultas complejas.

#### Prisma

**Pros**
- DX muy pulida: schema declarativo, cliente generado, Studio visual.
- Amplia adopción y documentación abundante.
- Sistema de migraciones maduro.

**Contras**
- SQLite en Bun no funciona con el driver nativo; requiere `@prisma/adapter-libsql` como workaround.
- CLI en Bun requiere `bunx --bun` para evitar caer a Node (encaje no limpio).
- Engine binario Rust añade peso y complejidad al despliegue.
- Schema en lenguaje propio (`.prisma`), mayor lock-in.

#### Kysely

**Pros**
- Query builder tipado excelente, máximo control sobre SQL.
- Ligero y con pocas dependencias.

**Contras**
- No es un ORM completo: no incluye migraciones integradas ni generación de esquema.
- Sin historia de integración nativa con drivers Bun comparable a Drizzle.
- Requiere más código manual para funcionalidad equivalente.

#### TypeORM

**Pros**
- ORM clásico conocido, soporta muchas bases de datos.

**Contras**
- Sin encaje específico con Bun.
- Percibido como legacy frente a alternativas modernas.
- Uso de decoradores experimentales, menor alineación con TypeScript strict moderno.
- No competitivo para un proyecto greenfield en Bun.

## Decisión

Se adopta **Drizzle ORM** como capa de acceso a datos y migraciones.

Justificación principal:

1. **Mejor encaje nativo con Bun**: drivers oficiales para `bun:sql` (PostgreSQL) y `drizzle-orm/pglite` (PGlite) sin workarounds.
2. **Esquema unificado**: un solo esquema `pgTable` funciona en PostgreSQL real y PGlite (dev/preview) sin duplicación.
3. **Migraciones SQL plano**: `drizzle-kit` genera migraciones versionadas en SQL puro, cumpliendo el requisito de auditabilidad.
4. **Mínimo lock-in**: esquemas en TypeScript estándar, sin lenguaje propietario ni binarios adicionales.
5. **Simplicidad**: ligero, sin dependencias, cercano a SQL — alineado con el principio de mínima complejidad necesaria.

## Consecuencias

### Positivas
* Se habilita la estrategia PostgreSQL/PGlite con un único ORM, esquema unificado y drivers nativos de Bun.
* Las migraciones son SQL plano versionado, auditables y portables.
* El equipo mantiene control explícito sobre las consultas generadas.
* Menor superficie de dependencias y menor complejidad de despliegue (sin binarios externos).
* Esquema TypeScript reutilizable para validación, tipos de API y contratos.

### Negativas / Riesgos
* Menor nivel de abstracción que Prisma: requiere más conocimiento de SQL para consultas complejas.
* No incluye herramientas visuales tipo Prisma Studio para exploración de datos.
* Ecosistema más joven que Prisma, aunque en crecimiento rápido.
* ~~Riesgo de divergencia SQL entre PostgreSQL y SQLite~~ — eliminado con la adopción de PGlite (ADR-0010): todos los entornos usan PostgreSQL.

## Notas de Implementación

1. **Estructura de esquema**
   - Definir esquemas Drizzle en `packages/db/schema/` con TypeScript strict.
   - Separar definiciones de tabla por dominio (resources, users, collections, etc.).

2. **Configuración unificada**
   - `drizzle.config.ts` con dialect `postgresql` para todos los entornos.
   - PGlite para desarrollo local y preview; PostgreSQL real para producción.

3. **Migraciones**
   - Generar con `bunx drizzle-kit generate`.
   - Aplicar con `bunx drizzle-kit migrate`.
   - Mantener migraciones en control de versiones bajo `packages/db/migrations/`.
   - Validar compatibilidad dual en CI (ejecutar migraciones contra ambos motores).

4. **SQL PostgreSQL unificado**
   - Con PGlite en todos los entornos no-producción, ya no hay restricción de "perfil SQL portable".
   - Se pueden usar features de PostgreSQL (JSONB, arrays, FTS) sabiendo que PGlite las soporta.

5. **Criterios de revisión**
   - Reabrir esta decisión si:
     (a) Drizzle pierde soporte activo para drivers nativos de Bun.
     (b) PGlite deja de ser viable para desarrollo o preview.
     (c) Requisitos de negocio exigen capacidades de ORM no cubiertas por Drizzle.
     (d) Prisma u otra alternativa resuelve sus limitaciones con Bun de forma nativa.

## Actualización 2026-12-14 — línea base para instalaciones nuevas (issue #751)

### Contexto
La cadena histórica de migraciones no se puede reproducir desde cero. La `0000` crea `email_verified` como `integer` y la `0001` lo convierte a `boolean` sin `USING`, así que PostgreSQL aborta en una base vacía. Además el journal tiene la `0002_text_to_jsonb_metadata` con un `when` menor que la `0001` (el migrador la salta en silencio), esa migración altera `elpx_projects` antes de que exista y faltan entradas que sí tienen SQL. El arranque por Docker no lo detectaba porque `seed` crea el esquema desde TypeScript (`SCHEMA_STATEMENTS`), sin journal.

### Decisión
* `packages/db/src/migrate.ts` prepara la base antes de `migrate()`:
  - journal con filas → migración normal (actualización);
  - journal vacío y base vacía → crea el esquema actual desde TypeScript y escribe una línea base;
  - journal vacío con esquema ya creado por `seed` → solo escribe la línea base, tras comprobar que existe `"user"` (si no, falla en vez de adivinar).
* La línea base es una fila en `drizzle.__drizzle_migrations` con `created_at` = `when` máximo del journal de la carpeta, la versión de esquema que corresponde al código actual. Las migraciones posteriores se aplican normalmente.
* `bun run db:migrate` (packages/db) usa este camino; el resto de scripts de drizzle-kit (`generate`, `studio`) no cambian.

### Consecuencias
* Una instalación nueva funciona con el migrador y con el procedimiento Docker documentado.
* Las bases existentes conservan su journal y solo reciben las pendientes: no se reescribe ni se reaplica ninguna migración.
* No se marca ninguna migración a mano fuera de este mecanismo documentado; no se usa un esquema reseteado ni se borra ninguna base.
* Regresiones: `packages/db/src/migrate.unit.test.ts` (PGlite, en CI) y `migrate.integration.test.ts` (PostgreSQL 17 real, con `TEST_DATABASE_URL`).

## Actualización 2026-12-14 (2) — endurecimiento de la línea base (#751)

### Contexto
La primera versión de la línea base aceptaba un esquema existente solo porque existiera `"user"`, no era atómica, no impedía dos inicializaciones simultáneas y no detectaba la deriva entre las migraciones y el arranque.

### Decisión
* **Validación real del esquema.** Antes de registrar la línea base se materializa el esquema esperado en un esquema temporal con las mismas `SCHEMA_STATEMENTS` y se compara con el catálogo de `public`: tablas, columnas (tipo y nulabilidad), índices y claves primarias, únicas y foráneas. Si falta algo, se aborta con un diagnóstico accionable y sin registrar nada. No se comparan expresiones de índices ni textos de `CHECK` (limitación conocida).
* **Atomicidad.** La comprobación, la creación del esquema y la escritura de la línea base ocurren en una única transacción (PostgreSQL y PGlite admiten DDL transaccional). Un fallo no deja esquema parcial ni línea base, y la siguiente ejecución se recupera.
* **Concurrencia.** `bun run db:migrate` toma un bloqueo asesor de sesión (`hashtext('procomun:drizzle-migrations')`) que cubre la detección, la línea base y la migración; dos procesos concurrentes inicializan una sola vez.
* **Consistencia con el arranque.** Una regresión recorre el journal y comprueba que cada tabla y columna que dejan las migraciones existe en `SCHEMA_STATEMENTS`. Encontró que `api_access_logs` faltaba en el arranque y se ha añadido.

### Consecuencias
* Un esquema antiguo o incompleto nunca recibe una línea base actual: se rechaza con los objetos que faltan.
* Regresiones: `migrate.unit.test.ts` (PGlite, CI) y `migrate-cli.integration.test.ts` (PostgreSQL 17 real, dos conexiones, CLI concurrente).

## Actualización 2026-12-16 (3) — línea base no destructiva y comparación de índices (#752)

### Contexto
La revisión de la PR #752 encontró dos defectos en la validación del esquema existente. El esquema temporal de comparación se llamaba siempre `__baseline_expected` y se borraba con `DROP SCHEMA IF EXISTS ... CASCADE` antes de crearlo: un esquema preexistente con ese nombre, y sus datos, desaparecía al ejecutar `bun run db:migrate`, que terminaba con código 0. Además la comparación de índices solo miraba columnas y unicidad: un índice único sobre `lower(name)` pasaba por el de `lower(email)` y un índice parcial con otro `WHERE` también se daba por válido, así que se escribía la línea base sobre un esquema incompatible.

### Decisión
* El esquema temporal lleva un nombre único por ejecución (`__baseline_expected_<uuid>`) y solo se elimina ese, creado por la misma ejecución con `CREATE SCHEMA` a secas (sin `IF NOT EXISTS`: una colisión falla en vez de borrar). Si algo falla antes, la transacción completa se deshace, incluido el esquema temporal.
* La comparación de índices incluye ahora la expresión (`pg_get_expr(indexprs, indrelid)`) y el predicado parcial (`pg_get_expr(indpred, indrelid)`), además de columnas y unicidad.

### Consecuencias
* Ninguna ejecución del migrador puede borrar un esquema o unos datos que no haya creado ella.
* Un esquema con índices de expresión o parciales distintos se rechaza con diagnóstico y sin registrar la línea base.
* Regresiones: tres unitarias nuevas en `migrate.unit.test.ts` (PGlite) y tres de integración en `migrate-cli.integration.test.ts` (PostgreSQL 17 real, las tres a través del CLI), todas fallan sin el arreglo. Sigue sin compararse el texto de los `CHECK` ni las clases de operador o colaciones de los índices.

## Actualización 2026-12-16 (4) — comparación de restricciones CHECK en la línea base (#752)

### Contexto
La revisión de la PR #752 sobre `a79ed1dd` señaló que la validación del esquema existente solo comparaba restricciones de tipo `p`, `u` y `f`. Una base sin journal a la que le faltara, por ejemplo, `community_invitations_closed_without_email` conservaba las mismas tablas, columnas e índices, así que recibía la línea base aunque hubiera perdido la garantía que impide guardar el correo y el hash de una invitación cerrada. La limitación estaba documentada, pero cambia lo que la base garantiza.

### Decisión
* La consulta a `pg_constraint` incluye las restricciones `CHECK` (`contype = 'c'`) y compara su definición deparseada con `pg_get_expr(conbin, conrelid)` (sin el nombre, que puede variar entre el esquema real y el esperado) y su estado de validación (`convalidated`).
* El estado de validación se compara también en el resto de restricciones comparadas: una clave foránea `NOT VALID` no garantiza nada sobre las filas existentes y se trata como incompatible.
* Si falta un `CHECK`, su definición no coincide o no está validado, el migrador aborta con el diagnóstico y sin registrar la línea base ni modificar datos existentes. La comparación se hace en la misma transacción que ya contenía el resto de la validación.

### Consecuencias
* Una base que perdió o alteró una restricción `CHECK` ya no recibe una línea base; se rechaza con la tabla y la definición esperada en el mensaje.
* Regresiones: cuatro unitarias nuevas en `migrate.unit.test.ts` (PGlite: `CHECK` ausente, alterado, equivalente válido y `NOT VALID`) y tres de integración en `migrate-cli.integration.test.ts` (PostgreSQL 17 real a través del CLI: ausente, alterado y equivalente válido); las de rechazo fallan sin el arreglo.
* Limitaciones que siguen abiertas y no se han ampliado aquí para no meter cambios ajenos a la revisión: no se comparan las restricciones de exclusión (`x`) ni los disparadores de restricción (`t`) (el esquema actual no usa ninguno), las restricciones `NOT NULL` de PostgreSQL 17 (`n`) ya quedan cubiertas por la nulabilidad de las columnas, y siguen sin compararse los modificadores de tipo de columna (longitud de `varchar`, precisión numérica), los valores por defecto, ni las clases de operador o colaciones de los índices.

## Actualización 2026-12-17 — valores por defecto, identidad y modificadores de tipo en la línea base (#752)

### Contexto
La revisión de la PR #752 sobre `a452f889` reprodujo en PGlite que una base sin journal a la que se le quitaba el valor por defecto de `"user".email_verified` recibía la línea base (`baselined-existing`). La columna sigue siendo `NOT NULL`, así que toda inserción que confíe en ese valor por defecto falla. La comparación de columnas solo leía `udt_name` y la nulabilidad.

### Decisión
* `readSchema` lee de `pg_attribute`/`pg_attrdef` el valor por defecto deparseado (`pg_get_expr(adbin, adrelid)`), la identidad (`attidentity`), las columnas generadas (`attgenerated`) y el tipo con modificadores (`format_type(atttypid, atttypmod)`, para que `varchar(20)` no pase por `varchar(50)`). Las claves foráneas comparan además su acción `ON DELETE`/`ON UPDATE` (`confdeltype`, `confupdtype`): una `CASCADE` perdida deja filas huérfanas o bloquea borrados.
* La única normalización es la de la secuencia que pertenece a la propia columna (dependencia `a` de `SERIAL` o `i` de identidad en `pg_depend`): su referencia `'<esquema>.<secuencia>'::regclass` se sustituye por un marcador, porque el esquema cambia entre el temporal y `public`. Una secuencia ajena se compara literalmente y no coincide.
* El diagnóstico distingue valor por defecto ausente, incompatible (incluido uno inesperado donde no se esperaba ninguno) y diferencia de identidad o generación. Todo ocurre en la misma transacción de validación; si algo no coincide no se escribe la línea base ni se tocan datos.

### Consecuencias
* Regresiones en `migrate.unit.test.ts` (PGlite: valor por defecto ausente, incompatible, equivalente escrito de otra forma, secuencias propias frente a ajena e identidad perdida, longitud de `varchar`, clave foránea sin `ON DELETE CASCADE`) y en `migrate-cli.integration.test.ts` (PostgreSQL 17 real: ausente, incompatible y equivalente a través del CLI, con datos conservados; secuencias con `readSchema`). Las de rechazo fallan sin el arreglo.
* Siguen sin compararse: las restricciones de exclusión y los disparadores de restricción, las clases de operador, colaciones y métodos de acceso de los índices, la colación de las columnas, el diferimiento (`DEFERRABLE`) y el tipo de coincidencia de las claves foráneas, los disparadores, las vistas, las funciones y las extensiones. Las secuencias en sí (incremento, valor actual) tampoco se comparan; solo que el valor por defecto apunte a la secuencia de la propia columna.
