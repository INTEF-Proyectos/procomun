# Validación — Apertura segura de archivos `.elpx`

* Fecha: 2026-06-14
* ADR: [ADR-0026](../../negocio/decisiones/0026-apertura-segura-elpx.md)

## Pruebas automatizadas

Nuevo: `apps/api/src/services/elpx-safe-extract.unit.test.ts` (20 tests). Cubre:

| Requisito | Caso de prueba | Resultado |
|-----------|----------------|-----------|
| R1.1 zip slip | `isUnsafeZipEntry` acepta normales / rechaza `..`, `/abs`, `a\b`, `scheme://`, vacío | ✅ |
| R1.1 zip slip | `inspectZipEntries` rechaza entrada `../evil.txt` | ✅ |
| R1.2 symlink | `readZipCentralDirectory` detecta symlink por modo Unix; `inspectZipEntries` lo rechaza | ✅ |
| R1.2 symlink | `assertExtractionContained` rechaza symlink en el árbol extraído | ✅ |
| R1.3 zip bomb | rechazo por nº de entradas, por tamaño descomprimido y por ratio de compresión | ✅ |
| R1.4 contención | `assertExtractionContained` acepta árbol normal | ✅ |
| R1.5 rollback | `safeExtractElpx` con zip slip lanza error, borra destino y no escribe en el padre | ✅ |
| R1 (feliz) | `safeExtractElpx` extrae un `.elpx` válido | ✅ |
| R2.1 origen opaco | `elpx-processor.unit.test.ts`: la CSP del HTML contiene `sandbox` + `allow-scripts` y NO `allow-same-origin` | ✅ |

## Evidencia de ejecución

```
bun run check-test-files
→ All tracked TypeScript source files have an accepted test file.

bun test (elpx-safe-extract + elpx-processor + elpx-fixtures + elpx-generator)
→ 72 pass, 0 fail, 285 expect() calls

bun run test:unit (suite completa)
→ 484 pass, 0 fail, 1415 expect() calls — 59 files

bun run check-coverage
→ Coverage de líneas: 90.46% ✅ (>= 90%)
   apps/api/src/services/elpx-safe-extract.ts → 100.00% líneas
   apps/api/src/services/elpx-processor.ts    → 100.00% líneas

bun run lint (biome)
→ sin incidencias
```

## Verificación manual sugerida

1. `bun run dev:api` y subir un `.elpx` legítimo: se extrae y se sirve igual que antes.
2. `curl -I http://localhost:PORT/api/v1/elpx/{hash}/index.html` → la cabecera `Content-Security-Policy` incluye `... sandbox allow-scripts ...` sin `allow-same-origin`.
3. En el navegador, abrir un preview y comprobar en DevTools que el documento del iframe reporta origen `null` (opaco), manteniendo la interactividad del contenido.

## Embeds (vídeos/PDF) — addendum (ADR-0027)

```
bun test elpx-embed-policy.unit.test.ts        → política sobre los 4 embeds reales de remote-embeds.elpx
bun test use-elpx-embed-relay.unit.test.ts     → autenticación por identidad + invariante same-origin
bun test EmbedModal.unit.test.tsx              → ramas vídeo/PDF del player
bun test elpx-processor.unit.test.ts           → inyección del shim antes de </head> + ruta /embed-shim.js
bun run test:unit                              → 509 pass, 0 fail
bun run check-coverage                         → 90.13% ✅; elpx-embed-policy.ts 100% líneas
```

Verificación manual (realizada en navegador, dev): en la ficha de `remote-embeds.elpx` el embed de YouTube aparece como fachada "▶ Ver contenido externo"; al activarse, el relay valida la identidad de la ventana (`event.source`) y abre el modal con el player `youtube-nocookie`, que reproduce el vídeo. El documento del `.elpx` mantiene `window.origin === "null"` (origen opaco).

Nota CORS (ADR-0027): bajo origen opaco los scripts propios del paquete se piden cross-origin (`Origin: null`). Se sirven con `Access-Control-Allow-Origin: *` y `crossorigin="anonymous"` en sus `<script>` para que carguen en modo CORS; sin esto, el dev server de Vite los bloquea (`[Vite] Cross-origin requests for classic scripts...`). Verificado: `jQuery`/`bootstrap` cargan y el shim ejecuta.

## Estado

