# Requirements — Colecciones privadas para cualquier usuario (#613)

## Fecha
2026-12-01

## Origen
Decisión de negocio de Alejandro García en #613 (2026-12-01), con cuatro precisiones del usuario el mismo día. Cambia lo acordado en #433: las colecciones dejan de ser solo de `curator` y `admin`.

## Problema público o educativo
El profesorado que conoce los recursos quiere organizarlos en sus propias colecciones o itinerarios. Hoy solo pueden crearlas curator y admin, así que el resto depende de ellos y se proponen menos colecciones. La publicación debe seguir en manos del equipo editorial para no rebajar la calidad del catálogo.

## Usuario principal beneficiado
- Cualquier persona con cuenta (`reader`, `author`, `editor`), que podrá crear colecciones para su propio uso.
- El equipo editorial (`curator`, `admin`), que conserva el control de lo que se hace público.

## Decisión de negocio
1. Todos los usuarios pueden crear colecciones, sea cual sea su rol.
2. Campo «Visibilidad» en el alta y en la edición, con dos valores: «Privada» y «Pública».
   - `admin` y `curator`: el campo está habilitado y admite los dos valores.
   - Resto de perfiles: el campo se ve, deshabilitado, con «Privada».
3. Una colección privada solo la ve su dueño, además de `admin`. No sale en búsquedas ni en listados públicos y no se abre por URL directa ni por la API.
4. Las restricciones se aplican en el frontend y en el backend.
5. Enviar una colección privada a revisión para publicarla queda para una fase posterior.

### Precisiones del usuario (2026-12-01)
- **Curator.** No ve las colecciones privadas de otras personas: solo su dueño y `admin`.
- **Lo que ya existe.** Las colecciones actuales, incluidas las importadas de autores (#432) que ya están publicadas, siguen públicas. Su dueño ve el campo en «Pública», deshabilitado.
- **Borrar.** Quien no es curator puede borrar sus colecciones privadas. Las públicas solo las borran curator y admin.
- **«Enviar a revisión»** de las colecciones importadas de autores (#575) se mantiene como está.

## Datos mínimos necesarios
- `collections.visibility`: `private` | `public`, obligatorio.
- El dueño sigue siendo `collections.curator_id`.

## Requisitos funcionales
- RF1. Cualquier usuario autenticado crea colecciones desde «Mis colecciones».
- RF2. Solo `curator` y `admin` ponen o cambian la visibilidad. La API rechaza con 403 el cambio que llegue de otro rol, y en el alta le pone siempre `private`.
- RF3. Solo `curator` y `admin` fijan el estado editorial en el alta. Para el resto, el alta nace en `draft`.
- RF4. Todo lo público exige `visibility = 'public'` y `editorial_status = 'published'`: listado y detalle públicos, portada, feeds, valoraciones, visitas, denuncias y recomendaciones.
- RF5. Una colección privada solo la gestionan su dueño y `admin`. Un curator recibe 403 y no la ve en su listado.
- RF6. El dueño que no es curator borra sus colecciones privadas.
- RF7. «Enviar a revisión» solo aparece en colecciones públicas: las privadas no tienen todavía flujo de propuesta.

## Requisitos no funcionales
- Accesibilidad: el campo deshabilitado sigue siendo legible y explica por qué no se puede cambiar.
- Migración idempotente y sin pérdida de visibilidad: lo que hoy se ve sigue viéndose.
- Tests TypeScript para cada regla, con `bun test` en verde.

## Preguntas obligatorias (AGENTS.md)
1. **Problema:** el profesorado no puede organizar recursos sin pasar por el equipo editorial.
2. **Usuario:** cualquier persona con cuenta.
3. **Datos mínimos:** la visibilidad.
4. **Tecnología:** la que ya hay (Drizzle, Hono y React). No hace falta nada nuevo.
5. **Desarrollo propio:** el campo, las reglas de permisos y el filtro público.
6. **Impacto:** las colecciones privadas no entran en búsquedas ni listados. No hay moderación nueva porque no son públicas.
7. **Validación:** tests de API para cada superficie pública y de permisos por rol.
8. **Lock-in:** ninguno.
