# Diseño — Apertura segura de archivos `.elpx`

* Fecha: 2026-06-14
* ADR: [ADR-0026](../../negocio/decisiones/0026-apertura-segura-elpx.md)

## A. Extracción endurecida

Nuevo módulo `apps/api/src/services/elpx-safe-extract.ts`.

### Flujo de `safeExtractElpx(filePath, extractPath, limits?)`
1. Leer los bytes del `.elpx`.
2. `inspectZipEntries(buf, limits)` — **antes de tocar el disco**:
   * `readZipCentralDirectory(buf)` localiza el End-Of-Central-Directory y recorre las cabeceras del directorio central (`PK\x01\x02`), extrayendo por entrada: nombre, tamaño comprimido, tamaño descomprimido y si es symlink (modo Unix `S_IFLNK` en los 16 bits altos de los atributos externos cuando el host es Unix). ZIP64 → fail-closed.
   * Por cada entrada: `isUnsafeZipEntry(name)` (traversal/absoluta/backslash/esquema/vacío) y rechazo de symlinks.
   * Límites: `maxEntries`, `maxTotalUncompressed`, `maxCompressionRatio` (`DEFAULT_ELPX_EXTRACT_LIMITS`).
3. Extraer con `unzip -o`.
4. `assertExtractionContained(extractPath)` — recorre el árbol, rechaza symlinks (`lstat`) y verifica con `realpath` que cada ruta queda dentro del destino.
5. `try/catch` global: ante cualquier fallo, `rm -rf extractPath` (rollback) y re-lanzar.

`processElpxUpload` (`elpx-processor.ts`) sustituye el `Bun.spawn(["unzip", ...])` directo por `safeExtractElpx`. El contrato `ElpxProcessResult` no cambia.

### Decisiones de diseño
* **Parseo propio del directorio central** en vez de parsear texto de `unzip -l`: robusto, independiente de locale, y permite detectar symlinks y tamaños sin descomprimir.
* **Doble defensa** (pre-inspección + contención post-extracción), igual que el plugin Moodle.
* **Sin dependencias nuevas**: se mantiene `unzip` del sistema.

## B. Renderizado con origen opaco

### Servidor — `apps/api/src/routes/elpx-content.ts`
A la CSP de las respuestas HTML se añade:
```
sandbox allow-scripts allow-popups allow-forms allow-popups-to-escape-sandbox
```
Sin `allow-same-origin`. La directiva `sandbox` en la CSP fuerza origen opaco incluso si el `.elpx` se abre directamente (no solo embebido).

### Cliente — iframes de preview
Se retira `allow-same-origin` de los iframes que muestran contenido de autor:
`ResourceCard.tsx`, `HomeDataIsland.tsx`, `CatalogIsland.tsx`, `PublicCollectionsIsland.tsx`, `catalog-controller.ts`, `ResourceDetailIsland.tsx` (preview) y `EditarPage.tsx` (preview). Se conserva `allow-scripts` para la interactividad.

### Excepción consciente
El iframe del **editor eXeLearning** (`editorUrl`/`iframeRef` en `ResourceDetailIsland.tsx`) es código first-party y usa un puente `postMessage` para exportar; no se sandboxea con origen opaco. Al no haber SCORM, ningún preview necesita ese puente.

## Por qué "no hay SCORM" simplifica
En Moodle, el tracking SCORM exige un puente `postMessage` same-origin entre el contenido y el LMS, lo que dificulta el origen opaco. Procomún no hace tracking SCORM en el render, así que los previews pueden ser opacos sin perder funcionalidad.

