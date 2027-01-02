# Lectura de paquetes .elpx

## 2026-12-24 · Límites al leer content.xml y al extraer

Qué cambia, además de los límites de ADR-0026, que siguen igual:

- Al servir una página de un paquete antiguo, los datos de los iDevices (#431) se leen recorriendo el texto de `content.xml`, sin montar su árbol. Los que se ponen en una página no suman más que el propio archivo ni más de 2 MiB.
- `content.xml` ocupa como máximo 32 MiB (`MAX_CONTENT_XML_BYTES`). Se comprueba al inspeccionar el ZIP, antes de extraer. Un paquete ya guardado que lo supere se sigue viendo, sin esos datos.
- Una ruta del paquete tiene como máximo 20 niveles de carpetas (`isUnsafeZipEntry`).
- El tiempo de reescribir las direcciones de una página o de una hoja de estilos crece solo con su tamaño, también si una etiqueta o un `url()` queda sin cerrar. Cuando las direcciones llegan a 2 MiB, el resto se queda relativo.
- Un HTML o un CSS de más de 4 MiB (`MAX_REWRITTEN_BYTES`) se sirve como está, sin leerlo entero.
- Al subir o guardar un paquete se lee entero, como en `/analyze`, antes de retirar el anterior. Si no se admite, la respuesta es 400 con el motivo y el recurso conserva el que tenía. Tampoco se retira si se supera la cuota.

En 316 cursos reales, el `content.xml` más grande ocupa 6,7 MB, el HTML más grande 0,6 MB y ninguna ruta pasa de 6 niveles. Las direcciones de una página suman como máximo 46.278 caracteres (75.951 en la vista previa firmada) y los datos de sus iDevices, 189.739.

Comprobado con el código anterior y con el nuevo:

- El `content.xml` de 316 cursos reales y 39 paquetes completos (17 de prueba del repositorio y 22 de demostración que genera `seed`) se procesan con el mismo resultado.
- Una página por paquete con todos sus iDevices, cada uno con su tipo real (355 páginas, 438 iDevices recuperados), sale idéntica byte a byte. También los 1.679 archivos HTML y CSS distintos de los 316 cursos.
- 576 páginas con el HTML real de los iDevices salen idénticas byte a byte, y las expresiones que reescriben direcciones dan lo mismo en 4.016 archivos HTML y CSS de paquetes completos.
- Las pruebas nuevas de cada límite fallan con el código anterior. Las de las formas de escribir los datos (CDATA, entidades, referencias numéricas, atributos) pasan con los dos.

## 2026-12-27 · Exportaciones desde la ficha

La ficha usa el cliente del editor de eXeLearning. Una importación sin confirmar, una respuesta vacía, un formato distinto o un plazo agotado liberan el botón sin generar el archivo ni contar la descarga. Cancelar descarta la respuesta pendiente. Una exportación válida genera una sola descarga.

- `bunx playwright test e2e/tests/author/elpx-editor.e2e.ts` pasó en Chromium, Firefox y WebKit. Son 14 casos por navegador con los mensajes del editor simulados. Cubren también la escritura pendiente y la confirmación perdida al guardar.
- `make check-exelearning-editor` pasó con la distribución estática de [eXeLearning 423dc8271](https://github.com/ateeducacion/exelearning/commit/423dc8271b57895b552db4c70554ca82e026ba05). Se comprobó que la copia de `EmbeddingClient.js` coincide byte a byte.
- El procesador del servidor lee los metadatos de `propiedades.elpx` y `really-simple-test-project.elpx`. La ficha ya no necesita los lectores anteriores del navegador.

Las versiones anteriores del editor sin manifiesto conservan los recursos para la generación de paquetes. La edición y la exportación desde la ficha requieren el editor compatible.

Además, con el editor instalado y una respuesta local que servía Signal Studio, la ficha generó un ZIP Web de 67 archivos en cada navegador. Se comprobaron las tres páginas, una sola petición de registro y la retirada del marco. Con un marco de tamaño cero, WebKit avisaba de un ciclo de redimensionado del título. El marco ahora reserva espacio para el diseño y permanece oculto. Las tres repeticiones en WebKit terminaron sin ese aviso.

## 2026-12-27 · Actualización del editor

Con el ZIP de [eXeLearning 64ab1e892](https://github.com/ateeducacion/exelearning/commit/64ab1e892d09b55e01c49e11b74c76b979683acd) se repitieron los 42 casos de la ficha con mensajes simulados y las tres exportaciones Web de Signal Studio. Chromium, Firefox y WebKit generaron un ZIP de 67 archivos y tres páginas cada uno. La ficha registró una sola descarga por exportación.

La optimización de descargas concurrentes pertenece al editor de eXeLearning. Procomún sigue abriendo el paquete localmente y conserva sus permisos y su registro de descargas.

## 2026-12-27 · Verificación de la caché del editor

Con [eXeLearning 675d88ee6](https://github.com/ateeducacion/exelearning/commit/675d88ee60fd9df162c4269ff656a911ff7e5b88) pasaron los 42 casos de la ficha con mensajes simulados y las tres exportaciones Web de Signal Studio. Chromium, Firefox y WebKit generaron un ZIP de 67 archivos con las tres páginas del recurso. La ficha registró una sola descarga en cada navegador.

## 2026-12-28 · Importación y exportación con el editor actualizado

Se verificó la instalación de [eXeLearning 8f2ca8c46](https://github.com/ateeducacion/exelearning/commit/8f2ca8c46712e82287ba9ded59c2dda1d380804c) tras los ajustes de importación y reproducción. Pasaron 42 casos de la ficha con mensajes simulados. Con el editor real, Chromium, Firefox y WebKit exportaron las tres páginas de Signal Studio en un ZIP Web de 67 archivos y la ficha registró una sola descarga por navegador.

## 2026-12-29 · Compatibilidad con el cliente compartido

El editor y el cliente de [eXeLearning d7d78d97f](https://github.com/ateeducacion/exelearning/commit/d7d78d97f03a555b5cc7aa2d1bc00a68ec42b091) conservan el origen de Procomún por defecto. Pasaron los 42 casos de la ficha con mensajes simulados. Al exportar Signal Studio con el editor instalado, Chromium, Firefox y WebKit generaron un ZIP Web de 67 archivos con las tres páginas del proyecto y registraron una descarga por navegador.

## 2026-12-29 · Filtro de vista previa e impresión

Con [eXeLearning ea82a7de8](https://github.com/ateeducacion/exelearning/commit/ea82a7de83c22df8a89534af181c92f39fac7eb7) cambiaron el filtro y la compilación del editor. El cliente de integración y el lector conservaron sus archivos. Pasaron 42 casos de la ficha con mensajes simulados y tres exportaciones con el editor instalado. En Chromium, Firefox y WebKit, cada ZIP de Signal Studio incluyó las tres páginas y se registró una sola descarga.
