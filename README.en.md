# Scopegrain

[![Version](https://img.shields.io/badge/version-0.3.2-1f6feb?style=flat-square)](CHANGELOG.md)
[![License](https://img.shields.io/badge/license-Apache--2.0-2da44e?style=flat-square)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A522-339933?style=flat-square&logo=node.js&logoColor=white)](package.json)
[![OpenCode](https://img.shields.io/badge/host-OpenCode%20V2-6e56cf?style=flat-square)](docs/en/native-hosts.md)
[![Docs](https://img.shields.io/badge/docs-EN%20%7C%20ES-8250df?style=flat-square)](docs/en/index.md)

**Portable proportional engineering harness for AI agents.**

[Español](README.md) · **English**

> Scopegrain turns a request into work with a contract, scope, state, evidence,
> review and continuity, stored locally under `.scopegrain/`. The core does not
> execute models or agents: the host agent investigates and executes the
> authorized work, and the owner decides limits, locations, permissions and
> exceptions.

**Demo without audio (ES/EN captions):** [ES](docs/internal/demo/scopegrain-demo-es.webm) ·
[EN](docs/internal/demo/scopegrain-demo-en.webm) (~46 s) — from `init` to a closed task.
Text equivalent: [Quickstart](docs/en/quickstart.md) and
[demo notes](docs/internal/demo/README.md).

## Contents

- [What Scopegrain is](#what-scopegrain-is)
- [What it does](#what-it-does)
- [What it includes](#what-it-includes)
- [How it works](#how-it-works)
- [Installation](#installation)
- [Usage](#usage)
- [Hosts and trust boundaries](#hosts-and-trust-boundaries)
- [Verification](#verification)
- [Code and license](#code-and-license)
- [Documentation](#documentation)

## What Scopegrain is

Scopegrain is a local, project-neutral engineering harness for coding agents.
It separates work context and contracts from each tool's conventions and
offers a lightweight or formal route according to the declared facts and
risks. Operational state lives in `.scopegrain/` inside the project; the
canonical configuration is `.scopegrain/config.json`.

- **For:** single operators who use coding agents across projects and
  sessions and want host-neutral contracts, local state and explicit
  evidence/review gates. Scopegrain is **local-first and single-operator**:
  state lives in `.scopegrain/` and is not synchronized between people;
  sharing evidence is an [opt-in read-only export](docs/en/evidence-export.md).
- **Not for:** anyone expecting Scopegrain itself to run models or agents
  autonomously, act as a sandbox, or sync a team's work. There is no model
  executor, no multi-user server and no authenticated identity, and no
  product evaluation claims that Scopegrain improves agent outputs (see
  [trust boundaries](#hosts-and-trust-boundaries) and
  [Verification](#verification)).

See the [product contract](docs/internal/en/product-contract.md), the
[MVP](docs/en/mvp.md) and the [capability map](docs/en/capability-map.md).

## What it does

1. **Discovers without writing.** Inspects manifests and instructions with
   read limits; discovered commands are proposals and never execute
   automatically.
2. **Onboards with consent.** Chooses hosts, methodology, paths and
   versioning. Shows every file before writing it and writes only with
   `--apply` or explicit confirmation.
3. **Builds reusable context.** Produces a session packet (`context`) with
   rules, references, skills, memory and tasks; the project keeps a snapshot
   of resources without activating agents.
4. **Manages proportional work.** Records tasks with contract, scope, state
   and evidence; organizes plans as a DAG; applies Organic Driven Development
   (lightweight route) or formal SDD according to declared facts.
5. **Requires evidence and review.** Runs only approved verifications with
   bounded output; records independent review or waiver; the formal route
   links specification, design, assignments, approvals and a current report.
6. **Keeps continuity.** Resumes registered sessions, diagnoses resources,
   keeps a local journal with CAS/locks and leaves auditable trails.
7. **Exposes surfaces for humans and agents.** Local read-only-by-default web
   viewer, optional MCP server, preview-first CLI, multi-root skills manifest,
   local rules and overlays.

## What it includes

| Surface | What it provides | Reference |
|---|---|---|
| **`scopegrain` CLI** | Preview-first verbs with `--apply`: `init`, `doctor`, `context`, `task`, `plan`, `verify`, `review`, `report`, `workspace`, `journal`, `skills`, `host`, `view`, `mcp`, `dist`, `vantadb` and workflow aliases | [CLI reference](docs/en/cli-reference.md) |
| **MCP server** | `scopegrain_*` tools for read-only and bounded local-write operations, no shell execution; profiles and progressive discovery | [MCP](docs/en/mcp.md) |
| **Local web viewer** | Read-only-by-default dashboard with <!-- GENERATED:readme-viewer-count -->18<!-- /GENERATED:readme-viewer-count --> views EN/ES and a localhost JSON API; governed opt-in writes | [Viewer and API](docs/en/viewer.md) |
| **Skills manifest** | Multi-root discovery with categories, shadows, derived index and read-only queries (`skills index|status|list|show|search`) | [Skills manifest](docs/en/skills-manifest.md) |
| **Resource catalog** | Versioned procedures, roles, skills, rules and profiles in `core`, `advanced` and `experimental` tiers | [System report](docs/en/system-report.md) |
| **Host integrations** | Native projections, edit+exec gates where a surface is wired and explicit per-project activation | [Native formats](docs/en/native-hosts.md) |
| **Lifecycle** | `adopt`, `update`, `backup`, `restore`, `uninstall` and explicit journal recovery | [Lifecycle](docs/en/lifecycle.md) · [Recovery](docs/en/journal-recovery.md) |
| **Declarative distribution** | Bundles, extensions and presets with validation and explicit mounting | [Distribution](docs/internal/en/distribution.md) |
| **Memory and context** | Owner `context.md`, operational memory, local rules and per-area references | [Onboarding](docs/en/onboarding.md) |
| **VantaDB integration** | Optional enrollment for memory and hybrid retrieval | [VantaDB](docs/en/vantadb.md) |

<!-- GENERATED:readme-visibility -->
- **Instant visibility:** a local web dashboard (`scopegrain view`,
  18 views, EN/ES) and a 79-tool MCP server keep human operators and agents
  aligned without leaving the repository.
<!-- /GENERATED:readme-visibility -->

The default viewer navigation has 18 views; the experimental GitHub/Repo
view (19th) depends on `gh` and stays hidden unless the project sets
`experimental.viewer.repo: true` in `.scopegrain/config.json`.

## How it works

```mermaid
flowchart LR
  A[Request] --> B[Intake and context]
  B --> C{Methodology}
  C -->|Lightweight route| D[Task with contract and scope]
  C -->|Formal SDD route| E[Spec, design and plan]
  E --> D
  D --> F[Host agent executes]
  F --> G[Approved verification]
  G --> H[Independent review or waiver]
  H --> I[Close, memory and continuity]
```

- **Local state and explicit authority.** Everything lives under
  `.scopegrain/`. Nothing writes without `--apply` or explicit confirmation;
  there are no `--yes` or `--force` bypasses. Commands discovered in manifests
  never execute.
- **Fail-closed integrity.** Locks, compare-and-swap (CAS), local journal and
  hashes bind records and declared evidence. They do not prove actual
  execution, identity or the full content of the worktree.
- **Proportional rigor (ODD).** The route is chosen from declared intent,
  authorization, understanding, uncertainty, risk and continuity, not from
  diff size. A lightweight task does not invent formal artifacts; a risky task
  requires a spec, design, approvals and a current outcome report.
- **Host neutrality.** Rules, tasks and contracts live in Scopegrain; each
  host receives its own projections with declared limits. Installed hooks
  evaluate edit and exec tools where a surface is wired; host reads, network,
  MCP and UI stay outside.
- **Context and memory.** `context` is read-only and delivers the session
  packet; `context.md` is the owner's persistent notes file (agents read it,
  they do not edit it). Learnings go to operational memory, not into an
  inflated AGENTS file.

Details: [Architecture](docs/internal/en/architecture.md),
[Methodology](docs/internal/en/methodology.md),
[Task workflow](docs/en/task-workflow.md), [Security](docs/en/security.md) and
[Workflows and continuity](docs/internal/en/workflows.md).

## Installation

Requires **Node.js 22 or later**. The CLI uses native modules; the optional
MCP server requires the dependencies declared in `package.json`.

### From npm (0.3.2 release)

```powershell
npm install -g @negent-mind/scopegrain@0.3.2
scopegrain --version
```

On Unix (bash/zsh):

```bash
npm install -g @negent-mind/scopegrain@0.3.2
scopegrain --version
```

### From a local clone: origin vs destination

Two directories with distinct roles:

- **Origin** = your local clone of the harness. The CLI is installed and
  linked there once.
- **Destination** = your project, where `init` runs. Do **not** run
  `npm install` or `npm link` there for Scopegrain.

```powershell
# ORIGIN directory
git clone https://github.com/NegentMind/scopegrain.git
cd scopegrain
node --version
npm install
npm --prefix viewer install
npm run build:viewer
npm link
scopegrain --version   # expected: 0.3.2
```

The viewer build is required for `view` to serve the UI (without it only the
API responds); the published tarball includes it. Without a global link, run
`node ./bin/scopegrain.mjs ...` from the repository root.

Release publishing follows the [release runbook](docs/internal/en/release-runbook.md).

## Usage

### Quickstart on any project (destination directory)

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

Expected result in a clean destination: `scopegrain --version` reports
`0.3.2` and `doctor` finishes with `"status": "ready"` and `"failures": 0`.
Over time `doctor` may report `needs-attention` with `"failures": 0` for legacy
warnings; that state is non-blocking. See
[Verification](docs/internal/en/verification.md) and the
[Quickstart](docs/en/quickstart.md) for the first closed task.

`--install-hooks` is explicit consent for host hook-gate artifacts only; it
never installs MCP, skills or global host configuration.

### Using an answers file

With OpenCode V2 as host, the step-by-step zero-to-first-task guide (including
the project-local `.opencode/opencode.json` with MCP enabled and the optional
manual merge into `opencode.jsonc`) is the
[OpenCode guide](docs/en/opencode-quickstart.md).

```powershell
node ./bin/scopegrain.mjs init --project "C:\path\my-project" --answers "C:\path\answers.json"
```

Without `--apply` it only presents the plan; with `--apply` it authorizes
creating the proposed files, not running commands or replacing existing
content. See the [answers example](examples/answers.json) and its
[schema](schemas/answers.schema.json).

### Most-used commands

| Moment | Command | What it does |
|---|---|---|
| Global defaults | `config show` / `config set` | Optional onboarding defaults in `~/.config/scopegrain/config.json`; workspace config always wins |
| First adoption | `init` | Onboarding: detects the stack, asks for locations and shows every file before writing |
| Health | `doctor` | Diagnoses configuration, generated files, journal, stores, hooks, MCP deps and integrations; read-only |
| Context | `context` | Read-only session packet with rules, references, tasks and memory |
| Tasks | `task list` / `task create` / `task transition` | Contracts, scope, states and evidence |
| Plans | `plan create` / `plan next` | DAG dependencies and the next ready work |
| Verification | `verify approve` + `verify run` | Whitelist and bounded run of approved commands |
| Review | `review` / `approval answer` | Independent review, waiver and human approvals |
| Skills | `skills status` / `skills list` / `skills search` | Read-only multi-root manifest; `skills index --apply` writes the derived cache |
| Hosts | `host activate` / `host parity` | Per-project native projections and parity checks |
| Viewer | `view` | Local dashboard in English or Spanish; read-only by default with governed opt-in writes |
| Structure | `structure status` / `structure refresh` | Stat-only freshness check or explicit rebuild of the structural index |

The complete surface is in the [CLI reference](docs/en/cli-reference.md) and in
`scopegrain --help`. Every mutating verb previews by default.

### Workflow

1. **Read-only discovery** (`inspect`, `investigate`).
2. **Onboarding and approval** (`init`, `--answers`, `--apply`).
3. **Context and snapshots** (`context`, `catalog`).
4. **Proportional tasks and plans** (`task`, `plan`, `pipeline`).
5. **Evidence, review and acceptance** (`verify`, `review`, `report`).
6. **Continuity and recovery** (`session`, `journal`, `savepoint`).

See [Getting started](docs/en/getting-started.md),
[Tutorial](docs/en/tutorial.md), [Daily task flow](docs/en/daily-task-flow.md)
and [Workflows and continuity](docs/internal/en/workflows.md).

### Methodology

| Mode | Use |
|---|---|
| `manual` | Compatibility with V1 tasks, no implicit migration |
| `organic-sdd` | Lightweight or formal route according to declared facts |
| `sdd` | Formal references for change work |

An old configuration without a methodology is interpreted as `manual` without
rewriting its bytes. V2 task controls are not disabled by switching the project
mode. See [Organic and SDD](docs/internal/en/methodology.md).

### Request intake

`intake.mode` in `.scopegrain/config.json` accepts `off | capture | suggest | auto`:
it classifies each request and persists a record when applicable. Edit the
`"intake"` key directly; it is not a wizard question and is not carried by
`--answers`.

### Human operator

Scopegrain is agent-first: the coding agent consumes `context`, MCP tools and
the CLI internally. A human operator only needs the verbs in the table above.
Useful boundaries:

- Nothing writes without `--apply` or explicit confirmation.
- Commands discovered in manifests never execute.
- Network access, `git push` and host fragment activation require explicit
  consent.
- The viewer is read-only by default; its only writes are governed editors for
  project config, global user defaults and project data.

### Read-only-by-default web viewer

`scopegrain view --project .` inspects tasks, DAG plans, execution waves, goals,
sessions, approvals, artifacts, journal, skills and system health in EN/ES.
See [Viewer and API](docs/en/viewer.md).

> Pending recapture: the screenshots and walkthrough below predate the
> 2026-12-16 viewer redesign; they are kept as historical evidence.

![Scopegrain Viewer - Workspace](docs/assets/viewer-workspace-en.png)

![Scopegrain Viewer - Work items and detail](docs/assets/viewer-task-detail-en.png)

## Hosts and trust boundaries

Host support is narrower than projection coverage. `supported` means validated
in a real session (self-run) for the named surface/version; it is not
independent certification, vendor endorsement or a guarantee of equivalence.
`experimental` means projections exposed for evaluation without a native
real-session pilot. `legacy` means the projection is kept for compatibility but
no support or active maintenance is promised.

Since the 2026-12-29 scope decision, **OpenCode V2 is the primary supported
host**; `generic` remains an optional minimal adapter; the remaining known
hosts (15) are experimental legacy with no commitment. See the
[OpenCode guide](docs/en/opencode-quickstart.md) and
[native formats](docs/en/native-hosts.md).

| Host/surface | Status | Evidence and limit |
|---|---|---|
| OpenCode V2 | `supported` (primary) | Real self-run session 2026-11-23 (`opencode v2.3.2`); revalidated 2026-12-29 against `opencode v2.6.7` on VantaDB; local smoke 2026-12-31 with `opencode v2.7.0` without network/model (config, read-only agents, MCP, `find_tool`); live check 2026-12-31 with `opencode v2.7.0` and a free model (hooks, mutable event, 30 effective MCP denies; throwing `setup()` leaves the plugin unloaded) |
| `generic` MCP scaffold | `experimental` (minimal optional) | Local scaffold only; no validated binary |
| Devin Local/CLI | `legacy` (experimental) | Historical real self-run session 2026-11-17; no support or maintenance promised; Devin Cloud is not equivalent |
| Antigravity App/CLI and IDE | `legacy` (experimental) | Historical real self-run session 2026-11-19 (App/CLI); no support or maintenance promised |
| Claude Code, Codex, GitHub Copilot, Cursor, Hermes Agent, Cline, Roo Code, Kilo Code, Gemini CLI, Windsurf, Zed, CodeBuddy, JoyCode | `legacy` (experimental) | Projections/proposals only; no native pilot and no promised support |

The classification is also machine-readable (`supportTier`) in the native
(OpenCode + `generic`) plus 15 legacy hosts with no support (ADR 0013). See
[native formats](docs/en/native-hosts.md).

- There is no model executor and no automatic execution of agents or host
  SDKs. Instructions are not a sandbox and do not intercept every native tool.
- Hook-gates evaluate edit and exec tools where wired (today OpenCode; Claude
  as an experimental proposal). Host reads, network, MCP and UI are not
  intercepted.
- The optional MCP is read-mostly; it performs a bounded set of journaled
  mutations and does not execute shell. Budgets count registered operations,
  not every host call, tokens or spend.
- Hashes bind records and declared evidence; they do not prove actual
  execution, actor or reviewer identity, or the full content of the worktree.
  An independent review or waiver is a process declaration.
- Path checks and locks are not a serializable transaction across all files
  nor operating-system isolation. Free-text bodies may contain sensitive data
  and must be reviewed before being persisted or shared.
- Discovered commands, installations, publications and Git operations do not
  run automatically. See the [security model](docs/en/security.md).

## Verification

No product evaluation establishes that Scopegrain improves agent outputs. The
evidence below covers internal harness mechanics and verification checks; it
does not measure output quality, productivity, correctness or end-user
outcomes.

Post-roadmap evidence is **local operational evidence**, not a reproducible
artifact distributed with the repository: the originals live under the
Git-ignored `.scopegrain/reports/` tree. Suite and diagnostic numbers change
with each run and are not pinned in this README; the last recorded local full
run (2026-12-29, post 0.2.1) and its scope are in
[Verification](docs/internal/en/verification.md), and each release's changes are in
[CHANGELOG](CHANGELOG.md): 3603 tests reported (3600 pass, 1 failure in a
fixture fixed afterwards and 2 platform skips), against the historical 1995
figure from the fast lane. The paired
benchmark v1 remains blocked with no empirical result, and the external pilot
remains inconclusive: there are no external participants or field metrics. Full
scope and historic results in [Verification](docs/internal/en/verification.md).

Historical self-run native pilots: Devin Local (2026-11-17), Antigravity App/CLI
(2026-11-19) and OpenCode V2 (2026-11-23 against `opencode v2.3.2`:
`scopegrain-*` subagents, deduplicated skills, commands and live MCP). On
2026-12-29 OpenCode was revalidated against `opencode v2.6.7` in a real project
(VantaDB): merged root + `.opencode/opencode.jsonc` config, resolved
`scopegrain-*` and `vanta-*` agents, connected `scopegrain` MCP, and a live
`scopegrain_status` invocation from `opencode run` with the
`scopegrain-reviewer` agent. On 2026-12-31 a bounded live check with
`opencode v2.7.0` and a free model in disposable fixtures (Windows) was
recorded: real `permission.evaluate`, `event.effect` mutability,
`tool.execute.before`, `session.hook("context")`, `--min-risk` reflected in
the installed bridge, effective denial of the 30 mutating MCP tools in the
read-only agent, and that a throwing `setup()` leaves the plugin unloaded
without blocking the session
([internal validation](docs/internal/en/opencode-host-harden-validation.md)).
All other host integrations remain experimental
legacy with no promised support (OpenCode is the primary supported host;
`generic` is the optional minimal adapter). The tests do not validate every
host or a real execution of the declared work.

The [GitHub Actions workflow](.github/workflows/verify.yml) is triggered by
manual dispatch, pushes to `develop`/`main` and PRs targeting `develop`; its
first remote run completed successfully on 2026-11-18.

## Code and license

Licensed under the Apache License, Version 2.0 — see [LICENSE](LICENSE),
[NOTICE](NOTICE) and [AUTHORS](AUTHORS). `package.json` declares the installable
CLI binary `scopegrain` and a bounded file list (`viewer/dist` included;
`docs/assets` excluded from the npm tarball to keep the package lean — the
documentation images render on GitHub, not on npmjs). Publication to any
external registry requires explicit owner authorization. The inherited copy
under `legacy/opencode/` is not tracked and remains outside the distribution
pending per-piece license review (only the provenance stubs `legacy/README.md`
and `legacy/provenance/` are tracked).

## Documentation

- [Documentation site (GitHub Pages)](https://negentmind.github.io/scopegrain/) -
  browsable ES/EN site generated from `docs/`, with `llms.txt` at the site
  root; activation steps in the [site guide](docs/internal/en/docs-site.md).
- [Documentation index](docs/en/index.md) - every public document under
  `docs/`, organized by audience.
- [Índice documental en español](docs/index.md) — Spanish index and docs.
- [MVP: the minimum usable product](docs/en/mvp.md) — what is really supported,
  what is experimental and what is not promised.
- [Architecture](docs/internal/en/architecture.md)
- [Capability map](docs/en/capability-map.md)
- [Getting started: end-to-end tutorial](docs/en/getting-started.md)
- [Quickstart](docs/en/quickstart.md)
- [OpenCode guide: from zero to first task](docs/en/opencode-quickstart.md)
- [Onboarding and customization](docs/en/onboarding.md)
- [Daily task flow](docs/en/daily-task-flow.md)
- [Task workflow and evidence](docs/en/task-workflow.md)
- [Organic, SDD and approvals](docs/internal/en/methodology.md)
- [Workflows and continuity](docs/internal/en/workflows.md)
- [Multi-root skills manifest](docs/en/skills-manifest.md)
- [Native host formats](docs/en/native-hosts.md)
- [MCP server](docs/en/mcp.md)
- [Viewer and API](docs/en/viewer.md)
- [Security and trust model](docs/en/security.md)
- [Compatibility and official sources](docs/en/compatibility.md)
- [Deprecation policy and surface freeze](docs/en/deprecation-policy.md)
  - pre-1.0 freeze, deprecation window and 1.0 exit criteria (ADR 0014).
- [Migration and known limitations](docs/internal/en/migration.md)
- [Lifecycle: adopt, update, backup, restore, uninstall](docs/en/lifecycle.md)
- [Explicit journal recovery](docs/en/journal-recovery.md)
- [Typed selective captures](docs/internal/en/captures.md)
- [Creation with proven ownership](docs/internal/en/record-ownership.md)
- [Research](docs/en/research.md)
- [Independent review and reports](docs/internal/en/review-and-reports.md)
- [Backlog triage](docs/internal/en/backlog-triage.md)
- [Declarative distribution](docs/internal/en/distribution.md)
- [Verification and reproduction](docs/internal/en/verification.md)
- [Complete system report](docs/en/system-report.md)
- [CLI surface reference](docs/en/cli-reference.md)
- [Catalog provenance and attestation](docs/internal/en/provenance.md)
- [Installed global stack (ecosystem)](docs/internal/en/ecosystem.md)
- [Contributing](CONTRIBUTING.md) - first-contribution guide, evidence gate and branch governance.
- [Support and response policy](.github/SUPPORT.md) - real channels (Discussions, issues, SECURITY) and what response to expect.