## C. Reproducción de embeds (vídeos/PDF) — addendum (ADR-0027)
El origen opaco se hereda por los iframes anidados, así que los embeds de YouTube/Vimeo/PDF del autor se rompen. Solución **promote-to-parent** simplificada (fachada + player en modal), sin reintroducir `allow-same-origin` en el contenido:
- **Shim** `apps/api/static/elpx/embed-shim.js`, inyectado por `elpx-content.ts`: dentro del iframe opaco sustituye los embeds por una fachada clicable que hace `postMessage` al padre.
- **Política** `apps/frontend/src/lib/elpx-embed-policy.ts` (`classifyEmbed`): valida (rechaza userinfo/no-https y **vídeo same-origin**), canonicaliza proveedores conocidos. Modo abierto.
- **Relay + modal** `apps/frontend/src/hooks/use-elpx-embed-relay.ts` + `apps/frontend/src/islands/catalog/EmbedModal.tsx` (reusa `Dialog.tsx`), montado en `ResourceDetailIsland`. Autentica por identidad de ventana. El player carga la URL del proveedor con su propio origen, aislado por SOP.

## 2026-12-19 · Visor compartido y edición local (#317)

[ADR-0048](../../negocio/decisiones/0048-migracion-bridge-medios-compartido-exelearning.md) actualiza el flujo de reproducción del apartado C.

| Contexto | Quién presenta el curso | Cómo se sirve |
| --- | --- | --- |
| Ficha, edición e historial | `ElpxViewer` | HTML con origen opaco en la ruta publicada o firmada que ya corresponde al usuario. |
| Ver online y Ponlo en tu web | Documento fijo de la API con `?visor` | Primero comprueba el acceso y la ruta. El marco conserva la misma dirección sin el parámetro. |
| Cambios pendientes y pestaña separada | Editor compatible | Previsualización local con la navegación de eXe. No se envía el proyecto a Procomún para verlo. |
| Miniatura | Servicio de captura | Política equivalente sin descargas ni conexión al portal. |

El módulo `visor.js` observa los marcos del curso. La API incorpora al HTML el script hijo antes de los scripts del tema, sin escribir en el paquete. El reproductor del portal abre los vídeos al pulsar y los retira al navegar. La URL directa del HTML conserva el aislamiento, pero necesita un anfitrión para reproducir los vídeos externos. Para actualizar una inserción antigua, volver a copiar «Ponlo en tu web».

El portal solo habilita el guardado y la exportación de un recurso existente si el marco del editor confirma la importación con `DOCUMENT_LOADED` y `projectImported: true`. Si recibe `DOCUMENT_LOAD_ERROR` o falta la confirmación, conserva el original. Al exportar, también retira el marco oculto. La entrega de los bytes al portal no confirma el guardado. Si la API falla, el editor sigue abierto y permite reintentar.

Al exportar desde la ficha se utiliza un marco temporal con `usePackageTheme`. El estilo viaja en el ZIP sin instalarse en la biblioteca del usuario. En la edición interactiva se conserva la pregunta de instalación.

La subida manual y el guardado del editor usan la misma extracción. Se valida el directorio central y se cuenta el tamaño al descomprimir. El ZIP de eXe puede marcar el [descriptor de datos](https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT) solo en la cabecera local. Se admite esa diferencia si los campos locales están a cero y coinciden la firma del descriptor, el CRC y ambos tamaños con el índice. Se rechaza `?` en nombres nuevos. Los ficheros ya extraídos siguen disponibles con `%3F`.

La extracción válida aporta tanto los metadatos como el contenido servido. La API confirma la nueva versión y el adjunto en una transacción antes de retirar una copia anterior sin referencias. Un fallo conserva la versión previa y permite reintentar. Se mantiene la retirada del sello al intentar cambiar el contenido (#420).

## 2026-12-22 · Inserciones antiguas y nombres con `?` (#317)

Una inserción externa que apunta al inicio del curso y envía la referencia de la página de origen recibe el mismo visor que «Ponlo en tu web». Así los enlaces pasan por el visor sin conceder al paquete permiso para abrir ventanas. Sin referencia, el enlace explícito con `?visor` sigue siendo la opción compatible.

La subida de un paquete nuevo rechaza los nombres con `?`. Al guardar desde el editor solo se conservan las rutas que ya estaban en la copia de trabajo. La importación de recursos históricos conserva esos nombres. Véase [ADR-0026](../../negocio/decisiones/0026-apertura-segura-elpx.md).
