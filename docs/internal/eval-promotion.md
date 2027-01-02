# Contrato del registro de promocion de eval

Estado local y determinista para evaluar candidatos sobre `eval/outcomes`
sin red, sin evaluadores de shell y sin auto-promocion a runtimes. Porta
las garantias de `ecc2/src/harness_eval.rs` y su store de promocion
(candidato direccionado por contenido, referencias de traza/evidencia,
seeds pareados, umbrales minimos y rollback con evidencia) adaptadas al
estado local de Scopegrain.

## Almacen

Todo vive bajo `<paths.state>/eval/`:

- `candidates/<sha256>.json`: registro inmutable y autocontenido
  (`schemaVersion:1, id, canonicalConfig, traceRefs, evidenceRefs`).
- `active.json`: puntero activo (`schemaVersion:1, slot:"default",
  candidateId, updatedAt`).
- `audit.jsonl`: log append-only de entradas JSON canonicas encadenadas
  por `prevHash`/`hash` (genesis de 64 ceros).
- `eval.lock`: lock verificado de escritor unico (`EVAL_LOCKED`).

Los archivos se publican con temp + rename verificado dentro del root
operativo; la contencion y la cadena anti-symlink son las de
`paths.mjs`/`mkdirpVerified`. No se crea nada al leer.

## Candidato

Entrada cerrada de `eval record`:
`{schemaVersion:1, config, traceRefs:[..], evidenceRefs:[..]}`.

- `config` se serializa como JSON canonico (claves ordenadas) y se acota a
  1 MiB de bytes UTF-8; `canonicalConfig` se conserva como texto.
- Las referencias se recortan, ordenan y deduplican; se exige al menos una
  de cada tipo, como maximo 100, y cada una <= 4096 caracteres sin
  caracteres de control.
- `id = sha256(canonicalJSON({config, traceRefs, evidenceRefs}))` en hex
  minuscula de 64 caracteres.
- La verificacion recalcula el id y la forma canonica: un archivo
  manipulado, referencias no normalizadas o un id que no direcciona su
  contenido fallan con `EVAL_MALFORMED`.
- Re-aplicar contenido identico es idempotente (`alreadyRecorded:true`);
  un id existente con contenido distinto es colision y falla cerrado.

## Comparacion y politica

Entrada cerrada de `eval promote`:

```json
{
  "schemaVersion": 1,
  "candidateId": "<64 hex>",
  "baselineId": "<64 hex>",
  "seeds": [1, 2, 3],
  "measurements": {
    "evaluator": "recorded-v1",
    "scores": {
      "<candidateId>": {"1": 0.9, "2": 0.85, "3": 0.8},
      "<baselineId>": {"1": 0.6, "2": 0.55, "3": 0.5}
    },
    "health": {"<candidateId>": true}
  },
  "policy": {"minSamples": 3, "minMeanDelta": 0.2, "minWinRate": 0.9},
  "evidenceRef": "evidence://promotion-example"
}
```

- `seeds`: enteros seguros no negativos, unicos, 1..10000; el orden
  declarado fija el orden de las muestras pareadas.
- `scores`: claves de candidato de 64 hex; claves de seed decimales
  canonicas; hasta 20000 entradas totales; scores finitos en `[0,1]`. Cada
  seed exige score del candidato y del baseline; la ausencia falla.
- `health`: exactamente una asercion booleana indexada por candidato; debe
  corresponder al candidato promocionado.
- `policy`: `minSamples` entero positivo, `minMeanDelta` finito,
  `minWinRate` finito en `[0,1]`.
- Metricas: medias aritmeticas, `meanDelta = candidateMean - baselineMean`,
  `winRate` = proporcion de seeds con victoria estricta
  (`candidateScore > baselineScore`; un empate no suma). Todas las
  condiciones deben cumplirse; muestra insuficiente, delta bajo o win rate
  bajo se reportan en `failures[]` con `passed:false`, no como error.
- El baseline debe ser el candidato activo y distinto del candidato.

Decision con `--apply`:

| Situacion | Evento de audit | Activo |
| --- | --- | --- |
| Comparacion fallida | `promotion_rejected` (sin evidencia de salud) | sin cambios |
| Comparacion aprobada + `health=true` | `promoted` | candidato |
| Comparacion aprobada + `health=false` | `promotion_rolled_back` | baseline (rollback automatico con evidencia) |

La evidencia de salud es el snapshot
`{schemaVersion:1, evaluator:"recorded-v1", candidateId, assertedHealthy}`;
el campo `sha256` es el SHA-256 del JSON canonico del snapshot sin el
propio campo `sha256`.

## Activacion, rollback y auditoria

- `eval activate` solo crea el primer baseline (`initial_activation`);
  con un activo existente falla `INVALID_STATE`.
- `eval rollback` restaura el candidato activo antes del ultimo cambio de
  activacion, exige `--evidence-ref` y registra `rollback` con
  `candidateId` restaurado y `priorCandidateId`; la activacion inicial no
  tiene candidato previo (`INVALID_STATE`). Un segundo rollback revierte el
  primero.
- Cada entrada de `audit.jsonl` es `{schemaVersion, seq, prevHash, hash,
  eventType, candidateId, priorCandidateId, evidenceRef, createdAt,
  evaluation, healthEvidence, healthCheckStatus}`; `hash` cubre todos los
  campos excepto `hash`. La lectura valida la cadena completa, recalcula
  cada comparacion almacenada sobre sus samples y reproduce las
  transiciones de activo antes de comparar con `active.json`; cualquier
  discrepancia falla con `EVAL_MALFORMED`.
- `eval registry` expone `{store, active, candidates, audit, summary}`.

## Limites y no-objetivos

- Local y determinista: sin red, sin spawn, sin evaluador de shell; el
  unico evaluador admitido es `recorded-v1` (scores ya medidos).
- El puntero activo es estado inerte de Scopegrain: este modulo no
  modifica configuracion de hosts, runtimes, politicas ni catalogos.
- Entradas leidas con el lector CLI acotado (1 MiB por documento); un
  `--input` fuera del proyecto emite `INPUT_OUTSIDE_PROJECT`; el audit se
  acota a 4 MiB y falla cerrado al superarlo.
- Ejemplo canonico: `eval/promotion-example.json`.
