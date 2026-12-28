# Scopegrain

Portable proportional engineering harness for AI agents.

Version documented by this README: Scopegrain 0.2.0 (`package.json` version; Node.js 22 or later).

**Demo (no audio, ES/EN captions):** [ES](docs/demo/scopegrain-demo-es.webm) · [EN](docs/demo/scopegrain-demo-en.webm) (~46 s each) — init → task with contract → agent → verification → close. Text equivalent: [Quickstart](docs/en/quickstart.md) and [demo notes](docs/demo/README.md).

## What Scopegrain is

Scopegrain is a local, project-neutral engineering harness for coding agents: it turns requests into work with a contract, scope, state, evidence, review and continuity, stored locally under `.scopegrain/`. The core does not execute models or agents: the host agent investigates and executes the authorized work, and the owner decides limits, locations, permissions and exceptions. See the [product contract](docs/en/product-contract.md) and the [capability map](docs/en/capability-map.md).

Scopegrain helps teams and operators who use coding agents to organize
work across projects and sessions without depending on a single host. It
separates work context and contracts from each tool's conventions, and
offers a lightweight or formal route according to the declared facts and
risks.

## Who it is for — and who it is not for

- **For:** teams and operators who use coding agents across projects and sessions and want host-neutral contracts, local state, and explicit evidence/review gates.
- **Not for:** anyone expecting Scopegrain itself to run models or agents autonomously or to act as a sandbox; there is no model executor, and no product evaluation claims that Scopegrain improves agent outputs (see [hosts and trust boundaries](#hosts-and-trust-boundaries) and [Verification](#verification)).

## Getting started

Node.js 22 or later is required. The CLI uses native modules; the
optional MCP server requires the dependencies declared in
`package.json`.

### Install globally from npm (0.2.0 release)

Once the release is published on npm:

```powershell
npm install -g @negent-mind/scopegrain@0.2.0
scopegrain --version
```

For unreleased changes or local development, use the clone flow below.

### Install globally (from a local clone) — origin vs destination

Two directories, with distinct roles:

- **Origin** = your local clone of the Scopegrain harness. The CLI is
  installed and linked there, once.
- **Destination** = the user's project you will work in (where `init`
  runs below). Nothing of Scopegrain is installed there: do **not** run
  `npm install` or `npm link` in the destination — in an empty directory
  `npm install` audits packages and creates no Scopegrain files, and
  `npm link` fails without a manifest.

```powershell
# ORIGIN directory (the harness clone; first time only for clone)
git clone https://github.com/NegentMind/scopegrain.git
cd scopegrain
node --version                                            # expected: v22 or later
npm install
npm --prefix viewer install
npm run build:viewer
npm link
scopegrain --version                                      # expected: version 0.2.0
```

On Unix (bash/zsh) the origin sequence is identical:

```bash
# ORIGIN directory (the harness clone; first time only for clone)
git clone https://github.com/NegentMind/scopegrain.git
cd scopegrain
node --version                                            # expected: v22 or later
npm install
npm --prefix viewer install
npm run build:viewer
npm link
scopegrain --version                                      # expected: version 0.2.0
```

The viewer build is required for `view` to serve the UI (without it,
only the API responds); the published tarball includes it. Release
publishing is defined in the [release runbook](docs/en/release-runbook.md).

### Quickstart on any project (4 commands, destination directory)

```powershell
scopegrain init --project "C:\path\my-project" --defaults --install-hooks --apply
scopegrain doctor --project "C:\path\my-project"
scopegrain workspace init --project "C:\path\my-project" --apply
scopegrain view --project "C:\path\my-project"
```

On Unix (bash/zsh), from the destination project:

```bash
scopegrain init --project "path/to/my-project" --defaults --install-hooks --apply
scopegrain doctor --project "path/to/my-project"
scopegrain workspace init --project "path/to/my-project" --apply
scopegrain view --project "path/to/my-project"
```

Expected result in a clean destination: `scopegrain --version` reports `0.2.0`, and the `doctor` run right after `init` finishes with summary `"status": "ready"` and `"failures": 0`. Later, `doctor` can report `needs-attention` with `"failures": 0` for legacy warnings — that state is non-blocking in daily operation, not a failure. The exact green-by-context definition is in [Verification](docs/en/verification.md#green-by-context-ready-versus-legacy-needs-attention), and the executed `evidence.json` example for the first closed task is in [Quickstart](docs/en/quickstart.md).

`--install-hooks` is explicit consent for gate-only host hook artifacts;
it never installs MCP, skills or global host configuration. See
[Quickstart](docs/en/quickstart.md) for the first closed task and the
under-10-minute success metric.

Without a global link, invoke `node ./bin/scopegrain.mjs ...` from the
repository root. Optional user-level onboarding defaults can be saved at
`~/.config/scopegrain/config.json` with `scopegrain config set --input FILE --apply`
(`locale`, `hosts`, `methodology`, `versioning` only); **workspace config
always takes strict precedence** at runtime and re-init. See
[Onboarding and customization](docs/en/onboarding.md).

`inspect` neither writes nor executes the commands it discovers: it is
the bounded manifest snapshot `init` stores as `discovery.json`.
`investigate` is the deeper semantic analysis (topology, platforms,
tests, host signals) that additionally proposes init answers.
Interactive `init` asks for the configuration, shows the proposed files
and requests explicit confirmation; the default answer is no. `doctor`
checks the state of the configuration and the generated files.

An answers file can also be used:

```powershell
node ./bin/scopegrain.mjs init --project "C:\path\my-project" --answers "C:\path\answers.json"
```

With `--answers` and without `--apply`, `init` only presents the plan.
Adding `--apply` authorizes the creation of the proposed files, not the
execution of commands nor the replacement of existing content. `--yes`
and `--force` are not bypass options. Artifact paths must remain inside
the project; an alternative configuration is indicated with `--config`.
The default config is `.scopegrain/config.json`; if only
`.scopegrain/config.json` exists, it is used without migrating it. If
both entries exist, an explicit `--config` is required; an explicit path
has no fallback.
See the [answers example](examples/answers.json) and its
[schema](schemas/answers.schema.json).

For journal operations, see the
[explicit recovery guide](docs/en/journal-recovery.md). For typed capture
notes with proven ownership, see
[selective captures](docs/en/captures.md). For the shared ownership proof
of creations (`capture`, `spec`, `design` and `report`, all revision 0),
see
[creation with proven ownership](docs/en/record-ownership.md).
The `specification create|show --owned` CLI is explicit opt-in and keeps
the legacy mode by default. `design create` and `outcome create` also
accept optional `--owned`; `design show` and `outcome show` require it.
Without that flag, creations keep their legacy inputs and results, with
no auto-detection or implicit enrollment. The generic reads
`artifact show design UUID` and `artifact show report UUID` remain
structural, not ownership proofs.

The typed stores `createOwnedDesignStore(ctx, { areaIds })` and
`createOwnedOutcomeStore(ctx, { areaIds })` respectively receive
`{ areaIds, design }` and `{ areaIds, outcome }` and expose `prepare`,
`create` and `get`. They require an enrolled workspace and explicitly
requested areas; local grants for all areas do not substitute the
all-of authorization. The design requires a structured V2 spec with a
valid hash binding, not parent ownership. Creating an outcome requires
a real formal task in REVIEW, a verification and healthy bindings;
reading its proven report does not revalidate current eligibility for
ACCEPT. The gates keep evaluating validity. No producers, hooks or
native integrations are activated.

> Canonical README in English. Spanish translation: `README.es.md`.
> Docs pairing: `docs/*.md` is the Spanish-canonical set; `docs/en/*.md`
> carries the English translations (ADRs under `docs/adr/` are
> Spanish-only for now). Internal/canonical instructions stay
> English; generated operational records follow `config.locale`.

## Why Scopegrain

- **Portable across coding agents:** keep project rules, task history and
  verification contracts host-neutral; actual host integrations are bounded
  by the support matrix below.
- **Proportional rigor (ODD):** trivial/contained edits stay lightweight;
  risky or ambiguous changes gate automatically on structured specs,
  designs, HITL approvals and outcome reports.
- **Explicit authority, fail-closed integrity:** nothing writes without
  `--apply`, discovered manifest commands never auto-run, locks/CAS and a
  local journal prevent silent corruption, and every mutation leaves an
  auditable trail. The installed host gates cover edit+exec tools where
  a host surface is wired (`gateCoverage` in
  `policy/operation-limits.json`, ADR 0008); network, MCP and host UI
  tools stay outside the gate, and reads stay ungated by design.
<!-- GENERATED:readme-visibility -->
- **Instant visibility:** a local web dashboard (`scopegrain view`,
  19 views, EN/ES) and a 56-tool MCP server keep human operators and agents
  aligned without leaving the repository.
<!-- /GENERATED:readme-visibility -->

The product is called Scopegrain. `scopegrain` is the CLI entry point
and the MCP server name (`scopegrain_*` tools). Project configuration
lives at `.scopegrain/config.json`; no legacy paths are honored.

## For the human operator

Scopegrain is agent-first: the coding agent consumes the session packet
(`context`), the MCP tools and the remaining CLI verbs internally.
A human operator does not need to learn the full command surface —
only the verbs below.

| Moment | Command | What it does |
|---|---|---|
| Global defaults | `config show` / `config set` | Optional user onboarding defaults (`~/.config/scopegrain/config.json`); workspace config always wins |
| First adoption | `init` | Interactive onboarding: detects the stack, asks where each category of generated files should live, and shows every file before writing |
| Health check | `doctor` | Diagnoses configuration, generated files, journal, stores, hooks, MCP deps, user artifacts and optional integrations — read-only, never repairs silently |
| Re-investigation | `investigate --diff` | Compares the current project evidence with the recorded discovery decisions and reports what changed |
| Code structure | `structure status` / `refresh` | Checks freshness stat-only or rebuilds the persisted structural index when stale (`context` stays strictly read-only) |
| Dashboard | `view` | Starts the local web dashboard (<!-- GENERATED:readme-viewer-count -->19<!-- /GENERATED:readme-viewer-count --> views, EN/ES); read-only by default - its opt-in writes are the governed project-config, global user-config (onboarding defaults) and project-data editors in the System view (`--allow-config-write`, `--allow-global-config-write`, `--allow-data-write`), and catalog resources are edited from the CLI |
| Verification | `verify approve` + `verify run` | Whitelists a verification command, then runs only approved commands with bounded output |
| Decisions | `approval answer` | Resolves pending human-in-the-loop approvals |
| Request intake | `intake.mode` in `.scopegrain/config.json` | `off\|capture\|suggest\|auto` — classifies each request and persists a record; edit the `"intake"` key directly (not a wizard question, not carried by `--answers`) |

## Read-only-by-default web viewer

Run `scopegrain view --project .` to inspect tasks, DAG plans, persisted
execution waves, goals, sessions, approvals, artifacts, journal operations
and system health in English or Spanish. See
[Viewer and API](docs/en/viewer.md) for the full what-you-can /
cannot-do matrix and all endpoints.

- Walkthrough recording (EN + ES): [`docs/assets/viewer-walkthrough.webm`](docs/assets/viewer-walkthrough.webm)

> Pending recapture: the screenshots and the walkthrough below predate the
> 2026-12-16 viewer redesign; the files are kept as historical evidence.

![Scopegrain Viewer — Workspace](docs/assets/viewer-workspace-en.png)

![Scopegrain Viewer — Work items and detail](docs/assets/viewer-task-detail-en.png)

Everything else is agent machinery. Boundaries worth knowing:

- Nothing writes without `--apply` or an explicit confirmation; there is
  no `--yes`/`--force` bypass.
- Commands discovered in project manifests are never executed.
- Network access, git push and host fragment activation always require
  explicit consent.
- Operational state lives under `.scopegrain/` by default;
  `context.md` there is
  the owner's persistent notes file — agents read it, they do not edit it.
- The viewer is read-only by default; its only writes are the opt-in
  governed project-config, global user-config (onboarding defaults only;
  never a workspace) and project-data editors (the API keeps four opt-in
  PUTs: catalog documents behind `--allow-write`, project config fields
  behind `--allow-config-write`, project data behind `--allow-data-write`
  and global user onboarding defaults behind
  `--allow-global-config-write`). Catalog mutations go
  through the CLI, and other mutations go through the CLI or the MCP tools under the workflow gates.

## Workflow

1. **Read-only discovery.** Inspect manifests and instructions with read
   limits; discovered commands are presented as proposals and are not
   executed automatically.
2. **Onboarding and approval.** Choose hosts, methodology, paths and
   versioning preferences. Review the preview and confirm before files
   are created. Approving files does not authorize other operations.
3. **Context and snapshots.** Query the catalog of procedures, roles,
   skills, rules and profiles. The project keeps a snapshot of resources
   to build context packages without activating agents.
4. **Proportional tasks and plans.** Record contracts, scope and state;
   organize dependencies in a DAG. Organic Driven Development (ODD) uses
   a lightweight route or formal SDD according to the declared facts.
5. **Evidence, review and acceptance.** Record verifications and review
   or waiver. The formal route links specification, design, assignments,
   approvals and a current report before accepting a task.
6. **Continuity and recovery.** Query state, resume registered sessions
   and diagnose snapshot resources without repeating commands or
   activating work automatically.

Discovery does not demonstrate semantic understanding of the code. The
person or agent must investigate and decide which verifications are
appropriate. The project rules and the owner's permissions prevail over
the harness's suggestions.

## Organic and SDD

The methodology is selected when onboarding the project:

| Mode | Use |
| --- | --- |
| `manual` | Compatibility with V1 tasks, no implicit migration. |
| `organic-sdd` | Lightweight or formal route according to the declared facts. |
| `sdd` | Formal references for change work. |

An old configuration without a methodology is interpreted as `manual`
without rewriting its bytes. A new interactive project is offered
`organic-sdd`, subject to confirmation. A V2 task's controls are not
disabled by switching the project mode to `manual`.

Classification considers declared intent, authorization, understanding,
uncertainty, risk and continuity; it is not based on the number of diff
lines. A read-only query does not authorize changes. Missing or rejected
authorization, insufficient understanding, pending uncertainty or
unknown risk block the change route. A lightweight task does not require
inventing formal artifacts.

In SDD, every formal task, including preparatory ones, needs at least
one assigned scenario. A plan must cover all the scenarios of its
specification; tasks check their own assignments and their dependencies.
ACT and ACCEPT revalidate the applicable conditions and approvals. A
methodology query does not substitute human permissions or host
permissions. See [Organic and SDD](docs/en/methodology.md).

## Commands and continuity

```powershell
node ./bin/scopegrain.mjs catalog list command
node ./bin/scopegrain.mjs pipeline --project "C:\path\my-project" --mode plan
node ./bin/scopegrain.mjs plan create --project "C:\path\my-project" --input plan.json
node ./bin/scopegrain.mjs plan next entrega --project "C:\path\my-project"
```

The same sequence on Unix (bash/zsh):

```bash
node ./bin/scopegrain.mjs catalog list command
node ./bin/scopegrain.mjs pipeline --project "path/to/my-project" --mode plan
node ./bin/scopegrain.mjs plan create --project "path/to/my-project" --input plan.json
node ./bin/scopegrain.mjs plan next entrega --project "path/to/my-project"
```

Workflow aliases, such as `pipeline`, `spec`, `audit` or `research`,
deliver procedures and context; they do not execute models, agents or
scripts. Plans store dependencies; artifacts keep specifications,
designs, reports and other records. Sessions register operations and an
explicit budget; resuming them recovers context, it does not repeat
actions. Every mutating verb previews by default and requires `--apply`
— including `task create` (both forms), task meta/disposition/note/
step/transition, goal create/transition/update, memory add, journal compact,
constitution set and the VantaDB verbs.

The full CLI surface at a glance — every verb previews by default and
writes only with `--apply` (detail: [CLI reference](docs/en/cli-reference.md)):

| Area | Verbs |
|---|---|
| Discovery and lifecycle | `inspect`, `investigate`, `init`, `adopt`, `update`, `backup`, `restore`, `uninstall`, `doctor` |
| Owned records | `task *`, `plan *`, `session *`, `approval *`, `capture *`, `specification *`, `design *`, `outcome *`, `artifact *`, `workspace *`, `journal *` |
| Verification | `verify list`, `add`, `approve`, `approve-discovered`, `discover` (`--approve`), `run` (`--fail-on-error`) |
| Catalog and resources | `catalog list|show|check|legacy`, `resource search|diagnose|restore-plan|restore`, `methodology check`, `workflow` |
| Hosts and surface | `host activate`, `view`, `mcp` |
| Assessment, structure and migrations | `assess`, `structure`, `migration`, `rule`, `config`, `savepoint` |
| Declared execution surfaces | `dist`, `hooks`, `vantadb`, `eval replay` |
| Catalog aliases | `pipeline`, `spec`, `audit`, `research`, `status`, `backlog`, `ship`, `rollback`, `harness`, `webperf`, `cleanCA`, `codeGraph`, `code-simplify` |

Old task and plan examples without formal references correspond to
`manual`; the included answers example selects `organic-sdd`. See
[workflows and continuity](docs/en/workflows.md) and
[task flow](docs/en/task-workflow.md) before applying operations.

## Hosts and trust boundaries

Host support is narrower than projection coverage. This matrix declares
product support, not the mere existence of projection code. `supported`
means only the named surface/version was validated in a real session
(self-run); it is not independent certification, vendor endorsement or a
guarantee of permission/behavior equivalence. `self-run` means the project
team ran the pilot itself, not an independent reviewer or host vendor.
`experimental` means projections are exposed for owner evaluation without a
native real-session pilot; do not treat draft projections as validated
support. Every admitted host surface is classified as exactly one of these
two tiers — there is no third `absent` state: adapter scaffolding that
exists in the repository is declared `experimental`, never implied
support. The same classification is machine-readable as `supportTier` in
the native activation plan (`activationPlan.hosts`, per-entry), in the
`host activate` prepare/apply responses and in the doctor `host-fragments`
check; see [native formats](docs/en/native-hosts.md).

| Host/surface | Status | Evidence and limit |
|---|---|---|
| Devin Local/CLI | `supported` | Validated in a real session (self-run) on 2026-11-17; Devin Cloud is not equivalent |
| Antigravity App/CLI | `supported` | Validated in a real session (self-run) on 2026-11-19 |
| OpenCode V2 | `supported` | Validated in a real session (self-run) on 2026-11-23 against `opencode v2.3.2` |
| Claude Code | `experimental` | Projections/proposals only; no native real-session pilot |
| Codex | `experimental` | Projections/proposals only; no native real-session pilot |
| Antigravity IDE | `experimental` | Skills-only proposal; no native real-session pilot or assumed custom agents |
| Hermes Agent | `experimental` | Provisional review artifacts only; unverified format and no native real-session pilot |
| `generic` MCP scaffold | `experimental` | Project-local scaffold only; no host binary validated |
| Cline | `experimental` | Adapter projections only; no native real-session pilot |
| Roo Code | `experimental` | Adapter projections only; no native real-session pilot |
| Kilo Code | `experimental` | Adapter projections only; no native real-session pilot |
| Gemini CLI | `experimental` | Adapter projections only; no native real-session pilot |
| Windsurf (legacy Cascade) | `experimental` | Adapter projections only; no native real-session pilot |
| GitHub Copilot | `experimental` | Adapter projections only; no native real-session pilot — scaffolding is not validated product support |
| Cursor | `experimental` | Adapter projections only; no native real-session pilot — scaffolding is not validated product support |

Native bridges and MCP fragments remain proposals requiring explicit owner
activation, not a guarantee of permission or behavior equivalence. Devin
Cloud is not considered equivalent to Local/CLI. See
[native formats](docs/en/native-hosts.md).

- There is no model executor and no automatic execution of agents or
  host SDKs. The instructions are not a sandbox and do not intercept
  every native tool.
- Explicitly installed hook-gates evaluate edit-class tools through
  `task gate` and — where wired (today OpenCode; Claude as an
  experimental manual proposal) — exec-class tools, always delegating
  the decision to the gate. They are non-adversarial workflow control,
  not a sandbox: read-class tools are ungated, network, MCP and host UI
  actions are not intercepted, and Devin/Antigravity artifacts currently
  wire edit only (exec declared not-wired).
- The optional MCP is read-mostly: queries plus a small set of bounded
  journaled mutations (task create/transition/meta/disposition, goal
  create/transition, memory adds, next-task claiming and migration
  create/apply).
  It does not execute shell. Budgets count registered operations, not
  every host call, tokens or spend.
- Hashes bind records and declared evidence; they do not prove actual
  execution, actor or reviewer identity, or the full content of the
  worktree. An independent review or waiver is a process declaration.
- Path checks and locks do not constitute a serializable transaction
  across all files or operating-system isolation. Free-text bodies may
  contain sensitive data and must be reviewed before being persisted or
  shared.
- Discovered commands, installations, publications or Git operations are
  not executed automatically. See the
  [security model](docs/en/security.md).

## Verification

No product evaluation establishes that Scopegrain improves agent outputs.
The evidence below covers internal harness mechanics and verification
checks; it does not measure output quality, productivity, correctness or
end-user outcomes.

Post-roadmap evidence is **local operational evidence**, not a
reproducible artifact distributed with the repository: the originals live
under the Git-ignored `.scopegrain/reports/` tree. The verified summary combines
separate local executions: `npm run test:fast` finished **1995/1995 passing** in its recorded local run (same `tests/*.test.mjs`
glob as the Node suite, but concurrency 2 — not the serial `npm test`
release gate and not the complete viewer lane); local `doctor` reported
**38 ok / 2 warnings / 0 failures**; and the scripted quickstart E2E closed
its task in **8.17 s**. The quickstart figure is a scripted fixture run, not
human onboarding evidence. The paired benchmark v1 remains blocked with no
empirical result, and the external pilot remains inconclusive: there are no
external participants or field metrics. Earlier full runs and scoped batches
are separate executions; their scope and historic results are in
[verification](docs/en/verification.md). The Devin Local native pilot was
validated in a fresh real session (self-run) on 2026-11-17 (42 `scopegrain-*` skills
and 15 subagents auto-loaded, `scopegrain` MCP active from
`.devin/mcp_config.json`); the Antigravity App/CLI native pilot was
validated in a fresh real session (self-run) on 2026-11-19 (72 `scopegrain-*` skills
and 15 subagents auto-discovered, `scopegrain` MCP active from
`.agents/mcp_config.json`, with live `scopegrain_status` and
`scopegrain_catalog_list` invocations). The OpenCode V2 native pilot was
validated in a fresh real session (self-run) on 2026-11-23 against `opencode v2.3.2`:
15/15 `scopegrain-*` subagents resolved, 74 de-duplicated `scopegrain-*`
skill IDs with `.opencode/skills` winning precedence over `.agents/skills`,
`/scopegrain-status` expanding in the TUI composer, the `scopegrain` MCP
exposing the tool inventory registered at that time (an observed 2026-11-23
snapshot, not the current surface: the exact count and its
read-only/local-write split depend on that date's inventory and are
recorded in [verification](docs/en/verification.md) instead of being
restated here) with
`scopegrain_status`/`catalog_list`/`list_tasks` invoked live, the read-only
role blocking `edit`/`shell` by tool absence, interruption/resumption
repeating no effects, and cleanup leaving no traces in the global OpenCode
config. All other host integrations remain `experimental` as
shown in the support matrix. The tests do not validate every host or a real
execution of the declared work.
The [GitHub Actions workflow](.github/workflows/verify.yml) is triggered
by manual dispatch, pushes to `develop`/`main` and PRs targeting
`develop`; its first remote run completed successfully on 2026-11-18.

## Code and license

Licensed under the Apache License, Version 2.0 — see [LICENSE](LICENSE),
[NOTICE](NOTICE) and [AUTHORS](AUTHORS). `package.json` declares the
installable CLI binary (`scopegrain`) and bounded file
list (`viewer/dist` included; `docs/assets` excluded from the npm tarball to
keep the package lean — the documentation images render on GitHub, not on
npmjs). Publication to any external registry requires
explicit owner authorization. The inherited copy under `legacy/opencode/`
is not tracked and remains outside the distribution pending per-piece
license review (only the provenance stubs `legacy/README.md` and
`legacy/provenance/` are tracked).

## Documentation

- [Documentation index](docs/en/index.md) — every public document under
  `docs/`, organized by audience (operator, contributor, evaluator).
- [MVP: the minimum usable product](docs/en/mvp.md) — what is really
  supported, what is experimental and what is not promised.
- [Architecture](docs/en/architecture.md)
- [Capability map](docs/en/capability-map.md)
- [Getting started: end-to-end tutorial](docs/en/getting-started.md)
- [Onboarding and customization](docs/en/onboarding.md)
- [Compatibility and official sources](docs/en/compatibility.md)
- [Security and trust model](docs/en/security.md)
- [Migration and known limitations](docs/en/migration.md)
- [Destination of commands, agents, skills, rules and references](docs/en/component-migration.md)
- [Task flow and evidence](docs/en/task-workflow.md)
- [Organic, SDD, approvals and evidence boundaries](docs/en/methodology.md)
- [Workflows and continuity](docs/en/workflows.md)
- [Verification and reproduction](docs/en/verification.md)
- [Typed selective captures](docs/en/captures.md)
- [Creation with proven ownership](docs/en/record-ownership.md)
- [Complete system report](docs/en/system-report.md)
- [Product contract](docs/en/product-contract.md)
- [Implementation contract](docs/en/implementation.md)
- [Lifecycle: adopt, update, backup, restore, uninstall](docs/en/lifecycle.md)
- [CLI surface reference](docs/en/cli-reference.md)
- [Declarative distribution: bundles, extensions and presets](docs/en/distribution.md)
- [Bounded semantic investigation](docs/en/semantic-discovery.md)
- [Read-only viewer and API](docs/en/viewer.md)
- [Catalog provenance and attestation](docs/en/provenance.md)
- [Installed global stack (ecosystem)](docs/en/ecosystem.md)
