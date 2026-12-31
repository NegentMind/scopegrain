# Piloto externo v1

Estado: **paquete listo; ejecución bloqueada por credenciales y humanos
externos. Sin resultado empírico.**

Este directorio no contiene resultados de piloto. Contiene el material para
que 1–3 usuarios reales completen un proyecto acotado, y el protocolo que
decide de antemano qué cuenta como validación, refutación o resultado no
concluyente.

## Documentos

| Documento | Rol |
|---|---|
| [`validation-criteria.md`](validation-criteria.md) | **Protocolo pre-registrado**: hipótesis falsables, métricas primarias y secundarias, umbrales, tamaño de muestra, exclusiones y plan de análisis. Fijado antes de ver resultados. |
| [`telemetry-form.md`](telemetry-form.md) | **Instrumento de recogida**: cada métrica con tipo, unidad y fuente (`runner` / `ejecutor` / `humano`), más las reglas de integridad. |
| [`paired-benchmark-protocol.md`](paired-benchmark-protocol.md) | **Protocolo pareado por host (688, v1)**: una tarea simple y una de alto riesgo con/sin Scopegrain, métricas mapeadas a `M01`–`M16` y plantilla de publicación; diseño sin resultados (ejecución: tarea 689). |
| [`result-report-template.md`](result-report-template.md) | **Plantilla obligatoria de informe (696)**: presentación única para publicar un resultado de piloto o benchmark; sin plantilla no se publica un resultado. Referencia el protocolo pareado y su validador sin duplicar el esquema. |
| [`recruitment-kit.md`](recruitment-kit.md) | **Kit enviable a candidatos**: qué se mide, compromiso, instalación, privacidad y marco de falsación. |
| [`participant-log-template.md`](participant-log-template.md) | **Plantilla de registro longitudinal**: sesiones, tareas, reworks, defectos escapados, fricción y citas redactadas. |
| [`telemetry-export.md`](telemetry-export.md) | **Exportación opt-in**: `journal export-telemetry`, verificación del artefacto, inclusión/exclusión de `.scopegrain/` y checklist. |
| [`eval/benchmarks/v1/README.md`](../../../eval/benchmarks/v1/README.md) | Benchmark pareado controlado (30 escenarios, 60 ejecuciones) que alimenta la métrica primaria `M14`. |

Orden de lectura para un candidato: `recruitment-kit.md`. Para un participante:
este README → protocolo → formulario → plantilla de registro/exportación.
Nadie debe leer el protocolo después de haber visto resultados: se publica
antes por diseño.

## Los 3 pasos del piloto

1. **Preparar (15 min, owner + participante)**
   - El participante verifica `node --version` y `npm --version`, e instala
     Scopegrain desde npm o desde el clon.
   - Crea las dos raíces separadas del procedimiento de aislamiento del
     [kit de reclutamiento](recruitment-kit.md) y comprueba que el baseline no
     contiene `.scopegrain/config.json`.
   - Ejecuta el [quickstart](../../quickstart.md) solo en el brazo con harness:
     `init --defaults --install-hooks --apply`, `doctor`, `view`.
   - Se declaran **antes** de la primera sesión: el proyecto acotado, las dos
     tareas comparables (una por brazo) y el orden del diseño cruzado.
   - Se registra `M15` (tiempo de puesta en marcha) y `M16` (¿hubo ayuda del
     owner?). `M16 = true` refuta la hipótesis de autoservicio.

2. **Trabajar (dos sesiones acotadas, un brazo cada una)**
   - Brazo sin Scopegrain y brazo con Scopegrain, mismo host, mismo modelo,
     misma persona. El orden lo fija el protocolo (§3), no el participante.
   - En el brazo con harness: primera tarea con contrato y scope, recorriendo
     `PLAN -> ACT -> VERIFY -> EVALUATE -> REVIEW -> ACCEPT -> CLOSE` con
     evidencia real.
   - El observador cuenta intervenciones humanas (`M05`) sin ayudar. Ayudar
     invalida la métrica, no la sesión: se anota y se reporta.

3. **Cerrar y medir (15 min)**
   - En el brazo con harness ejecuta `scopegrain journal export-telemetry
     --project <raíz-harness>` en dry-run, revisa el artefacto y solo entonces
     repite con `--apply`; verifica el archivo con
     `journal verify-telemetry`. Complementa con el `doctor` final de cada brazo.
   - Rellena el [formulario de telemetría opt-in](telemetry-form.md), una
     tabla por brazo, con postura por cada métrica autoinformada.
   - Aplica los [criterios pre-registrados](validation-criteria.md) §5 y
     registra la decisión en §8.
   - Archiva el informe en este directorio **solo** si hay datos reales; si
     no, el estado sigue bloqueado.

## Reglas del piloto

- Opt-in explícito: nada se envía ni se comparte sin que el participante
  marque la casilla y firme la referencia.
- Nada de contenido sensible: no se recogen títulos, contratos, rutas,
  prompts, código ni credenciales. Solo métricas agregadas (`M01`–`M16`).
- Un piloto no es una demo: si el participante no puede completar la tarea,
  se registra como refutación, no se "arregla" el resultado.
- El owner no ejecuta el piloto por el participante ni interviene durante la
  medición de `M05`.
- No se repite una sesión porque el resultado no gustó. Cualquier repetición
  se pre-registra como enmienda en `validation-criteria.md` §9.
- Los datos del runner no se copian a mano: se referencian por ruta al
  `results.json` crudo.

## Evidencia esperada

- `quickstart` medido y repetible (`M15`, `M16`).
- Dos tareas reales por participante (un brazo cada una) con evidencia
  verificable.
- Formulario opt-in completo o motivo de no participación.
- Informe final con decisión: validado, refutado o no concluyente, más el
  estado del benchmark pareado.
