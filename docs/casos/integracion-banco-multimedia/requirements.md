# Caso — Integrar el Banco Multimedia en Procomún

* Fecha: 2026-12-09
* Estado: Cerrado. Se queda el enlace externo.
* Issue: #571
* Relacionadas: #569, #579 y #601 (enlace configurable), #655 (administración)

## Problema

El Procomún antiguo tenía el Banco Multimedia dentro de la misma plataforma. En la nueva había que decidir cómo se llega a él y si se integra con la búsqueda de recursos.

## Datos del Banco Multimedia

Los aportó su equipo:

- Tecnología: Drupal 10 (PHP).
- URL pública: https://procomun.intef.es/bm/buscador/media/todos
- API: no tiene.
- Acceso: inicio de sesión propio de Drupal, local contra su base de datos.
- Cabeceras públicas del buscador, revisadas el 2026-11-19: no envía `X-Frame-Options` ni `Content-Security-Policy`, y la cookie de sesión no lleva `SameSite` ni `Secure`.

## Opciones valoradas

| Opción | Valoración |
|---|---|
| Enlace externo | No depende del banco. Ya está hecho (#579), con la URL configurable en `MEDIA_BANK_URL`. |
| Pestaña con iframe | Técnicamente se puede embeber, pero obliga a identificarse dos veces. Con dominios distintos, la cookie del banco cuenta como de terceros y el inicio de sesión dentro del marco falla. Además no hay búsqueda conjunta, y la accesibilidad depende de otra aplicación. No se recomienda. |
| Pestaña nativa contra una API | Necesita que el banco abra una API de solo lectura (JSON:API o REST de Drupal 10) y, a ser posible, el mismo inicio de sesión institucional (OIDC). |
| Fusionar las aplicaciones | Se descarta: las tecnologías son distintas y no hay API. |

## Decisión

Decidido por @jacoboAlcantara el 2026-11-19 en #571:

- Se queda el **enlace externo** para pasar de Procomún al Banco Multimedia.
- Por ahora no se desarrolla una API ni se integra el banco como pestaña.
- Cada aplicación mantiene su propio inicio de sesión.
- El Banco Multimedia sigue funcionando como hasta ahora y gestiona sus propias licencias y metadatos.

## Consecuencias

- Procomún no administra el banco ni genera sus informes (lo mismo dice #655).
- Si en el futuro el banco abre una API de solo lectura, se puede retomar la pestaña nativa.
