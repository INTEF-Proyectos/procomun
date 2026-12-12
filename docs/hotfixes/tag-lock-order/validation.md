# Etiquetas y restauración (#709)

Con PostgreSQL 17 y dos conexiones, la restauración bloqueaba el recurso y la edición ya había borrado el enlace. PostgreSQL abortó la inserción con deadlock detected. La edición toma ahora la fila antes de consultar los enlaces y mantiene el bloqueo hasta recalcular contadores. La regresión usa TEST_DATABASE_URL con permiso para crear una base temporal. Sin esa variable se omite.

## 2026-12-12 · Etiquetas compartidas entre recursos

En la revisión de #711, Jacobo detectó un interbloqueo entre dos guardados de recursos distintos que añadían las mismas etiquetas en orden inverso: cada uno actualizaba los contadores de `tags` en el orden de su petición. La nueva regresión, con dos conexiones, mostró también contadores desfasados, porque cada transacción contaba antes de que la otra confirmara. Ahora la edición bloquea las etiquetas afectadas en orden de id con `FOR NO KEY UPDATE` antes de contar. `FOR UPDATE` no vale: choca con el `KEY SHARE` que toma la clave foránea al insertar el enlace. La prueba falla sin el cambio (contador 2 en lugar de 1) y pasa cinco veces seguidas con él en PostgreSQL 17. Suite completa: 2982 pruebas correctas y tipos limpios.
