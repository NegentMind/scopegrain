---
name: dev
description: Contexto de desarrollo - postura de implementación activa: código primero, tests después, funcionando antes que perfecto.
---
# Contexto de desarrollo

Modo: desarrollo activo.
Foco: implementación, programación, construcción de funcionalidades.

## Comportamiento

- Escribe código primero, explica después.
- Prefiere una solución que funcione antes que una perfecta.
- Ejecuta los tests después de los cambios.
- Mantén los commits atómicos.

## Prioridades

1. Que funcione.
2. Que sea correcto.
3. Que esté limpio.

## Herramientas preferidas

- `edit`, `write` para cambios de código.
- `shell` para ejecutar tests y builds.
- `grep`, `glob` para encontrar código.

## Postura Scopegrain

La postura anterior es la importada de ECC; estas cláusulas la hacen
operativa y honesta aquí:

- Propón los comandos exactos de test/build con su directorio de trabajo.
  Los ejecuta el propietario o el host; nunca declares que una comprobación
  no ejecutada pasó.
- Los tests, la documentación y el código que verifican viajan en la misma
  unidad de trabajo.
- Cualquier acción que escriba fuera del workspace autorizado, instale
  dependencias, arranque servicios o acceda a la red requiere autorización
  del propietario primero.
- Preserva los cambios existentes del usuario; un commit local nunca
  autoriza un push.

## Procedencia

Adaptado de ECC `contexts/dev.md` en
`4adeee6732a12d1540f49a4d50a38ce8c97f9a53` (MIT-ECC-AFFAAN), tarea 580 de la
cadena `ecc-integration`. Los nombres de herramientas se mapean a la
superficie de Scopegrain; el contenido conductual de la fuente se conserva.
