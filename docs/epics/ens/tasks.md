# Tareas: Cumplimiento ENS

## Fase 1: Documentación y Categorización
- [x] Documento de categorización ENS (detallado) <!-- id: ens-task-01 -->
- [x] Análisis de riesgos simplificado <!-- id: ens-task-02 -->
- [ ] Declaración de aplicabilidad <!-- id: ens-task-03 -->
- [x] Crear ADR-0015: Estrategia de cumplimiento ENS <!-- id: ens-task-04 -->

## Fase 2: Seguridad Técnica y GitHub
- [x] Configurar GitHub CodeQL workflow <!-- id: ens-task-05 -->
- [x] Activar Dependabot (vía archivo de configuración) <!-- id: ens-task-06 -->
- [x] Configurar Secret Scanning (instrucciones/config) <!-- id: ens-task-07 -->

## Fase 3: Auditoría y Trazabilidad
- [x] Implementar middleware de logging de accesos API en Hono <!-- id: ens-task-08 -->
- [x] Ampliar logs de actividad en rutas administrativas y de usuario <!-- id: ens-task-09 -->
- [x] Asegurar registro de login/logout <!-- id: ens-task-10 -->

## Fase 4: Privacidad y Continuidad
- [ ] Documentar evaluación RGPD/LOPDGDD <!-- id: ens-task-11 -->
- [x] Plan de continuidad del servicio (borrador) <!-- id: ens-task-12 -->

## Detección de secretos y protección de envíos (2026-12-22, #786)

`ens-task-07` queda hecha en lo que pide, la configuración y sus instrucciones.

- **Protección activa.** Antes estaban desactivadas las dos. La API del repositorio devuelve ahora `secret_scanning: enabled` y `secret_scanning_push_protection: enabled`. El aviso privado de vulnerabilidades ya estaba activo y se conserva. Siguen desactivados los patrones que no son de proveedor y la comprobación de validez.
- **Alertas del historial.** 0 alertas, abiertas o cerradas, en las consultas del 2026-12-22 a las 05:06 y a las 12:37 UTC. GitHub no ha confirmado que el análisis del historial haya terminado (`scan-history` responde 404 en este repositorio), así que el dato no garantiza que el historial esté limpio. Queda pendiente repetir la consulta y tratar lo que aparezca.
- **Procedimiento.** [`docs/operaciones/filtracion-de-secretos.md`](../../operaciones/filtracion-de-secretos.md). Los incidentes los coordina el jefe de servicio de Sistemas, que los registra en la infraestructura interna de Sistemas ([decisión de INTEF](https://github.com/INTEF-Proyectos/procomun/issues/786#issuecomment-7948368018)). El detalle de un incidente no se publica en GitHub.

## Repaso de las alertas del historial (2026-12-23, #786)

- **GitHub.** La consulta de las 07:14 UTC, un día después de activar la detección, sigue dando 0 alertas, abiertas o cerradas. GitHub no ofrece en este repositorio un aviso de que el análisis ha terminado.
- **Comprobación propia.** Como ese aviso no existe, se ha revisado aparte el historial con `gitleaks`, sin sacar los datos del equipo: todos los commits de las ramas y de las PR, y la última versión de la rama de las previsualizaciones. Los avisos en el código de Procomún son 23, todos en ficheros de prueba y con valores inventados. No hay ninguna credencial del proyecto que rotar.
- **Límite.** De las previsualizaciones antiguas, que se generan solas a partir del código, no se ha revisado cada versión. Ninguna herramienta reconoce todas las contraseñas propias: hay que seguir mirando el diff.

## Revisión con la declaración de aplicabilidad (2026-12-22, #790)

Una tarea marcada quiere decir que se ha hecho lo que pide su texto, no que la medida del ENS esté cumplida. El estado de las medidas está solo en la [declaración](declaracion-aplicabilidad.md).

| Tarea | Estado | Evidencia o motivo | Medidas |
|---|---|---|---|
| 01 | Hecha | [categorizacion.md](categorizacion.md). Falta aprobarla. | `mp.info.2` |
| 02 | Hecha, versión simplificada | [analisis-riesgos.md](analisis-riesgos.md). No llega a R1. | `op.pl.1` |
| 03 | **Abierta** | Borrador completo. Faltan evidencias y firma. | Todas |
| 04 | Hecha | [ADR-0015](../../negocio/decisiones/0015-cumplimiento-ens.md), con fecha y número corregidos. | — |
| 05 | Hecha | [CodeQL](design.md#análisis-estático-con-codeql-2026-12-22) (#785). Falta revisar las alertas. | `mp.sw.1`, `mp.s.2` |
| 06 | Hecha | [`dependabot.yml`](../../../.github/dependabot.yml) y [ADR-0040](../../negocio/decisiones/0040-dependabot-bun-y-workspaces-monorepo.md). | `op.exp.4` |
| 07 | Hecha | Apartado anterior (#786). | `op.exp.10` |
| 08 | Hecha | [`audit.ts`](../../../apps/api/src/auth/audit.ts) y su test. Falta el plazo de conservación. | `op.exp.8` |
| 09 | Hecha | [`users.ts`](../../../apps/api/src/routes/admin/users.ts) registra altas, bajas y cambios de rol. | `op.exp.8` |
| 10 | Hecha | [`auth/config.ts`](../../../apps/api/src/auth/config.ts) y [su test](../../../apps/api/src/auth/access-tracking.integration.test.ts). | `op.exp.8` |
| 11 | **Abierta** | Hay un resumen. Falta validarlo. | `mp.info.1` |
| 12 | Hecha, en borrador | [plan-continuidad.md](plan-continuidad.md) separa lo que hay de los objetivos. | `op.cont.1`, `mp.info.6` |

### Trabajo que sale de la declaración

- [ ] Segundo factor o certificado para quien accede, empezando por administración, edición y curación (`op.acc.5`, `op.acc.6`)
- [ ] Plazo de conservación y revisión de los registros (`op.exp.8`)
- [ ] Copias programadas y prueba de restauración (`mp.info.6`)
- [ ] Análisis de impacto (`op.cont.1`)
- [ ] Preproducción y aceptación de versiones (`mp.sw.2`, `op.exp.4`; #787)
- [ ] Análisis de código dañino en los ficheros que se suben (`op.exp.6`)
- [ ] Regla para los metadatos ocultos de los ficheros publicados (`mp.info.5`)
- [ ] Métricas de seguridad (`op.mon.2`)
- [ ] Evidencias de organización, alojamiento y operación (medidas «Sin evidencia»)
