# Declaración de aplicabilidad (ENS, categoría MEDIA)

**Borrador del 22/12/2026, pendiente de revisión y firma.** La declaración la firma la persona responsable de la seguridad del INTEF (artículo 28.2 del RD 311/2022). Este documento no acredita que Procomún cumpla el ENS.

Recoge las 73 medidas del [anexo II del Real Decreto 311/2022](https://www.boe.es/buscar/act.php?id=BOE-A-2022-7191), según el texto consolidado con última actualización del 06/11/2024. La categoría y el nivel MEDIO en las cinco dimensiones salen de [categorizacion.md](categorizacion.md). Si cambian, hay que revisar esta tabla.

## Cómo leerla

- **MEDIA.** Lo que exige el anexo II en esta categoría. «R1» es el refuerzo 1 de la medida; entre corchetes, se elige uno.
- **Responde.** Propuesta de reparto, pendiente de confirmar. *Proyecto* es el equipo de desarrollo; *Operación*, quien administra el servicio; *INTEF*, la organización.
- **Estado:**
  - **Implantada**: se cumple todo lo exigido y hay evidencia.
  - **Parcial**: hay evidencia de una parte.
  - **Pendiente**: falta lo principal.
  - **Sin evidencia**: depende de información que no está en este repositorio. Puede que se cumpla.
  - **Por decidir**: hay que confirmar si aplica.
  - **No aplica**: el anexo II no la exige en esta categoría.

Lo que solo está en una PR sin fusionar no cuenta como implantado. Las evidencias con datos sensibles se guardan fuera de este repositorio público; aquí basta con su referencia.

## Resumen

| Estado | Medidas |
|---|---|
| Implantada | 0 |
| Parcial | 22 |
| Pendiente | 8 |
| Sin evidencia | 37 |
| Por decidir | 1 |
| No aplica | 5 |
| **Total** | **73** |

Ninguna medida se da por implantada. Las que tienen evidencia en el código dependen además de algo de producción o de la organización que falta por acreditar.

## Marco organizativo

### Organización (`org`)

| Medida | MEDIA | Responde | Estado | Evidencia y lo que falta |
|---|---|---|---|---|
| `org.1` Política de seguridad | Aplica | INTEF | Sin evidencia | Falta la política aprobada, con sus roles y su comité. |
| `org.2` Normativa de seguridad | Aplica | INTEF | Sin evidencia | Falta la normativa de uso. |
| `org.3` Procedimientos de seguridad | Aplica | INTEF y Proyecto | Parcial | Hay procedimientos de [filtración de secretos](../../operaciones/filtracion-de-secretos.md) y de [operaciones](../../operaciones/operaciones.md). Falta que alguien los apruebe y decir quién hace cada tarea. |
| `org.4` Proceso de autorización | Aplica | INTEF | Sin evidencia | Falta el proceso de autorización de la puesta en producción, los enlaces y los servicios de terceros. |

## Marco operacional

### Planificación (`op.pl`)

| Medida | MEDIA | Responde | Estado | Evidencia y lo que falta |
|---|---|---|---|---|
| `op.pl.1` Análisis de riesgos | Aplica + R1 | INTEF | Parcial | El [análisis de riesgos](analisis-riesgos.md) es un resumen. Falta valorar activos, salvaguardas y riesgo residual, que es lo que pide R1. |
| `op.pl.2` Arquitectura de Seguridad | Aplica + R1 | INTEF y Proyecto | Parcial | La arquitectura de la aplicación está en las ADR y en [design.md](design.md). Faltan instalaciones, redes, accesos de administración y el sistema de gestión de R1. |
| `op.pl.3` Adquisición de nuevos componentes | Aplica | INTEF | Sin evidencia | Falta el proceso de adquisición. |
| `op.pl.4` Dimensionamiento/gestión de la capacidad | Aplica + R1 | Operación | Sin evidencia | Falta la previsión de capacidad y cómo se vigila. |
| `op.pl.5` Componentes certificados | Aplica | INTEF | Sin evidencia | Falta contrastar los productos de seguridad con el catálogo CPSTIC. |

### Control de acceso (`op.acc`)

| Medida | MEDIA | Responde | Estado | Evidencia y lo que falta |
|---|---|---|---|---|
| `op.acc.1` Identificación | Aplica + R1 | Proyecto e INTEF | Parcial | Cada cuenta tiene un identificador único y su rol ([ADR-0007](../../negocio/decisiones/0007-autenticacion-y-sesiones.md), [ADR-0008](../../negocio/decisiones/0008-modelo-de-autorizacion.md)), y el panel de administración las lista. Falta el procedimiento de altas y bajas de administradores y de quien accede al servidor. |
| `op.acc.2` Requisitos de acceso | Aplica | Proyecto y Operación | Parcial | La API comprueba rol y permiso en cada recurso ([ADR-0008](../../negocio/decisiones/0008-modelo-de-autorizacion.md), [ADR-0041](../../negocio/decisiones/0041-controles-seguridad-recursos-uploads.md)). Falta el control de acceso al servidor y a la base de datos. |
| `op.acc.3` Segregación de funciones y tareas | Aplica | INTEF | Sin evidencia | Falta decidir quién desarrolla, quién opera y quién autoriza. |
| `op.acc.4` Proceso de gestión de derechos de acceso | Aplica | Proyecto e INTEF | Parcial | Las cuentas nuevas empiezan con el rol mínimo y solo administración cambia roles ([ADR-0008](../../negocio/decisiones/0008-modelo-de-autorizacion.md)). Falta quién autoriza cada rol, la revisión periódica y la política de acceso remoto. |
| `op.acc.5` Mecanismo de autenticación (usuarios externos) | Aplica + [R2 o R3 o R4] + R5 | Proyecto e INTEF | Pendiente | Se registran los accesos ([`audit.ts`](../../../apps/api/src/auth/audit.ts)), las sesiones caducan a los 7 días y la biblioteca de autenticación limita la frecuencia de intentos en producción ([`auth/config.ts`](../../../apps/api/src/auth/config.ts)). No hay segundo factor ni certificado propios, no se informa a la persona de su último acceso y los intentos fallidos no indican la cuenta. Hay que confirmar qué aporta el acceso institucional por OIDC. |
| `op.acc.6` Mecanismo de autenticación (usuarios de la organización) | Aplica + [R1 o R2 o R3 o R4] + R5 + R8 + R9 | Proyecto e INTEF | Pendiente | Igual que `op.acc.5`. El refuerzo R8 exige doble factor a quien accede desde fuera de una zona controlada, y eso incluye a administración, edición y curación. |

### Explotación (`op.exp`)

| Medida | MEDIA | Responde | Estado | Evidencia y lo que falta |
|---|---|---|---|---|
| `op.exp.1` Inventario de activos | Aplica | Operación | Parcial | El código, sus dependencias (`bun.lock`) y los contenedores ([`docker-compose.yml`](../../operaciones/despliegue/docker-compose.yml)) están identificados. Falta el inventario de producción con sus responsables. |
| `op.exp.2` Configuración de seguridad | Aplica | Proyecto y Operación | Parcial | El servicio de miniaturas funciona con privilegios mínimos ([`docker-compose.yml`](../../operaciones/despliegue/docker-compose.yml)). La imagen carga datos y cuentas de ejemplo al arrancar, salvo con `LOAD_SAMPLE_DATA=false`, que es el valor por defecto de ese mismo fichero de despliegue (#801). Falta la configuración segura del servidor. |
| `op.exp.3` Gestión de la configuración de seguridad | Aplica + R1 | Operación | Parcial | La configuración de los contenedores está en git y cambia con PR. Falta la configuración autorizada del servidor y su revisión periódica. |
| `op.exp.4` Mantenimiento y actualizaciones de seguridad | Aplica + R1 | Proyecto y Operación | Parcial | Dependabot propone actualizaciones ([ADR-0040](../../negocio/decisiones/0040-dependabot-bun-y-workspaces-monorepo.md)) y Trivy revisa las imágenes al publicarlas, sin bloquear ([`ci.yml`](../../../.github/workflows/ci.yml)). Falta el plazo para aplicar los parches y un entorno de preproducción (R1). |
| `op.exp.5` Gestión de cambios | Aplica | Proyecto y Operación | Parcial | Los cambios de código pasan por PR desde el 22/12/2026. Desde el 23/12/2026 GitHub exige también una aprobación y el check `summary`, que resume las pruebas del CI ([`ci.yml`](../../../.github/workflows/ci.yml), #784). Desde el 24/12/2026, cuatro cuentas pueden fusionar una PR sin esos dos requisitos ([AGENTS.md](../../../AGENTS.md#revisión-y-fusión-de-pull-requests)). Falta el registro de los cambios en producción (#787). |
| `op.exp.6` Protección frente a código dañino | Aplica + R1 + R2 | Operación | Pendiente | Los `.elpx` se validan al subirlos y se muestran aislados ([ADR-0026](../../negocio/decisiones/0026-apertura-segura-elpx.md)), pero no se analizan en busca de código dañino. Falta la protección del servidor. |
| `op.exp.7` Gestión de incidentes | Aplica + R1 + R2 | INTEF | Parcial | Hay un procedimiento para [secretos filtrados](../../operaciones/filtracion-de-secretos.md) y avisos privados de vulnerabilidades en GitHub. Falta el proceso general y la notificación al CCN-CERT y a la AEPD. |
| `op.exp.8` Registro de la actividad | Aplica + R1 + R2 + R3 + R4 | Proyecto y Operación | Parcial | Se guardan los accesos a la API ([`audit.ts`](../../../apps/api/src/auth/audit.ts)), los inicios y cierres de sesión ([`auth/config.ts`](../../../apps/api/src/auth/config.ts)) y los cambios de rol y de estado de las cuentas ([`users.ts`](../../../apps/api/src/routes/admin/users.ts)). Si falla la escritura de un acceso, la petición sigue adelante y no queda aviso. Faltan el plazo de conservación, quién los revisa, la hora de referencia y los registros del servidor. |
| `op.exp.9` Registro de la gestión de incidentes | Aplica | INTEF | Sin evidencia | Los incidentes de secretos filtrados los registra el jefe de servicio de Sistemas en su infraestructura interna ([decisión de INTEF](https://github.com/INTEF-Proyectos/procomun/issues/786#issuecomment-7948368018)). Falta confirmar si vale para los demás incidentes y acreditar el registro. |
| `op.exp.10` Protección de claves criptográficas | Aplica + R1 | Operación | Parcial | Los secretos no están en git, y GitHub avisa de los que detecta e intenta frenar su envío. Falta dónde se custodian, quién accede y cada cuánto se renuevan, y comprobar los algoritmos con la guía del CCN. |

### Recursos externos (`op.ext`)

| Medida | MEDIA | Responde | Estado | Evidencia y lo que falta |
|---|---|---|---|---|
| `op.ext.1` Contratación y acuerdos de nivel de servicio | Aplica | INTEF | Sin evidencia | Faltan los contratos y acuerdos de nivel de servicio. |
| `op.ext.2` Gestión diaria | Aplica | INTEF | Sin evidencia | Falta el seguimiento de los proveedores. |
| `op.ext.3` Protección de la cadena de suministro | No aplica | — | No aplica | El anexo II solo la exige en categoría ALTA. |
| `op.ext.4` Interconexión de sistemas | Aplica | INTEF y Proyecto | Parcial | El acceso por OIDC ([ADR-0007](../../negocio/decisiones/0007-autenticacion-y-sesiones.md)) y la API de publicación con tokens ([ADR-0024](../../negocio/decisiones/0024-api-publicacion-tokens.md)) están documentados. Falta la autorización de cada conexión en producción. |

### Servicios en la nube (`op.nub`)

| Medida | MEDIA | Responde | Estado | Evidencia y lo que falta |
|---|---|---|---|---|
| `op.nub.1` Protección de servicios en la nube | Aplica + R1 | INTEF | Sin evidencia | Hay que saber qué servicios en la nube se usan y si tienen certificación ENS. GitHub aloja el código y las imágenes. |

### Continuidad del servicio (`op.cont`)

| Medida | MEDIA | Responde | Estado | Evidencia y lo que falta |
|---|---|---|---|---|
| `op.cont.1` Análisis de impacto | Aplica | INTEF | Pendiente | El [plan de continuidad](plan-continuidad.md) propone objetivos, pero no hay análisis de impacto. |
| `op.cont.2` Plan de continuidad | No aplica | — | No aplica | El anexo II solo la exige con nivel ALTO de disponibilidad. |
| `op.cont.3` Pruebas periódicas | No aplica | — | No aplica | El anexo II solo la exige con nivel ALTO de disponibilidad. |
| `op.cont.4` Medios alternativos | No aplica | — | No aplica | El anexo II solo la exige con nivel ALTO de disponibilidad. |

### Monitorización del sistema (`op.mon`)

| Medida | MEDIA | Responde | Estado | Evidencia y lo que falta |
|---|---|---|---|---|
| `op.mon.1` Detección de intrusión | Aplica + R1 | Operación | Sin evidencia | No hay detección de intrusiones en el repositorio. |
| `op.mon.2` Sistema de métricas | Aplica + R1 + R2 | INTEF | Pendiente | No se recogen métricas de seguridad. |
| `op.mon.3` Vigilancia | Aplica + R1 + R2 | Operación | Parcial | CodeQL, Dependabot y Trivy vigilan el código y las imágenes. Falta reunir y correlacionar los eventos de seguridad de producción. |

## Medidas de protección

### Instalaciones e infraestructuras (`mp.if`)

| Medida | MEDIA | Responde | Estado | Evidencia y lo que falta |
|---|---|---|---|---|
| `mp.if.1` Áreas separadas y con control de acceso | Aplica | INTEF | Sin evidencia | La acredita el proveedor de alojamiento, por ejemplo con su certificación ENS. |
| `mp.if.2` Identificación de las personas | Aplica | INTEF | Sin evidencia | La acredita el proveedor de alojamiento, por ejemplo con su certificación ENS. |
| `mp.if.3` Acondicionamiento de los locales | Aplica | INTEF | Sin evidencia | La acredita el proveedor de alojamiento, por ejemplo con su certificación ENS. |
| `mp.if.4` Energía eléctrica | Aplica + R1 | INTEF | Sin evidencia | La acredita el proveedor de alojamiento, por ejemplo con su certificación ENS. |
| `mp.if.5` Protección frente a incendios | Aplica | INTEF | Sin evidencia | La acredita el proveedor de alojamiento, por ejemplo con su certificación ENS. |
| `mp.if.6` Protección frente a inundaciones | Aplica | INTEF | Sin evidencia | La acredita el proveedor de alojamiento, por ejemplo con su certificación ENS. |
| `mp.if.7` Registro de entrada y salida de equipamiento | Aplica | INTEF | Sin evidencia | La acredita el proveedor de alojamiento, por ejemplo con su certificación ENS. |

### Personal (`mp.per`)

| Medida | MEDIA | Responde | Estado | Evidencia y lo que falta |
|---|---|---|---|---|
| `mp.per.1` Caracterización del puesto de trabajo | Aplica | INTEF | Sin evidencia | Medida corporativa del INTEF. |
| `mp.per.2` Deberes y obligaciones | Aplica + R1 | INTEF | Sin evidencia | Medida corporativa del INTEF. Incluye al personal de las empresas contratadas. |
| `mp.per.3` Concienciación | Aplica | INTEF | Sin evidencia | Medida corporativa del INTEF. |
| `mp.per.4` Formación | Aplica | INTEF | Sin evidencia | Medida corporativa del INTEF. |

### Equipos (`mp.eq`)

| Medida | MEDIA | Responde | Estado | Evidencia y lo que falta |
|---|---|---|---|---|
| `mp.eq.1` Puesto de trabajo despejado | Aplica + R1 | INTEF | Sin evidencia | Medida corporativa del INTEF. |
| `mp.eq.2` Bloqueo de puesto de trabajo | Aplica | INTEF | Sin evidencia | Medida corporativa del INTEF. |
| `mp.eq.3` Protección de dispositivos portátiles | Aplica | INTEF | Sin evidencia | Medida corporativa del INTEF. |
| `mp.eq.4` Otros dispositivos conectados a la red | Aplica + R1 | INTEF | Sin evidencia | Medida corporativa del INTEF. |

### Comunicaciones (`mp.com`)

| Medida | MEDIA | Responde | Estado | Evidencia y lo que falta |
|---|---|---|---|---|
| `mp.com.1` Perímetro seguro | Aplica | Operación | Sin evidencia | Falta describir el cortafuegos y los flujos permitidos en producción. |
| `mp.com.2` Protección de la confidencialidad | Aplica + R1 | Operación | Sin evidencia | La cookie de sesión exige HTTPS cuando la dirección pública lo usa ([`cookie-config.ts`](../../../apps/api/src/auth/cookie-config.ts)). El TLS lo pone el proxy de producción, que no está en este repositorio. Falta su configuración y la de los accesos remotos. |
| `mp.com.3` Protección de la integridad y de la autenticidad | Aplica + R1 + R2 | Operación | Sin evidencia | Igual que `mp.com.2`. |
| `mp.com.4` Separación de flujos de información en la red | Aplica + [R1 o R2 o R3] | Operación | Parcial | El servicio de miniaturas está en una red sin salida al exterior ([`docker-compose.yml`](../../operaciones/despliegue/docker-compose.yml), [ADR-0046](../../negocio/decisiones/0046-miniaturas-generadas-en-servidor.md)). Es separación entre contenedores: falta saber si producción cumple R1, R2 o R3. |

### Soportes de información (`mp.si`)

| Medida | MEDIA | Responde | Estado | Evidencia y lo que falta |
|---|---|---|---|---|
| `mp.si.1` Marcado de soportes | Aplica | INTEF | Sin evidencia | Medida corporativa del INTEF. |
| `mp.si.2` Criptografía | Aplica | INTEF | Sin evidencia | Falta saber si los discos y las copias están cifrados. |
| `mp.si.3` Custodia | Aplica | INTEF | Sin evidencia | Medida corporativa del INTEF. |
| `mp.si.4` Transporte | Aplica | INTEF | Sin evidencia | Medida corporativa del INTEF. |
| `mp.si.5` Borrado y destrucción | Aplica + R1 | INTEF | Sin evidencia | Depende también del proveedor de alojamiento. |

### Aplicaciones informáticas (`mp.sw`)

| Medida | MEDIA | Responde | Estado | Evidencia y lo que falta |
|---|---|---|---|---|
| `mp.sw.1` Desarrollo de aplicaciones | Aplica + R1 + R2 + R3 + R4 | Proyecto | Parcial | Hay requisitos y ADR, pruebas automáticas ([`ci.yml`](../../../.github/workflows/ci.yml)), análisis con [CodeQL](design.md#análisis-estático-con-codeql-2026-12-22) y datos ficticios en las pruebas. Las 14 alertas iniciales de CodeQL están corregidas (#820) y el 24/12/2026 no queda ninguna abierta. Falta adoptar una metodología de desarrollo seguro reconocida (R2). |
| `mp.sw.2` Aceptación y puesta en servicio | Aplica + R1 | Proyecto e INTEF | Pendiente | El CI prueba cada cambio ([`ci.yml`](../../../.github/workflows/ci.yml)) y hay un [procedimiento](../../operaciones/versiones-y-actualizacion.md) para probar, aceptar y registrar cada versión (#801). No hay preproducción (R1) ni acta de aceptación. Todavía no se ha publicado ninguna versión. |

### Información (`mp.info`)

| Medida | MEDIA | Responde | Estado | Evidencia y lo que falta |
|---|---|---|---|---|
| `mp.info.1` Datos personales | Aplica | INTEF | Parcial | Los tratamientos y las bajas están definidos en la [ADR-0051](../../negocio/decisiones/0051-tratamiento-datos-personales-y-baja-de-cuentas.md). Falta la validación de la persona delegada de protección de datos y los textos legales (#504). |
| `mp.info.2` Calificación de la información | Aplica | INTEF | Parcial | La [categorización](categorizacion.md) valora las cinco dimensiones. Falta que la apruebe quien es responsable de la información. |
| `mp.info.3` Firma electrónica | Aplica + R1 + R2 + R3 | INTEF | Por decidir | La plataforma no firma documentos electrónicamente. INTEF tiene que confirmar si se justifica como no aplicable. |
| `mp.info.4` Sellos de tiempo | No aplica | — | No aplica | El anexo II solo la exige con nivel ALTO de trazabilidad. |
| `mp.info.5` Limpieza de documentos | Aplica | Proyecto e INTEF | Pendiente | No hay una regla sobre los metadatos ocultos de los ficheros que se publican. |
| `mp.info.6` Copias de seguridad | Aplica + R1 | Operación | Pendiente | Hay [instrucciones](../../operaciones/operaciones.md) para copiar a mano. No consta que haya copias programadas ni pruebas de restauración (R1). |

### Servicios (`mp.s`)

| Medida | MEDIA | Responde | Estado | Evidencia y lo que falta |
|---|---|---|---|---|
| `mp.s.1` Protección del correo electrónico | Aplica | INTEF | Sin evidencia | La plataforma envía avisos por el servidor de correo que se configure. Falta la protección de ese servidor y del dominio. |
| `mp.s.2` Protección de servicios y aplicaciones web | Aplica + [R1 o R2] | Proyecto | Parcial | La API exige sesión y permisos ([ADR-0008](../../negocio/decisiones/0008-modelo-de-autorizacion.md), [ADR-0041](../../negocio/decisiones/0041-controles-seguridad-recursos-uploads.md)), React escapa el contenido y los `.elpx` se abren sin acceso a la sesión ([ADR-0026](../../negocio/decisiones/0026-apertura-segura-elpx.md)). CodeQL analiza el código. Falta la auditoría de seguridad de R1 o R2, con su procedimiento. |
| `mp.s.3` Protección de la navegación web | Aplica | INTEF | Sin evidencia | Medida corporativa del INTEF. |
| `mp.s.4` Protección frente a denegación de servicio | Aplica | Operación | Parcial | Hay límites para las subidas y para el tamaño de los `.elpx` ([ADR-0041](../../negocio/decisiones/0041-controles-seguridad-recursos-uploads.md), [ADR-0026](../../negocio/decisiones/0026-apertura-segura-elpx.md)). Falta la protección de red. |

## Para poder firmarla

1. Confirmar quién es responsable de la información, del servicio, de la seguridad y del sistema.
2. Aprobar la categorización y completar el análisis de riesgos.
3. Reunir las evidencias de INTEF, del alojamiento y de quien opera el servicio.
4. Decidir el segundo factor de autenticación, el plazo de conservación de los registros, las copias y sus pruebas, y la preproducción.
5. Revisar los estados y firmar.
