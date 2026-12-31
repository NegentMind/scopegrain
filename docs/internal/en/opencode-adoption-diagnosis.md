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

## Limits

- This is an instruction improvement, not enforcement: a model can still
  ignore it; the current gate cannot force the first call.
- A live re-run of the controlled evaluation with a real model is pending to
  measure the new adoption rate (no network or model was run here).
- If system-level reinforcement is needed, the owner can add
  `agent.build.prompt` or `instructions` manually in the root configuration;
  the generated `.opencode/opencode.json` does not, to avoid overwriting owner
  configuration.
