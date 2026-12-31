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

`release.yml` no construye nada. Pone la etiqueta de versión a la imagen `sha-<commit>` que ya pasó las pruebas y comprueba que el *digest* es el mismo. Así, lo que se prueba en preproducción es exactamente lo que llega a producción.

Como la imagen no se vuelve a construir, sus metadatos conservan el commit y no el número de versión. Lo que identifica una versión es el *digest*: el de la imagen instalada tiene que ser el que figura en su release.

## Publicar una versión

1. Elegir un commit de `main` con `CI Pipeline` en verde y probar en preproducción su imagen `sha-<commit>`.
2. Etiquetarlo: `git tag -a v1.2.3 <commit> -m "v1.2.3"` y `git push origin v1.2.3`.
3. El workflow `Release` etiqueta las imágenes y deja una release en borrador con el commit, los *digests* y los cambios desde la versión anterior.
4. Completar las notas, sobre todo las migraciones y los pasos manuales, y publicar el borrador cuando la versión esté aceptada.

### Si el workflow se detiene

Antes de etiquetar nada, `release.yml` consulta en el registro las dos imágenes:

| Qué responde el registro | Qué hace |
|---|---|
| La versión no existe | La etiqueta. |
| Ya existe con el mismo *digest* | La deja como está. |
| Ya existe con otro *digest* | Se detiene sin etiquetar ninguna. |
| No responde, da un error o la respuesta no es válida | Se detiene sin etiquetar ninguna. |

Las dos etiquetas se crean una detrás de otra, no a la vez. Si falla la segunda, `procomun` queda con la versión y `procomun-thumbnailer` no. Una versión a medias no se despliega. Cuando se resuelva la causa, se repite el workflow (`gh run rerun <run> --failed`): etiqueta solo lo que falta y, si la release ya existe, no la duplica ni cambia sus notas.

El registro permite mover etiquetas a mano a quien tenga permiso de escritura, y el workflow no puede impedirlo. Por eso los *digests* se comparan otra vez antes de desplegar.

## Instalar la primera versión

Para `v1.0.0` en un servidor sin datos. No hay copia previa ni versión anterior a la que volver.

