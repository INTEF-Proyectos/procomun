# Análisis de Riesgos (ENS) - Resumen

> Es un resumen. No sustituye al análisis que pide `op.pl.1` con su refuerzo R1: falta valorar los activos, las salvaguardas y el riesgo residual, y que lo apruebe INTEF. El estado de cada medida está en la [declaración de aplicabilidad](declaracion-aplicabilidad.md).

## 1. Identificación de Activos
- **Datos**: Datos de usuarios, recursos educativos, metadatos, logs de auditoría.
- **Servicios**: API REST, Frontend Web, Editor eXeLearning.
- **Software**: Bun, Hono, React con Vite, Drizzle ORM, PostgreSQL (PGlite en desarrollo y pruebas).
- **Infraestructura**: GitHub Actions, Contenedores Docker.

## 2. Identificación de Amenazas
- **Acceso no autorizado**: Robo de credenciales, escalada de privilegios.
- **Denegación de servicio**: Ataques a la API o al servidor de archivos.
- **Inyección de código**: Vulnerabilidades en el código de la API.
- **Fuga de datos**: Exposición accidental de logs o base de datos.
- **Alteración de contenido**: Modificación maliciosa de recursos educativos.

## 3. Valoración de Riesgos
Considerando la categoría **MEDIA**, el riesgo residual aceptable es bajo.

| Amenaza | Probabilidad | Impacto | Riesgo |
|---------|--------------|---------|--------|
| Acceso no autorizado | Media | Alto | Alto |
| Inyección de código | Baja | Alto | Medio |
| Fuga de datos | Baja | Alto | Medio |
| Denegación de servicio | Media | Medio | Medio |
| Alteración de contenido | Baja | Medio | Bajo |

## 4. Medidas de Mitigación
- **Autenticación**: Uso de Better Auth con soporte OIDC.
- **Autorización**: Middleware de RBAC (Role Based Access Control).
- **Auditoría**: Middleware de logging de API y registro de actividad `activity_events`.
- **Análisis Estático**: CodeQL (default setup de GitHub) sobre TypeScript, JavaScript y los workflows de GitHub Actions. Ayuda a detectar inyecciones y otros fallos, pero no garantiza que no los haya ni bloquea la fusión. Alcance y límites en [design.md](design.md#análisis-estático-con-codeql-2026-12-22).
- **Gestión de Parches**: Dependabot para dependencias.
- **Comunicaciones**: HTTPS/TLS en el proxy de producción. Su configuración no está en este repositorio y falta acreditarla.
