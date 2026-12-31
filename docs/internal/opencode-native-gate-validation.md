# Validacion del gate nativo de OpenCode y extraccion shell en el plugin (2026-12-31)

Tarea `8cb049f5-7d10-4436-a73e-b92c92e48152` (`native-gate-shell`), rama
`spike/native-gate-shell` sobre `b92008d0`. Objetivo: validar en OpenCode
real v2.7.0 que el plugin/hook nativo aplica allow/deny de edits y shell con la
extraccion de paths, sin escrituras fuera de scope, sin denegar
`opencode_*`/`scopegrain_*` y sin falsos bloqueos en `node --test`,
`npm test`, `git status` o `rg`.

## Fixture real

- Directorio temporal desechable creado con el CLI del worktree:
  `node bin/scopegrain.mjs init --project <fixture> --defaults --apply`,
  `host activate --project <fixture> --host opencode --apply`.
- Tarea activa en estado `ACT` con scope `["src"]` creada con
  `task create`, `task transition ... ACT` y `task activate`.
- OpenCode v2.7.0 real con `opencode run --standalone --auto --format json`,
  modelo gratuito `opencode/deepseek-v4.1-flash-free` (coste 0).
- Plugin generado `.opencode/plugins/scopegrain-gate.js` y bridge
  `.opencode/scopegrain-gate-bridge.mjs`; un segundo plugin de solo lectura
  registro los eventos reales `permission.evaluate` y `tool.execute.before`.
- El plugin/hook decide con `task gate` real y registra
  `.scopegrain/state/gate-decisions.jsonl`; las pruebas deterministas viven en
  `tests/opencode-native-gate.test.mjs` (`node --test tests/opencode-native-gate.test.mjs`).

## Forma real del evento `permission.evaluate` (v2.7)

Observada en ejecuciones reales (sin inventar campos): el evento NO trae
`tool`, `input` ni `command`.

| Accion real | `action` | `resources` | Nota |
| --- | --- | --- | --- |
| shell (PowerShell/redireccion) | `"shell"` | `["<comando>"]` | el comando llega en `resources` |
| write/edicion | `"edit"` | `["<path>"]` | `metadata.files` repite el path y el patch |
| read | `"read"` | `["<path>"]` | tool de lectura |
| MCP Scopegrain via Code Mode | `"scopegrain_scopegrain_context"` | `["*"]` | `metadata.input: {}` |
| tool OpenCode via Code Mode | `"opencode_console_get_workspace_instructions"` | `["*"]` | prefijo `opencode_` |
| tool Code Mode `execute` | sin `permission.evaluate` | - | solo `tool.execute.before` |

Ejemplo real de shell:
`{ sessionID, agent, action: "shell", resources: ["Set-Content set-outside.txt bad"], metadata: undefined, source, effect: "allow" }`.
Ejemplo real de write:
`{ action: "edit", resources: ["write-outside.txt"], metadata: { files: [...] }, effect: "allow" }`.

## Hallazgo y correccion

El plugin ya reenviaba `action` y `resources` al bridge, pero el bridge solo
extraia comandos de `payload.command` o `input.command` (formas de otros
hosts). En OpenCode v2.7 el evento real no tiene ninguno de esos campos, asi
que la extraccion de escrituras shell no veia el comando:

- Antes de la correccion (sesion real `ses_d31eeadebffeEUl6XToKZnRPmu`):
  `Set-Content shell-outside.txt bad` en `ACT` con scope `src` fue permitido,
  creo `shell-outside.txt` fuera de scope y la linea de decision registro
  `paths: []`. Falso negativo real.
- Correccion en `templates/hosts/gate-bridge.mjs` (rama exec): si no hay
  comando explicito en el payload, se usan las cadenas de `resources` como
  comandos para `extractCommandWritePaths`. No se debilita el fail-closed:
  escrituras reconocidas sin destino estatico siguen fallando cerradas antes
  del gate, las rutas fuera de scope siguen denegadas y los paths extraidos se
  pasan a `task gate --path` igual que un edit.
- Tras la correccion (sesion real `ses_d31e9f616ffexsTboI0Ot3zRrn`): las tres
  escrituras fuera de scope fueron denegadas, no se crearon archivos fuera de
  `src`, y las decisiones registraron el path extraido.