Requisitos R1.1–R1.5, R2.1–R2.4 y R3.1–R3.2 (extracción + origen opaco) y reproducción segura de embeds (ADR-0027): **cumplidos** y validados con `bun test` en verde.

## 2026-12-19 · Verificación de #317

El flujo propuesto en [ADR-0048](../../negocio/decisiones/0048-migracion-bridge-medios-compartido-exelearning.md) sustituye el diálogo del apartado anterior.

| Caso | Resultado |
| --- | --- |
| Ficha, «Ver online» e inserción | El curso conserva el origen `null`. El vídeo ocupa el hueco del curso y desaparece al cambiar de página. Los enlaces se abren sin acceso a la ventana de origen. |
| Acceso | La envoltura comprueba la misma ruta y la misma firma que el HTML. Una ruta privada sin firma no abre el visor. Se conservan las comprobaciones del historial. |
| Importación | Con `DOCUMENT_LOAD_ERROR` el portal deja «Guardar» desactivado. Si falta `projectImported: true` en la carga de un recurso existente, se cancela la exportación y se avisa de que hay que actualizar el editor. |
| Guardado | Se lee el ZIP de eXe con descriptor. Un archivo rechazado o un error al registrar la versión conserva la entrega anterior. Un reintento correcto genera la versión 2. |
| Editor | Con 4.0.1 y 4.0.6 se mantienen el visor y la descarga. Con el editor compatible se abre la pestaña en la página seleccionada. Ni la lectura de la ficha ni la reproducción cargan el editor. |

Para repetir los casos automáticos con el portal de pruebas y sus datos iniciales, ejecutar desde la raíz.

```sh
bun test apps/api/src/services/elpx apps/api/src/routes/elpx-content apps/api/src/routes/exelearning-editor apps/api/src/routes/admin/elpx apps/thumbnailer/src/package-files
bunx --bun playwright test e2e/tests/public/elpx-embed-facade.e2e.ts e2e/tests/public/elpx-nested-frame.e2e.ts e2e/tests/author/elpx-editor.e2e.ts --project=chromium --workers=1
```

Playwright simula los mensajes del editor en CI. El guardado de la segunda versión usa la API y un paquete real del repositorio. Los proveedores externos no son necesarios para esas pruebas.

### Prueba local con el editor y contenido reales

