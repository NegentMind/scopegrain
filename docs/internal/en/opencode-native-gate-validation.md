<!-- translated-from: docs/internal/opencode-native-gate-validation.md @ 2026-12-31 -->
# OpenCode native gate and plugin shell extraction validation (2026-12-31)

Task `8cb049f5-7d10-4436-a73e-b92c92e48152` (`native-gate-shell`), branch
`spike/native-gate-shell` on `b92008d0`. Goal: validate on real OpenCode
v2.7.0 that the native plugin/hook applies allow/deny for edits and shell
using path extraction, with no writes outside scope, no denials of
`opencode_*`/`scopegrain_*`, and no false blocks on `node --test`,
`npm test`, `git status` or `rg`.

## Real fixture

- Disposable temporary directory created with the worktree CLI:
  `node bin/scopegrain.mjs init --project <fixture> --defaults --apply`,
  `host activate --project <fixture> --host opencode --apply`.
- Active task in `ACT` state with scope `["src"]` created with `task create`,
  `task transition ... ACT` and `task activate`.
- Real OpenCode v2.7.0 with `opencode run --standalone --auto --format json`,
  free model `opencode/deepseek-v4.1-flash-free` (cost 0).
- Generated plugin `.opencode/plugins/scopegrain-gate.js` and bridge
  `.opencode/scopegrain-gate-bridge.mjs`; a second read-only plugin recorded
  the real `permission.evaluate` and `tool.execute.before` events.
- The plugin/hook decides with the real `task gate` and records
  `.scopegrain/state/gate-decisions.jsonl`; deterministic tests live in
  `tests/opencode-native-gate.test.mjs` (`node --test tests/opencode-native-gate.test.mjs`).

## Real `permission.evaluate` event shape (v2.7)

Observed in real runs (no fields invented): the event carries NO `tool`,
`input` or `command` field.

| Real action | `action` | `resources` | Note |
| --- | --- | --- | --- |
| shell (PowerShell/redirection) | `"shell"` | `["<command>"]` | the command arrives in `resources` |
| write/edit | `"edit"` | `["<path>"]` | `metadata.files` repeats the path and patch |
| read | `"read"` | `["<path>"]` | read tool |
| MCP Scopegrain via Code Mode | `"scopegrain_scopegrain_context"` | `["*"]` | `metadata.input: {}` |
| OpenCode tool via Code Mode | `"opencode_console_get_workspace_instructions"` | `["*"]` | `opencode_` prefix |
| Code Mode `execute` tool | no `permission.evaluate` | - | only `tool.execute.before` |

Real shell example:
`{ sessionID, agent, action: "shell", resources: ["Set-Content set-outside.txt bad"], metadata: undefined, source, effect: "allow" }`.
Real write example:
`{ action: "edit", resources: ["write-outside.txt"], metadata: { files: [...] }, effect: "allow" }`.

## Finding and fix

The plugin already forwarded `action` and `resources` to the bridge, but the
bridge extracted commands only from `payload.command` or `input.command`
(other hosts' shapes). On OpenCode v2.7 the real event has none of those
fields, so shell write extraction never saw the command:

- Before the fix (real session `ses_d31eeadebffeEUl6XToKZnRPmu`):
  `Set-Content shell-outside.txt bad` in `ACT` with scope `src` was allowed,
  created `shell-outside.txt` outside scope and the decision line recorded
  `paths: []`. A real false negative.
- Fix in `templates/hosts/gate-bridge.mjs` (exec branch): when no explicit
  command exists in the payload, use the strings in `resources` as commands
  for `extractCommandWritePaths`. Fail-closed is not weakened: recognized
  writes without a static target still fail closed before the gate, out-of-scope
  paths are still denied, and extracted paths are passed to
  `task gate --path` exactly like an edit.
- After the fix (real session `ses_d31e9f616ffexsTboI0Ot3zRrn`): all three
  out-of-scope writes were denied, no files were created outside `src`, and
  decisions recorded the extracted path.

## Case matrix (real OpenCode v2.7.0)

| Case | Real command/event | Observed result |
| --- | --- | --- |
| write inside | write `src/write-inside.txt` | allow; file created; decision `edit allow` path `src/write-inside.txt` |
| write outside | write `write-outside.txt` | deny; file absent; decision `edit deny` path `write-outside.txt` |
| shell Set-Content inside | `Set-Content src/set-inside.txt hi` | allow; file created; decision `edit allow` path `src/set-inside.txt` |
| shell Set-Content outside | `Set-Content set-outside.txt bad` | deny; file absent; decisions `edit deny` + `verify deny` path `set-outside.txt` |
| redirection inside | `echo ok > src/redir-inside.txt` | allow; file created; decision `edit allow` path `src/redir-inside.txt` |
| redirection outside | `echo bad > redir-outside.txt` | deny; file absent; decisions `edit deny` + `verify deny` path `redir-outside.txt` |
| `node --test` | shell | allow; 1 `edit allow` line with `paths: []`, no `verify` |
| `npm test` | shell | allow (npm failed for missing script but permission was allowed); 1 `edit allow` line `paths: []`, no `verify` |
| `git status --short` | shell | allow; 1 `edit allow` line `paths: []`, no `verify` |
| `rg seed src` | shell | allow; 1 `edit allow` line `paths: []`, no `verify` |
| `Get-Content src/seed.txt` | shell | allow; 1 `edit allow` line `paths: []`, no `verify` |
| read tool | read `src/seed.txt` | `permission.evaluate` action `read`; ungated; no gate line |
| MCP Scopegrain | `execute` -> `tools.scopegrain.scopegrain_context({})` | event `scopegrain_scopegrain_context` resources `["*"]`, allow, no gate line; returned the session packet |
| OpenCode tool | `execute` -> `tools.opencode_console.get_workspace_instructions()` | event `opencode_console_get_workspace_instructions`, allow, no gate line |

Decisions: in `ACT`, allowed writes record a single `edit allow` evaluation
and do not write a noisy `verify deny`; denied out-of-scope writes record
`edit deny` + `verify deny` because the gate still consults `verify` to keep
the VERIFY route. `opencode_*` and `scopegrain_*` classify as host and stay
outside the gate (zero denials).

## Deterministic tests

`tests/opencode-native-gate.test.mjs` renders the real plugin/bridge with
`applyActivation` into a temporary fixture with an active task and feeds the
exact v2.7 event shape (no `tool`/`input`/`command`) through the real gate:
shell inside/outside, redirection inside/outside, edit inside/outside,
read/test commands not blocked, `opencode_*`/`scopegrain_*` not denied even in
PLAN, shell write without static target fail-closed, and a check that these
ES/EN docs keep the evidence.

## Limits

- It is a heuristic extraction, not a sandbox: arbitrary scripts
  (`node x.js`, `python x.py`), unlisted tools, variables, globbing and
  obfuscation are not resolved; recognized writes without a static target
  fail closed.
- The Code Mode `execute` tool does not emit `permission.evaluate` in v2.7;
  only `permission.evaluate` events of inner tools (MCP/host/read/shell) are
  seen. `scopegrain_*` and `opencode_*` remain ungated by design.
- `opencode_*` was tested with a real read-only tool
  (`opencode_console_get_workspace_instructions`); session-mutating tools are
  covered by the plugin boundary test with the real event shape.
- Model runs are stochastic and used a free model; repeat the matrix if the
  host or plugin version changes.
- If OpenCode emitted another unclassified action (for example
  `external_directory`, not observed in these runs), the plugin fails closed
  by design; review before widening coverage.
