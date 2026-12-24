# Guía de Operaciones

Esta guía describe las tareas operativas rutinarias y la resolución de problemas para el administrador del sistema Procomun.

## Procedimientos de Backup y Restauración

### Copia de seguridad de la base de datos
```bash
docker exec -t procomun-db-1 pg_dumpall -c -U procomun > dump_`date +%d-%m-%Y"_"%H_%M`.sql
```

### Copia de seguridad de archivos (Uploads)
Haga un backup del directorio configurado mediante `UPLOAD_STORAGE_DIR`:
```bash
tar -cvf uploads_backup.tar ./local-data/uploads
```

### Restauración
```bash
cat dump_XX.sql | docker exec -i procomun-db-1 psql -U procomun
```

## Monitorización y Health Checks

### Endpoints de Salud
- **API Health Check**: `GET /health` (Retorna 200 si el servidor está vivo).
- **Docker Health Checks**: Configurados para el servicio `db` en `docker-compose.yml`.

### Métricas de Sistema
Se recomienda monitorizar el consumo de CPU y RAM de los contenedores mediante `docker stats` o herramientas de terceros.

## Rotación de Logs

Docker gestiona la rotación de logs de forma nativa mediante el driver `json-file`. Configúrelo en `/etc/docker/daemon.json` para evitar que ocupen todo el espacio en disco:
```json
{
  "log-driver": "json-file",
  "log-opts": {
    "max-size": "10m",
    "max-file": "3"
  }
}
```

### URL de capacidad en los logs (2026-11-03)

En algunas URL el permiso va en la propia URL. Quien lea un log con esas URL enteras puede abrirlas:

