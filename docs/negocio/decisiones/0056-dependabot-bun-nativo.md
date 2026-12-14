# ADR-0056 Actualizar bun.lock con Dependabot

* Estado: Propuesto
* Fecha: 2026-12-14
* Agentes Implicados: @.agents/skills/devops-sre

## Contexto y Problema

La [ejecución de la PR #728](https://github.com/INTEF-Proyectos/procomun/actions/runs/49246954400) falló antes de evaluar el actor. GitHub restringe `pull_request_target` en repositorios públicos.

## Opciones Consideradas

* Habilitar el evento y conservar la instalación con permisos de escritura.
* Usar el soporte de Bun de la ADR-0040 y revisar las excepciones de npm.

## Decisión

Retirar el flujo de sincronización. Dependabot comprobará las versiones de Bun en la raíz y en tools/mutation cada día laborable. Se conservan los grupos y npm solo para seguridad.

## Consecuencias

### Positivas
* Las PR ordinarias dejan de activar el flujo privilegiado y Bun gestiona ambos archivos de bloqueo.

### Negativas / Riesgos
* Puede aumentar el número de ejecuciones de CI. Las PR de seguridad de npm pueden requerir intervención porque npm no actualiza bun.lock.

## Notas de Implementación

Si falla la instalación congelada en una PR de seguridad, revisar los cambios del manifiesto y ejecutar `bun install --lockfile-only --ignore-scripts` en el directorio afectado con la versión de Bun de CI. Revisar el diff, verificar la versión corregida y ejecutar `bun install --frozen-lockfile` antes de incluir el lock en la PR.
