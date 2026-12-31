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

## Nota del 2026-12-31: avisos de seguridad de bun.lock

El grafo de dependencias de GitHub no lee `bun.lock`: recoge 43 paquetes de npm, los que declaran los `package.json`, frente a los 575 de los dos archivos de bloqueo. Por eso Dependabot no avisa de las dependencias indirectas.

De esa parte se ocupa OSV-Scanner (`.github/workflows/osv-scanner.yml`). Una PR falla si introduce un aviso nuevo; el análisis completo de `main`, semanal y al cambiar un `bun.lock`, publica sus resultados en Code scanning sin bloquear nada. Si GitHub empieza a leer `bun.lock`, se puede retirar.

Los avisos sin versión corregida compatible no se fuerzan con `overrides`: se ignoran en `osv-scanner.toml`, con el motivo y una fecha de caducidad. Al llegar esa fecha, OSV-Scanner vuelve a mostrarlos.
