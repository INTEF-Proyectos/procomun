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
