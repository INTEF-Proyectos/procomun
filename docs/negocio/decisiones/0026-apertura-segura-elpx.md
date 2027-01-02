# ADR-0026 Apertura segura de archivos `.elpx` (extracción endurecida y renderizado con origen opaco)

* Estado: Aceptado
* Fecha: 2026-06-14
* Agentes Implicados: [@.agents/skills/seguridad-privacidad-legal, @.agents/skills/backend-api-servicios, @.agents/skills/frontend-ux-accesibilidad, @.agents/skills/qa-validacion]

## Contexto y Problema

Un archivo `.elpx` es un paquete ZIP de eXeLearning que contiene HTML, JavaScript, CSS y recursos producidos por el autor del contenido. En Procomún ese contenido es **no confiable**: cualquier persona con permiso de creación puede subir un `.elpx`, y cualquier visitante lo verá. Al revisar el flujo actual frente al análisis de `articulo-seguridad-exelearning` (cuya tesis es que el riesgo no es ejecutar JavaScript de autor, sino ejecutarlo **con el mismo origen autenticado** de la plataforma) y a la implementación de referencia del plugin Moodle `mod_exelearning` (`classes/local/zip_utils.php`), se detectaron dos problemas:

**A. Extracción/apertura insegura del ZIP.** `processElpxUpload` (`apps/api/src/services/elpx-processor.ts`) extraía con `unzip` directo, sin defensa propia:
* Sin validación de nombres de entrada → **zip slip / path traversal** (`../../etc/...`, rutas absolutas, esquemas `file://`).
* Sin rechazo de **symlinks** maliciosos (un enlace dentro del archivo puede convertir escrituras/lecturas posteriores en operaciones de ruta arbitraria).
* Sin límites de **tamaño descomprimido, número de entradas ni ratio de compresión** → **zip bomb** / agotamiento de disco.

**B. Ejecución del contenido de autor con origen real.** La respuesta HTML del `.elpx` (`apps/api/src/routes/elpx-content.ts`) no incluía la directiva `sandbox` en su CSP, y el frontend embebía las vistas previas con `sandbox="allow-scripts allow-same-origin"` en múltiples sitios. La combinación `allow-scripts` + `allow-same-origin` **anula el sandbox**: el JavaScript del autor se ejecuta con el origen real, donde residen las cookies de sesión de `better-auth`, abriendo la puerta a acciones autenticadas en nombre del visitante.

A diferencia de Moodle, Procomún **no realiza tracking SCORM en el render**, por lo que no necesita el puente `postMessage` same-origin que en aquel caso complica el aislamiento. Esto simplifica la mitigación del renderizado a **origen opaco directo**.

## Opciones Consideradas

* **Opción 1 — Mantener el estado actual:** confiar en el `unzip` del sistema y en los iframes con `allow-same-origin`. Descartada: deja abiertos zip slip, symlink, zip bomb y ejecución same-origin.
* **Opción 2 — Defensa en profundidad (elegida):** endurecer la extracción (validación de entradas, rechazo de symlinks, límites anti zip-bomb, contención post-extracción) **y** aislar el renderizado con origen opaco (directiva `sandbox` en la CSP servida + retirada de `allow-same-origin` de los iframes de preview).
* **Opción 3 — Sustituir `unzip` por un descompresor JavaScript puro (p. ej. `fflate`):** daría control total del proceso de inflado sin lanzar subprocesos. Anotada como posible evolución futura; por ahora se mantiene `unzip` precedido de inspección propia del directorio central del ZIP para no introducir dependencias nuevas.

## Decisión

Se adopta la **Opción 2** (defensa en profundidad A + B).

**A. Extracción endurecida.** Nuevo módulo `apps/api/src/services/elpx-safe-extract.ts`:
* `isUnsafeZipEntry(name)` — port de `zip_utils.php::is_unsafe_zip_entry`: rechaza nombre vacío, backslash, ruta absoluta, esquema `scheme://` y traversal `..`.
* `readZipCentralDirectory` / `inspectZipEntries` — leen el **directorio central del ZIP** (sin descomprimir) para validar nombres, detectar symlinks por el modo Unix de los atributos externos y aplicar límites (`maxEntries`, `maxTotalUncompressed`, `maxCompressionRatio`) **antes** de tocar el disco.
* `assertExtractionContained(dir)` — port de `assert_extraction_contained`: tras extraer, recorre el árbol, rechaza cualquier symlink y verifica con `realpath` que todo quedó dentro del destino.
* `safeExtractElpx(filePath, extractPath)` — orquesta inspección → extracción → contención, con **rollback** del destino ante cualquier fallo. `processElpxUpload` pasa a usarlo.

