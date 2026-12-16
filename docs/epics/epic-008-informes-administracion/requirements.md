# Épica 008 — Informes de administración

* Origen: #717, apartado 3 de #655 (prioridad alta), alcance aprobado en
  https://github.com/INTEF-Proyectos/procomun/issues/655#issuecomment-7691024955
* Estado: en curso

## Problema

El panel de administración actual muestra indicadores del catálogo, pero no
permite consultar ni exportar la actividad de la plataforma. El Procomún
antiguo sí tenía generación de informes y se usa para el seguimiento, las
memorias de actividad y los informes institucionales.

«Informes» no es «Denuncias»: las denuncias son la cola de moderación de
contenido; los informes son consultas y exportaciones de actividad.

## Objetivos

* Informes de recursos por fechas, licencia, etiqueta, colección y tipo, con
  filtros combinables.
* Informes de usuarios: altas, último acceso, usuarios más activos y bajas.
* Exportación CSV de todos ellos, sin inyección de fórmulas.
* Registrar de forma duradera el último acceso autenticado, la última visita
  válida y la agregación diaria de visitas.
* Mecanismo de auditoría de bajas de ADR-0051 dentro del alcance aprobado.
* Consultas filtradas, agregadas y paginadas en la base de datos.

## Fuera de alcance

Informes de la aplicación móvil, boletines y suscriptores, Banco Multimedia y
cualquier funcionalidad no decidida en #655.

## Features

* [feature-informes-panel](features/feature-informes-panel/design.md)
