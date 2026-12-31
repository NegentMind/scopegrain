# Demo del producto / Product demo

> **Evidencia histórica (2026-12-14, release 0.2.0):** esta demo es anterior al
> release 0.2.x y al rediseño del visor del 2026-12-16. Se conserva como
> evidencia histórica; la fuente vigente del recorrido es el
> [quickstart](../../quickstart.md).
> **Historical evidence (2026-12-14, 0.2.0 release):** predates the 0.2.x
> release and the 2026-12-16 viewer redesign; the current walkthrough source is
> the [quickstart](../../quickstart.md).

Recorrido corto en movimiento del flujo real de Scopegrain: `init`, creación de
una tarea con contrato, ejecución del agente en `ACT`, verificación con evidencia
y cierre. Sin voz: subtítulos incrustados en español o inglés, más archivos
`.vtt` al lado de cada vídeo.
Short motion walkthrough of the real Scopegrain flow: `init`, creating a task
with a contract, agent execution in `ACT`, verification with evidence and close.
No voice track: burned-in Spanish or English captions, plus `.vtt` sidecars.

## Archivos / Files

| Archivo / File | Idioma / Language | Duración / Duration | Resolución / Resolution | Tamaño / Size |
| --- | --- | --- | --- | --- |
| [scopegrain-demo-es.webm](scopegrain-demo-es.webm) | ES (subtítulos incrustados / burned-in) | ~46 s | 1440x900 | 1.28 MB |
| [scopegrain-demo-en.webm](scopegrain-demo-en.webm) | EN (subtítulos incrustados / burned-in) | ~46 s | 1440x900 | 1.27 MB |
| [scopegrain-demo-es.vtt](scopegrain-demo-es.vtt) | ES | - | - | sidecar |
| [scopegrain-demo-en.vtt](scopegrain-demo-en.vtt) | EN | - | - | sidecar |
| [transcript.md](transcript.md) | ES/EN | - | - | texto equivalente / text equivalent |

Formato: WebM (VP9, yuv420p), 8 fps, sin pista de audio.
Format: WebM (VP9, yuv420p), 8 fps, no audio track.

## Qué muestra / What it shows

1. `init` en un proyecto vacío con `--defaults --install-hooks --apply`, seguido
   de `doctor` en estado `ready`.
   `init` in an empty project with `--defaults --install-hooks --apply`, then
   `doctor` reporting `ready`.
2. El visor local (`scopegrain view --project .`), solo lectura por defecto.
   The local viewer (`scopegrain view --project .`), read-only by default.
3. `task create` con el `task.json` del quickstart: título, contrato, alcance y
   metodología declarada.
   `task create` with the quickstart `task.json`: title, contract, scope and
   declared methodology.
4. Transición a `ACT` y trabajo del agente dentro del alcance; el visor muestra
   la tarea en curso con su contrato.
   Transition to `ACT` and agent work inside the scope; the viewer shows the
   in-progress task with its contract.
5. Verificación real (`doctor`) y `evidence.json` adjunto en `VERIFY`, y el
   resto del ciclo `EVALUATE → REVIEW → ACCEPT → CLOSE` hasta la tarea cerrada.
   Real verification (`doctor`) and attached `evidence.json` at `VERIFY`, then
   `EVALUATE → REVIEW → ACCEPT → CLOSE` until the task is closed.

## Cómo se grabó / How it was recorded

Todo se generó localmente: el CLI del checkout origen, el visor servido en
loopback y capturas de pantalla reales a 1440x900 compuestas en WebM con
herramientas locales. No hay vídeo de stock ni maqueta: cada línea de terminal es
un extracto literal de la salida real.
Everything was produced locally: the CLI from the origin checkout, the viewer
served on loopback, and real 1440x900 screenshots composed into WebM with local
tools. There is no stock footage and no mock-up: every terminal line is a
literal excerpt of the real output.

## Reproducibilidad / Reproducibility

- Comandos: los del [quickstart](../../en/quickstart.md) (pasos 2 y 3, y la
  primera tarea cerrada), sin variaciones.
  Commands: the [quickstart](../../en/quickstart.md) ones (steps 2 and 3, and
  the first closed task), unchanged.
- La grabación se hizo con `node ./bin/scopegrain.mjs ...` desde el checkout
  origen, la invocación equivalente que el quickstart documenta para cuando no
  hay `npm link`. Los fotogramas muestran la forma `scopegrain ...`.
  The recording used `node ./bin/scopegrain.mjs ...` from the origin checkout,
  the equivalent invocation the quickstart documents when there is no
  `npm link`. The frames show the `scopegrain ...` form.
- `init --defaults` acepta los valores propuestos, que dependen de la
  configuración global del operador. En esta grabación: hosts
  `codex, opencode, kilo` y locale `es`; en otra máquina pueden cambiar.
  `init --defaults` accepts the proposed values, which depend on the operator's
  global configuration. In this recording: hosts `codex, opencode, kilo` and
  locale `es`; they may differ on another machine.
- El paso `ACT` muestra al agente anfitrión (el subagente implementer de esta
  sesión) escribiendo el archivo del alcance; Scopegrain no ejecuta modelos.
  The `ACT` step shows the host agent (this session's implementer subagent)
  writing the scoped file; Scopegrain does not execute models.
- El proyecto de demo fue desechable y no se modificó estado del producto.
  The demo project was disposable and no product state was modified.

## Fricción observada / Observed friction

Sin maquillar, tal como apareció al grabar:
Unpolished, exactly as observed while recording:

1. Justo después de `init`, `doctor` estaba en `ready` (41 ok, 0 warnings,
   0 failures), como afirma el quickstart.
   Right after `init`, `doctor` was `ready` (41 ok, 0 warnings, 0 failures), as
   the quickstart states.
2. En cuanto existió el archivo del alcance `docs/en/quickstart.md`,
   `doctor` pasó a `needs-attention` con **0 failures** y 1 warning:
   `docs-cli-drift` señala que `docs/en/quickstart.md` no tiene su par
   `docs/quickstart.md` en el proyecto destino. Es un warning, no un fallo, pero
   el ejemplo "ready" del quickstart deja de aplicar; la demo muestra ambos
   estados reales.
   As soon as the scoped `docs/en/quickstart.md` existed, `doctor` moved to
   `needs-attention` with **0 failures** and 1 warning: `docs-cli-drift` flags
   that `docs/en/quickstart.md` has no `docs/quickstart.md` pair in the
   destination project. It is a warning, not a failure, but the quickstart's
   "ready" example no longer applies; the demo shows both real states.
3. No hay pista de audio y no se produjo una pieza con voz: la versión
   accesible es el texto equivalente (este directorio y el quickstart).
   There is no audio track and no voiced piece was produced: the accessible
   version is the text equivalent (this directory and the quickstart).

## Autoría y licencia / Authorship and license

- Grabación / Recording: 2026-12-14, agente OpenCode (subagente implementer) en
  loop del owner / OpenCode agent (implementer subagent) in the owner's loop.
- Licencia / License: Apache-2.0, igual que el repositorio / same as the
  repository ([LICENSE](../../../LICENSE)).