Se usaron el [corpus fd5ac00](https://github.com/ateeducacion/elpx-test-corpus/tree/fd5ac008db858b8ebf141086d8bd9f0b4149a272/corpus/valid) y el [editor 3e83b85](https://github.com/ateeducacion/exelearning/commit/3e83b8585981a25411cf6bc9107c3e7eed830f8c) en Chromium, Firefox y WebKit.

- Se importaron 23 archivos válidos. En cada motor se recorrieron 82 páginas y se comprobaron los 51 tipos del paquete completo. Se cotejaron 243 archivos de recursos con los originales. El recuento de páginas comprueba la carga y la presencia de los iDevices, sin resolver cada actividad.
- En `preview-isolation.elpx` (Signal Studio) se verificaron los scripts del texto y el estilo, el audio de 440 y 880 Hz, las respuestas de verdadero o falso y la ordenación. Se reprodujo YouTube en «Streaming», también al separar la vista previa. Se guardó, se volvió a abrir y se probó la descarga de Web, SCORM, IMS y EPUB. Los cuatro archivos se podían abrir, pero les faltaba el estilo personalizado de la actividad.
- Con TUS habilitado para `.elpx`, un MP4 de 211 390 440 bytes permitió reproducción y salto al 80 %. Se comprobó el estado 206 al principio, en el centro y al final, y 416 fuera del archivo. Una petición multipart directa desde Chromium con un paquete de 212 159 017 bytes, sin abrir el editor, recibió HTTP 413 con la configuración predeterminada de Bun 1.5.0 y conservó la versión anterior. Con `API_MAX_REQUEST_BODY_BYTES=268435456`, la misma petición multipart obtuvo HTTP 200 y creó la versión 2.
- Las versiones antiguas de sitio web externo y adjuntos del corpus pueden registrar errores al buscar un marco sustituido o acceder al editor padre. Al guardar `all-idevices.elpx` con el editor compatible, sus 57 páginas se recorrieron sin excepciones de JavaScript. La política siguió bloqueando el marco remoto directo y la biblioteca de GeoGebra de terceros.

### Comprobación tras corregir la importación y la exportación

Con la interfaz compilada del portal y el [editor 6917798](https://github.com/ateeducacion/exelearning/commit/6917798f8a1e42444e6f5d96fdc05946653e2821) se repitieron estas pruebas en Chromium, Firefox y WebKit.

- La ficha no pidió el editor hasta elegir un formato. Los 12 paquetes de Web, SCORM, IMS y EPUB conservaron los bytes del CSS, del JavaScript, de `theme/config.xml` y del vídeo de Signal Studio. Se comprobó el índice de cada ZIP, las referencias desde la primera página y los manifiestos de IMS, SCORM y EPUB.
- Ante un fallo simulado de la API al guardar, el editor siguió abierto. El reintento real creó la versión 2 y los dos scripts siguieron funcionando al volver a abrirla.
- Con un MP4 de 209 715 200 bytes se reprodujo el vídeo en la pestaña separada y se saltó al 80 %. El guardado real con el límite HTTP de 256 MiB creó una nueva versión en cada motor. El MP4 dentro del ZIP guardado conservó la misma huella SHA-256. Tras reabrir el recurso se recibieron los primeros 32 bytes mediante HTTP 206.
- Con el MP4 de 211 390 440 bytes, el editor rechazó el proyecto y envió `DOCUMENT_LOAD_ERROR`. El botón «Guardar» quedó desactivado, no se envió ninguna petición de guardado y se conservó la huella del archivo original.
- Se repitió el recorrido de los 23 paquetes. En cada motor se cargaron las 82 páginas con origen `null`, sin errores HTTP en las rutas ELPX, y se verificaron los 51 tipos de iDevice. Por separado se cotejaron 243 archivos de 11 paquetes con los originales. Se reprodujeron las excepciones de los dos iDevices antiguos citados arriba. En las 57 páginas de `all-idevices.elpx` guardado con el editor nuevo no aparecieron excepciones. Siguieron bloqueados el marco directo y el script externo de GeoGebra.
- YouTube se reprodujo en «Ver online» y en la pestaña separada del editor. En las seis reproducciones no hubo solicitudes al proveedor antes del clic. El tiempo de reproducción avanzó, el reproductor coincidió con el rectángulo reservado y el proveedor no recibió la URL del curso como referencia. Al montar el curso en la pestaña separada, `window.opener` ya era `null`.
- Si falla la consulta de configuración, la ficha conserva el visor y omite la exportación. Se comprobó también con el editor ausente y con las distribuciones 4.0.1 y 4.0.6. Una respuesta del editor que no confirma la importación no permite reemplazar el recurso.

Como control de compatibilidad se ejecutaron también las [cuatro pruebas de integración del editor](https://github.com/ateeducacion/exelearning/blob/ece9fd3d4eb606e1705ad79b9c789fde6494951c/test/e2e/playwright/specs/embedding-import-static.spec.ts) en los tres motores. El arranque sin archivo indicó `projectImported: false` y permitió abrir uno después mediante `OPEN_FILE`. Los otros casos cubren el guardado tras importar, el rechazo tras una descarga fallida y la exportación con el estilo del paquete.

## 2026-12-20 · Confirmación del guardado en #317

Se instaló el mismo ZIP estático de eXeLearning `3f85d4795` (SHA-256 `3d8c898c6528689af9776fbfeb9f06dc9be03633e47895a3189579620f2f27d7`) en dos instancias locales. Se probó primero el portal `b9dd1dd73` sin cambios y después la adaptación de este borrador.

- En Chromium, Firefox y WebKit, ambas instancias abrieron Signal Studio y mostraron el borrador sin escribir en el servidor, en el editor y en otra pestaña. Un error 503 dejó intacta la versión 1. El reintento creó solo la versión 2. Se verificaron el contenido, el estilo y los archivos enlazados de las exportaciones Web, SCORM, IMS y EPUB.
- Con la adaptación, el editor siguió indicando cambios tras el 503. Se retuvo la respuesta del reintento y se editó de nuevo. La confirmación de la versión 2 mantuvo abierto el editor con cambios pendientes. Tras guardar otra vez, al reabrir la versión 3 se recuperaron ambas ediciones.
- Los 17 casos de Playwright pasaron en los tres motores. Incluyen el atajo de teclado, mensajes atrasados o repetidos y un ZIP vacío. El control de cobertura registró un 93,37 % de líneas. Se ejecutaron aparte las 189 pruebas de integración con PostgreSQL 17, incluidas las 69 omitidas con PGlite.

### Recuperación del guardado y editor compartido

El ZIP de pruebas `v0.0.0-pr55.20261220.3` corresponde al [editor b02ee9961](https://github.com/ateeducacion/exelearning/commit/b02ee9961f95c7bc052bde25f94fd3009994663d). Su SHA-256 es `c3774c8a9bc060ad0197291e35b72d80634a5dbe0ef39001054e109870eaf354`.

- Pasaron 110 casos del portal real en Chromium, Firefox, WebKit y dos perfiles móviles emulados. Incluyen 45 comprobaciones de edición con el editor simulado. Al agotarse los 60 segundos de exportación, el autor pudo reintentar sin cerrar el editor. La respuesta antigua se descartó.
- Una subida en curso siguió bloqueando el botón de guardado al avanzar el reloj dos minutos. Al perder la respuesta de la API se pidió comprobar la versión antes de reintentar. Al perder solo la confirmación del editor, la versión 2 se conservó sin repetir la petición.
- Con el ZIP real y Signal Studio se comprobó en los tres motores de escritorio la recuperación tras un 503, la conservación de cambios posteriores al guardado y la exportación a Web, SCORM, IMS y EPUB.

## Editor compartido del 21 de diciembre de 2026

Se instaló el ZIP `v0.0.0-viewer.20261221.153c82e92` del [editor 153c82e92](https://github.com/ateeducacion/exelearning/commit/153c82e92849002ed0c6e60c3213511f5eced329) en la API local. El archivo, con la carpeta `static/`, tiene SHA-256 `e6164e1c5928155eca77e4cc2992ff4ec7548b5558bfa721aa90d1e868eb3620`. Coincidieron los 3.353 ficheros del editor. La vista previa del editor comparte la preparación del documento con eXeViewer. El portal sigue sirviendo el contenido publicado por HTTP.

En Chromium, Firefox y WebKit se abrió Signal Studio con el editor real y la interfaz compilada del portal. En la vista previa y la pestaña independiente el origen fue opaco. Los scripts del texto y del tema se ejecutaron dentro del curso. Tras simular un 503, el editor conservó los cambios y permitió reintentar. Se modificó el documento durante el siguiente guardado y se pudo recuperar esa edición al abrir la tercera versión. También se verificó el atajo de guardado en Chromium.

La ficha se mostró sin cargar el editor. Al pedir una exportación se obtuvieron los archivos Web, SCORM, IMS y EPUB en los tres motores.

## Editor actualizado y bloqueo editorial

El 21 de diciembre de 2026 se incorporó `main` hasta [eb57c8078](https://github.com/INTEF-Proyectos/procomun/commit/eb57c8078a1786e85f4a8b70a497c03ae34f2696). Mientras el recurso está en revisión, las rutas de subida, guardado y generación de ELPX devuelven 403 al autor. Las tres comprueban el bloqueo antes de procesar el paquete. El autor puede volver a editar al retirar el recurso de revisión.

Se comprobó la distribución `v0.0.0-viewer.20261221.e67cb4423` del [editor e67cb4423](https://github.com/ateeducacion/exelearning/commit/e67cb4423ab419542679adf05cf2c18dfc93d9e2). El SHA-256 del ZIP fue `cbbabae7735c810c1e0c24c7eaeec2f2d29033b3ccf58fb87dac379843636a76`. Los 3.355 ficheros instalados en la API coincidieron con la distribución. El visor publicado conserva su ruta HTTP y funciona sin instalar el editor.

Se repitieron con Signal Studio la importación con el tema del paquete, la vista previa aislada dentro del editor y en otra pestaña, la recuperación tras un 503, la edición durante el guardado y la apertura de la tercera versión. Pasaron en Chromium, Firefox y WebKit, al igual que las exportaciones Web, SCORM, IMS y EPUB.

Las pruebas de navegador esperan a que el perfil confirme la sesión antes de navegar al editor. Así se evita que en WebKit se cancele esa consulta y se produzca una redirección tardía al inicio de sesión. Los diez casos del editor y del bloqueo en revisión pasaron en Chromium, en Firefox y en tres ejecuciones consecutivas de WebKit, sin ampliar los tiempos de espera.

## Visor y paquetes históricos

El 22 de diciembre de 2026 se instaló en limpio el editor de pruebas [`v0.0.0-viewer.20261222.332ab3620`](https://github.com/ateeducacion/exelearning/commit/332ab362000c28cbafd77d6fc48ce9ec8faafcf0). El SHA-256 del ZIP utilizado fue `cd5270fac21e5e5ac8c521d3dfc94a8a57f8c70d6bde6112b03c0a75dc55b465`. La distribución de producción sigue dependiendo de la versión publicada.

- Pasaron 3.313 pruebas unitarias, 434 de interfaz y 193 de integración con PostgreSQL 17.
- Pasaron 17 casos de navegador en cada motor (Chromium, Firefox y WebKit). Una web de otro origen que inserta el curso público con referencia de origen recibe un único visor. El documento del autor conserva el origen opaco. La página siguiente recibe el progreso del curso y al recargarlo se descarta. El almacenamiento del portal no cambia.
- Con Signal Studio se comprobó la importación, la vista previa en el editor y en otra pestaña, la recuperación tras un error 503, la edición durante el guardado y la apertura posterior. Se validaron los doce archivos exportados a web, SCORM, IMS y EPUB. En WebKit se usó un perfil temporal persistente para probar los archivos en IndexedDB. El proveedor de vídeo se simuló en este recorrido.
- El guardado admite los nombres con `?` presentes en la copia de trabajo y rechaza los añadidos. Se verificó que un rechazo conserva la versión anterior. La subida de adjuntos por tus sigue siendo independiente de la importación en el editor.

## Progreso al seguir enlaces

El 22 de diciembre de 2026 se instaló en limpio [`v0.0.0-viewer.20261222.2c898860f`](https://github.com/ateeducacion/exelearning/commit/2c898860fe048e2d1071ce689b7a1d7ba298a069). El SHA-256 del ZIP es `911714059a862173729b4d09d67396cb46ac0b0cc11679ce76f8f1e2a2a329c1`.

- En la ficha y en «Ver online», un enlace `?q=curso` abre la misma página con la nueva consulta y conserva la actividad. Recargarla descarta ese progreso. Los enlaces `mailto:` y `tel:` mantienen su destino. Antes de corregir las rutas, el caso fallaba en los tres motores y en ambos modos.
- Pasaron 3.315 pruebas unitarias, 434 de interfaz y 193 de integración con PostgreSQL 17.
- Pasaron 20 pruebas por motor en Chromium, Firefox y WebKit. En los perfiles móviles emulados de Chrome y Safari pasaron las siete pruebas del visor público en cada uno.
- Con Signal Studio se comprobó que un error 503 permite reintentar el guardado y que escribir mientras se guarda mantiene el editor abierto con los cambios pendientes. En cada motor se volvió a abrir el proyecto y se exportó a web, SCORM, IMS y EPUB.

## Vídeo dentro de la actividad

El 23 de diciembre de 2026 se actualizaron los ficheros del visor a la biblioteca 1.2.0-rc.3. La guía de instalación sigue apuntando al editor `2c898860f` hasta que se publique la distribución siguiente.

- Se abrió un juego de preguntas con vídeo de YouTube exportado a web. Al empezar la partida, el vídeo se reprodujo dentro del área de vídeo del juego y no en un reproductor aparte. Se comprobó con Chrome en la ficha, la edición, el historial de versiones y «Ver online»; con Firefox, en «Ver online»; y con WebKit, en la ficha. En WebKit sin interfaz hubo que pulsar el botón de reproducción que ofrece el visor, porque ese motor no deja iniciarla sola.
- El botón de pantalla completa del juego funcionó en los tres motores y el vídeo siguió en su sitio. Los marcos del curso ya llevaban `allowfullscreen` y no se cambiaron.
- En «Ver online» se cargaron los reproductores de `geo.dailymotion.com` y de la Mediateca sin que la política de la página los bloqueara.
- Pasaron 3.315 pruebas unitarias y 434 de interfaz. De las 193 de integración pasaron 124. Las otras 69 necesitan PostgreSQL o un Chromium para las capturas y se omitieron.
- Pasaron las siete pruebas de navegador del visor en Chromium, Firefox y WebKit.
