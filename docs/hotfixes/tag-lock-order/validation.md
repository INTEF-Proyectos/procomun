# Etiquetas y restauración (#709)

Con PostgreSQL 17 y dos conexiones, la restauración bloqueaba el recurso y la edición ya había borrado el enlace. PostgreSQL abortó la inserción con deadlock detected. La edición toma ahora la fila antes de consultar los enlaces y mantiene el bloqueo hasta recalcular contadores. La regresión usa TEST_DATABASE_URL con permiso para crear una base temporal. Sin esa variable se omite.

## 2026-12-12 · Etiquetas compartidas entre recursos

En la revisión de #711, Jacobo detectó un interbloqueo entre dos guardados de recursos distintos que añadían las mismas etiquetas en orden inverso: cada uno actualizaba los contadores de `tags` en el orden de su petición. La nueva regresión, con dos conexiones, mostró también contadores desfasados, porque cada transacción contaba antes de que la otra confirmara. Ahora la edición bloquea las etiquetas afectadas en orden de id con `FOR NO KEY UPDATE` antes de contar. `FOR UPDATE` no vale: choca con el `KEY SHARE` que toma la clave foránea al insertar el enlace. La prueba falla sin el cambio (contador 2 en lugar de 1) y pasa cinco veces seguidas con él en PostgreSQL 17. Suite completa: 2982 pruebas correctas y tipos limpios.

## 2026-12-14 · Alta simultánea de las mismas etiquetas nuevas

Segunda revisión de #711: con dos conexiones y etiquetas sin sembrar, dos guardados de recursos distintos que creaban las mismas dos etiquetas en orden inverso se interbloqueaban en el índice único `tags_slug_key` (o chocaban con `duplicate key`). Ahora `setResourceTagsByLabels` resuelve las etiquetas en orden estable por slug (desempate por etiqueta) y `ensureTag` inserta con `ON CONFLICT DO NOTHING` sobre el slug: si otra transacción ganó, reutiliza su fila. La nueva regresión hace 30 rondas con PostgreSQL 17 y dos conexiones; comprueba que ambos guardados terminan, que cada etiqueta existe una sola vez y que su contador coincide con los enlaces reales. Falla antes del cambio y pasa cinco veces seguidas con él; sin `TEST_DATABASE_URL` se omite. Validación: `bun test packages/db` con PostgreSQL (630 pruebas), 40 pruebas de etiquetas en la API y tipos limpios.
