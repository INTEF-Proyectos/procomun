# Procomun NG

Sustituto moderno de Procomún: una plataforma de recursos educativos abiertos orientada a catalogación, descubrimiento, reutilización, curación, interoperabilidad y publicación.

## Estado actual

El repositorio ya implementa un MVP funcional de catálogo con:

- catálogo público con búsqueda, filtros y detalle de recurso
- backoffice con CRUD unificado para recursos, colecciones, taxonomías, usuarios y ajustes
- flujo editorial con roles `reader`, `author`, `editor`, `curator` y `admin`
- autenticación con Better Auth
- subidas resumables para adjuntos del editor
- integración de eXeLearning y previews de contenido `.elpx`

La fuente de verdad del estado del proyecto es [`status.yaml`](status.yaml) y el seguimiento de producto vive en [`docs/producto/roadmap.md`](docs/producto/roadmap.md).

## Stack actual

- Lenguaje: TypeScript en modo estricto
- Runtime y tooling principal: Bun
- Frontend: React 19 + Vite + React Router
- Backend API: Hono + Better Auth
- Capa de datos: Drizzle ORM
- Base de datos:
  - PostgreSQL en producción
  - PGlite en desarrollo local por defecto
- Tests:
  - `bun run test` o `make test` como flujo soportado en raíz
  - Playwright para E2E

## Monorepo real

```text
apps/
├── api/         # API HTTP, auth, rutas públicas y admin
├── cli/         # Seed y utilidades de gestión
└── frontend/    # SPA React pública y editorial

packages/
└── db/          # Schema, repositorios, validación, setup y seed

docs/            # Roadmap, arquitectura, ADRs, épicas y casos
e2e/             # Pruebas end-to-end con Playwright
status.yaml      # Tablero global de estado
```

## Desarrollo local

No hace falta PostgreSQL instalado para arrancar el proyecto en local. Por defecto, la API usa PGlite con almacenamiento en disco.

### Requisitos

- Bun 1.4.5 o posterior. El lint (`make lint`, `bun run lint:check`) necesita
  Bun 1.5, todavía sin release estable (ver [ADR-0057](docs/negocio/decisiones/0057-toolchain-nativo-bun-1-5.md)).
- Docker, solo si quieres usar PostgreSQL real o los flujos dockerizados

### Arranque rápido

```bash
cp .env.example .env
make up
```

`make up` hace lo siguiente:

- instala dependencias
- ejecuta el seed de desarrollo
- comprueba que el editor estático de eXeLearning exista
- arranca API y frontend

Servicios resultantes:

- Frontend: `http://localhost:5173`
- API: `http://localhost:3000`

### Comandos principales

```bash
make deps
make up
make up-api
make up-frontend
make up-docker
make up-docker-images
make seed-docker
make down-docker
make up-postgres
make test
make test-unit
make test-integration
make test-e2e
make test-e2e-firefox
make test-e2e-postgres
make lint
make format
```

### Lint, formato y tipos

El toolchain es nativo de Bun (ADR-0057); la configuración vive en
[`bunfig.toml`](bunfig.toml):

```bash
bun run lint:check     # bun lint --max-warnings=0
bun run format         # bun fmt
bun run format:check   # bun fmt --check
bun run check-types    # compila Paraglide y ejecuta bun check
```

### Limpieza de miniaturas huérfanas

Ejecuta este comando desde el entorno del despliegue, con la misma base de
datos y el mismo `UPLOAD_STORAGE_DIR` que usa la aplicación. Usa una ruta
absoluta si el despliegue tiene configurada una ruta relativa. El comando
exige `DATABASE_URL` o un `PGLITE_DIR` absoluto con una base ya creada; si
falta, o si la base no tiene ninguna referencia a miniaturas, sale con error
sin tocar el almacén, también en simulación.

```sh
bun run --filter '@procomun/cli' cli -- thumbnails:prune --dry-run
```

La simulación devuelve un informe JSON con los archivos candidatos y su tamaño
en bytes. Solo se consideran miniaturas del almacén con más de siete días desde
su última modificación. Se conservan las referencias de proyectos históricos,
recursos dados de baja y portadas de colecciones y comunidades.

Para aplicar la limpieza, detén primero los procesos que puedan escribir
miniaturas o cambiar sus referencias, incluidos la API, el generador y los
importadores. Así se evita que aparezca una referencia entre la consulta y el
borrado. Repite el comando sin `--dry-run` y guarda su informe. El tamaño
refleja la suma de los archivos eliminados.

