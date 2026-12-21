# ADR-0037 Modelo de perfil y migración de usuarios legacy

* Estado: Propuesto
* Fecha: 2026-08-06
* Agentes Implicados: [@.agents/skills/empresa-y-producto, @.agents/skills/arquitectura-solucion, @.agents/skills/ingestas-y-migraciones, @.agents/skills/metadatos-y-curacion, @.agents/skills/seguridad-privacidad-legal, @.agents/skills/documentacion-y-roadmap]

## Contexto y Problema

La migración de Procomún legacy dispone de `exportados-usuarios/usuarios.json`. La muestra observada contiene 28 campos por usuario y mezcla identidad, perfil educativo/profesional, localización, presencia web y datos especialmente sensibles o sin finalidad actual demostrada. El importador inicial solo contempla el mínimo de cuenta: identificador legacy, correo, nombre, estado y rol.

El equipo de migración necesita preservar la atribución y la información de perfil que ayude a reconocer autores y a reutilizar recursos, sin trasladar datos desproporcionados ni publicar datos históricos por defecto. La persona docente es la principal beneficiaria: debe poder identificar de forma fiable la autoría y contexto profesional de un recurso, mientras que la persona migrada conserva el control de la visibilidad de su perfil.

No se incluyen valores de ejemplo en esta ADR: el archivo de origen contiene datos personales y hashes de contraseña.

## Opciones Consideradas

* Mantener únicamente la cuenta mínima actual y descartar todo el perfil legacy.
* Copiar todos los campos de perfil al registro `user` de Better Auth durante la importación.
* Separar el perfil funcional de la cuenta de autenticación, clasificar campos por finalidad y migrar solo los autorizados con visibilidad privada por defecto.

## Decisión

Se propone la opción 3: mantener `user` como cuenta y autenticación, y añadir en una entrega posterior un perfil de usuario de dominio (`user_profile`) relacionado uno-a-uno con `user`. Ningún campo adicional se implementará ni cargará hasta que esta ADR sea aceptada y se complete la revisión de privacidad indicada más abajo.

El perfil separa datos de autenticación de datos de presentación y contexto educativo. La migración será idempotente por el identificador namespaced ya definido para el usuario legacy; las reejecuciones no sobrescribirán cambios posteriores realizados por la persona usuaria.

Los datos de presentación procedentes del legado (`display_name`, `bio` e `image`) pertenecen a `user_profile`, permanecen privados por defecto y se someten al mismo modelo de visibilidad por campo que el resto del perfil. Los campos homónimos o equivalentes que permanezcan en `user` por compatibilidad con Better Auth o con la cuenta mínima se consideran datos técnicos de cuenta y no son fuente de representación pública de autor.

### Clasificación y mapeo propuestos