**B. Renderizado con origen opaco (no hay SCORM).**
* Servidor: se añade `sandbox allow-scripts allow-popups allow-forms allow-popups-to-escape-sandbox` (sin `allow-same-origin`) a la CSP de las respuestas HTML en `elpx-content.ts`. La directiva `sandbox` en la CSP fuerza origen opaco aunque el contenido se abra en una pestaña nueva.
* Cliente: se retira `allow-same-origin` de todos los iframes que muestran **contenido de autor** (preview en `ResourceCard`, `HomeDataIsland`, `CatalogIsland`, `PublicCollectionsIsland`, `catalog-controller`, `ResourceDetailIsland` y la previsualización de `EditarPage`). El iframe del **editor eXeLearning** (código first-party, con su puente `postMessage` de exportación) queda intacto de forma consciente.

## Consecuencias

### Positivas
* Zip slip, symlink y zip bomb quedan mitigados con validación previa + contención posterior y rollback.
* El JavaScript de autor sigue ejecutándose (la interactividad de los iDevices se preserva), pero con **origen opaco**: aunque el contenido ejecute scripts, no puede leer ni usar la sesión autenticada de la plataforma.
* La directiva `sandbox` en la CSP protege incluso si la vista del `.elpx` se abre directamente, no solo embebida.
* Inspección del ZIP sin dependencias nuevas; se reutiliza la lógica probada del plugin de Moodle.

### Negativas / Riesgos
* Pequeño coste de rendimiento por la inspección previa del directorio central y el barrido post-extracción.
* Los límites anti zip-bomb (`DEFAULT_ELPX_EXTRACT_LIMITS`) deben mantenerse y ajustarse si aparecen paquetes legítimos muy grandes.
* No se soportan archivos ZIP64 (fail-closed); eXeLearning no los genera, pero queda documentado como limitación.
* El iframe del editor first-party conserva `same-origin` por necesidad funcional; es una excepción consciente y acotada a código propio.

## Notas de Implementación

* Punto de extensión de extracción: `safeExtractElpx` en `apps/api/src/services/elpx-safe-extract.ts`; límites por defecto en `DEFAULT_ELPX_EXTRACT_LIMITS` (5 000 entradas, 500 MiB, ratio 500), configurables por parámetro.
* Punto de extensión de renderizado: la cabecera `Content-Security-Policy` en `apps/api/src/routes/elpx-content.ts`.
* Validación (regla 14): tests en `apps/api/src/services/elpx-safe-extract.unit.test.ts` (zip slip, symlink, zip bomb por número/tamaño/ratio, contención y rollback) y aserción de la directiva `sandbox` en `elpx-processor.unit.test.ts`. Verificar con `bun test`.
* Evolución futura: evaluar la Opción 3 (`fflate`) para eliminar el subproceso `unzip`.

## Adenda 2026-10-14 — sin `frame-ancestors` ni `X-Frame-Options` en el HTML del paquete (#379, #381, #391)

