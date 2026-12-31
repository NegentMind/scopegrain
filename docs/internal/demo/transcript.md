# Transcripción de la demo / Demo transcript

> Nota histórica: grabación del 2026-12-14 (release 0.2.0), anterior al
> rediseño del visor y al release 0.2.x actual; se conserva literal como
> evidencia histórica. Fuente vigente: [quickstart](../../quickstart.md).
> Historical note: recording from 2026-12-14 (0.2.0 release), predating the
> viewer redesign and current 0.2.x release; kept verbatim as historical
> evidence. Current source: [quickstart](../../quickstart.md).

Texto equivalente de `scopegrain-demo-es.webm` y `scopegrain-demo-en.webm`.
Text equivalent of `scopegrain-demo-es.webm` and `scopegrain-demo-en.webm`.

- Los comandos se muestran en la forma del quickstart (`scopegrain ...`).
  La grabación se hizo desde el checkout origen con `node ./bin/scopegrain.mjs ...`,
  la invocación equivalente que el propio quickstart documenta.
- Las líneas de salida son extractos literales de la salida real del CLI; la secuencia
  completa está en [docs/en/quickstart.md](../../en/quickstart.md).
  Output lines are literal excerpts of the real CLI output; the full sequence is in
  [docs/en/quickstart.md](../../en/quickstart.md).
- La demo no tiene pista de audio: los subtítulos van incrustados en el vídeo y también
  como archivos `.vtt` junto a cada webm.
  The demo has no audio track: captions are burned into the video and also shipped as
  `.vtt` files next to each webm.

## 1. Título / Title

- ES: Demo: init → contrato → agente → verificación → cierre
- EN: Demo: init → contract → agent → verification → close
- `0.2.0 · Node.js 22+ · docs/en/quickstart.md`

## 2. Terminal / Terminal

```text
PS> scopegrain init --project . --defaults --install-hooks --apply
"mode": "applied",
"locale": "es",
"hosts": ["codex", "opencode", "kilo"],
"methodology": "organic-sdd",
"counts": { "create": 469, "noop": 0, "conflict": 0 }
```

- ES: Inicializa el proyecto con valores por defecto y consiente los hooks
- EN: Initialize the project with defaults and hook consent

## 3. Terminal / Terminal

```text
PS> scopegrain doctor --project .
"status": "ready",
"summary": { "ok": 41, "warnings": 0, "failures": 0 }
```

- ES: Comprueba el estado del proyecto: listo, sin fallos
- EN: Check the project state: ready, no failures

## 4. Visor / Viewer

- ES: scopegrain view --project . · visor local solo lectura · 19 vistas EN/ES
- EN: scopegrain view --project . · read-only local viewer · 19 views EN/ES
- Captura real del visor incluida en el vídeo / real viewer still included in the video.

## 5. Terminal / Terminal

```text
PS> scopegrain task create --project . --input task.json --apply
# task.json
"contract": "The task closes with approved verification and review",
"scope": ["docs/en/quickstart.md"],
"methodology": { "intent": "change", "risk": "contained", ... }
"id": "a86daf67-522d-45c8-b0e7-337f57342501",
"slug": "001-first-quickstart-task",
"state": "PLAN",
"revision": 0
```

- ES: Crea la tarea con contrato, alcance y metodología declarada
- EN: Create the task with a contract, scope and declared methodology

## 6. Terminal / Terminal

```text
PS> scopegrain task transition --project . a86daf67-522d-45c8-b0e7-337f57342501 ACT --revision 0 --apply
"state": "ACT",
"revision": 1

agent> edit docs/en/quickstart.md   (scope: 1 file)
+ # Quickstart
+ First task executed by the host agent inside ACT.
```

- ES: El agente ejecuta el trabajo autorizado dentro de ACT
- EN: The agent executes the authorized work inside ACT

## 7. Visor / Viewer

- ES: El visor muestra el estado real: En curso · rev 1 · contrato y alcance
- EN: The viewer shows the real state: ACT · rev 1 · contract and scope
- Captura real del visor incluida en el vídeo / real viewer still included in the video.

## 8. Terminal / Terminal

```text
PS> scopegrain doctor --project .
"status": "needs-attention",
"summary": { "ok": 40, "warnings": 1, "failures": 0 }
warning: docs-cli-drift: 224 real verbs never referenced; es/en gaps: docs/en/quickstart.md: no docs/quickstart.md pair

PS> scopegrain task transition --project . a86daf67-522d-45c8-b0e7-337f57342501 VERIFY --revision 1 --evidence evidence.json --apply
"state": "VERIFY",
"revision": 2,
"verification.checks": 1,   "review.verdict": "approve"
```

- ES: Verificación real + evidencia: el cierre exige ambas
- EN: Real verification + evidence: closing requires both

## 9. Ciclo de vida / Lifecycle

```text
scopegrain task transition --project . a86daf67-522d-45c8-b0e7-337f57342501 EVALUATE --revision 2 --apply
  → rev 3
scopegrain task transition --project . a86daf67-522d-45c8-b0e7-337f57342501 REVIEW --revision 3 --apply
  → rev 4
scopegrain task transition --project . a86daf67-522d-45c8-b0e7-337f57342501 ACCEPT --revision 4 --apply
  → rev 5
scopegrain task transition --project . a86daf67-522d-45c8-b0e7-337f57342501 CLOSE --revision 5 --apply
  → rev 6
```

- ES: Evaluar, revisar, aceptar y cerrar: cada paso revalida
- EN: Evaluate, review, accept and close: every step revalidates

## 10. Visor / Viewer

- ES: Cerrada · rev 6 · verificación superada · revisión approve
- EN: Closed · rev 6 · verification passed · review approve
- Captura real del visor incluida en el vídeo / real viewer still included in the video.

## 11. Cierre / Closing

- ES: Comandos exactos en docs/en/quickstart.md
- EN: Exact commands in docs/en/quickstart.md
- `github.com/NegentMind/scopegrain · Apache-2.0`