| Origen legacy | Destino propuesto | Decisión y regla |
|---|---|---|
| `uid` | `user.id` / procedencia de migración | Conservar el ID namespaced actual; no duplicar el UID como identificador público. |
| `field_name_value`, `field_surname_value`, `field_surname_2_value`, fallback `name` | `user_profile.display_name` | Construir el nombre de presentación con partes no vacías; usar `name` solo como fallback. Normalizar espacios, importar como privado y no sobrescribir una edición posterior. El `user.name` técnico que ya pueda existir por la cuenta mínima queda fuera de la representación pública. |
| `field_sobre_mi_value` | `user_profile.bio` | Candidato a migración privada, con límite y saneado HTML/texto. No se copia a `user.bio`; solo se publica mediante una acción explícita de la persona usuaria. |
| `user_picture` | `user_profile.image` | Candidato condicionado a disponer de archivo, licencia/derechos y análisis antimalware. No se copia a `user.image`; sin esos controles se registra como incidencia y no se usa una URL heredada. |
| `field_educative_center_value`, `field_educative_center_url_uri` | `user_profile.organization`, `organizationUrl` | Campo de contexto educativo útil para atribución; URL validada como HTTPS y campo privado por defecto. |
| `field_user_ocupacion_actual_value`, `field_user_nivel_estudios_value`, `field_user_otros_estudios_value` | `user_profile.occupation`, `educationLevel`, `otherStudies` | Candidatos opcionales; texto normalizado, límites explícitos y visibilidad privada. Requieren revisión de utilidad editorial antes de habilitar publicación. |
| `field_country_country_code`, `field_country_administrative_area`, `field_country_locality` | `user_profile.countryCode`, `administrativeArea`, `locality` | País en ISO 3166-1 alfa-2 si es válido; resto opcional y privado. No se usará para búsqueda pública ni segmentación. |
| `field_website_value`, `field_user_facebook_value`, `field_user_linkedin_value`, `field_user_twitter_value` | `user_profile.links` | Lista normalizada con tipo y URL HTTPS. No se resuelve, rastrea ni publica automáticamente. |
| `timezone` | Preferencia de cuenta futura, fuera de `user_profile` | No migrar mientras no exista una preferencia de zona horaria con finalidad operativa definida. |
| `roles`, `status`, `mail` | Cuenta existente | Mantener las reglas del importador de cuentas; la ADR no modifica autorización ni verificación de correo. |
| `pass`, `field_dni_value`, `field_birthdate_value`, `field_sexo_value`, `field_descripcion_org_value` | — | Excluir. Contraseñas y DNI nunca se copian; fecha de nacimiento y sexo carecen de finalidad necesaria; la descripción de organización requiere fuente y base jurídica separadas. |

### Modelo lógico objetivo

La futura tabla `user_profile` tendrá `user_id` como clave primaria y clave foránea con borrado en cascada a `user`. Incluirá únicamente los campos de la tabla anterior que hayan superado la revisión de privacidad y un estado de visibilidad por campo, con valor inicial `private`. Las URLs sociales se almacenarán como datos estructurados validados, no como HTML.

`user` conserva exclusivamente los datos de cuenta y los campos que Better Auth o la cuenta mínima necesiten por compatibilidad. La migración de perfiles no copiará `bio` ni `image` a `user`; cualquier `user.name` técnico que ya exista no se utilizará para representación pública ni cambiará de visibilidad mediante esta ADR.

La propuesta no introduce endpoint público nuevo. La futura API deberá separar lectura propia autenticada, actualización propia y representación pública consentida; nunca deberá devolver campos privados al listar recursos o autores. La publicación será explícita por campo.

### Atribución, búsqueda y exposición pública

Antes de asociar usuarios legacy con recursos, la representación pública de autor y la búsqueda por autor deberán dejar de depender directamente de `user.name`. El código actual que exponga o indexe `user.name` como `createdByName` o como término de búsqueda deberá migrarse a una representación pública derivada de `user_profile.display_name` únicamente cuando ese campo tenga visibilidad pública.

Si `user_profile.display_name` no es público, la API no podrá usar `user.name` como fallback de presentación. El fallback editorial para recursos históricos deberá definirse en la feature de implementación —por ejemplo, conservar la atribución textual propia del recurso cuando exista— sin revelar campos privados de la cuenta.

Esta adaptación es una precondición para vincular cuentas legacy con recursos o habilitar búsqueda pública por autor. Hasta entonces, el importador mínimo de cuentas y la migración de perfiles permanecen desacoplados de la asociación con recursos.

### Flujo de migración posterior

1. Validar la versión del exportador, forma del JSON y campos permitidos.
2. Crear o localizar la cuenta por el ID legacy namespaced; no importar credenciales.
3. Normalizar y validar los campos admitidos; los inválidos generan incidencias por registro, sin abortar el lote.
4. Insertar el perfil en la misma transacción que la cuenta cuando corresponda, marcando cada campo como privado y registrando su procedencia legacy.
5. Registrar por campo `migration_batch_id`, identificador legacy, instante de importación y huella del valor normalizado; el informe del lote incluirá resultados y motivos sin valores personales.
6. Ante reejecución, un valor `null`, vacío o inválido se omite; un cambio del origen se registra como `changed-source-skipped`; los campos ya importados o editados por la persona usuaria no se sobrescriben.
7. El rollback por `migration_batch_id` solo podrá revertir valores que sigan asociados al mismo lote y cuya huella actual coincida con la huella importada; los campos editados, publicados o reasignados se omiten como conflicto.

