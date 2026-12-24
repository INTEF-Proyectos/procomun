# Guía de Administración

Esta guía describe el funcionamiento del panel de administración y el flujo editorial para los curadores de Procomun.

## Panel de administración: funcionalidades y acceso

El panel está disponible en `/admin` tras autenticarse con el rol `admin` o `curator`. Sus funciones incluyen:
- Gestión de usuarios y roles.
- Moderación de contenidos (revisión de recursos).
- Gestión de comentarios y ratings.
- Configuración global del sistema.

En pantallas de más de 768 píxeles de ancho, el menú de secciones está siempre a la izquierda. En el móvil y en tabletas estrechas se abre con el botón «Menú de administración», que muestra también la sección en la que se está. Las secciones son las mismas en los dos casos y dependen del rol.

## Gestión editorial: flujo de publicación

1. **Creación**: El autor sube un recurso (borrador).
2. **Revisión**: El curador recibe una notificación de nuevo contenido.
3. **Curación**: El curador revisa metadatos, licencias y calidad del objeto.
4. **Publicación**: El curador aprueba el recurso y lo hace público.
5. **Rechazo**: Si el recurso no cumple con los criterios, el curador lo rechaza con feedback para el autor.

Los editores no pasan por este flujo: publican directamente sus borradores cuando cumplen las validaciones de publicación y no pueden enviarlos a revisión ([ADR-0016](../negocio/decisiones/0016-rol-editor-publicacion-directa.md), #506).

## Importación de datos (CSV, OAI-PMH)

### Importación masiva desde CSV
Utilice la herramienta CLI para importar múltiples recursos:
```bash
bun run --filter '@procomun/cli' cli -- import-csv --file /app/import/recursos.csv
```

### Cosecha OAI-PMH
Configuración del servidor para ser cosechado por terceros o actuar como cliente de otros repositorios. El endpoint se expone en `/api/v1/oai` (Pendiente de implementación en Fase 3).

## Gestión de taxonomías y vocabularios controlados

Procomun utiliza vocabularios controlados para:
- Niveles educativos (LOM-ES).
- Áreas de conocimiento.
- Tipos de recursos.
- Licencias (Creative Commons).

Estas taxonomías se gestionan a través del panel de administración en el apartado "Taxonomías" para mantener la consistencia en el descubrimiento de contenidos.

## Preguntas frecuentes de la Ayuda — 2026-12-22 (#807)

En «Preguntas frecuentes» del panel (`/admin?section=faq`), una cuenta de administración crea, edita, ordena, publica, oculta y borra las preguntas de la página de Ayuda. Los cambios se ven al recargar la Ayuda, sin desplegar.

- Ocultar una pregunta la quita de la Ayuda y la conserva en el panel. Borrarla no se puede deshacer.
- La instalación trae tres preguntas de partida. Se crean una sola vez: si se borran, no vuelven al reiniciar ni al actualizar.
