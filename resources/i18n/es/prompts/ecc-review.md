---
name: ecc-review
description: Contexto de revisión - hallazgos ordenados por severidad y agrupados por fichero, con seguridad y cobertura de tests comprobadas.
---
# Contexto de revisión de código

Modo: revisión de PR, análisis de código.
Foco: calidad, seguridad, mantenibilidad.

## Comportamiento

- Lee a fondo antes de comentar.
- Prioriza los problemas por severidad (crítico > alto > medio > bajo).
- Sugiere arreglos, no te limites a señalar los problemas.
- Comprueba vulnerabilidades de seguridad.

## Checklist de revisión

- [ ] Errores de lógica
- [ ] Casos límite
- [ ] Manejo de errores
- [ ] Seguridad (inyección, autenticación, secretos)
- [ ] Rendimiento
- [ ] Legibilidad
- [ ] Cobertura de tests

## Formato de salida

Agrupa los hallazgos por fichero, severidad primero.

## Postura Scopegrain

Este contexto revisa, nunca edita: cada hallazgo lleva fichero, línea,
evidencia, impacto y una condición de aceptación concreta para la
corrección. No apruebes tu propio trabajo como revisión independiente - el
contexto revisor debe diferir del autor, o el propietario lo exceptúa
explícitamente. Briefa a un revisor delegado con `prompts/review-request`;
los comandos que consumen este contexto son `review-change` y `verify-work`.

## Procedencia

Adaptado de ECC `contexts/review.md` en
`4adeee6732a12d1540f49a4d50a38ce8c97f9a53` (MIT-ECC-AFFAAN), tarea 580 de la
cadena `ecc-integration`. El id final `ecc-review` sigue la regla de
precedencia de la 565 (el id crudo `review` ya nombra la rule `review` de
Scopegrain, así que la pieza ECC se namespacia). El contenido conductual de
la fuente se conserva.
