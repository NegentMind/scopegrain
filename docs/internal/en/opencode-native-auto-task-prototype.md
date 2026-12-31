<!-- translated-from: docs/internal/opencode-native-auto-task-prototype.md @ 2026-12-31 -->
# Auto-task prototype on first edit without `active-task` (2026-12-31)

Branch/worktree `spike/auto-task-activation` (task `51956e8e`, plan
`opencode-native-experiments`). Goal: prevent a silent edit outside
governance when no active task exists, without creating ghost tasks or
polluting the backlog, and measure the prototype's friction and false
positives.

## Options evaluated

- **`session.start` hook**: does not exist in OpenCode v2.7 (verified in
  `@opencode/plugin@2.0.15`); it is not invented. The first real interception
  point is `permission.hook("evaluate")` (and the
  `tool.hook("execute.before")` fallback).
- **`agent.transform`**: only mutates the system prompt in memory; it cannot
  observe the edited path or block. Kept only as the bootstrap fallback, not
  for auto-task.
- **Intercept in the bridge (`gate-bridge.mjs`)**: the bridge already knows
  when `task gate` reports "no active task", but it is an ephemeral process
  with no state to inject guidance through `session.hook("context")` or to
  deduplicate drafts.
- **Intercept in the generated plugin** (chosen): the plugin already receives
  the real `permission.evaluate` event with `action: "edit"` and `resources`
  (paths), has access to `session.hook("context")` to inject the instruction,
  and to `projectRoot`/config to bound the draft. The bridge and `task gate`
  still decide first; the auto-task layer can only tighten (ask/deny), never
  turn a decision into allow.

## Modes (`SCOPEGRAIN_AUTO_TASK`)

Safe default: `off` (does not change existing behavior; the gate already
answers `ask` on OpenCode when there is no active task, never a silent allow).

| Mode | Without `active-task` on edit-class | Writes draft | Injects context |
| --- | --- | --- | --- |
| `off` | legacy gate answer (`ask`/error) | no | no |
| `suggest` | `ask` (never allow) + deduced scope and remediation | no | yes, one idempotent part |
| `block` | `deny` + deduced scope and remediation | no | yes |
| `draft` | `ask` + draft JSON under `auto-task-drafts/`; if the draft cannot be written, fail-closed `deny` | yes (only here) | yes, with the draft path |

- `1`/`true`/`on` map to `suggest`; `0`/`false`/`disabled` and any unknown
  value map to `off`.
- Reversible: removing the variable (or setting `off`) returns to legacy
  behavior and clears the pending instruction in `session.hook("context")`;
  it never modifies owner configuration or the task registry.
- Reads are never blocked: `classifyHookTool` returns `read`/`host` and the
  plugin returns before any evaluation; `execute.before` also ignores
  `read`/`host`.
- The instruction injected through `session.hook("context")` carries the
  `[SCOPEGRAIN_AUTO_TASK_V1]` marker plus bounded scope/remediation; it is
  idempotent by exact text in `event.system`.

## Deduced scope and draft

- Scope is deduced from the edited path (relative or absolute inside
  `projectRoot`) and is the exact canonical relative path, never widened to
  the parent directory or root. Multiple paths are deduplicated and sorted
  (max 16). Paths outside the project, `..` traversal, reserved prefixes
  (`.git`, `node_modules`, `legacy`) or control characters leave the scope
  `unresolved` and fail closed (a draft is never written with an empty
  scope).
- `draft` writes a reviewable JSON under
  `<paths.state>/auto-task-drafts/<sha256(scope)>.json` (default
  `.scopegrain/state/auto-task-drafts/`), with `kind: "auto-task-draft"`,
  `paths`, `scope`, `taskInput` and an explicit note that it is not
  registered. It contains no task id, never touches `tasks/` or the backlog;
  the operator promotes it explicitly with `scopegrain task create ... --apply`.
- The name is deterministic per scope: re-running the same edit overwrites
  the same draft instead of accumulating files; content is bounded to 64 KiB.

## Local evidence

- `tests/opencode-native-auto-task.test.mjs` uses the real generated plugin,
  the real generated bridge and real `task gate` on a disposable fixture (no
  mocks, no network, no VantaDB):
  - `off`/default preserves the legacy answer (`ask`, "no active task"
    message, no draft or context);
  - `suggest`/`block`/`draft` return `ask`/`deny`/`ask` respectively, with
    the exact path in the message; `draft` creates exactly one
    `auto-task-draft` file with bounded scope;
  - no mode creates tasks (`listTasks` stays empty or at baseline); a
    preexisting PLAN task does not change state or revision; an existing
    active task still authorizes its scope and denies outside scope without
    auto-task messages;
  - a path outside the project/`../` fails closed and writes no draft;
  - reads and host tools stay `allow` in every mode;
  - the `execute.before` fallback throws with the auto-task guidance
    (fail-closed) and does not block `read`;
  - the `session.hook("context")` instruction is idempotent and is cleared
    when returning to `off`.
- Unit scope-deduction matrix: relative, absolute, backslash paths,
  duplicates and outside-project paths. Outside-project and reserved paths are
  rejected (0 false-positive acceptances in the matrix); reads/test commands
  never enter the auto-task layer.

## Limits

- Not a sandbox: it is host flow control. If the host does not load the
  plugin, disables hooks or kills the hook on timeout, there is no guarantee.
  The bridge and `task gate` remain the only decision source; auto-task only
  tightens.
- It only covers `permission.evaluate` (primary) and `execute.before`
  (fallback) for the edit class; shell/exec still delegates to the existing
  gate and its heuristic write scan (not a sandbox). MCP tools that write on
  their own are not intercepted.
- The context instruction depends on `session.hook("context")` existing in
  the host when the plugin loads (registered if the mode is not `off` at that
  moment); if absent, the permission message still carries scope and
  remediation.
- `draft` leaves one state file per scope and does not clean it up
  automatically; the operator reviews/promotes/deletes it. There is no
  automatic promotion to a task.
- Local probe with `opencode v2.7.0` in a disposable fixture
  `sg-oc-auto-task-fixture` (outside the repo, free model
  `opencode/deepseek-v4.1-flash-free`, cost 0, no 402):
  - control: under the normal instruction the model created a task through
    MCP and its in-scope edit was allowed (`001-create-src-probe-txt`); that
    is not the auto-task path;
  - `block` with an explicit instruction not to create a task: the real
    `write` was rejected with `scopegrain auto-task (block): no active task
    for edit "src/probe2.txt"; suggested scope: src/probe2.txt...`, the file
    was not created and no task was added (the registry stayed at the
    previous task);
  - `draft`: the `write` was rejected by `ask` in non-interactive mode (the
    host shows a generic permission rejection to the model), and
    `.scopegrain/state/auto-task-drafts/b148458a1c5dcd6a.json` (732 bytes)
    was written with scope `["src/probe3.txt"]`; no task and no target file
    were created. In an interactive session the auto-task message is what the
    operator sees in the permission prompt, and the pending instruction
    reaches the next request through `session.hook("context")`.
- In non-interactive mode (`opencode run`), an `ask` is auto-rejected with a
  generic host message before `event.message` is shown; use `block` for
  automated verification and measure human friction in an interactive
  session. The production acceptance/friction rate remains pending a
  controlled multi-prompt run.