## Consecuencias

### Positivas
* Conserva la atribución y el contexto educativo potencialmente útiles sin convertir Better Auth en un modelo de perfil amplio.
* Reduce exposición y lock-in: el perfil se puede exportar, suprimir o evolucionar sin afectar sesiones ni credenciales.
* Hace explícitos los campos que no se migran y evita que hashes, DNI o atributos sin finalidad entren en la nueva plataforma.
* Permite una ingesta repetible, trazable y reversible mediante procedencia por campo y lote de migración.
* Evita que datos técnicos de cuenta se conviertan accidentalmente en identidad pública o términos de búsqueda.

### Negativas / Riesgos
* La migración completa de perfiles se pospone hasta que exista migración de esquema, controles de visibilidad y validación de la base jurídica por el responsable del tratamiento.
* Algunos perfiles legacy quedarán con información incompleta frente al sistema original; se prefiere esta pérdida limitada a una retención desproporcionada.
* Las imágenes y enlaces requieren controles adicionales de procedencia, seguridad y derechos antes de importarse.
* La asociación automática de usuarios con recursos y la publicación de perfiles permanecen fuera de alcance hasta adaptar la atribución y búsqueda públicas al modelo de visibilidad definido en esta ADR.

## Notas de Implementación

Antes de implementar se debe completar una feature trazable en la épica 004 con requisitos, diseño, tareas y validación. Incluirá una migración Drizzle revisada, validadores TypeScript, pruebas unitarias e integración con PGlite/PostgreSQL, un `--dry-run`, informe sin PII y piloto con datos minimizados.

La feature deberá incluir pruebas que garanticen que los campos privados de `user_profile` y los datos técnicos de `user` no se filtran mediante listados de recursos, detalle, búsqueda, representación de autor ni endpoints públicos relacionados. También deberá cubrir la política de reimportación y rollback por lote descrita en esta ADR.

La aceptación de esta ADR exige una revisión conjunta de Producto, Arquitectura, Metadatos y Seguridad/Privacidad. Deben confirmarse finalidad, información a las personas afectadas, retención, ejercicio de derechos, visibilidad por defecto y el listado definitivo de campos. Hasta entonces, `import:legacy-users` conserva su alcance mínimo y no se ejecutará el lote completo de perfiles.

Relacionada con la issue #312, la épica `epic-004-migracion-legacy-procomun` y el importador inicial de usuarios propuesto en el PR #309.

## Adenda de revisión — 2026-08-12

La revisión del 12 de agosto queda incorporada en la decisión principal anterior. Esta adenda conserva la trazabilidad de los criterios que motivaron los ajustes y no introduce reglas alternativas.

### Privacidad de los datos de presentación

Los valores legacy destinados a presentación —nombre visible, biografía e imagen— se almacenan en `user_profile` como `display_name`, `bio` e `image`, sujetos a visibilidad por campo y con valor inicial `private`. `user.name`, `user.bio` y `user.image`, si continúan existiendo por compatibilidad con Better Auth o con la cuenta mínima, no son fuente de datos para la representación pública de autores ni para las respuestas públicas de recursos.

La asociación de usuarios legacy con recursos queda condicionada a que atribución y búsqueda públicas dejen de usar `user.name` directamente y respeten la visibilidad de `user_profile.display_name`.

### Procedencia y reversión por lote

Cada inserción o campo creado por la migración deberá registrar procedencia a nivel de campo: `migration_batch_id`, identificador legacy, instante de importación y una huella del valor normalizado. Una edición de la persona usuaria reemplaza esa procedencia por `user` y conserva la auditoría. El informe de lote contendrá solo identificadores y resultados, nunca valores personales.

