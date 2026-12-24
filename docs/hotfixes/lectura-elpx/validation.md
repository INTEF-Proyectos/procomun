# Lectura de paquetes .elpx

## 2026-12-24 · Límites al leer content.xml y al extraer

Qué cambia, además de los límites de ADR-0026, que siguen igual:

- Al servir una página de un paquete antiguo, los datos de los iDevices (#431) se leen recorriendo el texto de `content.xml`, sin montar su árbol. Los que se ponen en una página no suman más que el propio archivo ni más de 2 MiB.
- `content.xml` ocupa como máximo 32 MiB (`MAX_CONTENT_XML_BYTES`). Se comprueba al inspeccionar el ZIP, antes de extraer. Un paquete ya guardado que lo supere se sigue viendo, sin esos datos.
- Una ruta del paquete tiene como máximo 20 niveles de carpetas (`isUnsafeZipEntry`).
- El tiempo de reescribir las direcciones de una página o de una hoja de estilos crece solo con su tamaño, también si una etiqueta o un `url()` queda sin cerrar. Cuando las direcciones llegan a 2 MiB, el resto se queda relativo.
- Un HTML o un CSS de más de 4 MiB (`MAX_REWRITTEN_BYTES`) se sirve como está, sin leerlo entero.
- Al subir o guardar un paquete se lee entero, como en `/analyze`, antes de retirar el anterior. Si no se admite, la respuesta es 400 con el motivo y el recurso conserva el que tenía. Si se supera la cuota, el anterior se sigue retirando antes de responder.

En 316 cursos reales, el `content.xml` más grande ocupa 6,7 MB, el HTML más grande 0,6 MB y ninguna ruta pasa de 6 niveles. Las direcciones de una página suman como máximo 46.278 caracteres (75.951 en la vista previa firmada) y los datos de sus iDevices, 189.739.

Comprobado con el código anterior y con el nuevo:

- El `content.xml` de 316 cursos reales y 39 paquetes completos (17 de prueba del repositorio y 22 de demostración que genera `seed`) se procesan con el mismo resultado.
- Una página por paquete con todos sus iDevices, cada uno con su tipo real (355 páginas, 438 iDevices recuperados), sale idéntica byte a byte. También los 1.679 archivos HTML y CSS distintos de los 316 cursos.
- 576 páginas con el HTML real de los iDevices salen idénticas byte a byte, y las expresiones que reescriben direcciones dan lo mismo en 4.016 archivos HTML y CSS de paquetes completos.
- Las pruebas nuevas de cada límite fallan con el código anterior. Las de las formas de escribir los datos (CDATA, entidades, referencias numéricas, atributos) pasan con los dos.
