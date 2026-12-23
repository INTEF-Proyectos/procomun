# Tareas: Cumplimiento ENS

## Fase 1: Documentación y Categorización
- [ ] Documento de categorización ENS (detallado) <!-- id: ens-task-01 -->
- [ ] Análisis de riesgos simplificado <!-- id: ens-task-02 -->
- [ ] Declaración de aplicabilidad <!-- id: ens-task-03 -->
- [ ] Crear ADR-0015: Estrategia de cumplimiento ENS <!-- id: ens-task-04 -->

## Fase 2: Seguridad Técnica y GitHub
- [x] Configurar GitHub CodeQL workflow <!-- id: ens-task-05 -->
- [ ] Activar Dependabot (vía archivo de configuración) <!-- id: ens-task-06 -->
- [x] Configurar Secret Scanning (instrucciones/config) <!-- id: ens-task-07 -->

## Fase 3: Auditoría y Trazabilidad
- [ ] Implementar middleware de logging de accesos API en Hono <!-- id: ens-task-08 -->
- [ ] Ampliar logs de actividad en rutas administrativas y de usuario <!-- id: ens-task-09 -->
- [ ] Asegurar registro de login/logout <!-- id: ens-task-10 -->

## Fase 4: Privacidad y Continuidad
- [ ] Documentar evaluación RGPD/LOPDGDD <!-- id: ens-task-11 -->
- [ ] Plan de continuidad del servicio (borrador) <!-- id: ens-task-12 -->

## Detección de secretos y protección de envíos (2026-12-22, #786)

`ens-task-07` queda hecha en lo que pide, la configuración y sus instrucciones.

- **Protección activa.** Antes estaban desactivadas las dos. La API del repositorio devuelve ahora `secret_scanning: enabled` y `secret_scanning_push_protection: enabled`. El aviso privado de vulnerabilidades ya estaba activo y se conserva. Siguen desactivados los patrones que no son de proveedor y la comprobación de validez.
- **Alertas del historial.** 0 alertas, abiertas o cerradas, en las consultas del 2026-12-22 a las 05:06 y a las 12:37 UTC. GitHub no ha confirmado que el análisis del historial haya terminado (`scan-history` responde 404 en este repositorio), así que el dato no garantiza que el historial esté limpio. Queda pendiente repetir la consulta y tratar lo que aparezca.
- **Procedimiento.** [`docs/operaciones/filtracion-de-secretos.md`](../../operaciones/filtracion-de-secretos.md). Los incidentes los coordina el jefe de servicio de Sistemas, que los registra en la infraestructura interna de Sistemas ([decisión de INTEF](https://github.com/INTEF-Proyectos/procomun/issues/786#issuecomment-7948368018)). El detalle de un incidente no se publica en GitHub.
