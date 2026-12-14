# Feature — Filtros y ficha de detalle de usuarios (#719)

* Origen: #719, apartado 7 de #655. Alcance aprobado en
  https://github.com/INTEF-Proyectos/procomun/issues/655#issuecomment-7691024955
* Estado: en curso

## Problema

El listado de usuarios del panel permite buscar por nombre o correo y filtrar
por rol, pero no separa las cuentas activas de las bloqueadas, y no existe una
ficha de detalle. Quien administra no puede ver cuándo accedió una cuenta, qué
recursos creó ni qué actividad tiene registrada, así que cualquier incidencia se
resuelve a ciegas.

## Alcance

* Filtro del listado por cuenta activa o bloqueada.
* Ficha de detalle para administración con:
  * último acceso autenticado;
  * recursos asociados, es decir, los creados por la cuenta;
  * actividad disponible, paginada.
* Reutilizar el seguimiento de actividad de #717 (`user.last_login_at` y
  `activity_events`).

## Requisitos

* RF-1. El listado acepta `status=active` y `status=blocked`; sin valor muestra
  todas las cuentas.
* RF-2. La ficha y sus listas solo las ve la administración (rol `admin`), igual
  que la sección de usuarios del panel.
* RF-3. El último acceso sale de `user.last_login_at`. Si no hay ningún acceso,
  se dice expresamente; no se inventa una fecha.
* RF-4. Los recursos asociados son los que la cuenta creó, con su estado
  editorial y un enlace a la edición.
* RF-5. La actividad sale de los eventos ya registrados, del más reciente al más
  antiguo y con paginación en la base de datos.

## Fuera de alcance

* DNI, apellidos separados y cualquier dato personal que no haga falta
  (ADR-0037).
* Campos de seguimiento nuevos: #717 ya dejó los necesarios.
* Administración de organizaciones y sus miembros, pendiente de valoración en
  #655.