1. **Probar en preproducción** la imagen `sha-<commit>` del commit elegido, instalada desde cero con los mismos pasos que producción, y hacer las comprobaciones del [paso 9](#9-comprobar). Anotar los *digests* de las dos imágenes:
   ```bash
   docker buildx imagetools inspect ghcr.io/intef-proyectos/procomun:sha-<commit> --format '{{.Manifest.Digest}}'
   docker buildx imagetools inspect ghcr.io/intef-proyectos/procomun-thumbnailer:sha-<commit> --format '{{.Manifest.Digest}}'
   ```
2. **Etiquetar** ese commit como `v1.0.0` ([Publicar una versión](#publicar-una-versión)) y comprobar que los *digests* del borrador de la release son los anotados.
3. **Registrar la aceptación** ([paso 5](#5-registrar-la-aceptación)) y publicar la release.
4. **Instalar** con la [guía de instalación](instalacion.md#despliegue-en-un-servidor-con-las-imágenes-publicadas-2026-11-24), con `REF=v1.0.0` y `PROCOMUN_VERSION=1.0.0`. Antes de `docker compose up -d`, comparar los *digests* descargados como en el [paso 6](#6-preparar-la-ventana). La base se crea vacía, con las migraciones aplicadas y sin datos de ejemplo.
5. **Crear la primera cuenta de administración**, entrar con ella y comprobar el servidor ([paso 9](#9-comprobar)):
   ```bash
   docker compose exec app bun run apps/cli/src/index.ts user:create \
     --role admin --email <correo> --name "<nombre>" --password '<contraseña>'
   ```
   Hace falta que la versión incluya la corrección de #808: antes, esta orden no creaba la cuenta en PostgreSQL.
6. **Hacer una primera copia y restaurarla** ([paso 7](#7-parar-y-hacer-la-copia-definitiva)) antes de abrir la plataforma, volver a arrancar con `docker compose start app` y **registrar el despliegue** ([paso 10](#10-registrar-el-despliegue)).

Si algo falla antes de que haya datos, se corrige y se repite la instalación. Desde que entran datos reales, cualquier cambio sigue el recorrido de actualización.

## Actualizar un servidor

Las órdenes se ejecutan en la carpeta del `docker-compose.yml` de `docs/operaciones/despliegue/`. La versión instalada en los ejemplos es la `1.2.2` y la de destino, la `1.2.3`.

**Producción sigue funcionando durante los pasos 1 a 6.** Solo se para en la ventana de mantenimiento, que va del paso 7 al 9.

### 1. Saber qué versión hay

```bash
docker compose images
docker inspect "$(docker compose ps -q app)" \
  --format '{{.Config.Image}} {{index .Config.Labels "org.opencontainers.image.revision"}}'
docker image inspect "$(docker inspect "$(docker compose ps -q app)" --format '{{.Config.Image}}')" \
  --format '{{index .RepoDigests 0}}'
```

La primera línea de `docker inspect` da la imagen configurada y el commit; la segunda, el *digest*. Lo mismo vale para `thumbnailer`. En las imágenes anteriores a este cambio, el commit que sale es el de la imagen base, no el de Procomún.

### 2. Elegir la versión y revisar qué cambia

Leer las notas de la release y anotar sus dos *digests*. Revisar si cambian `docker-compose.yml`, `seccomp-chromium.json` o las variables de entorno respecto a la versión instalada.

Comparar también las migraciones (`git diff v1.2.2 v1.2.3 -- packages/db/migrations`) y anotar si se puede volver atrás:

- **Solo añade** tablas, columnas opcionales o índices: la versión anterior suele seguir funcionando con el esquema nuevo. Hay que probarlo en preproducción.
- **Borra, renombra o transforma datos**: la versión anterior puede fallar. Volver atrás exige restaurar la copia.

El proyecto no tiene migraciones inversas.

### 3. Hacer una copia para el ensayo

Con producción en marcha:

```bash
COPIA=copia-ensayo
mkdir -m 700 "$COPIA" &&
docker compose exec -T db pg_dump -U procomun -Fc procomun > "$COPIA/base.dump" &&
docker compose run --rm --no-deps -T --entrypoint tar app \
  -czf - -C /app/local-data/uploads . > "$COPIA/subidas.tar.gz" &&
cp .env docker-compose.yml seccomp-chromium.json "$COPIA/" &&
echo "Copia hecha" || echo "LA COPIA HA FALLADO"
```

La copia de la base de datos es coherente aunque haya gente usando la plataforma. La de las subidas se hace un poco después y puede no coincidir del todo: quizá incluya un fichero que la base aún no conoce o le falte uno recién borrado. Para ensayar basta; para volver atrás en producción, no.

Si sale `LA COPIA HA FALLADO`, los ficheros que haya en la carpeta no sirven. Hay que borrarla y repetir.

La copia tiene datos personales y secretos. Se guarda fuera del servidor, con acceso restringido, y se trata conforme a la normativa de protección de datos también en preproducción.

### 4. Validar en preproducción

1. Instalar la versión que hay ahora en producción y cargar `base.dump` y `subidas.tar.gz` con las órdenes de [restaurar la copia](#aplicación-y-base-de-datos). Preproducción conserva su propio `.env` y su `docker-compose.yml`.
2. Hacer los pasos 6 a 9 como si fuera producción y medir cuánto tardan.
3. Ensayar la [vuelta atrás](#volver-atrás), también con la restauración completa.
4. Volver a la versión de destino y hacer las pruebas de aceptación. Las funcionales: los recorridos principales y los cambios que trae la versión. Las de operación: registros sin errores, miniaturas, espacio en disco y copia.

### 5. Registrar la aceptación

Antes de tocar producción se anota: versión, commit y *digests*, resultado de preproducción, quién la acepta, quién la despliega, fecha y si la vuelta atrás exige restaurar la copia. Por ahora acepta y despliega Juanda, y se registra en la aplicación interna de gestión de proyectos.

### 6. Preparar la ventana

**Acordar la fecha y la duración, y avisar.** La ventana incluye la parada, la copia definitiva y su comprobación, el cambio de versión con sus migraciones y las comprobaciones. Al tiempo medido en preproducción hay que sumarle el de una restauración completa, por si hace falta.

**Descargar las imágenes antes**, sin cambiar `.env`. Los contenedores en marcha no se tocan:

```bash
PROCOMUN_VERSION=1.2.3 docker compose pull app thumbnailer
docker image inspect ghcr.io/intef-proyectos/procomun:1.2.3 --format '{{index .RepoDigests 0}}'
docker image inspect ghcr.io/intef-proyectos/procomun-thumbnailer:1.2.3 --format '{{index .RepoDigests 0}}'
```

Si los *digests* no son los anotados, no seguir. Comprobar también que hay espacio para la copia (`df -h .`) y no borrar las imágenes de la versión instalada: hacen falta para volver atrás.

Si la versión trae otro `docker-compose.yml` u otro `seccomp-chromium.json`, dejarlos preparados en otra carpeta.

### 7. Parar y hacer la copia definitiva

Aquí empieza la ventana. Con la aplicación parada nadie puede escribir, y la base de datos y las subidas corresponden al mismo momento:

```bash
docker compose stop app
```

Repetir las órdenes del [paso 3](#3-hacer-una-copia-para-el-ensayo) con `COPIA=copia-1.2.2`. Esta copia guarda también el `.env` y el `docker-compose.yml` anteriores.

Una copia sin restaurar no está comprobada. Se restaura en una base aparte y se comparan los totales:

```bash
docker compose exec -T db dropdb -U procomun --if-exists comprobacion &&
docker compose exec -T db createdb -U procomun comprobacion &&
docker compose exec -T db pg_restore -U procomun -d comprobacion --exit-on-error < "$COPIA/base.dump" &&
tar -tzf "$COPIA/subidas.tar.gz" > /dev/null &&
echo "Copia legible" || echo "LA COPIA NO SIRVE"
for base in procomun comprobacion; do
  docker compose exec -T db psql -U procomun -d "$base" -tAc \
    'SELECT (SELECT count(*) FROM resources), (SELECT count(*) FROM "user")'
done
docker compose exec -T db dropdb -U procomun --if-exists comprobacion
```

Tiene que salir `Copia legible` y dos líneas de totales iguales. Después, llevar la copia fuera del servidor. Si algo falla, no seguir: [la copia definitiva falla](#la-copia-definitiva-falla-o-no-se-puede-comprobar).

### 8. Cambiar de versión

Poner `PROCOMUN_VERSION=1.2.3` en `.env` y, si cambian, copiar los ficheros preparados en el paso 6. Después:

```bash
docker compose up -d
docker compose logs -f app
```

Con `LOAD_SAMPLE_DATA=false`, que es el valor por defecto de este fichero, la aplicación aplica las migraciones pendientes y luego arranca. Desde ese momento la plataforma vuelve a admitir cambios. Si el proxy puede limitar el acceso al equipo hasta terminar el paso 9, es preferible: así una restauración no pierde nada.

### 9. Comprobar

- `docker compose ps`: los tres servicios en marcha, sin reinicios.
- `docker compose logs app`: aparece `Migraciones al día.` y no hay errores.
- `curl -fsS https://<dirección>/health` devuelve `{"status":"ok"}`.
- Los *digests* que da el paso 1 son los de la release.
- A mano: portada, búsqueda, ficha de un recurso con su `.elpx`, inicio de sesión y una miniatura.

Si todo está bien, abrir el acceso y avisar de que el servicio está restablecido. Aquí termina la ventana.

### 10. Registrar el despliegue

Añadir al registro del paso 5 la versión desplegada, el inicio y el fin de la ventana, los *digests* que devuelve el paso 1, el resultado de las comprobaciones, las incidencias y dónde está la copia. Si hubo que volver atrás, también se anota.

## Si algo falla en la ventana

Antes de cambiar nada, guardar el registro: `docker compose logs app > fallo.log`.

### La copia definitiva falla o no se puede comprobar

Producción no ha cambiado: solo está parada. Se vuelve a poner en marcha tal como estaba y se deja la actualización para otro día:

```bash
docker compose start app
docker compose ps
curl -fsS https://<dirección>/health
```

La plataforma tarda unos segundos en responder.

Se usa `start` y no `up -d`. `start` arranca el contenedor que ya existía, con su imagen y su configuración. `up -d` lee `.env` y `docker-compose.yml`: si ya se habían cambiado, crearía el contenedor de la versión nueva y aplicaría sus migraciones sin tener copia.

### Falla una migración

La aplicación no arranca y en el registro aparece `Fallo al migrar`. Docker la reinicia una y otra vez, así que lo primero es pararla:

```bash
docker compose stop app
```

Las migraciones pendientes se aplican todas en una sola transacción. Si falla una, no se aplica ninguna y la base queda como estaba. Basta con volver atrás [solo la aplicación](#solo-la-aplicación). Si las notas de la versión pedían además pasos manuales sobre los datos, hay que restaurar la copia.

### La aplicación no arranca

Si en el registro aparece `Migraciones al día.`, las migraciones ya están aplicadas y el fallo es otro. Pararla con `docker compose stop app`. Si es un error de configuración, corregirlo y repetir `docker compose up -d`. Si no, [volver atrás](#volver-atrás).

### Falla una comprobación posterior

Si el fallo es grave, parar la aplicación cuanto antes con `docker compose stop app`: lo que se cree mientras tanto se perdería al restaurar. Después, [volver atrás](#volver-atrás). Si es leve, quien aceptó la versión decide si se queda y se anota.

## Volver atrás

Hay dos formas y no son equivalentes:

| | Cuándo | Qué pasa con los datos nuevos |
|---|---|---|
| Solo la aplicación | La versión anterior funciona con el esquema nuevo (paso 2, ensayado en el 4), o la migración falló y no se aplicó | Se conservan |
| Aplicación y base de datos | El esquema nuevo no es compatible con la versión anterior, o los datos han quedado mal | **Se pierde todo lo creado desde la copia** |

Si el esquema no es compatible, no hay que arrancar la versión anterior sin restaurar: puede dar errores o guardar datos incorrectos aunque `/health` responda bien.

### Solo la aplicación

Recuperar los ficheros anteriores y arrancar:

```bash
COPIA=copia-1.2.2
cp "$COPIA/.env" "$COPIA/docker-compose.yml" "$COPIA/seccomp-chromium.json" . &&
docker compose up -d
```

Después, repetir el [paso 9](#9-comprobar).

### Aplicación y base de datos

Lo decide quien aceptó la versión. Si ha entrado algún dato desde la actualización, parar la aplicación y hacer antes otra copia (paso 3, con `COPIA=copia-descartada`), para poder consultarlo.

```bash
COPIA=copia-1.2.2
docker compose stop app thumbnailer &&
docker compose exec -T db dropdb -U procomun --if-exists procomun &&
docker compose exec -T db createdb -U procomun procomun &&
docker compose exec -T db pg_restore -U procomun -d procomun --exit-on-error < "$COPIA/base.dump" &&
docker compose run --rm --no-deps -T --entrypoint sh app \
  -c 'find /app/local-data/uploads -mindepth 1 -delete && tar -xzf - -C /app/local-data/uploads' < "$COPIA/subidas.tar.gz" &&
echo "Copia restaurada" || echo "LA RESTAURACIÓN HA FALLADO"
```

Si falla, no arrancar la aplicación: corregir la causa y repetir el bloque entero. Cuando salga `Copia restaurada`, recuperar los ficheros anteriores y arrancar como en [solo la aplicación](#solo-la-aplicación).

## Pasar de PostgreSQL 17 a 18

Solo afecta a un servidor con la base de datos en Docker instalado antes de #837. Con el `docker-compose.yml` nuevo y los datos de la 17, `db` se detiene con el error `in 18+, these Docker images are configured…` y no modifica nada.

1. Con el `docker-compose.yml` **anterior**, parar la aplicación, hacer la copia y comprobarla como en el [paso 7](#7-parar-y-hacer-la-copia-definitiva), con `COPIA=copia-pg17`. No seguir sin `Copia legible` y los totales iguales, y sin tener la copia fuera del servidor.
2. Borrar los contenedores y el volumen de la base. **El volumen no se puede recuperar**: desde aquí los datos solo están en la copia. No usar `down -v`, que borraría también las subidas.
   ```bash
   docker compose down
   docker volume ls --filter name=pgdata      # ver el nombre exacto
   docker volume rm <proyecto>_pgdata
   ```
3. Poner el `docker-compose.yml` nuevo con las contraseñas y direcciones del anterior, crear la base y restaurar:
   ```bash
   docker compose up -d --wait db &&
   docker compose exec -T db pg_restore -U procomun -d procomun --exit-on-error < "$COPIA/base.dump" &&
   docker compose up -d
   ```
4. [Comprobar](#9-comprobar) como en cualquier actualización.

Para volver a la 17, repetir los pasos 2 y 3 con el `docker-compose.yml` de la copia. Se pierde lo creado desde entonces.

Si la base se creó con los datos de ejemplo, mantener `LOAD_SAMPLE_DATA=true`: al restaurar una copia, PostgreSQL reescribe algunas restricciones y el migrador no reconoce el esquema.

En un equipo de desarrollo, si los datos no importan, basta con el paso 2 y `make up-postgres`.

## Pasar a la imagen sin root

Solo afecta a un servidor con subidas hechas antes de #859. La aplicación ya no se ejecuta como `root` y sus ficheros antiguos sí son de `root`. Sin este paso no arranca y en el registro sale `No se puede escribir en /app/local-data/uploads`.

Con la aplicación parada y el `docker-compose.yml` nuevo:

```bash
docker compose run --rm --no-deps --user root --cap-add CHOWN --entrypoint chown app \
  -R bun:bun /app/local-data/uploads
docker compose up -d
```

Si las subidas están en una carpeta del servidor y no en un volumen de Docker, la carpeta tiene que ser del usuario 1000: `chown -R 1000:1000 <carpeta>`.

Para volver a una versión anterior no hay que deshacer nada: `root` puede leer y escribir esos ficheros.

## Pasar a este modo un servidor de pruebas que ya existe

No afecta a producción, que se instalará desde cero. Un servidor instalado antes de este cambio tiene la base creada por la carga de datos de ejemplo, sin registro de migraciones. Al pasar a `LOAD_SAMPLE_DATA=false`, el migrador compara el esquema con el actual: si coincide, crea el registro y sigue; si no, se detiene sin modificar nada. Hay que probarlo antes con una copia. Los datos y las cuentas de ejemplo que ya estén cargados no se borran solos: hay que retirarlos antes de usar ese servidor en producción.
