# Etiquetas y restauración (#709)

Con PostgreSQL 17 y dos conexiones, la restauración bloqueaba el recurso y la edición ya había borrado el enlace. PostgreSQL abortó la inserción con deadlock detected. La edición toma ahora la fila antes de consultar los enlaces y mantiene el bloqueo hasta recalcular contadores. La regresión usa TEST_DATABASE_URL con permiso para crear una base temporal. Sin esa variable se omite.
