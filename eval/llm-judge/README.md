# LLM-as-judge eval layer

Capa de evaluación de los artefactos que consume el agente (context
packet, workflow packet, task-suggest). Diseño según la auditoría
2026-11-24 (H8) y la tarea 460:

- **Scoring absoluto con rúbrica** (patrón G-Eval), nunca comparación
  par-a-par: el drift de baseline se mide por puntuación, no por orden.
- **Nunca gate de PR**: un juez estocástico no puede bloquear merges;
  sirve como canario de calidad bajo demanda.
- **No existe workflow nightly para esta capa** en este repositorio
  (ningún archivo de `.github/workflows/` la ejecuta) y no se anuncia
  ninguno: la corrida es manual, siguiendo solo este README.

## Juez ejecutable local: simulado y determinista

El camino ejecutable y documentado usa un **juez simulado determinista**
(`deterministic-simulated`): un harness que **sustituye a un modelo** con
reglas estructurales fijas en `run.mjs`. No emula semántica de LLM y un
pass suyo **nunca es un pass contra un modelo real**. No requiere
credenciales ni red. La declaración va también en el propio reporte
(`judge.declaration`) y en el código (`JUDGE_DECLARATION`).

Forma del veredicto — la primitiva compartida
`resources/core/references/fresh-judge.md`, sin segundo formato:

- El juez **propone**: un estado tipado por comprobación
  (`pass | fail | not-exercised`) con evidencia (`subject.<path>: ...`).
- La **política dispone**: la `decision` (`pass | fail | not-exercised`)
  la calcula política determinista fuera del juez
  (`policy:deterministic-v1 (outside the judge)`); `not-exercised`
  nunca cuenta como pass.
- El harness compara veredicto + decisión contra el `expected`
  declarado de cada fixture (`fixtures/expected.json`); un mismatch es
  fallo del harness, no salida del juez.

El reporte consume además las filas de la taxonomía de
`references/wave-gate.md` con estado tipado: SAST y mutation-testing
figuran como condicionales `not-exercised` con su razón (esta eval no
toca superficie de input no confiable, no hay comando SAST registrado y
ningún contrato declara mutation-testing), nunca omitidas.

## Uso (comando documentado)

Desde la raíz del repo:

```bash
node eval/llm-judge/run.mjs
node eval/llm-judge/run.mjs --case context-packet-good
node --test tests/eval/llm-judge.test.mjs
```

Exit: `0` = todos los casos en pass y sin mismatches contra su
`expected`; `1` = algún caso en fail/not-exercised o con mismatch;
`2` = uso inválido o set de fixtures inválido. Salida: JSON por stdout.

Extracto literal de una corrida real (resumen y decisión; el reporte
completo incluye `verdict.checks` por caso y la `taxonomy`):

```json
{
  "summary": { "cases": 3, "pass": 3, "fail": 0, "notExercised": 0, "mismatches": 0 },
  "decision": { "by": "policy:deterministic-v1 (outside the judge)", "verdict": "pass" }
}
```

Los tests fijan el comportamiento: fixture que cumple → pass; fixture
con defecto sembrado (p. ej. `userContext.content` eliminado) → fail
localizado en `completeness.userContext` con la decisión en fail;
artefacto desconocido → `not-exercised`, jamás pass.

## Camino externo opcional (promptfoo, modelo real)

`promptfooconfig.yaml` es el camino opcional con modelo real y fija
**un solo proveedor**: `anthropic:claude-sonnet-4-5` (temperature 0),
declarado igual aquí y en la config. Requiere promptfoo instalado y
`ANTHROPIC_API_KEY` en el entorno; sin esa clave el camino externo no
corre (fallo de credenciales exacto y comprensible) y el camino local
sigue disponible sin credenciales. Las rutas de la config son relativas
al directorio de la config (`prompts/judge.txt`, `fixtures/*.sample.json`).

```bash
npx promptfoo@latest eval -c eval/llm-judge/promptfooconfig.yaml
```

Declarado, no ejecutado: en el entorno de la tarea 460 no había clave
del proveedor, ni promptfoo instalado, ni autorización de red/modelos
externos; por tanto **no se afirma ninguna corrida promptfoo** y
ningún pass simulado cuenta como pass de ese proveedor.

## Fixtures

Versionados en `fixtures/`: tres extractos mínimos declarados
(`context-packet.sample.json`, `workflow-packet.sample.json`,
`task-suggest.sample.json`) — no volcados completos de un proyecto —
más `expected.json` con el estado tipado esperado por comprobación y la
decisión esperada de cada caso. El comando documentado no necesita
paso cero de regeneración: los fixtures ya están en el repo.

Para refrescar un extracto desde un proyecto real, recortar a mínimo
declarado y actualizar `expected.json` en el mismo cambio:

```bash
node bin/scopegrain.mjs context --project <fixture-project> \
  > eval/llm-judge/fixtures/context-packet.sample.json
node bin/scopegrain.mjs workflow implement-task --project <fixture-project> \
  > eval/llm-judge/fixtures/workflow-packet.sample.json
node bin/scopegrain.mjs task suggest --project <fixture-project> <id> \
  > eval/llm-judge/fixtures/task-suggest.sample.json
```

Nota: `workflow` exige un `COMMAND` (sin él, `INVALID_ARGS`); el
extracto versionado conserva solo las claves que juzga el harness.

## Límites

- El juez simulado verifica **estructura** declarada (presencia, ids,
  razones, notas), no calidad semántica: eso sigue siendo del camino
  externo con modelo real, no ejecutado aquí.
- Un `not-exercised` (artefacto desconocido, filas condicionales de la
  taxonomía) nunca suma como pass.
- La frescura es declarada y degradada a propósito: reglas fijas que
  no autoraron los fixtures; no es atestación independiente de un
  modelo ni identidad autenticada.
