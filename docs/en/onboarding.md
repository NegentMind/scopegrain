<!-- translated-from: docs/onboarding.md @ 2026-12-31 -->
# Onboarding and customization

> English translation. The canonical Spanish document is
> [`../onboarding.md`](../onboarding.md); the Spanish text prevails if they diverge.

Guide for onboarding a project to Scopegrain. Every command is run
manually; the harness proposes, the owner decides. For the verified minimal
path to the first closed task, see the [quickstart](quickstart.md).

## Prerequisite and installation

Node.js 22 or later. No dependencies need to be installed to use the
CLI; the MCP server does require the dependencies declared in
`package.json` (a prior `npm install`, at the owner's discretion).

Options to make the `scopegrain` binary available:

```powershell
# From a local clone (links `scopegrain` globally on PATH):
npm install
npm link
scopegrain --version

# Or without global install, directly from the clone root:
node ./bin/scopegrain.mjs --version
```

## Global user config vs workspace config

Scopegrain separates **global user onboarding defaults** from **project
operational authority**:

- **Global user config (optional):** `~/.config/scopegrain/config.json`
  (overridable via `XDG_CONFIG_HOME` or `SCOPEGRAIN_USER_CONFIG`; set
  `SCOPEGRAIN_USER_CONFIG=none` to disable). Holds onboarding defaults only
  (`locale`, `hosts`, `methodology`, `versioning`). Rejects permissions,
  verification commands and project paths.
- **Workspace config (authoritative):** `.scopegrain/config.json`. Once
  a project is initialized, runtime
  operations read **100% from the workspace** and never merge global changes.

Strict precedence during `init` (effective answers):
`existing workspace > --answers FILE > repo host signals > global user config > policy/onboarding-defaults.json`.
The "repo host signals" tier is consumed only on the non-interactive
path (`--defaults`); the interactive wizard proposes per-question
defaults from `existing workspace > global user config > authored
defaults` (directory name, the full host list, policy proposals) and
leaves detection to `inspect`/`investigate` — suggestions never
override a human answer.

```powershell
scopegrain config path
scopegrain config show
scopegrain config set --input user-defaults.json --apply
```

## Recommended flow

1. **Inspect** (read-only):

   ```powershell
   node .\bin\scopegrain.mjs inspect --project "C:\path\my-project"
   ```

   The resulting JSON shows stacks detected from manifests, evidence
   (relative paths), proposed commands with `approved:false`,
   fingerprint and warnings. Nothing is executed or written.

2. **Initialize** (interactive or with answers):

   ```powershell
   node .\bin\scopegrain.mjs init --project "C:\path\my-project"
   node .\bin\scopegrain.mjs init --project "C:\path\my-project" --answers "C:\path\answers.json"
   node .\bin\scopegrain.mjs init --project "C:\path\my-project" --answers "C:\path\answers.json" --apply
   ```

   - Interactive: the first question is the language (`locale`,
     `es`/`en`) and the wizard is bilingual — every later prompt is
     emitted in the chosen language. It asks for name, hosts,
     methodology, config path, the fourteen paths (seven artifact paths,
     six f2-folders workspace paths plus the scratch area) and eight versioning
     decisions (including the reviews subcategory); shows
     the complete file plan and asks for confirmation
     (`Create these files?` / `Crear estos archivos?`, default `no`).
     Answering `no` aborts with no writes: the wizard session the run
     created (for resuming interruptions) is discarded along with its
     now-empty directories; a pre-existing session is kept.
   - With `--answers`: without `--apply` it is a preview only (dry-run);
     `--apply` authorizes exclusively the creation of new files. An
     empty hosts list (`hosts: []`) is valid and declares a project
     without an agent surface: no per-host files are emitted. It is not
     the `generic` host (the explicit MCP scaffold), which `--defaults`
     uses as its declared minimum when it detects none.
   - With `--defaults`: non-interactive init — the answers are the
     `investigate` suggestions plus the wizard's own defaults, end to
     end (the flag IS the consent). On an already-initialized project
     it replays the existing config and produces the usual no-op
     re-init. `--apply` remains the write gate; `--defaults` is
     mutually exclusive with `--answers` and neither creates nor
     resumes wizard sessions.
   - There is no `--yes` or `--force`; they are explicitly rejected.
   - Answers example: `examples/answers.json`; structure:
     `schemas/answers.schema.json`. The schema only documents shape;
     containment and symlinks are validated at runtime.

3. **Generated files** (next to the config, `.scopegrain/` by default):

   | File | Source |
   | --- | --- |
   | `config.json` | Validated answers + discovery summary |
   | `instructions.md` | `templates/project-instructions.md` |
   | `agent-manual.md` | `templates/agent-manual.md` (internal agent usage manual: MCP, skills, prompts, workflow packets, task lifecycle and gate) |
   | `discovery.json` | Complete inspect result |
   | `task-contract.md` | `templates/task-contract.md` (verbatim) |
   | `integrations/<host>-mcp.json` or `.toml` | `src/hosts/render.mjs` |
   | `catalog.json` | Projected manifest with generated-space paths |
   | `commands/`, `agents/`, `skills/`, `rules/`, `references/`, `profiles/` | Canonical sources of the active catalog |
   | `policy/workflow.json`, `policy/operation-limits.json`, `policy/methodology.json` | Canonical reference policies, not runtime overrides |
   | `.gitignore`, `integrations/gitignore-proposal.txt` | Per-category preferences; they do not alter the root ignore |
   | `integrations/native/` | Native bridges and manual activation plan |
   | `AGENTS.md` (root) | `templates/entrypoint.md`, according to selected hosts; declares `agent-manual.md` and the obligation to read it before working |
   | `CLAUDE.md` (root) | `templates/entrypoint.md`, if a claude host exists |

   `update` refreshes the managed block of `AGENTS.md`/`CLAUDE.md` and creates
   or reconciles `agent-manual.md` like any generated file (idempotent).
   The fragments in `integrations/` are machine-local proposals to
   review and merge manually into the host's configuration; portable
   skills are installed as copies under the config directory, they are
   not registered in the host's native directories.
   Native bridges also remain inside `integrations/native/` until their
   review and manual activation; they are not copied to host roots.

4. **Check state**: `doctor` validates config, paths, generated files
   and fingerprint currency without executing anything. Every failing
   check carries a `fix` field naming the repair command or action —
   propose it to the owner instead of executing writes silently.

   ```powershell
   node .\bin\scopegrain.mjs doctor --project "C:\path\my-project"
   ```

## Progressive disclosure: visible defaults and the next step

Every CLI output is JSON and appends only what the next step needs:

- `init --defaults` (no terminal) prints the effective `answers` it accepted:
  detected hosts (or the declared minimum `generic`), `organic-sdd`
  methodology, versioning `false` and paths under `.scopegrain/`. After
  `init --apply` the response adds `nextSteps` with the five follow-up
  commands (`doctor`, `context`, first task, viewer and the `core` MCP
  profile); the same block applies to `init --guided --apply`.
- `doctor` adds `nextSteps`: every non-ok check with its `fix`, failures first
  and warnings after, capped at 8. With `status: "ready"` the array is empty.
  Checks with `severity: "warning"` (`failures: 0`) do not block.
- `scopegrain --help` and `<verb> --help` are the short way to discover flags
  (`--full` adds input schema, example, exit codes and notes).
- The MCP server advertises the `full` catalog by default; `--tools core`
  bounds the surface to the daily subset and activates the rest on demand via
  `scopegrain_find_tool` (see [MCP](mcp.md)).
- The viewer opens with the default views; the experimental GitHub/Repo view
  only appears with `experimental.viewer.repo: true` (see [viewer](viewer.md)).
- Personal questions (`init --guided --personal`) are opt-in: each explains its
  options and proposes a recommended default; an empty answer keeps the
  default.

## Next steps after `doctor`

With the configuration and generated files healthy, the usual order is:

1. **Session context packet** — `context` is the read-only entry point
   of every session: it returns instructions, config, `locale`, the
   owner's `.scopegrain/context.md` knowledge file, a task summary,
   open goals, resumable sessions and pending journal events. Activated
   hosts invoke it at session start per the generated instruction in
   `AGENTS.md`/`CLAUDE.md`.

   ```powershell
   node .\bin\scopegrain.mjs context --project "C:\path\my-project"
   ```

   ```bash
   node ./bin/scopegrain.mjs context --project /path/my-project
   ```

2. **Activate host bridges** - `init` only generates proposals under
   `integrations/` and `integrations/native/`; nothing reaches host
   roots until the owner reviews them and runs `host activate --apply`.
   Use it when a specific host should load the generated skills, agents
   or MCP fragments; it is machine-local and writes into host roots
   outside `.scopegrain/`, which is why it requires explicit `--apply`
   after the preview is reviewed. OpenCode V2 is the primary supported
   host: `host activate --apply` creates `.opencode/skills|agents|commands`
   and the project-local `.opencode/opencode.json` with
   `mcp.servers.scopegrain` enabled (`disabled: false`), which OpenCode merges
   next to root `opencode.jsonc`/`opencode.json` without Scopegrain touching
   those root files. The `.scopegrain/integrations/opencode-mcp.json` fragment
   (`disabled: true`) remains only an optional manual merge for owners who
   prefer the root config (see the
   [OpenCode guide](opencode-quickstart.md)).

   ```powershell
   node .\bin\scopegrain.mjs host activate --project "C:\path\my-project" --host opencode
   node .\bin\scopegrain.mjs host activate --project "C:\path\my-project" --host opencode --apply
   ```

   ```bash
   node ./bin/scopegrain.mjs host activate --project /path/my-project --host opencode --apply
   ```

3. **Workspace identity (optional)** — `workspace init` enrolls the
   workspace descriptor (areas, internal bindings) required by the
   owned records (`capture`, `specification`, `design`, `outcome`),
   savepoints and journal operations. `context` does not require it:
   without a descriptor it declares `workspace.enrolled:false` with the
   `fix` instead of failing. Lightweight tasks alone do not need it;
   create it before the first owned capture or spec. Details in the next
   section.

4. **First task** — `task create` (preview, then `--apply`) creates the
   record in `PLAN`, revision 0. Transitions advance the
   `PLAN -> ACT -> VERIFY -> EVALUATE -> REVIEW -> ACCEPT -> CLOSE`
   cycle with `--revision` CAS; the edges, evidence and dispositions
   are in [task workflow](task-workflow.md) and the full walkthrough in
   [getting started](getting-started.md).

   ```powershell
   node .\bin\scopegrain.mjs task create --project "C:\path\my-project" --input task.json --apply
   ```

   ```bash
   node ./bin/scopegrain.mjs task create --project /path/my-project --input task.json --apply
   ```

5. **Bounded verification** — `verify discover` infers candidates from
   the real manifests; `verify add`/`approve` whitelist them and
   `verify run` only executes approved ones (literal argv, never
   shell). Registering the project's test command here keeps it
   available as evidence in transitions.

   ```powershell
   node .\bin\scopegrain.mjs verify discover --project "C:\path\my-project"
   ```

## Workspace identity

After creating the config, enrollment is explicit and separate from
`init`:

```powershell
node .\bin\scopegrain.mjs workspace init --project "C:\path\my-project"
node .\bin\scopegrain.mjs workspace init --project "C:\path\my-project" --apply
node .\bin\scopegrain.mjs workspace show --project "C:\path\my-project"
```

Without `--apply`, `workspace init` only presents a plan and its IDs are
not reserved. Areas are optional/opt-in: without `--input` the descriptor is
created with **zero areas**; to declare them, `--input FILE` accepts a JSON
file such as `{"areas":[{"key":"api","name":"API"}]}`. The descriptor is
stored at `paths.state/workspace.json`, including a custom
state path. `show` does not create it.

If it already exists, an empty request or one with the same areas by key
and name preserves its bytes; a different specification produces
`WORKSPACE_CONFLICT`. `WORKSPACE_NOT_FOUND` indicates absence (the
`context` packet declares it as a marker; commands that require a
binding fail with the code); an internal binding whose metadata has
changed or disappeared fails with `WORKSPACE_STALE`. IDs and areas are
scope declarations, not authenticated identity or system permissions.
This block does not
connect VantaDB, journal, synchronization or MCP authorization.

## Customization

- The methodology is asked after the hosts and before the config path.
  For a new interactive project `organic-sdd` is proposed; an invalid
  selection is asked again and cancelling the final confirmation does
  not apply files.
- Modes: `manual`, `organic-sdd`, `sdd`. Old answers/config without the
  field are normalized to `manual` without rewriting bytes. Answers
  must not be omitted to downgrade a project already using another
  mode: the difference is a conflict.
  See [Organic and SDD](../internal/en/methodology.md).

- All operational artifacts are proposed inside `.scopegrain/`: plans,
  task files, reports/reviews, research, decisions, memory and state.
  Documentation intended for product users is a different deliverable
  and keeps that project's conventions.
- It is asked separately whether to version plans, tasks, reports,
  reviews, research, decisions, memory and state. The conservative
  proposal is no. The answers format uses eight booleans in
  `versioning`; old files without that field remain valid with false
  values.
- The own space's `.gitignore` covers internal local categories. Custom
  paths outside the space produce proposals to apply manually. A nested
  ignore does not undo a parent ignore nor untrack files Git already
  tracks; that requires an owner decision.
- Host-root and `.scopegrain/` versioning must be decided consistently:
  activated bridges reference resources under `.scopegrain/`, so
  versioning the bridges while ignoring `.scopegrain/` leaves a clean
  clone with dangling references. The coherent options are versioning
  both or neither (bridges are regenerated with `host activate`).
  Machine-local merge targets (`.mcp.json`, `.codex/config.toml`,
  `opencode.jsonc`, `.devin/config.json`, `.agents/mcp_config.json`,
  `.devin/mcp_config.json`) carry absolute paths and are always ignored.
  This repository's self-hosted choice — versioned host roots, ignored
  `.scopegrain/` — is deliberate: contributors regenerate state with
  `init`/`update`/`host activate`; do not copy it blindly to guest
  projects.
- Config outside the default path: `--config "relative/path/config.json"`
  in `init` (interactive question or flag) and in later commands.
- Without `--config`, `.scopegrain/config.json` is used.
  A missing or invalid explicit selection does not fall back to another
  config; directories without a `config.json` entry do not count as
  config.
- Artifact paths are relative to the project; reserved destinations are
  not accepted (`.git`, `node_modules`, `legacy`, `.opencode`).
  Machine-local MCP fragments may contain absolute paths of the
  installation and the project. Moving them requires explicit
  review/rebinding, not silent substitution or a promise of portability
  for those paths.
- Changing answers after init requires manual reconciliation: an
  existing config with different answers produces an explicit error.

## Guided personal decisions (`init --guided --personal`)

The guided onboarding can ask, **opt-in**, the eight personal decisions that
used to live scattered across the harness's legacy configuration. Each
question explains its 2-4 options and proposes a recommended default derived
from the repository policy (not invented by the wizard). An empty reply keeps
the default.

| Family | Options | Recommended default | Destination |
| --- | --- | --- | --- |
| Roster and per-role permissions (`roster-permissions`) | `owner-led`, `domain-scoped`, `shared-surface` | `owner-led` (legacy role table + empty `policy/auto-approve.json`) | `config.personal` + JSONL record |
| Model pins (`model-pins`) | `tiered-escalation`, `single-pin`, `per-role` | `tiered-escalation` (`policy/agent-routing.json`) | `config.personal` + JSONL record |
| Plugins and style (`plugins-style`) | `scopegrain-only`, `host-plugin`, `manual-merge` | `scopegrain-only` (empty legacy plugins + stacking prohibition) | `config.personal` + JSONL record |
| Execution sandbox (`sandbox`) | `read-only-specialists`, `workspace-write`, `host-default` | `read-only-specialists` (native adapters + role table) | `config.personal` + JSONL record |
| Skill scoring (`skill-scoring`) | `declared-tiers`, `relevance-only`, `project-tuned` | `declared-tiers` (catalog tiers/priority) | `config.personal` + JSONL record |
| Memory and rotation (`memory-rotation`) | `bounded-archive`, `retention-bands`, `keep-all` | `bounded-archive` (`ROTATION.md` + retention bands) | `<configDir>/policy/personal.json` + JSONL record |
| Pipeline checkpoints (`pipeline-checkpoints`) | `every-transition`, `per-wave`, `manual` | `every-transition` (CAS transitions + journal evidence) | `<configDir>/policy/personal.json` + JSONL record |
| Telemetry (`telemetry`) | `local-derived`, `signed-export`, `off` | `local-derived` (retention safe default: the journal is evidence) | `config.personal` + JSONL record |

- `--personal` requires `--guided --scope project`: the record belongs to
  the init scaffold. `--scope local|user` rejects it with `INVALID_ARGS`.
- Without a terminal the set uses the recommended default (or the already
  recorded decision); with a terminal, every question repeats until it gets
  a valid option (id or number).
- **Effective personalization:** the six configuration families persist
  validated in `config.personal`; memory and checkpoints persist in
  `.scopegrain/policy/personal.json`. The JSONL record
  (`<paths.decisions>/onboarding-personal.jsonl`) remains append-only
  provenance. Each family changes real behavior: `modelPins` in
  `resolveAgentRouting`; `skillScoring` in `task suggest`/packets;
  `memoryRotation` + `limits.memoryRotation` in worklog rotation;
  `limits.budgetDefaults` in `effectiveBudgetLimits`; `rosterPermissions`
  and `sandbox` in native read-only agent frontmatter; `pluginsStyle` in
  `host activate`; `telemetry=off` blocks `journal export-telemetry`;
  `signed-export` fails closed with `PERSONAL_TELEMETRY_SIGNING_UNIMPLEMENTED`
  because per-release cryptographic signing is not implemented in this
  runtime; and `pipelineCheckpoints` is exposed in `context`/`workflow`
  packets (CAS and journal evidence on transitions cannot be disabled).
- `policy/personal.json` also accepts `limits.budgetDefaults` (budget
  defaults for enrolled records, always capped by the task/plan budget),
  `limits.memoryRotation` (bytes, lines, TTL minutes) and `skillOverrides`
  (delta -10..10 per skill for `project-tuned`); it is an optional
  closed-validated file and its absence keeps historical behavior.
  `paths.memory` and `versioning.memory` remain base init questions.
- An answers file may declare the optional `personal` object (all eight
  families are required when the object appears); `--defaults` never
  enables it.
- The JSONL record is append-only by convention: a re-run with the same
  decisions is a noop and a different decision fails with `INIT_CONFLICT`
  instead of rewriting the owner's decision.
- Nothing is ever written to the legacy inventory or `.opencode/`: the
  destinations are the project's configuration and policy.

## Re-init and manifest changes

- Re-running `init` with the same config and answers is a no-op if all
  generated contents match. The result is honest: `applied:false` when
  nothing was written, `files` lists only written destinations and
  `counts` reports `{create,noop,conflict}` in the same shape as
  `update`.
- That property assumes the same canonical harness sources. When
  updating Scopegrain, generated-content conflicts may appear; there is
  no `--force` to overwrite them nor automatic migration. An earlier
  OpenCode V1/V2 snapshot can be blocked with `PLAN_CONFLICT`; all its
  bytes and V1 files are preserved.
  For diverged generated files under the config directory,
  `update --reconcile` rewrites only that set and re-pins discovery;
  it never touches the rest of the config, root-level files or foreign
  content (see [lifecycle](lifecycle.md)).
- If the manifests changed (different fingerprint), `init` stops with a
  conflict on `config.json`/`discovery.json`; `doctor` additionally
  reports `changedDiscovery:true` to warn earlier.
