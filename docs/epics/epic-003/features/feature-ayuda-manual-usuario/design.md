# Design — Feature Ayuda y Manual de Usuario

## Fecha
2026-03-29

## Decisiones de diseño
- Centralizar el contenido y los enlaces de ayuda en `apps/frontend/src/lib/help-content.ts` para reutilizarlos desde layout, sidebar, tests y página Astro.
- Mantener la ayuda pública en Astro (`apps/frontend/src/pages/ayuda.astro`) para servir HTML accesible sin depender de hidratación.
- Añadir acceso a ayuda en dos cromos reales del producto:
  - `PublicLayout.astro` para el header/footer públicos.
  - `PublicNavIsland.tsx` para el acceso visible también durante la carga del estado de sesión y en móvil.
- Añadir ayuda contextual en el backoffice real (`AdminSidebar.tsx`) y al mismo tiempo sincronizar `backoffice-nav.ts` para no dejar la navegación legacy desalineada.

## Datos mínimos necesarios
- Identificador de sección (`id`) para permitir enlaces con anclas.
- Título, descripción e items accionables por sección.
- Mapeo explícito de enlaces del footer a secciones reales (`contacto`, `mapa-web`, `faq`).

## Impacto transversal
- Búsqueda y descubrimiento: explica filtros y facetas, reduciendo fricción de entrada.
- Metadatos y moderación: detalla qué mínimos debe completar un autor y cómo funciona la revisión.
- Accesibilidad: índice semántico, artículos con encabezados, `scroll-margin-top` y enlaces visibles por teclado.

## Riesgos abiertos
- El canal institucional de soporte todavía no está modelado como entidad o configuración editable; la página documenta el proceso, pero no sustituye un sistema de ticketing.

## Preguntas frecuentes administrables — 2026-12-22 (#807)

### Datos
- Tabla `faq_entries` (`id`, `question`, `answer`, `position`, `published`, `created_at`, `updated_at`), migración `0051_faq_entries`.
- La tabla y las tres preguntas iniciales se crean en un mismo bloque, que no hace nada si la tabla ya existe. No hace falta otra marca para saber si ya se sembró: vale igual para la migración de PostgreSQL y para el arranque de PGlite, que ejecuta `SCHEMA_STATEMENTS` cada vez. Es el mismo recurso que usa `COLLECTION_VISIBILITY_SCHEMA` (#613).

### API
- `GET /api/v1/faq`: las publicadas, en orden, con `id`, `question` y `answer`.
- `/api/admin/faq`, solo para `admin`: `GET /`, `POST /`, `PATCH /:id` (también publica y oculta), `DELETE /:id` y `PUT /order`.
- `PUT /order` recibe la lista completa de identificadores y se aplica en una transacción que bloquea las demás escrituras de la tabla. Si la lista no coincide con la guardada, porque otra sesión ha creado o borrado alguna, responde 409 y no cambia nada.
- Crear, editar, borrar y ordenar quedan en la actividad de quien lo hace (`faq_created`, `faq_updated`, `faq_deleted` y `faq_reordered`).

### Interfaz
- Sección «Preguntas frecuentes» del panel (`/admin?section=faq`). Se ordena con botones de subir y bajar que nombran la pregunta. El foco sigue en el botón después de mover; si la pregunta llega a un extremo, pasa al botón contrario.
- Al editar solo se envía el campo cambiado, para no deshacer lo que otra sesión haya guardado en el otro.
- La Ayuda no se colocaba en el apartado del ancla al entrar desde otra página ni con la URL directa, porque el router no lo hace. Ahora se coloca al entrar y otra vez al llegar las preguntas, que empujan los apartados siguientes, salvo que quien lee ya se haya movido.
