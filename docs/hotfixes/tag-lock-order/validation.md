# Etiquetas y restauración (#709)

Con PostgreSQL 17 y dos conexiones, la restauración bloqueaba el recurso y la edición ya había borrado el enlace. PostgreSQL abortó la inserción con deadlock detected. La edición toma ahora la fila antes de consultar los enlaces y mantiene el bloqueo hasta recalcular contadores. La regresión usa TEST_DATABASE_URL con permiso para crear una base temporal. Sin esa variable se omite.

## 2026-12-12 · Etiquetas compartidas entre recursos

En la revisión de #711, Jacobo detectó un interbloqueo entre dos guardados de recursos distintos que añadían las mismas etiquetas en orden inverso: cada uno actualizaba los contadores de `tags` en el orden de su petición. La nueva regresión, con dos conexiones, mostró también contadores desfasados, porque cada transacción contaba antes de que la otra confirmara. Ahora la edición bloquea las etiquetas afectadas en orden de id con `FOR NO KEY UPDATE` antes de contar. `FOR UPDATE` no vale: choca con el `KEY SHARE` que toma la clave foránea al insertar el enlace. La prueba falla sin el cambio (contador 2 en lugar de 1) y pasa cinco veces seguidas con él en PostgreSQL 17. Suite completa: 2982 pruebas correctas y tipos limpios.

## 2026-12-14 · Alta simultánea de las mismas etiquetas nuevas

Segunda revisión de #711: con dos conexiones y etiquetas sin sembrar, dos guardados de recursos distintos que creaban las mismas dos etiquetas en orden inverso se interbloqueaban en el índice único `tags_slug_key` (o chocaban con `duplicate key`). Ahora `setResourceTagsByLabels` resuelve las etiquetas en orden estable por slug (desempate por etiqueta) y `ensureTag` inserta con `ON CONFLICT DO NOTHING` sobre el slug: si otra transacción ganó, reutiliza su fila. La nueva regresión hace 30 rondas con PostgreSQL 17 y dos conexiones; comprueba que ambos guardados terminan, que cada etiqueta existe una sola vez y que su contador coincide con los enlaces reales. Falla antes del cambio y pasa cinco veces seguidas con él; sin `TEST_DATABASE_URL` se omite. Validación: `bun test packages/db` con PostgreSQL (630 pruebas), 40 pruebas de etiquetas en la API y tipos limpios.

## 2026-12-14 · Fusión de etiquetas y guardado del recurso en paralelo

Tercera revisión de #711: Jacobo reprodujo un interbloqueo al fusionar etiquetas desde el panel mientras se guardaban las de un recurso. La edición bloquea las etiquetas en orden de id; la fusión modificaba primero el origen y después recalculaba el contador del destino, así que podía adquirirlos en orden inverso y PostgreSQL abortaba el guardado con `40P01`.

Ahora `lockTagsInIdOrder` centraliza la adquisición en `packages/db/src/repository/tags.ts`: `FOR NO KEY UPDATE` sobre las filas ordenadas por id, antes de tocar enlaces o contadores. Se usa en la edición de recurso (antes de insertar o borrar enlaces), en la fusión (origen, destino y sinónimos), en el borrado y en la sustitución de palabras clave del catálogo. `NO KEY UPDATE` sigue siendo el modo compatible con el `KEY SHARE` de las claves foráneas. La regresión nueva (`tag-lock.integration.test.ts`) usa PostgreSQL 17, dos conexiones y una pausa controlada por disparador y cerrojo consultivo: fusiona la etiqueta de id mayor en la menor mientras el recurso guarda las dos. Antes del cambio, el guardado se abortaba con `40P01`; ahora terminan ambas operaciones y los contadores de las dos etiquetas coinciden con sus enlaces reales. Se conservan las regresiones anteriores. Validación: `bun test packages/db` con PostgreSQL (681 pruebas), 15 pruebas de etiquetas de la API, lint y tipos limpios.

## 2026-12-14 · Revisión integrada con la gestión del catálogo (#725)

La revisión conjunta de las ramas de #711 y #725 encontró un interbloqueo que las pruebas de cada rama por separado no veían: fusionar una etiqueta mientras se guardaban las de un recurso **que ya tenía enlazado el término origen**. La fusión mueve el enlace al destino y su clave foránea pide `KEY SHARE` sobre el recurso; la edición bloqueaba antes ese recurso con `FOR UPDATE`, incompatible con `KEY SHARE`, y esperaba a su vez las etiquetas que la fusión retenía: ciclo 40P01. Además, al desbloquearse, la edición insertaba un enlace que la fusión ya había movido y PostgreSQL la abortaba con 23505.

Arreglo: el recurso se bloquea con `FOR NO KEY UPDATE` (en `setResourceTagsByLabels` y en `lockResource` de la restauración), que sigue serializando edición y restauración entre sí y con la otra edición, pero es compatible con el `KEY SHARE` de las claves foráneas; y la inserción de enlaces usa `ON CONFLICT DO NOTHING`, porque el enlace puede existir ya. La regresión nueva reproduce el caso con el recurso enlazado al origen y una pausa por disparador: antes del cambio abortaba con 40P01/23505 y ahora terminan las dos operaciones con contadores iguales a los enlaces reales.