El rollback de un `migration_batch_id` se realizará en una transacción y solo podrá eliminar el perfil, restablecer un campo o retirar un enlace cuando el registro siga marcado con ese mismo lote **y** la huella actual coincida con la huella importada. Si el campo fue editado, publicado o reasignado posteriormente, se omite y se informa como conflicto; nunca se sobrescribe una edición posterior. El rollback no borrará cuentas, sesiones ni recursos ya existentes, y mantendrá un registro auditable de los elementos revertidos y omitidos.

### Política de reimportación

La política inicial es de alta única y no sobrescritura:

1. Un valor legacy `null`, vacío o inválido no crea ni borra un campo y se anota como omitido.
2. Para un usuario ya importado, los valores legacy distintos se detectan mediante su huella y se anotan como `changed-source-skipped`; no actualizan el perfil ni su visibilidad.
3. Los campos ya editados por la persona usuaria nunca se modifican, incluso si el valor legacy vuelve a cambiar.
4. Una actualización desde el origen solo podrá existir en una feature posterior, con consentimiento/base jurídica revisados, comparación por campo y una regla explícita limitada a valores que sigan teniendo procedencia de migración.

Así el piloto implementará estas reglas cerradas, en lugar de decidirlas durante la ejecución. Cualquier política de sincronización posterior requerirá revisión de Producto, Seguridad/Privacidad y una nueva adenda o ADR.

## Adenda de implementación — 2026-10-27 (issue #456)

Con el JSON de prueba del exportador y la tabla de roles de la issue #456, Producto (INTEF) acordó qué se importa. Esta adenda recoge esas decisiones y lo que cambia respecto a la propuesta inicial; lo que no se menciona sigue como estaba.

### Roles y estado

| Rol de origen (`roles`) | Rol nuevo |
|---|---|
| `administrator`, `administrador` | `admin` |
| `publicador_certificado` | `editor` |
| `-`, vacío o sin rol, `bm_documentalista`, `gestor_de_odes` | `author` |
| Cualquier otro (p. ej. `Organization`) | `author`, listado en el informe (`unknownRoles`) hasta que se defina |

`roles` puede traer varios separados por coma; se queda el de más permisos (admin > editor > author). Ningún rol antiguo da `curator`. Los usuarios no registrados no tienen cuenta que importar.

Los usuarios bloqueados (`status: 0`) no se exportan ni se importan. Si llega alguno, el importador lo descarta sin crear nada (tampoco al reimportar) y lo cuenta en el informe (`discardedBlocked`). En la issue se planteó primero importarlos bloqueados; Producto lo cambió el 27 de octubre.

### Contraseñas

Cambia la decisión inicial de no importar contraseñas. Se guarda el hash antiguo en la cuenta de credenciales (`account.password`) y se verifica en el inicio de sesión: bcrypt de PHP (`$2y$`, truncando a 72 bytes como PHP) y el formato de Drupal 7 (`$S$`, SHA-512 iterado). Tras un inicio de sesión correcto, el hash se sustituye por el formato de better-auth (scrypt). Así nadie tiene que recuperar la contraseña y los hashes antiguos desaparecen con el uso. Un hash en otro formato no se importa y la persona tendrá que recuperar la contraseña; el informe lo cuenta (`withoutPassword`). El hash nunca aparece en el informe ni en los avisos.

### Datos que se importan

- Nombre visible: `field_name_value` + `field_surname_value` + `field_surname_2_value`. Se guarda en `user.name`, como el nombre de cualquier otra cuenta. `name` suele ser el correo y no se usa (solo como respaldo si no lo es).
- Perfil, en la tabla nueva `user_profile` (migración 0017), uno a uno con `user` y borrado en cascada: país (ISO 3166-1 alfa-2), localidad, centro educativo y su web, «sobre mí», web y redes (Facebook, LinkedIn, Twitter). Las URL se normalizan a http/https y las demás se descartan con aviso.
- No se importan, por minimización: DNI, fecha de nacimiento, sexo, nivel de estudios, otros estudios, ocupación, zona horaria, provincia (`field_country_administrative_area`) ni descripción de organización.
- La foto (`user_picture`) queda pendiente de que el exportador entregue los ficheros.

