# Documentación de Scopegrain

Este directorio separa la documentación destinada a quien usa Scopegrain de la
documentación interna de mantenimiento, historia y evaluación.

## Documentación para usuario final

Vive en la raíz de `docs/` (español, canónico) y en `docs/en/` (traducción al
inglés). Cubre instalación y primeros pasos, uso diario, superficies públicas,
seguridad y límites:

- [Índice documental](index.md) — navegación completa por audiencia.
- [README del repositorio](../README.md) — qué es Scopegrain, instalación y uso.
- [Producto](../PRODUCT.md) y [Diseño](../DESIGN.md) — definición del producto
  en palabras del propietario y reglas visuales del visor.

## Documentación interna

Vive en `docs/internal/` para el español y `docs/internal/en/` para el inglés,
con la misma estructura de nombres. Incluye arquitectura, ADRs, metodología y
verificación, contrato y posicionamiento del producto, procedencia, scorecard
de calidad, documentación histórica, demo y material del piloto externo.

- [Índice interno](internal/README.md) — lista completa y agrupada.
- [ADRs](../docs/adr/README.md) — las decisiones estructurales canónicas siguen
  en `docs/adr/` porque `src/core/doctor.mjs` lee ese directorio en la
  comprobación `experimental-modules`.

## Documentación generada

El [mapa de capacidades](capability-map.md) y el
[informe del sistema](system-report.md) conservan bloques generados por
`scripts/generate-docs.mjs`; se regeneran con ese script y no se editan a mano.
Se mantienen en la raíz de `docs/` porque el generador y
`scripts/check-requirements.mjs` fijan esas rutas.

## Idioma y enlaces

- El español es la versión canónica y `docs/en/` mantiene la traducción inglesa
  con sello `translated-from` cuando existe pareja.
- Los documentos internos traducidos viven en `docs/internal/en/` con su sello
  apuntando a la ruta interna española.
- La taxonomía se aplicó moviendo documentos internos desde `docs/` y
  `docs/en/` a `docs/internal/` y `docs/internal/en/`; no se eliminó historia.
  Los documentos históricos y de evaluación conservan sus advertencias de
  contexto.