## 2026-12-16 · Revalidación tras los bloqueos: enlaces y etiqueta canónica

Cuarta revisión de #711 (sobre `8ad175f1`): con una pausa controlada en la fusión y esperando a que el guardado quedara bloqueado, quedaban dos casos. El guardado resolvía las etiquetas pedidas y calculaba altas y bajas **antes** de esperar por los bloqueos; cuando la fusión terminaba, seguía usando ese cálculo aunque hubieran cambiado los enlaces o la etiqueta canónica.

- **Caso A.** El recurso tiene la etiqueta de origen y se guarda una lista vacía mientras se fusiona: ambas operaciones terminaban, pero el recurso conservaba la etiqueta de destino. Antes: `["vaciar b"]`; ahora: `[]`.
- **Caso B.** Se añade la etiqueta de origen a otro recurso mientras se fusiona: el recurso quedaba enlazado al origen, ya sinónimo, en vez de a la canónica. Antes: `["canónica a"]` con enlace al sinónimo; ahora: `["canónica b"]` sin enlaces al sinónimo.

Arreglo en `setResourceTagsByLabels` (`packages/db/src/repository/tags.ts`): tras adquirir los bloqueos en orden de id se releen los enlaces actuales del recurso y se sigue el mapeo de sinónimos con lecturas frescas (READ COMMITTED ve lo confirmado por la fusión); el plan de altas y bajas se calcula solo cuando todas las filas implicadas (reales y canónicas) están bloqueadas. Si la revalidación descubre una etiqueta menor que la mayor ya retenida, la transacción se deshace y se reintenta (máximo 3 intentos): los bloqueos se vuelven a pedir en orden ascendente desde cero y el ciclo de esperas no puede cerrarse. `FOR NO KEY UPDATE` se mantiene.

Regresiones nuevas en `tag-lock.integration.test.ts`, con PostgreSQL 17.12, dos conexiones y una puerta por disparador y cerrojo consultivo que detiene la fusión justo después de marcar el origen como sinónimo: «vaciar las etiquetas mientras se fusiona la enlazada no conserva la de destino (#711)» y «añadir una etiqueta mientras se fusiona enlaza la canónica, no el sinónimo (#711)». Las dos fallan antes del cambio por la razón descrita y pasan cinco veces seguidas con él; se conservan las cinco regresiones anteriores. Validación: `bun test packages/db` con PostgreSQL (688 pruebas, 0 fallos), 10 pruebas de etiquetas de la API, `bun run check-types` limpio y biome sin avisos nuevos en lo tocado.

## 2026-12-17 · Fusión y borrado simultáneos con sinónimos (#756)

Jacobo informó de un `40P01` entre la fusión y el borrado de la misma etiqueta sobre `ee0c0366`: el borrado bloqueaba de una vez la etiqueta y sus sinónimos, y la fusión bloqueaba origen y destino y después los sinónimos. Con un sinónimo de id menor que su canónica, cada transacción retenía la fila que la otra esperaba. En `main` ya no ocurre: desde la integración de #711 y #725, `lockTagAndSynonymsInOrder` es la única forma de bloquear de la fusión y del borrado, con origen, destino y sinónimos en una sola pasada ascendente de id. La regresión «fusionar y borrar una etiqueta con un sinónimo anterior no se interbloquea (#756)» lo comprueba: con el `tags.ts` de `ee0c0366` aborta con `deadlock detected` (`40P01`) y con el de `main` pasa.

Quedaba el segundo criterio, el conflicto explícito. La fusión revalidaba tras bloquear, pero si otra operación había cambiado las etiquetas mientras esperaba, respondía 404 (origen borrado), 400 (destino convertido en sinónimo) o seguía adelante (origen ya fusionado en otro término, con lo que el sinónimo apuntaba a un término distinto del que había recibido sus enlaces). Al agotar los reintentos, el error interno acababa en 500.

Ahora `mergeTags` y `deleteTag` anotan, antes de pedir los bloqueos, qué etiquetas existían y cuáles eran canónicas. Si tras bloquear una ya no existe o una canónica es ya sinónimo, lanzan `TagConflictError`. La API lo devuelve como 409 en `POST /api/admin/tags/merge`, en `DELETE /api/admin/tags/:id` y en `POST /api/admin/keywords/merge`. Lo mismo ocurre al agotar los reintentos. Borrar una etiqueta que otra transacción acaba de convertir en sinónimo sigue permitido, como fija la regresión anterior: la base queda coherente y el sinónimo desaparece.

Regresiones nuevas en `tag-lock.integration.test.ts`, con PostgreSQL 17, dos conexiones y una puerta por disparador y cerrojo consultivo, sin esperas fijas:

- Borrar una etiqueta con sinónimo mientras se fusiona: la fusión da conflicto (antes `TagNotFoundError`). El sinónimo queda libre, el destino conserva sus enlaces y los contadores coinciden.
- Dos fusiones del mismo origen a la vez: la segunda da conflicto (antes terminaba y repuntaba el origen a otro término).
- Fusionar hacia un destino que otra fusión convierte en sinónimo: conflicto (antes `TagMergeError`, 400) y la base no cambia.
- Borrar el destino mientras se fusiona hacia él: no se interbloquea y los sinónimos que deja la fusión quedan desvinculados. Ya pasaba antes del cambio; se añade como cobertura.
