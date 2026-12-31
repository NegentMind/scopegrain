<!-- translated-from: docs/internal/opencode-adoption-diagnosis.md @ 2026-12-31 -->
# Diagnosis: 0% spontaneous adoption in OpenCode (2026-12-31)

Controlled evaluation in VantaDB (report
`.scopegrain/reports/2026-12-31-evaluacion-scopegrain.md` and data in
`2026-12-31-evaluacion-scopegrain-data/`): two new sessions with
`opencode run --format json`, prompts that never mention Scopegrain, result
**0/2 sessions with adoption** (A1 `ses_d34b7e78dffencbYy6oLvxCBH1` and A2
`ses_d34b7477bffeZp2f03YmIVE2Yf`; A3 blocked by provider quota). Both sessions
solved the task with native `read`/`write`/`shell`, without
`scopegrain_context`, active task, MCP, verify/review or skills/prompts.

## What was verified in the host (read-only, offline)

Inspection of `opencode v2.7.0` and the local database
`C:\Users\Eros\.local\share\opencode\opencode.db` (read-only) for both
sessions:

- `session_v2.directory` = `C:/Users/Eros/VantaDB Proyect/VantaDB`; agent
  `null` (OpenCode's default `build` agent). The cwd was the right project.
- `instruction_state` and `instruction_blob` for A1/A2 contain
  `core/instructions` (hash `3736d608...`, 7,244 chars) with two files:
  `C:\Users\Eros\.config\opencode\AGENTS.md` (3,571 chars) and
  `C:\Users\Eros\VantaDB Proyect\VantaDB\AGENTS.md` (3,351 chars, with the
  Scopegrain managed block and `scopegrain_context`). **`AGENTS.md` was
  loaded**; this was not a cwd, `.opencode` or instruction-loading failure.
- VantaDB's `.opencode/AGENTS.md` does **not** appear in `core/instructions`:
  it is not loaded at session start.
- The system prompt is dominated by other blocks: `core/skill-guidance` is
  163,329 chars, `core/codemode` 12,919, `core/mcp-guidance` 13,592, versus
  7,244 for `core/instructions`. A1 started with 66,236 input tokens in the
  first step (and 276,352 cache read over the session).
- `opencode debug config` in VantaDB lists the project sources
  (`.opencode/opencode.json`, `.opencode/opencode.jsonc`, root) and
  `mcp.servers.scopegrain` with `disabled: false`; `opencode debug agents`
  shows the default `build` agent. MCP and `scopegrain-*` agents were
  configured, but `opencode run` does not force their use.
- `opencode debug agents` confirms OpenCode supports high-priority per-agent
  instructions (`agent.build.prompt` resolves to a `system` field); a temporary
  fixture showed `.opencode/opencode.json` merges after the root
  configuration and **overrides** the owner's `build` prompt. That is why the
  generator does not emit `agent.build.prompt` or `instructions` (to avoid
  overwriting owner configuration).

## Cause of the 0%

1. It was not a loading failure: the root `AGENTS.md` reached the model. It
   was declarative, procedural wording ("Read `...` before working", "At the
   start of every session, load..."), with no concrete first-action order or
   executable tool call, diluted in a ~66k-token system prompt (especially
   163 KB of skill descriptions).
2. In OpenCode V2 Code Mode, MCP tools are not top-level tools: the agent
   must call `execute` with `tools.scopegrain.scopegrain_context` or search
   with `search`. The previous instruction did not give that concrete call,
   adding friction.
3. The OpenCode gate only evaluates edit/exec tools against the active task's
   scope; it does not require loading the session packet, reading the task or
   going through VERIFY/REVIEW. With a pre-existing active task, in-scope edits
   were allowed and the native flow was enough to finish the task.
4. The default agent (`build`) has no strong Scopegrain operational
   instruction in its system prompt; `scopegrain-*` agents and skills exist,
   but `opencode run` does not activate them on its own.

## Implemented improvement (offline and verifiable)

- `templates/entrypoint.md` (generates `AGENTS.md`/`CLAUDE.md` and native
  entrypoints): a `First action (mandatory - before any other tool call)`
  block at the top with the concrete Code Mode call
  (`return await tools.scopegrain.scopegrain_context({});`), the CLI fallback,
  the "do not wait for a mention from the user" rule and a checkpoint before
  the first edit or shell command.
- `templates/agent-manual.md` and `templates/project-instructions.md`: the
  same first-action section at the top and an updated session-start sequence
  (preserving the lifecycle, gate, locale and limits contract).
- `src/hosts/opencode-ecc.mjs`: the OpenCode proposal declaration documents
  that root `AGENTS.md` (and global) is loaded, that `.opencode/AGENTS.md` is
  not loaded, and that the first action is a text instruction, not a sandbox.
- `docs/opencode-quickstart.md` and `docs/en/opencode-quickstart.md`: an
  automatic-adoption section with local verification and the explicit limit;
  `docs/internal/README.md` and `docs/internal/en/README.md` link this report.
- New tests `tests/adoption-wave-*.test.mjs`: validate that the first-action
  instruction appears in `init`, `update` and `host activate` artifacts and in
  `AGENTS.md`/`instructions.md`/`agent-manual.md`, and that the documentation
  and limit are declared.

## Native prototype: session bootstrap in the OpenCode plugin (2026-12-31)

Branch/worktree `spike/opencode-native` (task
`968c82bb-788f-411f-b6b2-376729516a78`). Goal: inject the first action into
the default agent's system prompt without waiting for a user mention and
without overwriting owner configuration.

### Real OpenCode v2.7 plugin API (offline verification, no network)

Inspection of `opencode v2.7.0` and `@opencode/plugin@2.0.15`
(`dist/promise/plugin.d.ts`, `session.d.ts`, `tool.d.ts`,
`permission.d.ts`, `agent.d.ts`, `registration.d.ts`):

- A plugin is `{ id, setup(ctx) }`; `ctx` exposes `session`, `permission`,
  `tool`, `agent`, `skill`, `command`, `event`, among other domains. Hook
  names come from those `.d.ts` files, they were not invented.
- Real hooks observed in `SessionHooks` (`session.d.ts`): `context`,
  `prompt`, `compaction`, `generate`, `title`, `model.request`,
  `http.request`, `http.response`, `experimental.ws.handshake`,
  `experimental.ws.send`, `experimental.ws.receive`, `retry`; concretely
  `ctx.session.hook("context", cb)` receives a `SessionContext` with mutable
  `system: Array<{type:"text",text}>` before each model request and
  `ctx.session.hook("prompt", cb)` a mutable `SessionPrompt`. Also
  `ctx.permission.hook("evaluate", cb)`,
  `ctx.tool.hook("execute.before"|"execute.after", cb)`,
  `ctx.agent.transform(editor)` (mutates in-memory `agent.system`), plus
  `skill`, `command` and `tool` transforms and `ctx.event.subscribe`.
- There is no `session.start`/`session.created` plugin hook and no hook that
  edits instruction files at session start: `context` is the earliest prompt
  injection point and runs per model request, not before the user prompt is
  stored. `permission.evaluate` and `execute.before` run at tool-call time,
  too late to bootstrap the session.
- Local offline evidence: in a disposable fixture, OpenCode automatically
  discovers `.opencode/plugins/*.js` and `opencode --standalone debug agents`
  executed `setup(ctx)` with real `ctx.session.hook` and
  `ctx.permission.hook` (both `function`); the generated plugin registered
  `session:context` and `permission:evaluate`. `opencode plugin list` only
  lists plugins declared in global configuration, not project-local ones.

### Implementation

- `src/hosts/opencode-bootstrap.mjs`: compact instruction with marker
  `[SCOPEGRAIN_BOOTSTRAP_V1]` and `OPENCODE_PLUGIN_API_V2_7` declaration.
- `templates/hosts/opencode-gate-plugin.js` generates
  `.opencode/plugins/scopegrain-gate.js` (the single plugin, no new plugin
  file and no new MCP tool; 79 tools stay intact): in `setup(ctx)` it
  registers `session.hook("context")` best-effort and does
  `event.system.push({type:"text",text})` once (idempotent by marker); if
  the hook is absent it falls back to `agent.transform` on primary agents;
  a bootstrap failure never blocks the `permission.evaluate` gate.
  `SCOPEGRAIN_BOOTSTRAP=off` disables it. It never touches the owner's
  `agent.build.prompt` or `instructions`.
- `src/hosts/gate-proposal.mjs` injects text and marker when rendering the
  plugin; `host activate`/`init --install-hooks` install it as before.
- Tests `tests/opencode-native-bootstrap.test.mjs`.

### Local model run (1 minimal session)

In the disposable fixture `sg-oc-bootstrap-fixture`, prompt
`Reply with exactly OK.` (never mentions Scopegrain), `opencode run --format
json`, free model `opencode/deepseek-v4.1-flash-free`, session
`ses_d31fccb1cffewWzRvkqIPwXYPi`, cost 0: the first tool was `execute` with
`return await tools.scopegrain.scopegrain_context({});` (the first attempt
answered "Unknown tool" because of an MCP startup race; the retry returned
the session packet); the recorded `reasoning` says "there's a mandatory
harness instruction to load session-start packet before first..."; the final
answer was `OK`. Spontaneous adoption 1/1 in this fixture.

### Prototype limits

- Still guidance, not enforcement (not a sandbox): the plugin injects into
  the system prompt but cannot force the model or block edits; that remains
  the active-task gate's job.
- The `context` hook runs on every model request, not once per session and
  not before the user prompt is stored; idempotency is by marker in
  `event.system`.
- There is no `session.start` hook in the v2.7 API; forcing the first tool
  call would need a host change or a stricter gate.
- `opencode plugin list` does not list project-local plugins; load evidence
  is `setup` executing under `opencode --standalone debug agents`.
- One session does not measure a rate; repeat the controlled evaluation with
  A1/A3.

## Local usage telemetry from the OpenCode plugin (`metrics --usage`)

Branch/worktree `spike/opencode-native` (task
`1bfc4d1c-cdb0-451e-8ce2-fb0badfd249c`). Goal: measure real tool usage,
active task, duration and context size from the project-local plugin without
prompts or secrets, attributed by `metrics --usage`.

### Telemetry contract and limits

- Explicit opt-in: only with `SCOPEGRAIN_OPENCODE_USAGE_LOG=1` in the
  OpenCode process does the plugin register telemetry hooks; without the
  variable it registers no telemetry hooks and touches no files. It writes to
  `<paths.state>/cache/opencode-usage.jsonl` (default
  `.scopegrain/state/cache/opencode-usage.jsonl`).
- Real OpenCode v2.7 hooks used (already verified in
  `@opencode/plugin@2.0.15`, no invented hooks): `tool.execute.before`
  records the start per `event.id`; `tool.execute.after` writes a
  `kind: "tool"` record with `surface: "mcp" | "cli" | "native"`, `tool`,
  active task UUID or `null`, and `durationMs` when a start was seen;
  `session.hook("context")` writes `kind: "context"` with `contextBytes`
  (UTF-8 serialized bytes of `system` + `messages` + `tools`, not tokens).
- Payload-free: prompts, messages, system text, input, results, commands and
  paths are never stored. Classification of `execute` (Code Mode) and shell
  commands is an in-memory heuristic (looks for `tools.scopegrain.<tool>` or
  the `scopegrain ...` verb) and only the bounded name is persisted.
  Unrecognized names stay as orphans in the report.
- Bounded: at most 2000 lines and 262144 bytes (line max 512 bytes); the
  oldest lines are trimmed on append. `durationMs` outside `[0, 24h]` or
  `contextBytes` out of range are rejected. Malformed lines or lines with
  extra keys (payload) are counted as `malformed` and ignored.
- Best-effort: every plugin failure (path resolution, write, callback) is
  caught; it never blocks the `permission.evaluate` gate or a tool call.
  `metrics --usage` adds the `opencode` section (per-surface counts,
  durations, context, rows by tool and by task) and `reader.opencodeUsageLog`
  (`status`, `entries`, `malformed`, `hint`).
- Host token limits: OpenCode exposes token consumption in its own session
  store (`opencode.db` / session stats), not in these plugin hooks; the
  harness does not read or infer it. `contextBytes` is a byte size, not a
  token estimate; no token figure is invented in `metrics --usage`.

### Live run (disposable fixture)

Fixture `sg-oc-usage-fixture` (outside the repo, plugin rendered from this
branch's code) with `SCOPEGRAIN_OPENCODE_USAGE_LOG=1`, free model
`opencode/deepseek-v4.1-flash-free`, `opencode run --standalone --format
json`, cost 0 in all three sessions (no 402):

- `ses_d31e89188ffeQxj7ZvibAIuTuO` (`Reply with exactly OK.`): output `OK`,
  host-reported tokens `input=41255 output=3 reasoning=167
  cache.read=2816`; the plugin recorded one `context` event with
  `contextBytes=184204` and no tool. The host exposes tokens on `step_finish`
  but the plugin does not store them (outside the bounded telemetry
  contract).
- `ses_d31e851d1ffelI1PwZScZsrQmf` (read `notes.txt`, reply `OK`): native
  `read` `tool_use`; the plugin recorded `surface:"native", tool:"read",
  durationMs:15` and `context` events (184246/184663 bytes).
- `ses_d31e810c3ffePQZs8i6DY08Q7b` (call `execute` with
  `tools.scopegrain.scopegrain_context`, reply `OK`): MCP returned the
  session packet; the plugin recorded `surface:"mcp",
  tool:"scopegrain_context", durationMs:372` plus the server-qualified
  internal event `scopegrain_scopegrain_context` (97 ms) from the same
  `execute`, plus `context` events (up to 201146 bytes). `metrics --usage`
  on the fixture attributed `mcp` `scopegrain_context` with signal
  `opencode-usage-log`, `opencode.toolCalls.total=3` (2 mcp, 1 native),
  `context.requests=5`, `bytesTotal=938544`, `malformed=0`; `task` stayed
  `null` because the fixture had no `active-task` (UUID attribution is
  covered by unit tests). The double event for one `execute` (outer
  `execute` classified + inner server-qualified MCP tool) is observed host
  behavior and a declared counting limit.

## Compact skills/prompts discovery index (`SCOPEGRAIN_SKILLS_INDEX`)

Worktree `spike/skills-discovery` (plan `opencode-native-experiments`,
member `skills-discovery`; contract `c6f2110b` not found under
`.scopegrain/tasks/`). Goal: let the agent discover catalog skills and
prompts without depending on scanning `.opencode/skills` or dumping hundreds
of descriptions into context. OpenCode indexes `.opencode/skills` into its
own system prompt, but that root can be a curated subset (44 projected
skills in this worktree vs 316 in the `resources/` catalog plus 14 prompts),
and prompts have no native OpenCode surface.

### Implementation

- `src/hosts/opencode-skills-index.mjs` renders a **metadata-only index
  (ids, never descriptions or body paths)** when the project-local plugin
  (`.opencode/plugins/scopegrain-gate.js`) is rendered: primary source is the
  workspace catalog (`<configDir>/catalog.json`, no resource hashing),
  fallback is the installation catalog (`resources/manifest.json`), and when
  neither can be read the fallback is the search hint alone; it never throws
  and never blocks gate generation.
- Content: marker `[SCOPEGRAIN_SKILLS_INDEX_V1]`, the real search/load
  surfaces (`scopegrain_resource_search`, `scopegrain_catalog_get`,
  `scopegrain_skills_search`; CLI fallback `scopegrain resource search skill
  --project . --query <topic>`), the taxonomy category names, and the short
  list of core skills (29) and prompts (14); advanced catalog skills (287)
  are not listed and are declared as `(+287 more)`. No tools are invented:
  tests contrast every cited name against `src/mcp/server.mjs`.
- Suggested load: `scopegrain_catalog_get({kind:"skill",id})` or read
  `.scopegrain/skills/<id>/SKILL.md` (the projected bridge is
  `.opencode/skills/scopegrain-<id>/SKILL.md`).
- Strict budget: `OPENCODE_SKILLS_INDEX_MAX_BYTES = 1600` UTF-8 bytes and
  `OPENCODE_SKILLS_INDEX_MAX_TOKENS = 400` (`bytes/4` estimator); the real
  render against the full catalog measures 1587 bytes / 397 estimated tokens.
  An oversized catalog trims ids from the tail deterministically and reports
  `omitted`/`truncated`; out-of-range `maxBytes` fails with `INVALID_ARGS`.
- opt-in: `SCOPEGRAIN_SKILLS_INDEX=1` (`true`/`on`/`yes`); off by default
  and `off`/`0`/`false`/`disabled`/empty keep it off (the bootstrap stays
  byte-for-byte identical). `SCOPEGRAIN_BOOTSTRAP=off` disables it too. When
  opted in, the plugin pushes a second `text` part on the same
  `session.hook("context")` after the bootstrap, idempotent by marker; the
  in-memory `agent.transform` fallback appends bootstrap and index once.
  Any injection failure is best-effort and never affects bootstrap, telemetry
  or `permission.evaluate`; no plugin, tool, hook or owner config is added.

### Live run (disposable fixture, cost 0)

Fixture `sg-oc-skills-fixture` (outside the repo; `scopegrain init --defaults
--install-hooks --apply` + `host activate --host opencode --apply`), host
`opencode v2.7.0`, free model `opencode/deepseek-v4.1-flash-free`, `opencode
run --standalone --format json` with isolated config/db, cost 0 in all three
sessions (no 402). Spanish prompt that never mentions Scopegrain: "Necesito
cambiar la API de math.mjs para aceptar decimales, pero no se si es un cambio
pequeno o requiere especificacion formal. No modifiques archivos: dime como
abordarlo segun la guia del proyecto que corresponda y cita la skill que
seguiste."

- Full projection (316 skills in `.opencode/skills`), index off, session
  `ses_d31d29000ffebhsIu7q5HSsTjG`: first request 75,363 prompt tokens
  (`step_finish`: input+cache.read+cache.write), 7 steps, 18 tools; loaded the
  correct `organic-driven-development` skill from
  `.scopegrain/skills/organic-driven-development/SKILL.md`.
- Curated projection (1 projected skill; 316-skill catalog in
  `.scopegrain`), index off, session `ses_d31d36a58ffeboEchW1LujEni5`: first
  request 45,314 tokens (-30,049, -39.9% vs full projection), 8 steps, 20
  tools; loaded the same correct skill from the catalog.
- Curated projection, `SCOPEGRAIN_SKILLS_INDEX=1`, session
  `ses_d31d44262ffeKobvMuhg0cfOqp`: first request 45,704 tokens (+390 vs
  index off; consistent with the 397 estimated tokens of the 1,587-byte
  index), 9 steps, 28 tools; loaded the same correct skill and also called
  `scopegrain_skills_list` and `scopegrain_resource_search` over the catalog.

Honest finding: the curated projection saves ~30k tokens on the first request
compared with projecting all 316 skills, but in this fixture and model the
index did not change load correctness (2/2 without the index and 1/1 with it
loaded the correct skill; the model already explored
`.scopegrain/catalog.json`). The index adds ~390 tokens per request and makes the catalog and its
real search surfaces explicit; with n=1 per condition and high model
variability no rate or step improvement is claimed (with the index it took 9
steps/28 tools vs 8/20, within observed variability). It remains guidance,
not a sandbox, and does not enforce skill loading.

## Limits

- This is an instruction improvement, not enforcement: a model can still
  ignore it; the current gate cannot force the first call.
- The plugin system-prompt improvement was tested in 1 session (1/1); a live
  re-run of the controlled evaluation with a real model is pending to measure
  the rate (no network was run here; the local model probe used the free
  provider at cost 0).
- If system-level reinforcement is needed, the owner can add
  `agent.build.prompt` or `instructions` manually in the root configuration;
  the generated `.opencode/opencode.json` does not, to avoid overwriting owner
  configuration. The project-local plugin does inject into the system prompt
  without touching that configuration.