- el enlace firmado de un recurso no publicado (#466): `/api/v1/elpx/preview/<hash>/<token>/…`, válido 2 h;
- la miniatura firmada de un recurso no publicado (#512): `/api/v1/thumbnails/signed/<token>/<fichero>`, válida 2 h;
- el `?token=` de la verificación de correo de Better Auth (`/api/auth/verify-email?token=…`);
- el enlace del correo de recuperación de contraseña (#551): `/api/auth/reset-password/<token>?callbackURL=…`, válido 1 h por defecto. El token va en la ruta y se tapa como `:token` en el `access_log` de nginx (ruta y Referer) y en `api_access_logs`. Desde la segunda revisión de #551 el correo ya no lleva esta URL sino `/restablecer?token=…` (estática, no pasa por la API), y esa pantalla sale con `Referrer-Policy: no-referrer` para que sus peticiones no lleven el token en el Referer. La redacción de la ruta se mantiene para quien abra el enlace de Better Auth a mano.

Desde #317, el visor y el HTML del `.elpx` usan `Referrer-Policy: no-referrer`. Los ficheros del paquete siguen llevando la firma en la propia ruta cuando el recurso es privado. La previsualización del editor es local. Se mantiene la ocultación de identificadores de las antiguas rutas de instantáneas en los registros.

**Imagen `frontend` (nginx).** El `access_log` **no registra nunca la query**. Se escribe la ruta pedida y, si había query, el marcador `?:query` en su lugar. Taparla por nombre de parámetro era una carrera perdida (revisión de #524): `?token=A&token=B` dejaba el primero, `?t%6fken=A` no casaba con `token=` aunque Better Auth lo decodifique igual, y al casar primero una ruta sensible el `map` devolvía su resultado sin tocar la query. En la ruta sí se redacta lo que es capacidad: el token del enlace firmado (#466) pasa a `:token` conservando el hash, que dice qué recurso se vio, el de la miniatura firmada (#512) también a `:token`, y el id de la vista previa del editor (#317) a `:previewId`. Son los mismos marcadores que `redactAuditPath` en la API (#536). El Referer pasa por lo mismo, porque el HTML del `.elpx` sale con `Referrer-Policy: same-origin` y sus CSS, JS e imágenes se piden con la URL firmada. Las líneas de petición mal formadas quedan como `-`. Lo comprueba `scripts/nginx-log-redaction.unit.test.ts`, que lee `nginx.conf`, ejecuta sus `map` y cubre el parámetro duplicado, el nombre percent-encoded y la ruta sensible con query.

**Contrapartida.** El `access_log` pierde los parámetros de búsqueda y de paginación. La ruta sí se conserva: los `map` parten de `$request_uri` y no de `$uri`, porque `$uri` es la ruta **después** del `try_files` del SPA y con él cualquier ruta del frontend se registraba como `/index.html`. Si en algún momento hacen falta parámetros concretos para explotación, hay que añadirlos uno a uno a una lista permitida, nunca volver a registrar la query entera.

**Rutas con `%xx`.** nginx decodifica la ruta para elegir la `location` y la API (Hono) enruta sobre la ruta decodificada, así que `/api/v1/elpx/previe%77/<hash>/<token>/…` o `/%61pi/…` llegan al handler con el token válido, pero en `$request_uri` no casaban con la regex y quedaban en claro. Para las peticiones a la API el log parte de `$uri`, la ruta ya decodificada y normalizada (sin `%xx` ni `//`), que es la que ve la API; en `/api/` no hay `try_files` que la cambie. El Referer no tiene versión decodificada, así que falla cerrado: si su ruta trae un `%`, se registra solo el origen y `/:encoded`. Comprobado contra `nginx:alpine` real.

**Rutas no canónicas.** nginx y la API resuelven `..`, `.`, `//` y sus formas `%2e`/`%2f`, y Bun convierte además `\` en `/`. Así, `/x/../api/v1/elpx/preview/<hash>/<token>/…` (enviada con `curl --path-as-is`) o `/api/v1\elpx\preview\<hash>\<token>\…` llegan al handler con el token válido aunque la ruta pedida no case con la regex (segunda revisión de #524). En la API se registra `$uri`, que nginx ya da sin `..`, `.` ni `//`, y se redacta como siempre; si aún trae `\` (o `%5c`), se escribe `/:noncanonical`. Fuera de la API no se intenta normalizar: una ruta pedida con `..`, `.`, `//`, `\`, `%2e`, `%2f` o `%5c` se registra como `/:noncanonical` (más `?:query` si había query). El Referer, que no tiene versión normalizada, falla cerrado igual: con esos segmentos queda el origen y `/:noncanonical`. Se pierde la ruta de esas peticiones, que un navegador no genera (normaliza la URL antes de pedirla). Comprobado con `nginx:alpine` real y una API falsa en Bun: 29 peticiones con `--path-as-is`, ningún secreto en el log.

**Imagen `app` (despliegue canónico, ADR-0021).** No tiene nginx ni escribe las peticiones en stdout. En `api_access_logs` se guarda la ruta sin query. `redactAuditPath` (#536) tapa ahí las mismas capacidades con los mismos marcadores.

**Proxy inverso delante de producción.** Tiene que hacer lo mismo: no registrar la URI ni el Referer en crudo en esas rutas. En nginx, copiar los dos `map` y el `log_format` de `nginx.conf`. En otro proxy o balanceador (Traefik, Caddy, HAProxy, el de la plataforma), quitar del log la ruta y la query de esas rutas, o redactarlas igual. Lo mismo vale para una CDN o un WAF que guarde URL.

**Límite conocido.** El `error_log` de nginx no admite formato. Un fallo con el upstream (502) escribe la petición, la URL del upstream y el Referer enteros. Restringe quién lo lee y guárdalo poco tiempo. El token de recuperación de contraseña no llega ahí (#551): ni el enlace del correo ni el Referer de la pantalla pasan por el proxy con él (desde la tercera revisión el token va en el fragmento `#token=…`, que el navegador no envía). Un proxy inverso delante de la imagen `app` debería poner también `Referrer-Policy: no-referrer` en `/restablecer` (y `/<idioma>/restablecer`). El transporte de log de desarrollo/CI tacha los tokens de los correos; `EMAIL_LOG_LINKS=true` los muestra para probar en local.

## Actualización de la Plataforma (Process of Upgrade)

1. **Obtener última versión**:
   ```bash
   git pull origin main
   ```
2. **Construir nuevas imágenes**:
   ```bash
   docker compose build
   ```
3. **Reiniciar servicios**:
   ```bash
   docker compose up -d
   ```

### Desplegar con las imágenes publicadas (2026-11-24)

`make up-docker` construye las imágenes en la máquina. La del `thumbnailer` instala Chromium y sus bibliotecas del sistema durante la construcción: tarda varios minutos, necesita salida a Internet y en un servidor con la red restringida puede no terminar.

En un servidor es preferible descargar las que publica el CI en cada cambio de `main` (`ghcr.io/intef-proyectos/procomun:main` y `ghcr.io/intef-proyectos/procomun-thumbnailer:main`, públicas):

```bash
git pull origin main
make up-docker-images
```

Equivale a `docker compose pull` seguido de `docker compose up --no-build -d`.

Para un servidor sin el repositorio clonado, `docs/operaciones/instalacion.md` tiene los pasos con el `docker-compose.yml` de `docs/operaciones/despliegue/`.

## Troubleshooting: problemas comunes y soluciones

- **Error de Conexión a DB**: Verifique que el contenedor `db` esté `healthy` con `docker ps`.
- **Fallos en Subida de Archivos**: Compruebe permisos de escritura en `UPLOAD_STORAGE_DIR` y espacio en disco.

## Filtración de un secreto (2026-12-22, #786)

Si se publica una contraseña, un token o una clave, o si GitHub bloquea un envío por ese motivo, sigue [Qué hacer si se filtra un secreto](filtracion-de-secretos.md).

## Gestión de usuarios y roles desde CLI

Utilice la herramienta CLI de administración:
```bash
# Listar usuarios
bun run --filter '@procomun/cli' cli -- user-list

# Crear administrador
bun run --filter '@procomun/cli' cli -- user-create --email admin@midominio.com --name "Admin Local" --role admin --password "mi-pass-seguro"
```

### El registro de auditoría no guarda el token de los enlaces firmados (2026-11-04)

`api_access_logs` guarda la ruta de cada petición a la API (middleware `auditMiddleware`, requisito del ENS). En el enlace firmado de un recurso no publicado (#466) el permiso va en la propia URL, `/api/v1/elpx/preview/<hash>/<token>/…`, así que guardar la ruta entera dejaba el token en la tabla: quien pudiera leerla podía abrir el contenido no publicado mientras el enlace no caducase (2 h).

`redactAuditPath` (`apps/api/src/auth/audit.ts`) cambia el token por `:token` antes de escribir. El hash se conserva, que es lo que dice qué recurso se vio. El marcador es el mismo que usa el `access_log` de nginx (#524), para que las dos fuentes se lean igual.

`c.req.path` no trae la query, así que el `?token=` de la verificación de correo nunca llegó a esta tabla. El mismo helper tapa el resto de URL con permiso en la ruta: la miniatura firmada de un recurso no publicado (#512, `/api/v1/thumbnails/signed/<token>/<fichero>` → `:token`) y la instantánea de la vista previa del editor (#317, `/api/v1/preview/<id>/…` y `/api/v1/preview-session/<id>/…` → `:previewId`, solo si el segmento tiene forma de UUID). No distingue mayúsculas, y como Hono entrega `c.req.path` ya decodificado, una ruta con escapes (`previe%77`) se registra tapada igual. Cuando #317 se rebase, debe quedarse con esta versión de `redactAuditPath` en lugar de la suya.

**Filas anteriores al arreglo.** Las que ya estén guardadas conservan el token. Los tokens caducan a las 2 h, así que las antiguas no sirven para abrir nada, pero conviene no exportar esa columna en crudo.

## Miniaturas generadas en el servidor (2026-11-03, #470, ADR-0046)

Las tarjetas de los paquetes `.elpx` sin `screenshot.png` y sin la imagen `preview` del Procomún antiguo usan una miniatura de su portada. La captura la hace el servicio `thumbnailer` (`apps/thumbnailer/`, Chromium sin interfaz con Playwright) y la encola un bucle dentro de la API. Los listados ya no cargan el paquete en un iframe: mientras un recurso no tiene miniatura se ve el marcador de su tipo.

### Cómo se activa

- `docker compose up -d` levanta `thumbnailer` junto a `app`. La API solo arranca el bucle si tiene `THUMBNAILER_URL` (en `docker-compose.yml`, `http://thumbnailer:3100`). Sin esa variable todo sigue igual, con el marcador por tipo.
- `app` arranca aunque `thumbnailer` no esté: no depende de él en el `docker-compose.yml`. Si la variable está definida y el servicio no responde, las capturas se quedan en cola sin gastar intentos y el registro de la API avisa con `[thumbnails] el servicio thumbnailer no está disponible`; cuando vuelve, lo dice y sigue con la cola.
- `thumbnailer` no publica puertos, solo está en la red interna `thumbnails` (sin salida a Internet), no tiene secretos ni base de datos, corre como usuario sin privilegios con el sistema de ficheros en solo lectura y monta el volumen `uploads` en solo lectura.
- Memoria y CPU: `THUMBNAILER_MEM_LIMIT` (1g por defecto) y `THUMBNAILER_CPUS` (1.0). `THUMBNAILER_CONCURRENCY=2` son dos capturas a la vez; si se sube, hay que subir también la memoria.
- El resto de variables está en `.env.example`.

### Sandbox de Chromium

El contenedor usa `apps/thumbnailer/seccomp-chromium.json` (el perfil seccomp por defecto de Docker más los espacios de nombres de usuario, copia del de Playwright 1.64.1) y conserva solo la capacidad `SYS_CHROOT`. Con eso el sandbox de Chromium funciona sin root.

Si el host no permite espacios de nombres de usuario sin privilegios (por ejemplo, Ubuntu 23.10 o posterior con `kernel.apparmor_restrict_unprivileged_userns=1`), Chromium no arranca: el log de `thumbnailer` dice `Chromium no arranca` y `/health` responde 503. Los trabajos no se pierden: la API los devuelve a la cola sin gastar intentos. Hay dos salidas:

1. Permitir el sandbox en el host (perfil de AppArmor para el contenedor), que es lo recomendable.
2. `THUMBNAILER_CHROMIUM_SANDBOX=false`. Quedan las demás capas: origen opaco por la CSP, todas las peticiones interceptadas desde disco, red interna sin salida, sin secretos y solo lectura.

### Relleno del fondo

Antes, `elpx:screenshots` (#409) marca los paquetes que ya traen `screenshot.png`, que no necesitan captura.

```bash
# Cuántos recursos sin imagen hay y en qué estado está la cola
docker compose exec app bun run apps/cli/src/index.ts elpx:thumbnails --dry-run

# Encolar por tandas; se puede repetir y sigue donde lo dejó
docker compose exec app bun run apps/cli/src/index.ts elpx:thumbnails --limit 5000

# Volver a intentar los fallidos (failed) y las portadas vacías (empty)
docker compose exec app bun run apps/cli/src/index.ts elpx:thumbnails --force
```

El comando solo marca filas como `pending`; las capturas las hace el bucle de la API, de `THUMBNAILER_CONCURRENCY` en `THUMBNAILER_CONCURRENCY`. El estado está en `elpx_projects.thumbnail_status` (`pending`, `processing`, `done`, `empty`, `failed`, `skipped`) y el motivo del último fallo en `thumbnail_error`:

```sql
SELECT thumbnail_status, count(*) FROM elpx_projects GROUP BY 1;
SELECT hash, thumbnail_attempts, thumbnail_error FROM elpx_projects WHERE thumbnail_status = 'failed' LIMIT 20;
```

Un fallo pasajero se reintenta hasta completar `THUMBNAILER_MAX_ATTEMPTS` intentos (por defecto 3, con esperas de 1 y 4 minutos). Un trabajo que se queda en `processing` más de `THUMBNAILER_STALE_AFTER_MS` (la API se reinició a mitad) vuelve a la cola y cuenta como intento.

## Acceso a las miniaturas según el estado editorial (2026-11-03, revisión de #481)

Las miniaturas del almacén (`storageDir/thumbnails/`: la `preview` legacy y la generada) ya no se sirven a cualquiera. Detalle en la adenda 2026-11-03 de ADR-0046.

- `/api/v1/thumbnails/<fichero>` solo responde 200 si el fichero pertenece al menos a un recurso publicado y no borrado. Si no, 404. Cabecera `Cache-Control: public, max-age=3600` (antes, un año e `immutable`).
- Lo no publicado se sirve por `/api/v1/thumbnails/signed/<caducidad>.<firma>/<fichero>`, firmado con `BETTER_AUTH_SECRET` y válido 2 horas, con `Cache-Control: private, no-store`. Cambiar el secreto invalida los enlaces emitidos, igual que los de la vista previa del paquete.
- Al archivar un recurso, su miniatura da 404 desde la petición siguiente. Un navegador o un proxy pueden conservar la copia hasta 1 hora.
- La migración `0021_thumbnail_owner_indexes` añade los índices parciales sobre `resources.thumbnail_url` y `elpx_projects.thumbnail_file` que usa la comprobación.
- Si se despliega con la etapa `frontend` (nginx), `nginx.conf` necesita `location ^~ /api/v1/thumbnails/`: sin ella, la regex de estáticos se queda con los `.jpg` y las miniaturas no llegan a la API.

Para saber por qué una miniatura da 404:

```sql
-- ¿A qué recursos pertenece y en qué estado están?
SELECT r.id, r.editorial_status, r.deleted_at IS NOT NULL AS borrado
FROM resources r
WHERE r.thumbnail_url = '/api/v1/thumbnails/<fichero>'
UNION ALL
SELECT r.id, r.editorial_status, r.deleted_at IS NOT NULL
FROM elpx_projects p JOIN resources r ON r.id = p.resource_id
WHERE p.thumbnail_file = '<fichero>';
```

## Mantenimiento automático de recursos y cuentas (2026-12-14, #664)

Dos formas de ejecutarlo, con la misma lógica y el mismo bloqueo en base de datos:

- **Programador diario en la API** (recomendado): con `MAINTENANCE_SCHEDULER_ENABLED=true`, la API ejecuta la pasada a la hora configurada (`MAINTENANCE_SCHEDULER_HOUR_UTC`, por defecto 02:00 UTC). Varias réplicas pueden tenerlo activo: el índice único parcial de `maintenance_runs` garantiza una sola pasada destructiva a la vez. Un fallo se reintenta tras `MAINTENANCE_SCHEDULER_RETRY_MINUTES` (30) hasta `MAINTENANCE_SCHEDULER_MAX_RETRIES` (3). Está **apagado por defecto**: no se activa en el despliegue sin una decisión explícita.
- **Cron externo o a mano**:

```cron
15 3 * * *  cd /ruta/a/procomun && bun run cli maintenance:run >> /var/log/procomun-maintenance.log 2>&1
```

- Retira los recursos publicados sin visitas en 12 meses (aviso al titular), purga físicamente los borradores vencidos y los registros de baja fuera de retención.
- La eliminación de un recurso borra todos sus datos asociados (versiones, ficheros, valoraciones, favoritos, etiquetas, colecciones y comunidades) y conserva solo una línea de auditoría con identificador, motivo y fecha. Los ficheros compartidos (miniaturas por hash, extracciones reutilizadas) no se borran mientras otra fila los referencie. El borrado de base y el de ficheros se recupera en la pasada siguiente si falla a medias (`maintenance_resource_purges`).
- La baja de cuentas inactivas solo se ejecuta si un administrador la activa en el panel (por defecto está desactivada). Cuando se activa, avisa por correo 30 días antes y solo da de baja al vencer, tras revalidar la cuenta.
- Los datos personales de cualquier cuenta con baja lógica se suprimen 30 días después de la baja (ADR-0051), la haya hecho quien la haya hecho.
- `bun run cli maintenance:run --dry-run` cuenta candidatos sin cambiar nada ni enviar correos.
- La puesta en producción de referencia se configura en el panel (`maintenance_launch_date`) o con `PRODUCTION_LAUNCH_DATE`. Sin ella no se retira nada por inactividad.
- Cada pasada deja un registro en `maintenance_runs` con recuentos, sin nombres ni correos. Una sola pasada a la vez; una caída se marca abandonada a las 6 horas sin latido, y una pasada abandonada ya no puede seguir purgando ni dando de baja.

## Runners de GitHub Actions (2026-12-22, #789)

Todos los workflows corren en runners de GitHub (`ubuntu-latest`). Se ha retirado la variable `USE_SELFHOSTED_RUNNER`, que permitía mandarlos a una máquina propia.

- **Por qué existía.** En octubre de 2026 el repositorio era privado y Actions estaba bloqueado por la facturación (#490, #559).
- **Por qué se retira.** El repositorio es público: con la variable en `true`, el código de una PR enviada desde cualquier fork se habría ejecutado en la máquina propia. Además, los runners estándar de GitHub son gratuitos en los repositorios públicos.
- **Control.** `scripts/check-workflow-runners.unit.test.ts` falla si algún job usa otra etiqueta o la calcula con una expresión.
- **PR desde forks.** Desde el 2026-12-22 los workflows de cualquier colaborador externo necesitan aprobación de alguien con permiso de escritura (Settings → Actions → General → «Require approval for all external contributors»). Antes solo se pedía a quien contribuía por primera vez. Antes de aprobar hay que leer el diff, sobre todo los cambios en `.github/` y en los scripts que ejecuta el CI.

Si alguna vez vuelve a hacer falta un runner propio, tendría que atender solo `push` a `main` y nunca `pull_request`, ser efímero, estar aislado de la red interna y pertenecer a un grupo restringido a este repositorio. Es una decisión nueva: hay que documentarla y cambiar el test.