**Problema.** El HTML del `.elpx` se servía con `frame-ancestors 'self'`. Ese documento es origen opaco (sandbox sin `allow-same-origin`). Cuando el paquete anida otro HTML propio en un iframe (el reproductor `cargaSonidoHTML5.html` de eXeLearning en #379, la diapositiva de #391, el «cuadro gris» de #381), el ancestro del hijo es ese origen opaco. Chromium y WebKit no casan un ancestro opaco con ninguna fuente: bloquean el hijo con `'self'`, con el origen explícito y también con `*`. Solo Firefox acepta `*`. Lo mismo pasa con `X-Frame-Options: SAMEORIGIN`, que `nginx.conf` añadía a todo `/api/`. Comprobado en Chrome 155 con los paquetes reales de #379 y #391: el hijo solo carga si la respuesta no lleva `frame-ancestors` ni `X-Frame-Options`.

**Decisión.** Se quita `frame-ancestors` de `ELPX_HTML_CSP` (`apps/api/src/routes/elpx-content.ts`) y `/api/v1/elpx/` tiene su propio `location` en `nginx.conf`, sin `X-Frame-Options`. El resto de rutas conserva sus cabeceras. El `sandbox` no cambia: sigue sin `allow-same-origin`. La previsualización de versiones históricas (`admin/versions.ts`) usa la misma CSP; en `nginx.conf` sigue bajo `location /api/`, con `X-Frame-Options`, porque solo se libera `/api/v1/elpx/`. La imagen publicada (etapa `app`, Bun sin nginx) no añade `X-Frame-Options` en ninguna ruta.

**Por qué el riesgo es bajo.**
* El contenido es público: cualquiera puede verlo o descargarlo. Enmarcarlo fuera no expone nada nuevo.
* Se ejecuta en origen opaco, así que su JavaScript no lee la sesión ni el almacenamiento de Procomún, lo enmarque quien lo enmarque.
* La cookie de sesión es `SameSite=Lax` (`apps/api/src/auth/cookie-config.ts`): no viaja en un iframe de otro sitio, de modo que el clickjacking sobre una vista autenticada no tiene sesión que usar. La previsualización histórica de administración enmarcada desde fuera responde sin sesión.
* «Ponlo en tu web» necesita justo esto: con `'self'` el iframe en webs de terceros también quedaba bloqueado.

**Largo plazo.** La solución de fondo es la opción 3 de la [ADR-0027](0027-reproduccion-segura-embeds-elpx.md): servir los `.elpx` desde un origen separado sin cookies y quitar el sandbox.

**Validación.** `e2e/tests/public/elpx-nested-frame.e2e.ts` monta un paquete sintético con un HTML que anida otro en el visor de la ficha y comprueba que el hijo carga (falla con `'self'` y con `*`). `apps/api/src/routes/public-version-access.unit.test.ts` comprueba sobre la app completa que ni la ruta pública ni la previsualización histórica devuelven `frame-ancestors` ni `X-Frame-Options`.

## Adenda 2026-10-27 — el contenido por hash mira el estado del recurso (#466)

**Problema.** `/api/v1/elpx/<hash>/` servía el paquete sin mirar el estado editorial. Un enlace guardado antes de despublicar un recurso, o de devolverlo a borrador, seguía abriendo el contenido.

**Por qué no basta con la sesión.** Se comprobó en Chromium con un iframe `sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"` y esta misma CSP `sandbox`, con la cookie `SameSite=Lax`. La cookie solo viaja en la petición del documento inicial, que la lanza la página padre. No viaja en nada de lo que pide el documento de origen opaco: CSS, imágenes, scripts con y sin `crossorigin`, iframes hijos ni la navegación a otra página del paquete. Exigir sesión rompería la vista previa del autor. Una cookie aparte con `SameSite=None` tampoco sirve: los scripts con `crossorigin="anonymous"` no llevan credenciales desde un origen opaco.

**Decisión.**
* Recurso publicado: `/api/v1/elpx/<hash>/` se sirve igual que antes, también para «Ponlo en tu web».
* Cualquier otro estado, o un hash sin proyecto: esa URL responde 404, con sesión o sin ella.
* Quien puede ver el recurso recibe un enlace firmado `/api/v1/elpx/preview/<hash>/<caducidad>.<firma>/`. La firma es un HMAC-SHA256 de hash + caducidad con el secreto de better-auth (`BETTER_AUTH_SECRET`) y caduca a las 2 horas. Lo emiten solo las rutas que ya comprueban el acceso: la ficha (`canViewResource`), `GET /api/admin/resources/:id/elpx`, el historial de versiones y las respuestas de subida y guardado del editor. Las URL relativas del paquete se reescriben con ese prefijo, de modo que los subrecursos y las subpáginas llevan el permiso sin cookies.
* El enlace firmado no se ata al usuario. Es un permiso al portador limitado a un hash y a 2 horas.
* La ficha solo muestra «Ponlo en tu web» en recursos publicados.
* Sigue bajo `location ^~ /api/v1/elpx/` de `nginx.conf`, sin `X-Frame-Options`, y con la misma CSP `sandbox`.

**Implementación.** `apps/api/src/elpx/preview-token.ts` (firma, verificación y `elpxPreviewUrlForStatus`), `apps/api/src/routes/elpx-content.ts` (comprobación del estado y ruta `/preview/:hash/:token/*`) y `getElpxResourceStatusByHash` en `packages/db/src/repository/elpx-projects.ts`.

**Fuera de alcance.** La vista previa de versiones históricas (`/api/admin/resources/:id/versions/:vid/preview/`) sigue dependiendo de la cookie de sesión. Por lo comprobado, en Chromium sus subrecursos no la llevan. Se trata en #482.

**Validación.** `apps/api/src/routes/elpx-content-access.unit.test.ts` (borrador y revisión dan 404 por la URL estable; la autora, el curator y el admin reciben un enlace firmado que sirve el HTML, el CSS y las subpáginas sin cookies; un token alterado o de otro hash da 404; lo publicado no cambia) y `apps/api/src/elpx/preview-token.unit.test.ts` (caducidad, otro hash, otro secreto, firma alterada).

## Adenda 2026-11-03 — la vista previa histórica usa el enlace firmado (#482)

**Problema.** La vista previa de una versión histórica (`/api/admin/resources/:id/versions/:vid/preview/`) autorizaba con la cookie de sesión en cada petición. Como se comprobó en #466, en el iframe de origen opaco la cookie solo viaja en la petición del documento inicial. El HTML cargaba, pero sus CSS, scripts, imágenes y subpáginas respondían 401. Además, el documento quedaba bajo `location /api/` de `nginx.conf`, con `X-Frame-Options`, que bloquea los iframes hijos del paquete (adenda 2026-10-14).

**Decisión.**
* La ruta de administración sigue siendo la URL que da el historial y sigue comprobando el acceso con la sesión (`requireManageableResource`, la versión pertenece al recurso y tiene vista previa). Ya no sirve el contenido: responde `302` al enlace firmado `/api/v1/elpx/preview/<hash>/<token>/` de la adenda 2026-10-27, con `Cache-Control: no-store`. Sin acceso responde 403 o 404 y no redirige.
* El token se firma al abrir la vista previa, no al listar el historial: no caduca aunque la página lleve horas abierta y el listado no reparte un token por cada versión.
* El enlace firmado sirve también un hash histórico. El token solo lo emiten rutas que ya comprueban el acceso. La URL estable `/api/v1/elpx/<hash>/` sigue sin servir hashes históricos (#323).
* Consecuencia: un enlace firmado de la versión vigente sigue abriéndose hasta que caduca (2 h) aunque se suba una versión nueva. Antes respondía 404 en cuanto pasaba a histórica.
* El contenido se sirve desde `location ^~ /api/v1/elpx/`, con la misma CSP `sandbox` y sin `X-Frame-Options`, como la vista previa de la versión vigente. Los iframes hijos del paquete dejan de quedar bloqueados por esa cabecera (no se ha comprobado con un e2e).

**Implementación.** `handleHistoricalPreview` en `apps/api/src/routes/admin/versions.ts` y `handleSignedPreview` en `apps/api/src/routes/elpx-content.ts`, que deja de rechazar los hashes históricos.

**Validación.** `apps/api/src/routes/version-preview-access.unit.test.ts` (nuevo): la autora, el curator y el admin abren la vista previa con sesión solo en la primera petición y cargan sin cookies, sobre la app completa, el CSS, el script, la imagen y la subpágina (rojo → verde: respondían 401). Sin acceso, el historial y la vista previa dan 403 sin redirigir. Sin sesión, la ruta no redirige. El hash histórico sigue en 404 por la URL estable y con un token alterado. `public-version-access.unit.test.ts` pasa a esperar la redirección.

## Adenda 2026-12-22 — inserciones externas y archivos históricos (#317)

**Problema.** Las inserciones publicadas antes de [ADR-0048](0048-migracion-bridge-medios-compartido-exelearning.md) apuntan al paquete sin el visor que tramita los enlaces externos. Además, algunos recursos anteriores a la validación portable llevan un signo de interrogación en el nombre de un archivo y no se podían volver a guardar.

**Decisión.**

- El visor y el HTML del curso mantienen el aislamiento sin permisos para abrir ventanas. Tras comprobar la publicación del recurso, la entrada pública del curso usa el visor si la solicita un marco externo con referencia de origen. Sus marcos y los enlaces del curso usan `no-referrer`, de modo que no se anida otro visor al volver al inicio. Las cabeceras solo seleccionan la presentación. Ningún permiso depende de ellas.
- Las páginas que omiten la referencia o los navegadores sin metadatos de navegación pueden volver a copiar «Ponlo en tu web» para pedir el visor explícitamente con `?visor`. Las vistas firmadas mantienen el contrato anterior.
- El editor puede guardar las rutas con `?` ya presentes en la copia de trabajo. Se comprueban antes de crear la versión dentro de la transacción. No se lee el directorio anterior si todos los nombres son portables. Una nueva entrega por la ruta de subida devuelve el nombre que se debe corregir. La importación histórica y la generación de miniaturas conservan las rutas antiguas.
- La subida de adjuntos por tus sigue conservando un archivo que no se puede procesar como adjunto sin vista previa y deja constancia en el registro.

**Pruebas.** Se comprueban la elección del visor, el aislamiento de la navegación, el rechazo de altas y cambios de ruta y la conservación del historial si falla el guardado.
