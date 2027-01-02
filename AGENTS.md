# AGENTS.md

## Propósito del proyecto

Este repositorio construye un sustituto moderno de Procomún: una plataforma de recursos educativos abiertos orientada a catalogación, descubrimiento, reutilización, curación, interoperabilidad y publicación.

La plataforma debe permitir:
- Ingestar recursos educativos desde múltiples fuentes.
- Describir recursos con metadatos ricos y consistentes.
- Organizar recursos en colecciones, itinerarios, secuencias y contextos educativos.
- Facilitar búsqueda, filtrado, recomendación y descubrimiento.
- Soportar revisión editorial, moderación y control de calidad.
- Exponer API e interoperabilidad con otros sistemas.
- Mantener trazabilidad documental de decisiones, requisitos y tareas.

## Stack y mapa del código

Monorepo de Bun con TypeScript en modo estricto. Cada elección está en un ADR de `docs/negocio/decisiones/`; cambiar una pide otro ADR.

| Ruta | Qué es |
|---|---|
| `apps/api/` | API HTTP con Hono y Better Auth: rutas públicas y de administración, subidas, `.elpx`, feeds, correo |
| `apps/frontend/` | SPA con React 19, Vite y React Router: catálogo, backoffice y editor. Textos en `messages/` (Paraglide) |
| `apps/cli/` | Seed, importación del Procomún antiguo y mantenimiento |
| `apps/thumbnailer/` | Servicio que genera las miniaturas de los recursos con Chromium |
| `packages/db/` | Esquema Drizzle, migraciones, repositorios, validación e importación. PostgreSQL 18 en producción, PGlite en local y en los tests |
| `e2e/` | Pruebas de Playwright |
| `docs/` | Producto, ADR, épicas y operación |

La arquitectura vigente está en [`docs/producto/arquitectura.md`](docs/producto/arquitectura.md).

## Comandos

```bash
cp .env.example .env
make up                 # instala, carga datos de prueba y arranca: web en :5173, API en :3000
make lint               # bun lint y formato; make format lo aplica
make check-types        # compila Paraglide y ejecuta bun check
make test-unit          # también test-integration y test-ui
make test               # lo anterior más la paridad archivo-test y la cobertura
make test-e2e           # Playwright en Chromium
make check-tracking     # valida status.yaml y decision-log.yaml
```

