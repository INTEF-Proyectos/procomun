# ADR-0054 Instantánea del esquema de PGlite en los tests

* Estado: Aceptado
* Fecha: 2026-12-09
* Agentes Implicados: [@.agents/skills/qa-validacion, @.agents/skills/devops-sre]

## Contexto y Problema

`apps/api/src/test-setup.ts` arranca un PGlite en memoria en cada proceso de `bun test`. Ese arranque ejecuta `initdb` y todo `createTables` (35 tablas y las semillas) y cuesta de 1,3 a 7 s según la carga de la máquina. Un `bun test` vacío tarda 0,03 s.

`make test` ejecuta cada suite en un solo proceso y lo paga una vez. Las pruebas de mutación (ADR-0053) lo pagan en cada mutante:

* `@hughescr/stryker-bun-runner` lanza un `bun test` por mutante.
* Fallow lanza uno por fichero de test y mutante.

En `import-legacy-procomun.ts` (881 ejecuciones) se iban unos 6,8 s de CPU por mutante, la mayor parte en ese arranque (#694).

## Opciones Consideradas

Tiempo de arranque de la base de datos de un proceso (2026-12-09, Apple Silicon, carga de 25 a 34):

| Opción | Arranque | Coste |
|---|---|---|
| PGlite en memoria desde cero (lo que había) | 1,3–7 s | ninguno |
| **PGlite desde una instantánea del esquema** (`loadDataDir`) | 0,3 s | una instantánea de unos 5 MB por máquina |
| PostgreSQL 17 alpine en Docker, una base por proceso clonada de una plantilla (`CREATE DATABASE … TEMPLATE`) | 0,35–0,5 s | Docker en local y un servicio en CI para cualquier `bun test`; crear y borrar una base por proceso |

Con PostgreSQL real no se midió si las consultas por red son más rápidas o más lentas que PGlite dentro del proceso.

## Decisión

Los tests cargan una instantánea del esquema:

* `apps/api/src/test-pglite-snapshot.ts` la crea la primera vez en el directorio temporal del sistema (`procomun-pglite-<clave>.tar.gz`) con `dumpDataDir`.
* `test-setup.ts` deja la ruta en `PGLITE_SNAPSHOT`.
* `db.ts`, solo en la rama de PGlite, la carga con `loadDataDir` y no vuelve a ejecutar `createTables`.

La clave de la instantánea es el SQL que ejecutaría `createTables`, recogido con un ejecutor falso sin base de datos, más la versión de PGlite. Cualquier cambio del esquema, de las semillas o de PGlite crea una instantánea nueva. `setup.ts` no está entre los ficheros que muta Stryker. Si se añadiera, un mutante activo al arrancar el proceso cambiaría el SQL recogido y, con él, la clave; no está comprobado. Cada proceso escribe su copia con otro nombre y la renombra, así que los procesos en paralelo nunca leen una a medias.

Se descarta PostgreSQL real mientras la instantánea baste. Arranca en 0,35–0,5 s, algo más que la instantánea (0,3 s), y obliga a tener Docker o un servicio para ejecutar cualquier test.

## Consecuencias

### Positivas

* **Mutación en Stryker**, mismas puntuaciones, medido con un prototipo equivalente y la misma carga:

  | Fichero | Antes | Después | Puntuación antes / después |
  |---|---|---|---|
  | `elpx-safe-extract.ts` con sus tests | 4 min 18 s, 1170 s de CPU | 55 s, 315 s de CPU | 92,31 % / 92,31 % |
  | `import-legacy-procomun.ts` | 12 min 12 s, 4339 s de CPU | 6 min 16 s, 1988 s de CPU | 74,63 % / 74,53 % |

* **Mutación en Fallow**: `permissions.ts` pasa de 30,6 a 7,2 min y deja de tener mutantes `flaky`; `import-legacy-procomun.ts` pasa de 19,8 a 9,5 min.
* **Un fichero de test suelto** arranca en 0,26–0,30 s en vez de 0,86–0,96 s (carga 4).
* **`bun test` sigue sin depender de Docker** ni de servicios externos.

### Negativas / Riesgos

* **`make test` apenas cambia**: arranca un proceso por suite.
* **La clave no cubre todo el estado de la base.** Una tabla o semilla creada fuera de `createTables` no entra en la clave. Hoy no hay ninguna: el resto del estado lo crean `test-setup.ts` y cada test.
* **Las instantáneas viejas se acumulan** en el directorio temporal, unos 5 MB cada una. El sistema operativo limpia ese directorio; si molesta, se borran a mano (`procomun-pglite-*.tar.gz`).
* **Producción y desarrollo no cambian.** `PGLITE_SNAPSHOT` solo lo pone `test-setup.ts`, y con `DATABASE_URL` no se usa PGlite.

## Notas de Implementación

* **Instantánea sospechosa:** si tras cambiar el esquema un test se comporta como con el esquema anterior, comprobar que el cambio pasa por `createTables`. Mientras tanto, borrar las instantáneas del directorio temporal.
* **Si vuelve a hacer falta un PostgreSQL real** (tests de rendimiento, extensiones que PGlite no tenga): la tabla de arriba da el coste de partida, y `db.ts` ya usa `DATABASE_URL` cuando existe.

## Revisión 2026-12-09: la instantánea, más protegida (#699)

Cambios tras la revisión del stack:

* **Solo para una base en memoria.** `db.ts` solo carga `PGLITE_SNAPSHOT` con `PGLITE_DIR=memory://` (`pgliteSnapshot`). Con un directorio persistente se saltaría `createTables` sobre datos reales.
* **En un directorio privado del usuario.** Se guarda en `<temporal>/procomun-pglite-<uid>/`, con permisos 0700, y falla si el directorio es de otro usuario. En un `/tmp` compartido, otro usuario podría dejar una instantánea manipulada.
* **Se regenera si está dañada.** Antes de reutilizarla se descomprime entera: el CRC32 del gzip delata un fichero cortado o corrupto. Cuesta unos 28 ms por proceso (4,8 MB, con carga 56), frente a los 0,3 s de cargarla.
* **Sin restos si falla su creación.** Si falla, se cierra PGlite y se borra el temporal. El temporal lleva un nombre único por proceso.