### Comprobación de las comunidades

Toda comunidad publicada debe tener al menos un administrador con la cuenta
activa (#493, ADR-0050). La aplicación lo garantiza en cada cambio; este
comando detecta lo que se haya escrito directamente en la base. Devuelve un
informe JSON con el ID, el alias y el título de cada comunidad incumplidora
y sale con error si encuentra alguna.

```sh
bun run --filter '@procomun/cli' cli -- communities:check
```

Las invitaciones a comunidades caducan a los 14 días. La API las cierra al
leerlas o usarlas; este comando cierra el resto y borra su correo y el hash
del token (R-3 de la épica 006). Imprime solo cuántas ha caducado. Conviene
ejecutarlo a diario desde el cron.

```sh
bun run --filter '@procomun/cli' cli -- communities:expire-invitations
```

### Mantenimiento automático de recursos y cuentas

Retira los recursos publicados sin visitas válidas en 12 meses (aviso al titular), purga físicamente los borradores vencidos y los registros de baja fuera de retención, y suprime los datos personales de las cuentas con baja lógica pasados 30 días. La baja de cuentas inactivas sigue apagada hasta que un administrador la active en el panel; cuando lo está, avisa por correo 30 días antes.

Se puede ejecutar a diario con el programador de la API (`MAINTENANCE_SCHEDULER_ENABLED=true`, apagado por defecto) o desde el cron con el CLI (ver `docs/operaciones/operaciones.md`).

```sh
bun run --filter '@procomun/cli' cli -- maintenance:run --dry-run
bun run --filter '@procomun/cli' cli -- maintenance:run
```

La simulación solo cuenta candidatos: no cambia estados, no borra nada ni envía correos. La puesta en producción de referencia se configura en el panel o con `PRODUCTION_LAUNCH_DATE`.

### Variables importantes

- `DATABASE_URL`: activa PostgreSQL real en lugar de PGlite
- `FRONTEND_URL`: origen confiable del frontend para CORS y sesiones
- `BETTER_AUTH_URL`: base pública usada por Better Auth
- `OIDC_ENABLED`: habilita login institucional cuando vale `true`
- `UPLOAD_STORAGE_DIR`: directorio local para binarios subidos
- `MEDIA_BANK_URL`: URL del banco multimedia externo; sin ella no se muestra el enlace (#569)

En desarrollo local normal, `FRONTEND_URL` y `BETTER_AUTH_URL` deben apuntar a `http://localhost:5173`.

## Desarrollo con PostgreSQL real

Si quieres probar la aplicación con PostgreSQL real en Docker:

```bash
make up-postgres
```

Ese target:

- levanta PostgreSQL en Docker
- ejecuta el seed contra PostgreSQL
- arranca API y frontend en local

También puedes separar el flujo:

```bash
make up-docker
make seed-docker
bun run dev:frontend
```

## Dashboard de desarrollo

El repositorio incluye un panel de desarrollo estático para consultar el estado del proyecto, ADRs, skills y documentación del repo.

- Implementación: [`apps/frontend/public/dev/index.html`](apps/frontend/public/dev/index.html)
- Decisión técnica: [ADR-0019](docs/negocio/decisiones/0019-yaml-tracking-dashboard.md)
- Datos principales:
  - [`status.yaml`](status.yaml)
  - [`docs/negocio/decisiones/decision-log.yaml`](docs/negocio/decisiones/decision-log.yaml)

Cómo abrirlo:

- Con el entorno local habitual: `make up`
- Solo con frontend: `bun run dev:frontend`
- URL en desarrollo: `http://localhost:5173/dev/`
- URL en Docker/app integrada: `http://localhost:3000/dev/`

En desarrollo con Vite, el soporte para `/dev/` y `/dev/docs/*` está cableado en `apps/frontend/vite.config.ts`. En la imagen de Docker, el build copia `docs/`, `.agents/`, `README.md`, `AGENTS.md` y los YAML necesarios para que el panel siga funcionando.

## Importador de recursos legacy Procomún

La empresa que mantiene la plataforma Procomún actual (legacy) dispone de una herramienta propia que exporta todos los tipos de recursos de su repositorio y los convierte a paquete eXeLearning. Cada recurso exportado genera dos ficheros con el mismo nombre base: un `.elpx` (el paquete eXeLearning) y un `.json` con los metadatos del recurso (título, descripción, autoría, licencia, materia, etapa educativa, etc.).

`import:legacy-procomun` toma un directorio con esos pares `<id>.json` + `<id>.elpx`, mapea los metadatos al perfil mínimo de procomun-ng (ADR-0009) y persiste cada recurso como `published` si su JSON trae `published: 1`, o como `draft` en cualquier otro caso (issue #447). Reutiliza el pipeline de subida/extracción `.elpx` ya existente y es idempotente: reejecutarlo sobre el mismo directorio no duplica nada.

```bash
make cli ARGS="import:legacy-procomun --source-dir <ruta-a-los-pares .json+.elpx> --users-file <usuarios.json> --dry-run"
make cli ARGS="import:legacy-procomun --source-dir <ruta> --users-file <usuarios.json>"
```

Flags disponibles: `--source-dir <ruta>` (obligatorio), `--dry-run` (valida y mapea sin escribir en BD), `--limit <n>`, `--only <externalId>` (reintenta un único registro), `--report-dir <ruta>` (por defecto `local-data/legacy-import-reports/`).

Para corregir lo importado antes de leer `published`: `make cli ARGS="import:legacy-procomun --fix-published --source-dir <ruta> --dry-run"` (y sin `--dry-run` para aplicarlo). Pasa a borrador los recursos cuyo JSON no trae `published: 1`, salvo los que un curator ya ha revisado o destacado.

Para corregir el idioma «es» puesto por defecto (#473): `make cli ARGS="import:legacy-procomun --fix-language --source-dir <ruta> --dry-run"` (y sin `--dry-run` para aplicarlo). Relee `generalLanguageStr` y cambia los recursos que siguen en «es» y cuyo origen no lo declara: quedan sin idioma o con el suyo (el valenciano `va` pasa a `ca`). Un idioma distinto de «es» no se toca.

Los recursos con `certified: 1` que entran publicados llevan el sello «Validado» (#420). Para dárselo a lo importado antes: `make cli ARGS="import:legacy-procomun --mark-certified --source-dir <ruta> --dry-run"` (y sin `--dry-run` para aplicarlo). Solo marca los publicados sin sello que no se han editado desde la importación; nunca quita un sello.

El volcado `--users-file <usuarios.json>` es obligatorio. El importador usa `publicatorEmailStr` para localizar un UID único en el volcado y busca la cuenta activa `legacy-procomun:user:<uid>`. Cuando la correspondencia falta, es ambigua o no tiene cuenta válida, los ODE quedan sin atribuir y los artículos quedan pendientes de importar (`skipped_without_author`). El informe general lista el ID del recurso y el motivo en `authorsWithoutAccount`. Una vez corregida la correspondencia, vuelve a importar los artículos pendientes o enlaza los ODE existentes con `make cli ARGS="import:legacy-procomun --link-authors --source-dir <ruta> --users-file <usuarios.json> --dry-run"` (quita `--dry-run` para aplicar). El reenlace conserva el creador de un recurso ya atribuido.

Los artículos del Procomún antiguo (`"type": "POST"` en el JSON, issue #446) entran por el mismo comando y en el mismo formato. Reciben el tipo «Artículo», la licencia por defecto de la plataforma (`cc-by`) y la descripción «Artículo relacionado con <título>». Su contenido se ve desde el `.elpx`, que no se modifica, y su texto sirve para la búsqueda. Solo se importan si su `publicatorEmailStr` lleva a una cuenta: los demás no entran y el informe los lista como `skipped_without_author`, con el motivo. El correo solo sale en el informe restringido, si se pide con `--restricted-report` (ver abajo). Al reimportar, entran los que ya tengan cuenta.

La miniatura (`preview`) de los artículos es una ruta relativa del portal antiguo (`/sites/default/files/articulos/...`, issue #521). El importador la resuelve contra `https://procomun.intef.es`, la descarga y la guarda en el almacén de miniaturas, igual que la de los ODE. Si el portal cambia de dominio, las rutas siguen valiendo: indica la nueva base con `--legacy-base-url https://<dominio>` o con la variable `LEGACY_PROCOMUN_BASE_URL`. Solo se admite un dominio, sin ruta. Ese dominio pasa a ser uno de los que se pueden descargar, con los mismos límites de tamaño y de tipo.

Al terminar escribe un `informe_ingesta-<runId>.json` con el desglose (importados, omitidos por ya existir, bloqueados por licencia no reconocida u otros motivos, y warnings tolerables).

Los itinerarios del Procomún antiguo se importan como colecciones (#432), después de los usuarios y los recursos:

```bash
make cli ARGS="import:legacy-itineraries --source-file <itinerarios.json> --users-file <usuarios.json> --dry-run"
make cli ARGS="import:legacy-itineraries --source-file <itinerarios.json> --users-file <usuarios.json>"
```

Los dos ficheros son obligatorios. El importador cruza `publicatorEmailStr` con el volcado de usuarios, exige un UID único y busca la cuenta `legacy-procomun:user:<uid>`. Sin coincidencia histórica válida, la colección se crea en borrador a nombre del usuario de sistema y el informe indica el motivo. Una reimportación conserva las colecciones ya atribuidas a una cuenta. Se admiten `--dry-run`, `--limit <n>`, `--only <id del itinerario>` y `--report-dir <ruta>`. Los recursos que aún no estén importados se omiten. Es idempotente. El informe `informe_itinerarios-<runId>.json` no lleva correos. Detalle en el `design.md` de la épica (sección del 2026-11-16).

Las comunidades del Procomún antiguo se importan al final (#495), después de usuarios, recursos, artículos e itinerarios:

```bash
make cli ARGS="import:legacy-communities --source-file <comunidades.json> --resources-dir <carpeta de .json de ODE y artículos> --dry-run"
make cli ARGS="import:legacy-communities --source-file <comunidades.json> --resources-dir <carpeta de .json de ODE y artículos>"
```

`type` da la modalidad (`community` pública, `community_private` privada) y el `published` del nivel superior, el estado; `metadata.published` se ignora y de `metadata` solo se usan las etiquetas (`labelsStr`). Miembros y administradores se resuelven por el UID de Drupal, con la cuenta `legacy-procomun:user:<uid>`. El correo del JSON solo sirve para comprobarlo: si apunta a otra cuenta, la relación queda en `identity_conflict` y no se asigna a nadie. Los ODE y artículos se cruzan por el `idElasticSearch` de `[idDrupal: idElasticSearch]`. La exportación real solo trae el ID de Drupal (`"odes": "38341, 54004"`): `--resources-dir` es la carpeta de `.json` que se pasó como `--source-dir` a `import:legacy-procomun`, y de ahí se saca qué `idODE` (o `id` del artículo) corresponde a cada ID de Drupal. Sin esa opción, esos contenidos quedan pendientes con `missing_search_id`. Volver a ejecutar sobre una base ya importada es seguro: no duplica ni pisa lo editado y añade los enlaces que faltaban (#493). Una comunidad sin administrador activo queda en borrador aunque estuviera publicada. Lo que no se resuelve queda pendiente y se reintenta al reimportar; lo ya aplicado no se vuelve a aplicar, así que reimportar no devuelve a nadie expulsado ni restaura un rol cambiado ni el estado. Admite `--dry-run`, `--limit <n>`, `--only <id de Drupal>` y `--report-dir <ruta>`. El informe `informe_comunidades-<runId>.json` lleva solo IDs legacy e internos.

Un `identity_conflict` lo resuelve un `admin` de la plataforma confirmando la cuenta del UID, que tiene que estar activa; se aplica en la siguiente importación y la comunidad sigue en borrador hasta que alguien la publique. Revocar una resolución no deshace lo ya aplicado:

```bash
make cli ARGS="import:legacy-communities resolve --community <id> --kind admin --uid <uid> --user legacy-procomun:user:<uid> --by <id o correo del admin> [--note <texto sin correos>]"
make cli ARGS="import:legacy-communities revoke --resolution <id> --by <id o correo del admin>"
```

Detalle en el `design.md` de la épica 006 («Implementación de F4»).
**Datos personales en los informes (#543).** Los informes generales (`informe_*.json` en `--report-dir`) y la consola no llevan datos personales: ni correos ni el texto de los errores de la base de datos, que llevan la consulta y sus parámetros. De un recurso sin cuenta de autor solo dan el identificador, el resultado y el motivo. Para localizar las cuentas que faltan, la importación y `--link-authors` admiten `--restricted-report <ruta>`: escribe aparte el identificador, el correo de origen y el motivo. Sí lleva datos personales, y es solo para quien resuelve las incidencias de la migración. La ruta la elige el operador, tiene que estar fuera de `--report-dir`, el fichero se crea nuevo (no pisa otro) con permisos `0600` y hay que borrarlo al terminar. Sin la opción, el correo no se guarda en ningún sitio. En la migración real se guarda en el servidor de migración, en una carpeta de quien la ejecuta y fuera del directorio de informes generales (ver ADR-0029).

**Acceso y retención del informe restringido (#543, 2026-12-21).** Producto (INTEF) lo aprobó así en #543:

- **Quién accede:** los operadores autorizados del servidor de migración. Con `0600` lo leen quien ejecutó la migración y los operadores con acceso de administración (root o `sudo`) al servidor; otras cuentas sin privilegios, no. La aplicación no lo publica. No se copia a carpetas compartidas, correo, GitHub ni artefactos de CI: si quien resuelve los autores usa otra cuenta, lo lee en el servidor con su acceso de administración.
- **Para qué:** localizar las cuentas que faltan para los recursos a nombre del sistema (#508) y los artículos sin autor que no se importan (#517).
- **Retención:** como máximo 30 días después de la migración definitiva (la de producción). Anota la fecha de esa migración en el acta: el plazo empieza ese día. Se puede borrar antes, en cuanto estén resueltas las incidencias.
- **Borrado (manual):**

  ```bash
  ls -l <carpeta>                       # informes restringidos que generaste
  rm <carpeta>/<informe-restringido>.json
  find <carpeta> -name '<patrón>'       # no debe devolver nada
  ```

  Revisa también las copias que hayas hecho tú y, si la carpeta entra en las copias de seguridad del servidor, confirma con quien las gestiona cuándo caducan. Anota en el acta de la migración quién los borró y cuándo.

Es una aprobación operativa, no una validación jurídica de la responsable de protección de datos; la revisión legal de los plazos va por #504. Detalle en ADR-0029 (actualización del 2026-12-21).

**Con PGlite (por defecto, sin `DATABASE_URL`)**: detén el servidor de desarrollo (`make up` / `make up-api`) antes de lanzar el import — PGlite es una base de datos embebida de un solo proceso y no soporta que dos procesos abran el mismo directorio de datos a la vez. Con PostgreSQL real (`make up-postgres` o `DATABASE_URL` configurada) no hace falta parar nada, ya que Postgres sí admite conexiones concurrentes de varios procesos.

**Simulación de los tipos de recurso (#793).** Antes de reclasificar nada, `simulate:legacy-resource-types` calcula cómo quedaría cada recurso en el catálogo de siete tipos de #594. Lee la misma carpeta de `.json` que `import:legacy-procomun --source-dir` (no necesita los `.elpx`) y no escribe nada en la base de datos:

```bash
make cli ARGS="simulate:legacy-resource-types --source-dir <carpeta de .json> --report-dir <carpeta de informes>"
# Además, compara con el tipo y el sello guardados en la base (solo lectura):
make cli ARGS="simulate:legacy-resource-types --source-dir <carpeta de .json> --report-dir <carpeta de informes> --compare-db"
```

Conviene usar rutas absolutas, porque `make cli` se ejecuta desde `apps/cli`. Opciones: `--sample-size <n>` (20 por defecto) y `--seed <texto>` (`procomun-793` por defecto): con la misma semilla salen las mismas muestras. Deja en `--report-dir` un `informe_simulacion-tipos-<runId>.json` y un resumen `.txt`, que también se muestra en pantalla. Solo lleva identificadores y valores de los dos campos de tipo, sin títulos, nombres ni correos. El informe recoge los recursos únicos y duplicados, los certificados, los recursos sin `resourceType`, el cruce de los dos campos, los clasificados por tipo, los pendientes por motivo, los valores desconocidos por campo (recursos y apariciones), cuántos recursos quedan pendientes solo por ellos, los que cambiarían de tipo, el cuadre de totales y muestras de «Basado en proyectos», «Aprendizaje basado en problemas», «Lección magistral», «Cuestionario» y «Contenido multimedia integrado». Las reglas están en la adenda del 2026-12-21 de [ADR-0029](docs/negocio/decisiones/0029-importador-legacy-procomun-elpx.md).

Documentación completa: [ADR-0029](docs/negocio/decisiones/0029-importador-legacy-procomun-elpx.md) y [`docs/epics/epic-004-migracion-legacy-procomun/`](docs/epics/epic-004-migracion-legacy-procomun/) (requisitos, diseño, mapeo de campos, resultados del piloto).

## Testing y calidad

El flujo estándar del repo es:

```bash
make test
```

Ese target ejecuta:

- comprobación de paridad archivo productivo/test
- suite estándar (`unit` + `integration`)
- validación de coverage global

Comandos equivalentes en `package.json`:

```bash
bun run test
bun run test:unit
bun run test:integration
bun run test:e2e
```

### Pruebas de mutación

Miden si los tests detectan cambios en el código, no solo si lo ejecutan. Usan StrykerJS desde un entorno aislado en `tools/mutation`, ejecutado con Bun. No forman parte de `make test`: tardan de minutos a horas.

```bash
make test-mutation              # todos los componentes habilitados
make test-mutation-db           # o api, frontend, cli, thumbnailer
```

Guía, interpretación de informes y limitaciones: [`docs/operaciones/mutation-testing.md`](docs/operaciones/mutation-testing.md) y [ADR-0053](docs/negocio/decisiones/0053-pruebas-de-mutacion-strykerjs.md).

## Documentación clave

- [`docs/producto/roadmap.md`](docs/producto/roadmap.md): estado funcional y evolución del producto
- [`docs/producto/arquitectura.md`](docs/producto/arquitectura.md): arquitectura vigente del sistema
- [`docs/producto/modelo-de-dominio.md`](docs/producto/modelo-de-dominio.md): entidades principales
- [`docs/negocio/decisiones/`](docs/negocio/decisiones/): ADRs y decisiones técnicas
- [`docs/epics/`](docs/epics/): requisitos, diseño, tareas y validación por épica

ADRs especialmente relevantes para el estado actual:

- [ADR-0003](docs/negocio/decisiones/0003-framework-http-api.md): Hono para la API
- [ADR-0005](docs/negocio/decisiones/0005-base-de-datos-principal.md): PostgreSQL como base principal
- [ADR-0006](docs/negocio/decisiones/0006-orm-y-capa-acceso-datos.md): Drizzle ORM
- [ADR-0007](docs/negocio/decisiones/0007-autenticacion-y-sesiones.md): Better Auth
- [ADR-0011](docs/negocio/decisiones/0011-subidas-resumibles-tus-disco-local.md): uploads resumables
- [ADR-0017](docs/negocio/decisiones/0017-eliminacion-generacion-web-estatica.md): eliminación del preview estático
- [ADR-0018](docs/negocio/decisiones/0018-migracion-astro-a-react-router.md): migración a React Router + Vite SPA

## Sistema de agentes

El repositorio usa un esquema de trabajo por roles definido en [`AGENTS.md`](AGENTS.md). Los skills especializados viven en `.agents/skills/`.

Ejemplos de uso:

### Diseñar una épica

```text
Quiero iniciar una nueva épica para el sustituto de Procomún.

Usa estos roles:
- @.agents/skills/empresa-y-producto/SKILL.md
- @.agents/skills/direccion-de-plataforma/SKILL.md
- @.agents/skills/evaluacion-tecnologica/SKILL.md
```

### Diseñar una feature

```text
Diseña esta feature: [descripción]

Produce:
- requirements.md
- design.md
- tasks.md

Usa:
- @.agents/skills/arquitectura-solucion/SKILL.md
- @.agents/skills/backend-api-servicios/SKILL.md
- @.agents/skills/qa-validacion/SKILL.md
```

## Convenciones del repositorio

- El código fuente vive en `apps/` y `packages/`
- Toda decisión técnica relevante se registra como ADR
- Toda épica o feature deja trazabilidad en `docs/`
- Todo nuevo archivo `.ts` productivo debe ir acompañado de un test aceptado
- No se considera completada una tarea de código sin test automatizado y ejecución satisfactoria de la validación correspondiente

## Contribuir

Lee [CONTRIBUTING.md](CONTRIBUTING.md). Los problemas de seguridad se avisan en privado: [SECURITY.md](SECURITY.md).

## Licencia

El código de este repositorio se publica con la [GNU Affero General Public License, versión 3](LICENSE) (`AGPL-3.0-only`).

No cambia la licencia de las dependencias y demás componentes de terceros, ni la de los recursos educativos que se publican en la plataforma: cada uno conserva la suya.
