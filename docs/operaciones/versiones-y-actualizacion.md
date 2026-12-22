# Versiones y actualización en producción

Todavía no hay ninguna versión publicada ni servidor de producción. INTEF ha decidido cómo será la primera ([comentario](https://github.com/INTEF-Proyectos/procomun/issues/787#issuecomment-7946259249)):

| | Decisión |
|---|---|
| Primera versión | `v1.0.0` (prevista, sin publicar) |
| Quién la acepta | Juanda (@juanda), por ahora |
| Quién la despliega | Juanda (@juanda), por ahora |
| Dónde se registra la aceptación | En la aplicación interna de gestión de proyectos de INTEF |

Hay dos recorridos: [instalar la primera versión](#instalar-la-primera-versión) en un servidor nuevo y [actualizar un servidor](#actualizar-un-servidor) que ya tiene una. `1.2.2` y `1.2.3` son solo ejemplos.

## Qué se publica

| Etiqueta de la imagen | Cuándo se crea | Para qué |
|---|---|---|
| `main`, `latest` | En cada cambio de `main`. Se sobrescriben. | Desarrollo y pruebas. Nunca en producción. |
| `sha-<commit>` | En cada cambio de `main`, cuando pasan las pruebas. | Probar un commit concreto en preproducción. |
| `1.2.3`, `1.2.3-rc.1` | Al enviar la etiqueta de git `v1.2.3`. | Producción. |

Las versiones siguen [SemVer](https://semver.org/lang/es/). Hay dos imágenes, `procomun` y `procomun-thumbnailer`, y se despliegan siempre con la misma versión.

`release.yml` no construye nada. Pone la etiqueta de versión a la imagen `sha-<commit>` que ya pasó las pruebas y comprueba que el *digest* es el mismo. Así, lo que se prueba en preproducción es exactamente lo que llega a producción. Si la versión ya existe con otra imagen, se detiene.

Como la imagen no se vuelve a construir, sus metadatos conservan el commit y no el número de versión. Lo que identifica una versión es el *digest*: el de la imagen instalada tiene que ser el que figura en su release.

## Publicar una versión

1. Elegir un commit de `main` con `CI Pipeline` en verde y probar en preproducción su imagen `sha-<commit>`.
2. Etiquetarlo: `git tag -a v1.2.3 <commit> -m "v1.2.3"` y `git push origin v1.2.3`.
3. El workflow `Release` etiqueta las imágenes y deja una release en borrador con el commit, los *digests* y los cambios desde la versión anterior.
4. Completar las notas, sobre todo las migraciones y los pasos manuales, y publicar el borrador cuando la versión esté aceptada.

## Instalar la primera versión

Para `v1.0.0` en un servidor sin datos. No hay copia previa ni versión anterior a la que volver.

1. **Probar en preproducción** la imagen `sha-<commit>` del commit elegido, instalada desde cero con los mismos pasos que producción, y hacer las comprobaciones del [paso 8](#8-comprobar). Anotar los *digests* de las dos imágenes:
   ```bash
   docker buildx imagetools inspect ghcr.io/intef-proyectos/procomun:sha-<commit> --format '{{.Manifest.Digest}}'
   docker buildx imagetools inspect ghcr.io/intef-proyectos/procomun-thumbnailer:sha-<commit> --format '{{.Manifest.Digest}}'
   ```
2. **Etiquetar** ese commit como `v1.0.0` ([Publicar una versión](#publicar-una-versión)) y comprobar que los *digests* del borrador de la release son los anotados.
3. **Registrar la aceptación** ([paso 6](#6-registrar-la-aceptación)) y publicar la release.
4. **Instalar** con la [guía de instalación](instalacion.md#despliegue-en-un-servidor-con-las-imágenes-publicadas-2026-11-24), con `REF=v1.0.0` y `PROCOMUN_VERSION=1.0.0`. Antes de `docker compose up -d`, comparar los *digests* descargados como en el [paso 7](#7-desplegar). La base se crea vacía, con las migraciones aplicadas y sin datos de ejemplo.
5. **Crear la primera cuenta de administración**, entrar con ella y comprobar el servidor ([paso 8](#8-comprobar)):
   ```bash
   docker compose exec app bun run apps/cli/src/index.ts user:create \
     --role admin --email <correo> --name "<nombre>" --password '<contraseña>'
   ```
   Hace falta que la versión incluya la corrección de #808: antes, esta orden no creaba la cuenta en PostgreSQL.
6. **Hacer una primera copia y restaurarla** ([paso 3](#3-hacer-la-copia-y-comprobarla)) antes de abrir la plataforma, y **registrar el despliegue** ([paso 9](#9-registrar-el-despliegue)).

Si algo falla antes de que haya datos, se corrige y se repite la instalación. Desde que entran datos reales, cualquier cambio sigue el recorrido de actualización.

## Actualizar un servidor

Las órdenes se ejecutan en la carpeta del `docker-compose.yml` de `docs/operaciones/despliegue/`.

### 1. Saber qué versión hay

```bash
docker compose images
docker inspect "$(docker compose ps -q app)" \
  --format '{{.Config.Image}} {{index .Config.Labels "org.opencontainers.image.revision"}}'
docker image inspect "$(docker inspect "$(docker compose ps -q app)" --format '{{.Config.Image}}')" \
  --format '{{index .RepoDigests 0}}'
```

La primera línea de `docker inspect` da la imagen configurada y el commit; la segunda, el *digest*. Lo mismo vale para `thumbnailer`. Las imágenes anteriores a este cambio no llevan el commit.

### 2. Comprobar la versión de destino

Leer las notas de la release y anotar sus dos *digests*. Revisar si cambian `docker-compose.yml`, `seccomp-chromium.json` o las variables de entorno respecto a la versión instalada.

### 3. Hacer la copia y comprobarla

Con la aplicación parada, para que la base de datos y las subidas correspondan al mismo momento:

```bash
mkdir -p copia && chmod 700 copia
docker compose stop app
docker compose exec -T db pg_dump -U procomun -Fc procomun > copia/base.dump
docker compose run --rm --no-deps -T --entrypoint tar app \
  -czf - -C /app/local-data/uploads . > copia/subidas.tar.gz
cp .env docker-compose.yml copia/
```

Una copia sin restaurar no está comprobada. En una base aparte:

```bash
docker compose exec -T db createdb -U procomun comprobacion
docker compose exec -T db pg_restore -U procomun -d comprobacion --exit-on-error < copia/base.dump
docker compose exec -T db psql -U procomun -d comprobacion -c 'SELECT count(*) FROM resources'
docker compose exec -T db dropdb -U procomun comprobacion
tar -tzf copia/subidas.tar.gz > /dev/null && echo "subidas: correcto"
```

La copia tiene datos personales y secretos. Hay que guardarla fuera del servidor y con acceso restringido.

### 4. Revisar las migraciones

Comparar `packages/db/migrations/` entre las dos versiones (`git diff v1.2.2 v1.2.3 -- packages/db/migrations`) y anotar si se puede volver atrás:

- **Solo añade** tablas, columnas opcionales o índices: la versión anterior suele seguir funcionando con el esquema nuevo. Hay que probarlo en preproducción.
- **Borra, renombra o transforma datos**: la versión anterior puede fallar. Volver atrás exige restaurar la copia.

El proyecto no tiene migraciones inversas.

### 5. Validar en preproducción

Con una copia reciente de los datos, tratada conforme a la normativa de protección de datos, seguir los pasos 7 y 8 y probar también la vuelta atrás.

### 6. Registrar la aceptación

Antes de tocar producción se anota: versión, commit y *digests*, resultado de preproducción, quién la acepta, quién la despliega, fecha y si la vuelta atrás exige restaurar la copia. Por ahora acepta y despliega Juanda, y se registra en la aplicación interna de gestión de proyectos.

### 7. Desplegar

Cambiar `PROCOMUN_VERSION` en `.env` y descargar las imágenes:

```bash
docker compose pull app thumbnailer
docker image inspect ghcr.io/intef-proyectos/procomun:1.2.3 --format '{{index .RepoDigests 0}}'
docker image inspect ghcr.io/intef-proyectos/procomun-thumbnailer:1.2.3 --format '{{index .RepoDigests 0}}'
```

Si los *digests* no son los anotados, no seguir. Si coinciden:

```bash
docker compose up -d
```

Con `LOAD_SAMPLE_DATA=false`, que es el valor por defecto de este fichero, la aplicación aplica las migraciones pendientes antes de arrancar. Si fallan, no arranca y el motivo queda en `docker compose logs app`.

### 8. Comprobar

- `docker compose ps`: los tres servicios en marcha, sin reinicios.
- `docker compose logs app`: aparece `Migraciones al día.` y no hay errores.
- `curl -fsS https://<dirección>/health` devuelve `{"status":"ok"}`.
- A mano: portada, búsqueda, ficha de un recurso con su `.elpx`, inicio de sesión y una miniatura.

### 9. Registrar el despliegue

Añadir al registro del paso 6 la fecha y la hora, los *digests* que devuelve el paso 1, el resultado de las comprobaciones y dónde está la copia.

### 10. Volver atrás

**Solo la aplicación.** Si las migraciones son compatibles con la versión anterior, se vuelve a poner la versión de antes en `PROCOMUN_VERSION` y se ejecuta `docker compose up -d`. Los datos creados desde la actualización se conservan.

**Aplicación y base de datos.** Si no son compatibles o los datos han quedado mal, hay que restaurar la copia. **Se pierde todo lo que se haya creado desde que se hizo**, así que lo decide quien aceptó la versión.

```bash
docker compose stop app thumbnailer
docker compose exec -T db dropdb -U procomun procomun
docker compose exec -T db createdb -U procomun procomun
docker compose exec -T db pg_restore -U procomun -d procomun --exit-on-error < copia/base.dump
docker compose run --rm --no-deps -T --entrypoint sh app \
  -c 'find /app/local-data/uploads -mindepth 1 -delete && tar -xzf - -C /app/local-data/uploads' < copia/subidas.tar.gz
```

Después se pone la versión anterior en `PROCOMUN_VERSION`, se arranca y se repite el paso 8.

## Pasar a este modo un servidor de pruebas que ya existe

No afecta a producción, que se instalará desde cero. Un servidor instalado antes de este cambio tiene la base creada por la carga de datos de ejemplo, sin registro de migraciones. Al pasar a `LOAD_SAMPLE_DATA=false`, el migrador compara el esquema con el actual: si coincide, crea el registro y sigue; si no, se detiene sin modificar nada. Hay que probarlo antes con una copia. Los datos y las cuentas de ejemplo que ya estén cargados no se borran solos: hay que retirarlos antes de usar ese servidor en producción.
