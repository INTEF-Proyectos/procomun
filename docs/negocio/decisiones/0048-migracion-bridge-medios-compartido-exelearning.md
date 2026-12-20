# ADR-0048 Visor aislado de eXeLearning y vista previa local

* Estado: Propuesto
* Fecha: 2026-12-19
* Agentes Implicados: [@.agents/skills/arquitectura-solucion, @.agents/skills/backend-api-servicios, @.agents/skills/frontend-ux-accesibilidad, @.agents/skills/qa-validacion]

## Contexto y Problema

Los proyectos incluyen scripts del autor y del estilo. El alumnado necesita resolver actividades y ver vídeos en su sitio. La ficha, el historial y la vista separada deben mantener el aislamiento de [ADR-0026](0026-apertura-segura-elpx.md). El reproductor en un diálogo de ADR-0027 tapaba el curso y requería una segunda implementación de la política de medios.

## Opciones Consideradas

* Mantener el diálogo y adaptar cada proveedor en Procomún.
* Subir una copia temporal del proyecto al previsualizar. Añade transferencia, límites, caducidad y coordinación entre réplicas.
* Reutilizar el reproductor de eXe y dejar que el editor previsualice localmente los cambios pendientes.

## Decisión

Se propone la tercera opción en [#317](https://github.com/INTEF-Proyectos/procomun/pull/317). Para los paquetes guardados, la API comprueba el acceso y sirve los ficheros extraídos. El marco del curso y la política [CSP sandbox](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/sandbox) del HTML le dan un origen opaco incluso si se abre directamente. La página que lo aloja controla el reproductor. Con `?visor`, esa página es un documento fijo del portal que vuelve a pedir la misma ruta sin la consulta.

El editor compatible carga el proyecto y prepara la vista previa y la pestaña separada en el navegador. El portal solo intercambia mensajes con el marco de editor que abrió y comprueba el origen y la petición pendiente. Antes de guardar o exportar exige que el editor confirme la importación del archivo. El guardado termina cuando la API confirma la nueva versión.

## Consecuencias

### Positivas
* Una sola copia del reproductor por instalación del visor. El diálogo y la retransmisión propios dejan de ser necesarios.
* La lectura y la reproducción por rangos no descargan el proyecto completo para exportarlo. El editor solo se carga al editar o elegir un formato.
* La vista previa del editor no requiere rutas de instantáneas, almacenamiento temporal en el servidor ni un servicio adicional.

### Negativas / Riesgos
* Un origen opaco separa el curso de la sesión del portal. El contenido puede seguir solicitando imágenes y vídeos externos. La actividad local se reinicia al cambiar de documento.
* Un PDF o un proveedor sin reproducción integrada se ofrece como enlace. Las bibliotecas remotas de algunos iDevices antiguos pueden quedar bloqueadas. Se mantiene la descarga del original.
* Una instalación sin editor compatible conserva el visor y la descarga. La edición y las exportaciones del navegador quedan desactivadas hasta actualizarlo.

## Notas de Implementación

La distribución procede del [editor de eXeLearning](https://github.com/ateeducacion/exelearning/tree/3e83b8585981a25411cf6bc9107c3e7eed830f8c/public/app/common/exe_external_media/dist). Se copian juntos los dos scripts, el manifiesto y el verificador. Al actualizar, comprobar las huellas y el protocolo, actualizar la huella de compilación en `elpx-content.unit.test.ts` y repetir la [validación](../../casos/seguridad-apertura-elpx/validation.md). Véase la [instalación del editor](../../operaciones/instalacion.md#editor-de-exelearning).

El portal confirma el guardado tras persistir el ZIP. Si el editor anuncia `CONFIRM_SAVE`, el portal solicita ese modo en `REQUEST_SAVE` y confirma el mismo identificador al terminar la escritura. Solo cierra la ventana si el editor confirma que sigue sin cambios pendientes. Los editores compatibles anteriores conservan el intercambio de mensajes original. En ambos casos, un error o una edición posterior mantienen abierto el borrador.
