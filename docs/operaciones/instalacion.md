# Guía de Instalación y Despliegue

Esta guía detalla los pasos necesarios para desplegar Procomun utilizando Docker.

## Requisitos del sistema

### Hardware
- **CPU**: Mínimo 2 cores (recomendado 4 cores).
- **RAM**: Mínimo 4 GB (recomendado 8 GB).
- **Almacenamiento**: Mínimo 20 GB de espacio libre (dependiendo del volumen de recursos educativos y uploads).

### Software
- **Docker**: Engine v24+
- **Docker Compose**: v2.20+
- **Sistema Operativo**: Linux (Ubuntu 22.04 LTS recomendado) o macOS.

### Red
- Puertos abiertos: 80 (HTTP), 443 (HTTPS).
- Acceso a internet para descarga de imágenes de registro (GHCR).

## Despliegue en un servidor con las imágenes publicadas (2026-11-24)

Es la forma recomendada en un servidor. No hace falta clonar el repositorio ni construir nada: se descargan las imágenes publicadas, que son públicas. Todavía no hay ninguna versión publicada; hasta entonces solo se puede montar un entorno de pruebas o de preproducción con la etiqueta `sha-<commit>` de un commit de `main` ([qué se publica](versiones-y-actualizacion.md#qué-se-publica)).

1. **Crear una carpeta y descargar los ficheros**
   ```bash
   mkdir procomun && cd procomun
   REF=v1.2.3   # la etiqueta de git de la versión, o el commit si es sha-<commit>
   BASE=https://raw.githubusercontent.com/INTEF-Proyectos/procomun/$REF
   curl -fsSLO $BASE/docs/operaciones/despliegue/docker-compose.yml
   curl -fsSLO $BASE/apps/thumbnailer/seccomp-chromium.json
   ```

2. **Indicar la versión**
   ```bash
   echo "PROCOMUN_VERSION=1.2.3" > .env   # sin la «v»; o sha-<commit>
   ```
   Sin esta variable, `docker compose` se detiene con un error.

3. **Editar `docker-compose.yml`**
   - `POSTGRES_PASSWORD`, y la misma contraseña dentro de `DATABASE_URL`.
   - `BETTER_AUTH_SECRET`: una cadena aleatoria larga, por ejemplo la que da `openssl rand -base64 32`.
   - `BETTER_AUTH_URL` y `FRONTEND_URL`: la dirección con la que se entra a la plataforma.

4. **Arrancar**
   ```bash
   docker compose pull
   docker compose up -d
   docker compose ps
   ```

Quedan tres contenedores: `db`, `app` y `thumbnailer`. La plataforma escucha en el puerto 3000 y arranca sin recursos ni cuentas, con las migraciones aplicadas y los catálogos de tipos, idiomas, licencias y áreas cargados. La primera cuenta de administración se crea con `docker compose exec app bun run apps/cli/src/index.ts user:create --role admin …`. En un entorno de pruebas, `LOAD_SAMPLE_DATA=true` en `.env` carga los datos de ejemplo; nunca en producción.

**Comprobar las miniaturas.** En el registro de `app` debe aparecer `bucle activo`:

```bash
docker compose logs app | grep thumbnails
```

Las miniaturas de los recursos que ya existan se encolan una vez a mano; las de las subidas nuevas se piden solas:

```bash
docker compose exec app bun run apps/cli/src/index.ts elpx:thumbnails
```

Si el `thumbnailer` no arranca, la plataforma funciona igual: las tarjetas sin imagen muestran el icono del tipo de recurso.

**Actualizar.** Sigue [Versiones y actualización en producción](versiones-y-actualizacion.md). En un entorno de pruebas con `PROCOMUN_VERSION=main` basta con `docker compose pull` y `docker compose up -d`.

**Entorno de pruebas que se regenera solo.** Para que cada actualización empiece con la base de datos y las subidas vacías y los datos de ejemplo recién cargados, descarga además el script y descomenta en `docker-compose.yml` las dos líneas que lo usan (el volumen `./reset-on-update.sh` y `entrypoint`):

```bash
curl -fsSLO $BASE/docs/operaciones/despliegue/reset-on-update.sh
```

Borra todo lo que haya en cada contenedor nuevo de `app`; un reinicio del mismo contenedor conserva los datos. No lo actives en un entorno con datos que haya que conservar.

Si el repositorio ya está clonado en el servidor, `make up-docker-images` hace lo mismo con el `docker-compose.yml` de la raíz: descarga las imágenes y arranca sin construirlas.

## Instalación paso a paso

1. **Clonar el repositorio**
   ```bash
   git clone https://github.com/intef-proyectos/procomun.git
   cd procomun
   ```

2. **Configurar variables de entorno**
   Copia el archivo de ejemplo y edítalo con tus credenciales:
   ```bash
   cp .env.example .env
   nano .env
   ```

3. **Desplegar con Docker Compose**
   ```bash
   docker compose up -d
   ```

4. **Inicializar base de datos y semilla (opcional)**
   ```bash
   docker compose run --rm seed
   ```

   **Migraciones.** Para una base gestionada con el migrador (PostgreSQL):
   ```bash
   cd packages/db
   DATABASE_URL=postgres://user:pass@db:5432/procomun bun run db:migrate
   ```
   - Base vacía: crea el esquema actual y deja el journal en línea base (todo en una transacción).
   - Base con el esquema ya creado por `seed` y sin journal: antes de escribir la línea base verifica contra el catálogo que tablas, columnas, índices y restricciones coinciden con el esquema actual; si no, aborta indicando qué falta y no modifica nada.
   - Base existente con migraciones aplicadas: aplica únicamente las pendientes.
   - Dos procesos a la vez no pueden inicializar la misma base: se serializan con un bloqueo asesor.
   No reaplica historia ni marca migraciones a mano fuera de ese mecanismo (ver ADR-0006, actualización de #751).

## Catálogo de Variables de Entorno

| Variable | Descripción | Valor por defecto |
|----------|-------------|-------------------|
| `DATABASE_URL` | URL de conexión a PostgreSQL | `postgres://user:pass@db:5432/procomun` |
| `BETTER_AUTH_SECRET` | Secreto para firma de sesiones (32+ chars) | Obligatorio |
| `FRONTEND_URL` | URL del frontend para CORS | `http://localhost:5173` |
| `BETTER_AUTH_URL` | URL pública de la API para redirecciones de Auth | `http://localhost:3000` |
| `UPLOAD_STORAGE_DIR` | Directorio local para almacenamiento de archivos | `./local-data/uploads` |
| `OIDC_ENABLED` | Activar autenticación OIDC | `false` |
| `OIDC_END_SESSION_URL` | Cierre de sesión del proveedor; vacía, se lee `end_session_endpoint` del documento de descubrimiento (#542) | vacía |

## Configuración de PostgreSQL

La base de datos se despliega como un servicio `db` en Docker Compose utilizando la imagen `postgres:18-alpine` ([ADR-0058](../negocio/decisiones/0058-postgresql-18.md)). Los datos se persisten en un volumen llamado `pgdata`.

Si el volumen es de la versión 17, `db` no arranca y no toca los datos: hay que [pasarlos a la 18](versiones-y-actualizacion.md#pasar-de-postgresql-17-a-18).

## Configuración de Almacenamiento

Los archivos subidos se guardan localmente en el directorio configurado mediante `UPLOAD_STORAGE_DIR`. Se recomienda montar un volumen dedicado para esta ruta en el servicio `api`.

## Configuración de Proveedores OIDC

Procomun soporta OpenID Connect para login institucional. Requiere configurar `OIDC_ISSUER`, `OIDC_CLIENT_ID` y `OIDC_CLIENT_SECRET` en el archivo `.env`.

En el proveedor de identidad hay que dar de alta como URL de retorno (redirect URI) `{BETTER_AUTH_URL}/api/auth/callback/oidc`. Hasta Better Auth 1.6 era `{BETTER_AUTH_URL}/api/auth/oauth2/callback/oidc`; un despliegue registrado con esa tiene que cambiarla (ADR-0007, #527).

## Enlace al banco multimedia (2026-11-16, #569)

Procomún no tiene banco multimedia propio: enlaza con la aplicación del banco (decisión 1 de #494).

| Variable | Descripción | Valor por defecto |
|----------|-------------|-------------------|
| `MEDIA_BANK_URL` | URL absoluta `http://` o `https://` de la aplicación del banco multimedia | Sin definir |

La URL oficial es la misma en producción y en local (#601). Añade esta línea al `.env` del despliegue:

```dotenv
MEDIA_BANK_URL=https://procomun.intef.es/bm/buscador/media/todos
```

Tras recrear el servicio, comprueba que `GET /api/v1/config` devuelve esa URL en `mediaBankUrl` y que los enlaces de la cabecera de escritorio y de `/nuevo` abren el Banco Multimedia.

- La lee la API y la publica en `GET /api/v1/config` como `mediaBankUrl`, así que no hay que reconstruir el frontend. Con Docker Compose, el servicio `app` la toma de `.env`; tras cambiarla, recrea el contenedor con `docker compose up -d app`. `docker compose restart app` no basta: conserva el entorno con el que se creó el contenedor.
- Con valor, aparece el enlace «Banco multimedia» en la cabecera, junto a «Explorar», y un aviso con «Ir al banco multimedia» en `/nuevo`. Se abre en la misma pestaña.
- Sin definir, vacía, sin `//` tras el esquema (`https:banco.example.org`) o con otro esquema (`javascript:`, `ftp:`, una ruta relativa…), `mediaBankUrl` vale `null` y el enlace no aparece. Si es válida, se publica normalizada (`HTTPS://Banco.Example.org` → `https://banco.example.org/`).
- En pantallas de menos de 768 px los enlaces de la cabecera, incluido este, están ocultos, como «Explorar».

## Editor de eXeLearning

El visor y la descarga de paquetes funcionan sin instalar el editor. Para habilitar la edición y la exportación desde la ficha se necesita una distribución estática que incluya la vista previa local, la confirmación de importación y la opción `usePackageTheme` de [eXeLearning #55](https://github.com/ateeducacion/exelearning/pull/55). `make download-exelearning-editor` y la imagen Docker descargan la última versión publicada. Hasta que se publique una versión compatible, compilar el [commit ea82a7de8](https://github.com/ateeducacion/exelearning/commit/ea82a7de83c22df8a89534af181c92f39fac7eb7) con `bun install --frozen-lockfile` y `bun run build:static` en una copia limpia de eXeLearning. La carpeta resultante es `dist/static`.

1. Instalar el directorio `static` completo en `apps/api/static/exelearning-editor/static` o montarlo ahí en la imagen de la API. Sustituir la instalación anterior en bloque para evitar mezclar versiones.
2. Configurar `FRONTEND_URL` con el origen público que sirve `/api/v1/elpx/`. WebKit necesita la URL explícita para cargar plantillas desde el marco aislado.
3. Comprobar que `GET /api/v1/config` devuelve `exelearningEditorAvailable: true`. Al preparar el despliegue, `make check-exelearning-editor` valida las capacidades, el cliente integrado y el reproductor. La API comprueba `index.html`, `app/preview.html`, `app/embedding/manifest.json` y los dos scripts de `app/common/exe_external_media/dist/`. Si faltan, el arranque del editor responde 503 y la interfaz oculta edición y exportación. La descarga directa sigue disponible.
4. Abrir un recurso de prueba. El botón «Guardar» se habilita cuando el editor confirma la importación con `DOCUMENT_LOADED` y `projectImported: true`. Si aparece el aviso de actualización, sustituir el editor completo. Si la importación falla, revisar la descarga y los límites del archivo antes de volver a intentarlo.

La reproducción utiliza las peticiones HTTP por rangos. Comprobar que el proxy conserva `Range`, `Content-Range` y el estado 206. La subida por partes mediante TUS requiere que la política de la instalación admita `.elpx` en `UPLOAD_ALLOWED_EXTENSIONS` y el tipo de archivo en `UPLOAD_ALLOWED_MIME_TYPES`. Este ajuste es independiente de los límites de la subida directa y del guardado del editor.

El editor de [la compilación probada](https://github.com/ateeducacion/exelearning/commit/ea82a7de83c22df8a89534af181c92f39fac7eb7) permite hasta 200 MiB por fichero descomprimido dentro del ZIP. Un vídeo mayor puede reproducirse en el visor aunque el editor rechace el proyecto. Ampliar el límite HTTP no cambia el límite de importación.

La subida directa y el guardado envían el paquete completo en una petición multipart. Si se supera el límite de Bun o del proxy se recibe HTTP 413. Para el ejemplo con un vídeo de 200 MiB se puede establecer `API_MAX_REQUEST_BODY_BYTES=268435456` (256 MiB) en el entorno de la API y reiniciarla. El límite se aplica a **toda la API**. Dimensionar la memoria para guardados simultáneos, reservar margen para el formulario y revisar también el límite del proxy. Sin ese ajuste se conserva el valor predeterminado de Bun. Las cuotas y los límites de extracción siguen vigentes.
