# Diseño: Cumplimiento ENS

## Categorización ENS (Propuesta)
Dada la naturaleza de los recursos (recursos educativos públicos) y el volumen de usuarios (+109k), se propone una categoría **MEDIA**.

| Dimensión | Nivel | Justificación |
|-----------|-------|---------------|
| Disponibilidad | Media | El sistema debe estar disponible para el profesorado, pero no es crítico para la vida humana. |
| Autenticidad | Media | Importante asegurar que el autor del recurso es quien dice ser. |
| Integridad | Media | Los recursos educativos deben ser veraces y no haber sido alterados. |
| Confidencialidad | Media | Gestión de datos personales de docentes y posiblemente alumnos. |
| Trazabilidad | Media | Necesario saber quién ha publicado o modificado qué contenido. |

## Arquitectura de Seguridad
- **Identificación y Autenticación**: Basada en Better Auth (ADR-0007). Soporte OIDC para integración institucional.
- **Control de Acceso**: RBAC (Role Based Access Control) ya implementado (ADR-0008).
- **Análisis Estático**: GitHub CodeQL habilitado mediante el "Default Setup" de GitHub para garantizar la detección automática de vulnerabilidades sin conflictos de configuración. Alcance y límites reales en «Análisis estático con CodeQL (2026-12-22)».
- **Auditoría**:
    - Ampliación de `activity_events` para cubrir operaciones CRUD críticas.
    - Implementación de middleware de logging para accesos API (Hono logger + almacenamiento en DB/Logs).
- **Cifrado**: TLS en tránsito. Cifrado de datos sensibles en reposo (gestionado por el proveedor de Cloud/DB).

## Registro de Actividad
Se utilizará la tabla `activity_events` existente, asegurando que se registren:
- Inicios/cierres de sesión (a través de hooks de Better Auth o middleware).
- Operaciones CRUD sobre recursos, colecciones y usuarios.
- Cambios de privilegios.
- Intentos de acceso fallidos (si es posible capturarlos desde Better Auth).

## Protección de Datos (RGPD)
- Minimización de datos en el esquema de usuarios.
- Auditoría de acceso a datos personales.
- Procedimiento de supresión (ya iniciado con `deletedAt` en recursos, extender a usuarios si es necesario).

## Análisis estático con CodeQL (2026-12-22)

CodeQL es una herramienta de GitHub que lee el código y avisa cuando encuentra un posible problema de seguridad. Conviene no confundir cuatro cosas:

- **Revisar la automatización.** Los ficheros de `.github/workflows/`, que lanzan las pruebas y publican las imágenes. Era lo único que se revisaba.
- **Revisar Procomún.** El código de la aplicación. Se revisa desde el 2026-12-22.
- **Avisar.** Cada posible problema aparece en la pestaña de seguridad del repositorio. Es lo que hace ahora.
- **Impedir la fusión.** Que una PR con un aviso no se pueda incorporar hasta que alguien lo revise. No está activado y lo tiene que decidir INTEF.

El resto de la sección es el detalle técnico. Precisa lo dicho en «Arquitectura de Seguridad» y deja la evidencia de `ens-task-05` (#785). Se usa el default setup de GitHub, así que no hay un workflow de CodeQL en `.github/workflows/`, aunque la tarea lo llame así.

| Aspecto | Configuración |
|---|---|
| Lenguajes | `javascript-typescript` y `actions`. Hasta el 2026-12-22 solo se analizaba `actions`. |
| Consultas | Suite `default`, que da pocos falsos positivos y deja fuera las consultas adicionales de `security-extended`. |
| Modelo de amenazas | `remote`: solo cuentan como no fiables los datos que llegan por la red. |
| Cuándo se ejecuta | Al enviar cambios a `main`, en las PR contra `main` que no vengan de un fork y una vez por semana si hay actividad ([documentación de GitHub](https://docs.github.com/en/code-security/concepts/code-scanning/setup-types)). |

**Evidencia.** La API del repositorio devuelve esta configuración, actualizada el 2026-12-22 a las 05:04 UTC. La [ejecución inicial](https://github.com/INTEF-Proyectos/procomun/actions/runs/50977226345) terminó bien y hay análisis de `main` (`d29bc612`) para los dos lenguajes, sin errores. También se analizan las PR: la primera fue la #797, con los [dos lenguajes en verde](https://github.com/INTEF-Proyectos/procomun/actions/runs/50981389201). A veces no arranca al abrir la PR y sí con el siguiente envío de cambios, sin que se conozca la causa; conviene comprobar que el análisis aparece en cada una.

**Límites**

- No analiza las dependencias ni la imagen de contenedor. De las dependencias se ocupan Dependabot y, desde el 2026-12-31, OSV-Scanner, que lee también las indirectas de `bun.lock` (ADR-0056). Trivy revisa las imágenes después de publicarlas desde `main`, sin bloquear la publicación.
- Que no haya alertas no significa que no haya fallos.
- Ninguna regla impide fusionar una PR con alertas.

**Pendiente en #785**

- Revisar las alertas del primer análisis de TypeScript y JavaScript. Le corresponde a quien tiene acceso a la pestaña de seguridad.
- Decidir si los avisos graves bloquean la fusión. Propuesta: que sí, solo para los que introduzca cada PR y una vez revisados los actuales.

**Reversión.** En Settings → Advanced Security → CodeQL → View CodeQL configuration → Edit, desmarcar JavaScript / TypeScript. Hay que dejar constancia del cambio y del motivo en este documento.

## Revisión de las primeras alertas de CodeQL (2026-12-24)

El primer análisis de TypeScript y JavaScript dejó 14 alertas de gravedad alta (de la 10 a la 23). Se han revisado una a una y se corrigen en el código, sin descartar ninguna en GitHub (#785).

| Alertas | Qué avisaban | Resultado |
|---|---|---|
| 10, 12, 13 y 15 | Expresiones regulares cuyo tiempo se dispara con ciertos textos | Fallo real en el importador. La más grave era la 12: una vCard con miles de espacios y sin `EMAIL` lo dejaba bloqueado. |
| 11, 14 y 16 | Lo mismo | El texto ya llegaba con los espacios o guiones agrupados, o limitado a 500 caracteres. Se simplifican las expresiones. |
| 23 | Limpieza de HTML incompleta en las descripciones importadas | Podía quedar una etiqueta sin cerrar al final. No llegaba a ejecutarse, porque la interfaz escapa el texto. Ahora se quita. |
| 17 | `Math.random()` para elegir usuario | Solo afecta a los datos de demostración. Usa `randomInt` de `node:crypto`. |
| 18 a 22 | Sustituciones incompletas | Solo en tests. |

La comprobación de correos estaba repetida en cuatro sitios, uno de ellos la API de administración. Ahora es una sola, `EMAIL_PATTERN`, en `packages/db/src/user-profile.ts`.

Queda pendiente en #785 decidir si los avisos graves bloquean la fusión.
