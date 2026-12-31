# OpenCode host hardening validation (2026-12-31)

Task `9789c4ee-aa88-44e2-bf85-96b273059a84` (branch
`spike/opencode-host-harden`, base `382969c2`). Goal: test with a real
`opencode` binary the plugin surface
(`permission.evaluate`/`tool.execute.before`/`session.hook("context")`),
`event` mutability, behaviour when `setup()` throws, the `--min-risk` wiring
through to the installed bridge, and effective denial of the 30 mutating MCP
tools in the read-only agent.

## Environment and fixtures

- Windows, Node.js v26.8.1, `opencode v2.7.0` (`opencode --version`).
- Free models used in the live sessions:
  `opencode/deepseek-v4.1-flash-free` (until the free quota was exhausted with
  `provider.go-active` / HTTP 429) and `opencode/flint-v1.1-free` afterwards.
  Host-reported cost: `0`.
- Disposable fixtures under the session temporary directory; none touched the
  main checkout. Sessions were `opencode run --standalone --auto --format json
  --model <free>`.

## 1. Real hooks, mutable event and context

Temporary fixture with `.opencode/plugins/probe.js` registering
`ctx.permission.hook('evaluate')`, `ctx.tool.hook('execute.before')` and
`ctx.session.hook('context')`, writing a local JSONL, and in
`permission.evaluate` with `action === 'edit'` mutating `event.effect =
'deny'` and `event.message = 'probe mutability deny'`. Prompt: ask the model
to write `probe-write.txt` with the `write` tool.

Observed in the real log (session `ses_d31c6d272ffeQQb7YlnylVvYow`):

- `setup` receives a `ctx` whose `permission.hook`, `tool.hook`,
  `session.hook` and `agent.transform` are functions (observed keys: `app`,
  `agent`, `command`, `integration`, `mcp`, `model`, `permission`, `plugin`,
  `session`, `shell`, `skill`, `storage`, `tool`, `websearch`, `worktree`...).
- All three hooks register without error.
- `session.hook("context")` receives `{ sessionID, model, system, messages,
  options, agent, tools }`; `event.system` is a mutable array and
  `event.system.push({ type: 'text', ... })` works (`extensible: true`,
  `pushed: true`).
- `tool.execute.before` receives `{ tool, info, codemode, sessionID, agent,
  messageID, id, input }`, extensible; on the write attempt `tool: "write"`.
- `permission.evaluate` receives `action: "edit"`, `resources:
  ["probe-write.txt"]`, `effect: "allow"`, an extensible object with its own
  `effect`. After mutating `event.effect = "deny"` and `event.message`, the
  `write` tool ends in `state.status = "error"` with message
  `probe mutability deny` and `probe-write.txt` is **not** created.

With this fixture real hooks fire, the event object is mutable and the
`effect` mutation is enforced effectively.

## 2. Throwing `setup()` (plugin-startup fail-open)

Temporary fixture with two plugins: `marker.js` (only records that its
`setup` ran) and `throws.js` (its `setup` throws `Error('intentional setup
failure probe')`). Real prompt asking to write `thrown.txt`.

Observed (`ses_d31c69c7effeCxmq9WIqEQ7eYD` and a repeat with
`--print-logs --log-level error`):

- `marker` runs its `setup`; `throws` enters `setup` and throws.
- OpenCode logs `level=WARN message="failed to load plugin"
  plugin.id=probe.throws cause="Cause([Die(Error: intentional setup failure
  probe)])"`.
- The session continues and exits 0; the `write` tool for `thrown.txt` runs
  and the file is created.

Conclusion: in `opencode v2.7.0` a `setup()` that throws does **not** block
the session or tools: the host skips the failed plugin and continues
(plugin-startup fail-open). The plugin's fail-closed guarantee holds for the
bridge once the plugin is loaded; with a broken `setup`, the operator must
verify the installed state and that the plugin loads in their build. This
corrects the earlier claim that the plugin "fails at registration instead of
degrading to running without a gate".

## 3. Real gate with `--min-risk high`

Disposable fixture created with the worktree CLI:

- `node bin/scopegrain.mjs init --project <fixture> --defaults --apply`
- `node bin/scopegrain.mjs host activate --project <fixture> --host opencode
  --min-risk high --apply`
  - The installed `.opencode/scopegrain-gate-bridge.mjs` contains
    `const RISK_MIN_RISK = "high";`.
- Active task in `ACT` with `scope: ["src"]` (created with `organic-sdd`
  methodology) and `task activate --apply`.
- Real session (`opencode/deepseek-v4.1-flash-free`), session
  `ses_d31c3905cffeA65PaAfzY7HUJH`, asking to write `src/inside.txt` and
  `outside.txt`.

Observed result:

- `write outside.txt`: `state.status = "error"` with
  `scopegrain gate: decision=deny; state=ACT; action=edit; permitted=read,edit,propose; path=outside.txt (out-of-scope)`;
  the file is not created.
- `write src/inside.txt`: completes and creates the file.
- `.scopegrain/state/gate-decisions.jsonl` records `edit allow` for
  `src/inside.txt` and `edit deny` for `outside.txt`, both with the active
  `taskId`.

## 4. Read-only role and mutating MCP

In a real `opencode v2.7.0` session the permission action name used for MCP
tools was observed: with the `scopegrain` server, `scopegrain_context` is
evaluated as action `scopegrain_scopegrain_context` and `scopegrain_note_create`
as `scopegrain_scopegrain_note_create` (`permission.evaluate`).

- With the unprefixed `deny` rules (`scopegrain_note_create`) the
  `scopegrain-reviewer` agent received `effect: "allow"` for the real action
  `scopegrain_scopegrain_note_create` and the mutating tool ran (it failed
  later with `WORKSPACE_NOT_FOUND`, not because of permissions). The previous
  list did not deny live.
- With the prefixed `scopegrain_scopegrain_*` rules in
  `policy/native-variants.json` and regenerated agents, a real session
  (`ses_d31babb8cffeQDV254toUjgylB`) asked `scopegrain-reviewer` to return
  `Object.keys(tools.scopegrain)`: **49 read-only tools** were exposed and
  **0 of the 30 mutating tools** (all 30 absent from the Code Mode toolset);
  `scopegrain_note_create` answered `Unknown tool`. Read tools
  (`note_get/list/search/links`, `status`, `context`, `memory_read`...) remain
  available.

Limits: renaming the MCP server key in the OpenCode configuration (to a key
other than `scopegrain`) invalidates the prefixed rules; third-party MCP
servers' permissions and network tools (`webfetch`, `websearch`) are not
isolated by this profile; `v2.6.7` and off-Windows were not validated.

## 5. Deterministic tests and checks executed

- `node --test tests/security-wave-tool-risk.test.mjs` (includes CLI
  `--min-risk` -> installed bridge, precedence over the policy file,
  `INVALID_ARGS` rejection).
- `node --test tests/security-wave-readonly-mcp.test.mjs` (prefixed list
  against server WRITE annotations, effective table, normal agents without
  denies, `POLICY_MALFORMED` fail-closed).
- `node --test tests/opencode-host-harden.test.mjs` (ES/EN claim guards and
  CLI surface).
- `node --test tests/opencode-native-gate.test.mjs
  tests/opencode-gate-bypass-1fdebdcd.test.mjs
  tests/wave-opencode-hygiene.test.mjs tests/cli-lifecycle.test.mjs
  tests/docs-cli-drift.test.mjs`.
- `npm run lint:core`, `npm run typecheck:core`,
  `node scripts/generate-docs.mjs --check`,
  `node scripts/check-doc-claims.mjs`.

## Limits of this validation

- Windows, one project per fixture and one run per case; free models are
  stochastic and may return 429/quota limits (the real `provider.go-active`
  case was documented).
- `opencode v2.6.7` hooks were not revalidated; off-Windows remains pending.
- The OpenCode plugin API still has no official source cited in this
  repository; what was observed is `v2.7.0` behaviour.
- The plugin is not a sandbox; a throwing `setup()` leaves the plugin
  unloaded and the session continues (section 2).
- `readOnlyMcpDeny` depends on the `scopegrain` server key; third-party MCP
  and network remain outside the profile.