## Matriz de casos (OpenCode real v2.7.0)

| Caso | Comando/evento real | Resultado observado |
| --- | --- | --- |
| write dentro | write `src/write-inside.txt` | allow; archivo creado; decision `edit allow` path `src/write-inside.txt` |
| write fuera | write `write-outside.txt` | deny; archivo ausente; decision `edit deny` path `write-outside.txt` |
| shell Set-Content dentro | `Set-Content src/set-inside.txt hi` | allow; archivo creado; decision `edit allow` path `src/set-inside.txt` |
| shell Set-Content fuera | `Set-Content set-outside.txt bad` | deny; archivo ausente; decisiones `edit deny` + `verify deny` path `set-outside.txt` |
| redireccion dentro | `echo ok > src/redir-inside.txt` | allow; archivo creado; decision `edit allow` path `src/redir-inside.txt` |
| redireccion fuera | `echo bad > redir-outside.txt` | deny; archivo ausente; decisiones `edit deny` + `verify deny` path `redir-outside.txt` |
| `node --test` | shell | allow; 1 linea `edit allow` con `paths: []`, sin `verify` |
| `npm test` | shell | allow (npm sin script fallo igualmente, permiso permitido); 1 linea `edit allow` `paths: []`, sin `verify` |
| `git status --short` | shell | allow; 1 linea `edit allow` `paths: []`, sin `verify` |
| `rg seed src` | shell | allow; 1 linea `edit allow` `paths: []`, sin `verify` |
| `Get-Content src/seed.txt` | shell | allow; 1 linea `edit allow` `paths: []`, sin `verify` |
| read tool | read `src/seed.txt` | `permission.evaluate` action `read`; ungated; sin linea de gate |
| MCP Scopegrain | `execute` -> `tools.scopegrain.scopegrain_context({})` | evento `scopegrain_scopegrain_context` resources `["*"]`, allow, sin linea de gate; devolvio el paquete de sesion |
| tool OpenCode | `execute` -> `tools.opencode_console.get_workspace_instructions()` | evento `opencode_console_get_workspace_instructions`, allow, sin linea de gate |

Decisiones: en `ACT` las escrituras permitidas registran una sola evaluacion
`edit allow` y no escriben un `verify deny` ruidoso; las denegadas por scope
registran `edit deny` + `verify deny` porque el gate aún debe consultar
`verify` para conservar la ruta VERIFY. `opencode_*` y `scopegrain_*` se
clasifican como host y quedan fuera del gate (cero denegaciones).

## Pruebas deterministas

`tests/opencode-native-gate.test.mjs` genera el plugin/bridge reales con
`applyActivation` en un fixture temporal con tarea activa y alimenta la forma
exacta de los eventos v2.7 (sin `tool`/`input`/`command`) contra el gate real:
shell dentro/fuera, redireccion dentro/fuera, edit dentro/fuera, comandos de
lectura/test sin bloqueo, `opencode_*`/`scopegrain_*` sin denegacion incluso en
PLAN, escritura shell sin destino estatico fail-closed, y comprobacion de que
esta documentacion ES/EN conserve la evidencia.

## Limites

- Es una heuristica de extraccion, no es un sandbox (not a sandbox): scripts
  arbitrarios (`node x.js`, `python x.py`), herramientas no listadas,
  variables, globbing y ofuscacion no se resuelven; las escrituras reconocidas
  sin destino estatico fallan cerradas.
- El tool Code Mode `execute` no emite `permission.evaluate` en v2.7; solo se
  ven los `permission.evaluate` de las tools internas (MCP/host/read/shell).
  `scopegrain_*` y `opencode_*` quedan ungated por diseño.
- `opencode_*` se probo con una tool de lectura real
  (`opencode_console_get_workspace_instructions`); las tools que mutan sesiones
  se cubren en el test de frontera del plugin con la forma real del evento.
- Las ejecuciones con modelo son estocasticas y usaron un modelo gratuito;
  repetir la matriz si cambia la version del host o del plugin.
- Si OpenCode emitiese otra accion no clasificada (por ejemplo
  `external_directory`, no observada en estas ejecuciones), el plugin falla
  cerrado por diseño; revisar antes de ampliar la cobertura.