`user_profile` no tiene todavía visibilidad por campo: ningún endpoint lo expone, así que es privado. El «sobre mí» antiguo va a `user_profile.about` y no a `user.bio`, que sí se muestra en el perfil público. Cuando haya una pantalla de perfil que publique estos datos, tendrá que añadir la visibilidad por campo que propone esta ADR.

### Reimportación

Se mantiene la política de alta única y no sobrescritura, con el ID `legacy-procomun:user:<uid>`. Reimportar no cambia nombre, rol, estado, contraseña ni perfil de una cuenta existente. Solo añade lo que falte: la cuenta de credenciales si no hay ninguna (no sustituye una contraseña recuperada) y el perfil si no existe. Esto completa las cuentas creadas por la primera versión del importador (#309). Una cuenta nativa con el mismo correo no se toca.

### Pendiente

- El identificador real de una persona en el Procomún anterior es su correo. Los ODE ya traen `publicatorEmailStr`, así que el enlace recurso ↔ propietario irá por correo en otra entrega; el ID `legacy-procomun:user:<uid>` se mantiene.
- Las fotos llegarán como rutas `sites/default/files/...` que se descargarán de `https://procomun.intef.es/`.

- Procedencia por campo y reversión por `migration_batch_id`: no se implementan en esta entrega. El informe por lote sigue sin datos personales.
- Enlazar ODE, artículos e itinerarios con su propietario y descargar las fotos de perfil.
- Si alguna base ya se cargó con la versión anterior del importador, los usuarios que entraron como `editor` sin serlo no se corrigen al reimportar; hay que revisarlos a mano.

## Adenda — 2026-10-27: estado «bloqueado» (issue #456)

Sustituye lo dicho sobre los bloqueados en la adenda anterior. Producto (Jacobo, a indicación de Juanda) decide que los usuarios bloqueados **sí** se exportan e importan, para poder asociarles sus recursos antiguos, y que el nuevo Procomún tenga el estado «bloqueado» para cualquier cuenta.

### Importación

`status: 0` crea la cuenta bloqueada y `status: 1` la crea activa. Se importan también su contraseña y su perfil. Reimportar no cambia el estado de una cuenta que ya existe: lo decide la administración. El informe cuenta las cuentas nuevas bloqueadas (`importedBlocked`) y marca cada registro con `blocked`.

### Un solo estado en la plataforma

Antes había dos campos que no decían lo mismo:

- `user.is_active`: lo cambiaba el botón «Desactivar/Activar» de la administración. Solo lo comprobaban los tokens de API. Una cuenta desactivada seguía pudiendo iniciar sesión y conservaba sus sesiones.
- `user.banned` (plugin admin de better-auth): impide iniciar sesión, pero no cierra las sesiones abiertas ni lo miran los tokens. Solo lo usaba la baja lógica.

Ahora «bloqueado» es un único estado, `is_active = false`, y siempre se escribe junto con `banned = true` (sin caducidad, motivo en `ban_reason`):

- Lo pone y lo quita la administración con «Bloquear/Desbloquear» (el mismo `PATCH /api/admin/users/:id` con `isActive`). Una cuenta no puede bloquearse a sí misma. Una cuenta dada de baja no se desbloquea.
- Al bloquear se cierran todas sus sesiones.
- No puede iniciar sesión. Responde 403 con el código `BANNED_USER` y el mensaje «Tu cuenta está bloqueada…», que la pantalla de acceso muestra en todos los idiomas. Una comprobación en la creación de sesión cubre también las cuentas que solo tienen `is_active = false` (desactivadas antes de este cambio).
- Sus tokens de API se rechazan (403).
- Sus recursos publicados siguen visibles y con su autoría: ningún listado filtra por el estado de la cuenta.

La administración de usuarios no usa Paraglide (sus textos están en español en el código); «Bloquear», «Desbloquear» y «Bloqueado» siguen esa convención.

## Adenda — 2026-11-03: los usuarios importados entran como `editor` (issue #507)

Sustituye la tabla de roles de la adenda de implementación del 2026-10-27 (issue #456); lo demás sigue como estaba. En #507, Producto corrige el requisito: los perfiles que se importaban como `author` deben ser `editor`, para que publiquen sus recursos con los permisos de editor (relacionado con #506, que quita a los editores la opción de enviar a revisión). Las reglas de `admin` y `curator` no cambian.

| Rol de origen (`roles`) | Antes (#456) | Ahora (#507) |
|---|---|---|
| `administrator`, `administrador` | `admin` | `admin` |
| `publicador_certificado` | `editor` | `editor` |
| `-` (usuario autenticado), vacío o sin rol | `author` | `editor` |
| `bm_documentalista` | `author` | `editor` |
| `gestor_de_odes` | `author` | `editor` |
| Cualquier otro (p. ej. `Organization`) | `author`, en `unknownRoles` | `editor`, en `unknownRoles` hasta que se defina |

- Con varios roles separados por coma se queda el de más permisos: `admin` gana a `editor`. Como ya ningún rol da `author`, la precedencia queda en admin > editor.
- Ningún rol antiguo da `curator`. Los usuarios no registrados siguen sin cuenta que importar.
- Los roles desconocidos siguen en el informe (`unknownRoles`, con sus uid) y en el aviso del registro, que ahora dice «entra como editor».

### Corrección de lo ya importado

Reimportar sigue sin cambiar el rol de una cuenta existente, porque lo decide la administración. Por eso lo que entró como `author` con la versión anterior no se corrige solo. Para eso hay una pasada aparte, como `--fix-published` y `--fix-language` del importador de recursos:

`import:legacy-users --fix-roles --source-file <usuarios.json> [--dry-run] [--limit <n>] [--report-dir <ruta>]`

- Relee el JSON y aplica a cada registro el mapeo vigente.
- Solo cambia `author` → `editor`, y solo si el mapeo da `editor`. Un `admin` del origen que hoy esté en `author` no se toca.
- Busca la cuenta por el ID `legacy-procomun:user:<uid>`, nunca por correo. Una cuenta nativa no se toca aunque comparta correo.
- No toca cuentas `admin` ni `curator`, ni otro rol puesto a mano (`reader`…). Salen como `kept` en el informe, con el rol actual y el del mapeo.
- Solo escribe `user.role` y `user.updated_at`. Conserva el bloqueo (`is_active`, `banned`, `ban_reason`), las credenciales, el ID, el perfil y los recursos.
- Se puede repetir: una cuenta ya corregida cuenta como `unchanged`. La escritura lleva la condición `role = 'author'`, así que no pisa un cambio hecho a la vez desde la administración.
- `--dry-run` no escribe y da las mismas cifras.
- Escribe `informe_usuarios-correccion-roles-<runId>.json` (o `informe_usuarios-correccion-roles-dryrun-<runId>.json`). Lleva los totales (`fixed`, `unchanged`, `kept`, `notFound`, `errored`), los registros cambiados (o que cambiarían), los respetados y `unknownRoles`. Sin correos.

El rol se lee de la base de datos en cada petición (no hay caché de sesión en cookie), así que vale desde la siguiente petición, sin cerrar sesiones.

Límites:

- Una cuenta legacy que la administración haya puesto en `author` a propósito también pasaría a `editor`: no se distingue de una importada así. Antes de corregir hay que revisar la lista de `--dry-run`.
- La nota de la adenda del 2026-10-27 sobre las cuentas que entraron como `editor` con la versión de #309 deja de aplicar: `editor` es ahora el rol correcto. La excepción son las cuentas cargadas con #309 cuyo origen era `administrador` o una lista de roles con `administrator`: esa versión solo reconocía `administrator` como valor único, así que quedaron en `editor`. La corrección no las sube a `admin`. Salen como `kept` con `role: editor` y `mappedRole: admin`, y hay que revisarlas a mano.

## Adenda — 2026-11-16: perfil ampliado editable (issue #533)

Sale de la comparativa de #494. Allí se decidió dejar fuera ocupación, estudios y provincia y mantener el nombre completo en un solo campo.

### «Sobre mí» en un solo sitio

Había dos: `user.bio`, que edita `/perfil`, y `user_profile.about`, donde #488 importa el del Procomún anterior. Se queda solo `user_profile.about`, como pide esta ADR para los datos de presentación. La migración 0023 (`0023_user_bio_to_profile`) le pasa el `user.bio` no vacío y borra esa columna:

- Si la cuenta tiene los dos, prevalece `user.bio`, porque lo ha escrito la persona en la plataforma nueva. El importado nunca se le había mostrado.
- Un `user.bio` en blanco no borra el «Sobre mí» importado.

La API conserva el nombre `bio` en sus respuestas (`/users/me/profile` y la administración de usuarios). La adenda del 2026-10-27 decía que `user.bio` se mostraba en el perfil público. No era así: solo lo veían su dueño y la administración, y así sigue.

### Edición privada

En `/perfil` se editan país, localidad, centro educativo y su web, web personal, Facebook, Twitter y LinkedIn. Son privados hasta que #504 decida la visibilidad por campo: solo los devuelve `GET /api/v1/users/me/profile` a su dueño. Ni la administración de usuarios ni la ficha pública del autor (#487) los ven.

### Validación en el servidor

- Nombre: obligatorio, sin espacios sobrantes, hasta 255 caracteres. También en `PATCH /api/admin/users/:id`.
- «Sobre mí»: hasta 10.000 caracteres. Vacío se guarda como null.
- País: código ISO 3166-1 alfa-2 de la lista oficial.
- Webs: http o https con dominio, como en el importador. Si falta el esquema se añade `https://`.
- Localidad, centro y redes: texto de hasta 255 caracteres. Las redes se guardan como texto, porque el importador trae tanto usuarios como URL. Cuando #487 las muestre tendrá que convertirlas en enlaces seguros.

La validación está en `@procomun/db/user-profile` y la comparten la API y el formulario.

### Revisión de #586 — 2026-11-18

- La administración de usuarios ve el «Sobre mí» como antes de #533: solo el escrito en la plataforma nueva. `user_profile.about_edited_at` lo marca (la 0023 lo rellena al pasar `user.bio`, y cada edición lo actualiza). El importado sin editar solo lo ve su dueño en `/perfil`. Si la administración debe verlo, se decide en #504.
- `PATCH /api/v1/users/me/profile` guarda nombre, «Sobre mí» y datos ampliados en una transacción.
- El formulario de `/perfil` envía solo los campos que cambian. Si no se pudo leer el perfil, avisa y no vacía lo guardado; un país importado que no está en la lista (`XK`) no impide editar el resto.

## Renumeración de la migración — 2026-11-19

`0023_user_bio_to_profile` pasa a `0029_user_bio_to_profile` tras integrar la 0027 de «Artículo». Se conserva el orden de integración #586, #585 y #587.

## Adenda — 2026-12-21: no se migran las fotos de perfil (issue #710)

Producto (Juanda) decide en #710 que las fotos de perfil del Procomún anterior no se migran. Quien quiera tener foto tendrá que ponerla de nuevo en la plataforma nueva.

Sustituye lo que esta ADR decía de la foto: la fila de `user_picture` en la tabla de mapeo, «queda pendiente de que el exportador entregue los ficheros» en la adenda del 2026-10-27 y las dos entradas de «Pendiente» sobre descargar las fotos desde `https://procomun.intef.es/`.

- El importador ignora `user_picture`, como los demás campos excluidos. No descarga ficheros ni guarda la ruta.
- No se usa ninguna URL heredada como foto, ni en `user.image` ni en `user_profile`.
- El exportador no tiene que entregar los ficheros de las fotos.
- Hoy no hay subida de foto propia: el avatar sale de Gravatar o de la inicial del nombre. La foto propia, con consentimiento y retirada, se hará en la épica 007 (#504). Cuando esté disponible, cada persona podrá subir la suya.
