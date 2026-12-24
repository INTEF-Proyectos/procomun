# Lectura de paquetes .elpx

## 2026-12-24 · Límites al leer content.xml y al extraer

Qué cambia, además de los límites de ADR-0026, que siguen igual:

- Al servir una página de un paquete antiguo, los datos de los iDevices (#431) se leen recorriendo el texto de `content.xml`, sin montar su árbol. Los que se ponen en una página no suman más que el propio archivo.
- `content.xml` ocupa como máximo 32 MiB (`MAX_CONTENT_XML_BYTES`). Se comprueba al inspeccionar el ZIP, antes de extraer. Un paquete ya guardado que lo supere se sigue viendo, sin esos datos.
- Una ruta del paquete tiene como máximo 20 niveles de carpetas (`isUnsafeZipEntry`).
- El tiempo de reescribir las direcciones de una página o de una hoja de estilos crece solo con su tamaño, también si una etiqueta o un `url()` queda sin cerrar.

En 316 cursos reales, el `content.xml` más grande ocupa 6,7 MB y ninguna ruta pasa de 6 niveles.

Comprobado con el código anterior y con el nuevo:

- El `content.xml` de 316 cursos reales y 39 paquetes completos (17 de prueba del repositorio y 22 de demostración que genera `seed`) se procesan con el mismo resultado.
- Una página por paquete con todos sus iDevices sin datos (355 páginas, 4.149 iDevices recuperados) sale idéntica byte a byte.
- 576 páginas con el HTML real de los iDevices salen idénticas byte a byte, y las expresiones que reescriben direcciones dan lo mismo en 4.016 archivos HTML y CSS de paquetes completos.
- Las pruebas nuevas de cada límite fallan con el código anterior. Las de las formas de escribir los datos (CDATA, entidades, referencias numéricas, atributos) pasan con los dos.