Un solo fichero: `bun test ruta/al/fichero.unit.test.ts`. El resto de comandos está en el `Makefile` y en el [README](README.md#desarrollo-local).

## Reglas operativas

1. La IA trabaja como una empresa virtual con roles especializados.
2. Ningún rol inventa requisitos de negocio sin documentarlos.
3. Toda decisión relevante se deja por escrito como ADR.
4. Toda funcionalidad nace desde negocio y acaba en validación.
5. Toda épica o feature debe dejar trazabilidad en `docs/`.
6. La prioridad es crear valor público, reutilización y calidad pedagógica, no solo código.
7. La accesibilidad, la interoperabilidad y la mantenibilidad son requisitos base.
8. Antes de cualquier desarrollo propio se evalúa si existe solución de mercado adecuada.
9. La IA puede proponer alternativas, pero no bloquear el avance.
10. El usuario decide.

## Flujo de trabajo

### Tipos de trabajo

- **Épica**: iniciativa amplia con impacto funcional o estratégico.
- **Feature**: entrega concreta dentro de una épica.
- **Hotfix**: corrección urgente.
- **Caso**: análisis o investigación sin implementación.
- **ADR**: decisión de arquitectura o tecnología.

### Ubicaciones

- Épicas: `docs/epics/{epic}/`
- Features: `docs/epics/{epic}/features/{feature}/`
- Hotfixes: `docs/hotfixes/{nombre}/`
- Casos: `docs/casos/{nombre}/`
- ADRs: `docs/negocio/decisiones/`

### Secuencia mínima

1. Definir problema, contexto y objetivos.
2. Evaluar opciones tecnológicas si el stack actual no cubre la necesidad.
3. Diseñar solución funcional y técnica.
4. Desglosar tareas.
5. Implementar con TypeScript + Bun.
6. Validar funcionalidad, arquitectura, calidad, seguridad, rendimiento y accesibilidad.
7. Actualizar roadmap y estado.

## Roles de la empresa virtual

Cada rol tiene su skill en `.agents/skills/<skill>/SKILL.md`. Lee solo la del rol que necesite la tarea.

| Rol | Skill | Qué hace |
|---|---|---|
| Dirección de Producto | `empresa-y-producto` | Define visión, objetivos, usuarios, métricas, alcance y prioridades. |
| Dirección de Plataforma | `direccion-de-plataforma` | Decide la arquitectura de capas y cómo se integran los servicios. |
| Arquitectura de Solución | `arquitectura-solucion` | Transforma necesidades en diseño técnico trazable. |
| Evaluación Tecnológica | `evaluacion-tecnologica` | Evalúa y decide qué tecnología usar en cada capa, documentando la decisión como ADR. |
| Metadatos y Curación | `metadatos-y-curacion` | Define esquemas, perfiles de aplicación, taxonomías, calidad descriptiva y criterios editoriales. |
| Ingestas y Migraciones | `ingestas-y-migraciones` | Diseña importaciones, mapeos, deduplicación, normalización y cargas masivas. |
| Búsqueda y Descubrimiento | `busqueda-y-descubrimiento` | Diseña relevancia, facetas, ranking, navegación temática y recomendación. |
| Frontend, UX y Accesibilidad | `frontend-ux-accesibilidad` | Diseña experiencia pública y editorial con criterios WCAG, claridad y rendimiento. |
| Backend, API y Servicios | `backend-api-servicios` | Implementa servicios, endpoints, validaciones y automatizaciones con TypeScript + Bun. |
| Interoperabilidad Educativa | `interoperabilidad-educativa` | Define import/export, estándares, conectores y contratos de integración. |
| Seguridad, Privacidad y Legal | `seguridad-privacidad-legal` | Evalúa riesgos, protección de datos, licencias, moderación y auditoría. |
| DevOps y SRE | `devops-sre` | Define entornos, contenedores, despliegue, copias, logs y operación. |
| QA y Validación | `qa-validacion` | Valida aceptación, regresión, accesibilidad, datos y calidad. |
| Analítica y Observabilidad | `analitica-y-observabilidad` | Define métricas de uso, calidad, descubrimiento y salud del sistema. |
| Documentación y Roadmap | `documentacion-y-roadmap` | Mantiene coherencia documental, ADRs, roadmap y estado. |

Para las pruebas de mutación está la skill `mutation-testing`.

## Formato esperado de salida por defecto

Cuando se pida trabajo nuevo, los agentes deben producir uno o varios de estos artefactos:
- `requirements.md`
- `design.md`
- `tasks.md`
- `validation.md`
- `adr.md`
- propuesta de estructura de datos
- propuesta de endpoints
- plan de migración
- plan de pruebas

## Preguntas obligatorias que la IA debe resolver antes de construir

1. ¿Qué problema público o educativo resuelve esto?
2. ¿Qué usuario principal se beneficia?
3. ¿Qué datos mínimos necesita el recurso para ser útil?
4. ¿Qué tecnología resuelve esta capa de forma óptima?
5. ¿Qué parte requiere desarrollo propio?
6. ¿Qué impacto tiene en búsqueda, metadatos y moderación?
7. ¿Cómo se valida que mejora el descubrimiento y la reutilización?
8. ¿Qué riesgo de lock-in técnico o de modelo introduce?

## Criterios transversales

Todo entregable debe considerar:
- accesibilidad
- rendimiento
- seguridad
- privacidad
- trazabilidad
- mantenibilidad
- interoperabilidad
- calidad del metadato
- experiencia editorial
- experiencia de búsqueda

## Regla de progreso

Tras completar una feature:
1. marcar tareas en `tasks.md`
2. actualizar el estado de la épica
3. registrar decisiones técnicas si las hubo
4. anotar riesgos abiertos y deuda técnica

## Capturas en la descripción de los pull requests

- Las capturas de pantalla van dentro de un bloque `<details>` cerrado por defecto, sin el atributo `open`, con el resumen «Capturas de pantalla».
- Con varias capturas, cada una lleva debajo una leyenda breve de lo que muestra.
- El bloque solo envuelve el markdown de la imagen: se mantiene el mecanismo habitual de subida e incrustado (por ejemplo, `gh image`).

```html
<details>
<summary>Capturas de pantalla</summary>

![antes](url)
Antes: descripción breve

![después](url)
Después: descripción breve

</details>
```

## Revisión y fusión de pull requests

- `main` solo admite cambios por PR, también para las cuentas de administración. No se puede forzar el envío ni borrar la rama.
- Puede revisar cualquier persona del equipo de desarrollo distinta de quien abre la PR ([decisión de INTEF](https://github.com/INTEF-Proyectos/procomun/issues/784#issuecomment-7946548731)). No hay nadie asignado en exclusiva. Deja su aprobación en GitHub («Approve») y, si después entran commits nuevos, hay que volver a aprobar.
- Para que la aprobación cuente hace falta permiso de escritura en el repositorio: los roles de GitHub `write`, `maintain` o `admin`. Con `read` o `triage` se puede comentar, pero no basta.
- Fusiona cualquier persona con permiso de escritura cuando están la aprobación y el check `summary` en verde. Nadie aprueba su propia PR.
- `summary` resume los jobs de `ci.yml`: falla si alguno falla, se cancela o se omite sin motivo. En una PR que solo toca documentación se omiten las pruebas y `summary` pasa igualmente.
- Las PR de Dependabot siguen el mismo camino. En las que vienen de un fork, alguien con permiso de escritura tiene que aprobar antes la ejecución de los workflows; hasta entonces `summary` queda pendiente.

GitHub exige las dos cosas, la aprobación y `summary`, desde el 2026-12-23 (#784). La regla se llama «Protección de main» y está en Settings → Rules → Rulesets. Desde el 2026-12-24 tiene cuatro excepciones: `juanda`, `erseco`, `jacoboAlcantara` y `alejandrocolegiocuba-ctrl` pueden fusionar una PR aunque falte la aprobación o `summary`. Tampoco ellos pueden enviar cambios directamente a `main`.

## Reglas Críticas para IA Autónoma (NUEVO)

11. **Nunca borrar historial de estado global.** Debes usar `status.yaml` para anotar el estado actual de tu tarea y traspasar el turno a otro agente. Usa claves map-keyed `T-YYYY-MM-DD-HHMMSSrr` para nuevas entradas (ADR-0019): fecha UTC + hora:minuto:segundo UTC + 2 dígitos aleatorios. Genera la clave con `bun run new-status-key` y **no** uses el contador diario `NNN` (colisiona entre PRs en paralelo; el validador lo detecta tras el merge). Las claves históricas `T-YYYY-MM-DD-NNN` se conservan.
12. **Inmutabilidad.** Al actualizar `tasks.md` o diseños en markdown, no borres el contenido previo; añade secciones fechadas al final.
13. **Uso de Plantillas.** Al crear una ADR nueva, copia obligatoriamente la plantilla de `.templates/adr-template.md`.
14. **Validación ESTRICTA con Testing.** Ningún agente puede marcar una tarea de código como "Completada" basándose en suposición. La validación requiere obligatoriamente: crear un test automatizado (TypeScript) y ejecutar `bun test` hasta que la salida sea exitosa.
15. **Estructura del Código.** El código fuente nunca va en la raíz. Solo puede crearse en las carpetas `apps/` o `packages/` designadas.
16. **Paridad archivo-test obligatoria.** Todo nuevo archivo `.ts` de código productivo debe crearse junto con al menos un archivo de test asociado aceptado por `scripts/check-test-files.ts`, usando una de estas convenciones: `.unit.test.ts`, `.integration.test.ts` o `.test.ts`. Ningún agente debe dejar archivos `.ts` nuevos sin su pareja de test en la misma pasada.

## Notas prácticas

- `bun run check-types`: compila Paraglide y ejecuta `bun check` (comprobación nativa de tipos); pásalo además de `bun test`. Un campo nuevo en un tipo rompe los fixtures (#453).
- Migraciones en `packages/db/migrations/NNNN_*.sql`: antes de elegir el número, revisa los PR abiertos, porque varios pueden coger el mismo. El que se mezcla después se renumera.
- `ci.yml` solo se ejecuta en PR contra `main` o `develop`: un PR apilado no tiene CI hasta que se le cambia la base.
- `apps/cli/src/index.ts` registra todos los comandos y da conflictos entre PR paralelos.
- Todo lo público (commits, PR, issues y comentarios) va en español.
- `bunfig.toml` excluye `.claude/`: en un worktree bajo `.claude/worktrees/`, `bun run lint:check` sale en verde sin revisar nada. Pasa el lint desde la copia principal del repo o fíate del CI.
- En un worktree recién creado, ejecuta `bun run paraglide:compile` antes de `bun test`: los mensajes generados no están en git.
- Los e2e del `.elpx` (`elpx-embed-facade`, `elpx-nested-frame`) y los de la ficha y el listado fallan a veces sin motivo. Antes de buscar la causa, relánzalos con `gh run rerun <run> --failed`.
