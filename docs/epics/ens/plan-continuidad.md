# Plan de Continuidad del Servicio

> **Propuesta sin aprobar (revisada el 22/12/2026).** El anexo II exige un plan de continuidad (`op.cont.2`) y sus pruebas (`op.cont.3`) solo con nivel ALTO de disponibilidad. En categoría MEDIA sí exige el análisis de impacto (`op.cont.1`) y copias de seguridad probadas (`mp.info.6` + R1).

## Qué hay y qué falta

| Aspecto | Hoy | Falta |
|---|---|---|
| Código | Historial completo en GitHub | — |
| Imágenes | Se publican en GHCR desde `main` | Versiones a las que volver (#787) |
| Copia de la base de datos y las subidas | [Instrucciones para hacerla a mano](../../operaciones/operaciones.md) | Programarla, guardarla fuera del servidor y decidir cuánto se conserva y quién responde |
| Restauración | No constan pruebas | Probarla y registrar fecha, duración y resultado |
| RTO y RPO | Objetivo de 24 horas, sin aprobar | Análisis de impacto y aprobación de INTEF |
| Avisos | Orden propuesto en el apartado 3 | Personas de contacto, fuera de este repositorio |

Los apartados siguientes describen **objetivos**, no lo que está en marcha.

## 1. Escenarios de Crisis
- **Fallo de infraestructura**: Caída del proveedor de nube o base de datos.
- **Ataque de seguridad**: Compromiso de la base de datos o denegación de servicio masiva.
- **Corrupción de datos**: Error en una migración masiva o borrado accidental.

## 2. Estrategia de Copias de Seguridad (objetivo)
- **Base de Datos**: Copias automáticas diarias con retención mínima de 30 días (gestión Cloud).
- **Archivos/Recursos**: Almacenamiento con redundancia geográfica (S3/equivalente).
- **Código**: Repositorio Git distribuido en GitHub con historial completo.

## 3. Recuperación ante Desastres (objetivo)
- **RTO (Recovery Time Objective)**: Máximo 24 horas para servicios críticos.
- **RPO (Recovery Point Objective)**: Máximo 24 horas de pérdida de datos.
- **Procedimiento**:
    1. Notificación al equipo de DevOps y Dirección de Producto.
    2. Evaluación del alcance del daño.
    3. Restauración de la última copia de seguridad estable.
    4. Verificación de integridad.
    5. Comunicación a los usuarios si el tiempo de inactividad supera las 4 horas.

## 4. Mantenimiento y Pruebas (objetivo)
- Revisión anual del plan de continuidad.
- Pruebas semestrales de restauración de copias de seguridad en entornos de staging.
