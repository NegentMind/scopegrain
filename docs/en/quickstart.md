<!-- translated-from: docs/quickstart.md @ 2026-12-31 -->
# Quickstart: from zero to the first closed task

Commands below work in bash/zsh and PowerShell 7+; on Windows use forward-slash `node ./bin/scopegrain.mjs` or the linked `scopegrain` shim.

Measurable goal: **under 10 minutes** from installation to a first task
in `CLOSE` with verifiable evidence.

This document is the **single source** for the first-task path
(installation, init, workspace, viewer and first task in `CLOSE`).
[Getting started](getting-started.md) and [the tutorial](tutorial.md)
expand the lifecycle and each gate in detail without duplicating this
path. To bring an existing project in and customize onboarding decisions
(config precedence, `--answers`, `--guided --personal`, versioning and
re-init), use [onboarding and customization](onboarding.md); this quickstart
fixes the minimal first-task path.

## The 3 steps

### 1. Install (in the ORIGIN directory: the harness clone)

There are two directories, with distinct roles. Do not confuse them:

- **Origin** = your local clone of the Scopegrain harness. The CLI is
  installed and linked there (`npm install`, `npm link`), once.
- **Destination** = the user's project you will work in (where
  `scopegrain init` runs in step 2). Nothing of Scopegrain is installed
  there.

```bash
git clone https://github.com/NegentMind/scopegrain.git   # first time only
cd scopegrain                                             # ORIGIN
node --version                                            # expected: v22 or later
npm install
npm --prefix viewer install
npm run build:viewer
npm link
scopegrain --version                                      # expected: version 0.3.1
```

> **Using OpenCode V2?** The [OpenCode guide](opencode-quickstart.md) walks
> this same path with host activation (`.opencode/opencode.json` with MCP
> enabled, merged with the root config without overwriting it), verification
> with `opencode debug config`/`opencode mcp list` and the host restart.

> **Warning:** do not run `npm install` or `npm link` inside the
> destination project. In an empty directory with no manifest,
> `npm install` audits packages and creates no Scopegrain files, and
> `npm link` fails without a manifest. All installation happens in the
> origin.

Without `npm link`, use `node ./bin/scopegrain.mjs` for every command
(equivalent to the linked binary), from the origin root.

### 2. Initialize with hook consent

```bash
scopegrain init --project . --defaults --install-hooks --apply
```

- `--defaults` accepts the proposed answers; `--apply` authorizes the
  project writes.
- `--install-hooks` is explicit consent to project the configured hosts'
  gate artifacts. Without `--apply` it only previews; with `--apply` it
  installs **only** hook-gate files, never MCP, skills or global host
  configuration.
- Hosts without a usable gate are reported in
  `nativeGateInstall.hosts` with their reason; no installation is
  simulated.

Check the state:

```bash
scopegrain doctor --project .
```

`context` (the session-start packet hosts invoke per the instruction
generated in `AGENTS.md`/`CLAUDE.md`) works without a workspace: when
`.scopegrain/state/workspace.json` is missing, the `workspace` section is a
declared marker (`enrolled:false`, `reason:"WORKSPACE_NOT_FOUND"` and the
`fix`) instead of aborting the packet. Enrolling the workspace is optional
for this quickstart's lightweight task flow and required before owned
records (`capture`, `specification`, `design`, `outcome`), savepoints or
journal operations:

```bash
scopegrain workspace init --project . --apply
```

Without `--apply` it only previews. It writes the descriptor with **zero
areas** by default; areas are optional/opt-in and are declared with
`--input FILE` (`{"areas":[{"key":"...","name":"..."}]}`). Areas are logical
scopes, not ACLs or a sandbox. The experimental GitHub/Repo viewer view stays
hidden unless you set `experimental.viewer.repo: true` in
`.scopegrain/config.json` (the viewer has 18 views by default).

### 3. Open the viewer

```bash
scopegrain view --project .
```

Starts the local API and viewer; `Ctrl+C` stops it. The viewer is
read-only by default: the API keeps **four bounded opt-in PUTs**
(`--allow-write` for catalog documents, `--allow-config-write` for the
governed project-config editor, `--allow-data-write` for the governed
project-data editor and `--allow-global-config-write` for the global user
config, which never touches workspaces); the viewer uses the project
config, global config and data editors from the System view.

## First closed task (success metric)

Create `task.json`:

```json
{
  "title": "First quickstart task",
  "contract": "The task closes with approved verification and review",
  "authorContext": "quickstart",
  "scope": ["docs/en/quickstart.md"],
  "methodology": {
    "schemaVersion": 1,
    "request": "First quickstart task",
    "intent": "change",
    "authorization": {
      "status": "authorized",
      "actor": "owner",
      "reference": "quickstart"
    },
    "understanding": "sufficient",
    "uncertainty": "resolved",
    "risk": "contained",
    "riskCategories": [],
    "continuity": "diff-sufficient",
    "evidence": ["docs/en/quickstart.md"],
    "preferredRoute": "auto"
  }
}
```

Create `evidence.json` in the destination root. This is the complete
minimum valid file (verified against `src/core/evidence.mjs`): replace
`command`/`evidence` with a check you actually ran in your project and
keep the rest of the shape.

```json
{
  "verification": {
    "schemaVersion": 1,
    "checks": [
      {
        "command": "scopegrain doctor --project .",
        "cwd": ".",
        "status": "pass",
        "evidence": "doctor finishes with status ready and 0 failures in the project root"
      }
    ]
  },
  "review": {
    "mode": "fresh",
    "reviewer": "independent-reviewer",
    "authorContext": "quickstart",
    "reviewerContext": "fresh-review-session",
    "verdict": "approve"
  }
}
```

Rules the CLI validates (no invented fields: any unknown key is
rejected):

- Top level: only `verification` and `review`. `verification.checks`
  must not be empty and every check requires non-empty `command`, `cwd`,
  `status` and `evidence`; `cwd: "."` means the project root.
  `status:"pass"` is the only one `ACCEPT` accepts (`fail`/`error` can be
  recorded but do not accept). With `schemaVersion: 1` do not add
  `verifyRun` (that requires `schemaVersion: 2` and an enrolled
  `verify run`).
- `review.mode:"fresh"` (the example above): non-empty `reviewer`,
  `authorContext` and `reviewerContext`; `authorContext` must match the
  task's `authorContext` **exactly** (`"quickstart"` in the `task.json`
  above) and `reviewerContext` must differ from it.
- `waived` variant: with no independent reviewer, replace the `review`
  object with this one (no `schemaVersion`, no context ids), using real
  values from your project:
  `"review": { "mode": "waived", "owner": "<owner>", "reference": "<decision reference>", "reason": "<reason>", "verdict": "approve" }`.
  `owner`, `reference` and `reason` are required and non-empty.

The file is attached at the `VERIFY` step; the following steps without
`--evidence` keep that verification and review, and `ACCEPT` revalidates
them (every check `pass` and `verdict:"approve"`). Always attach
verification and review together in the same file: new verification
without review voids any previous review.

```bash
scopegrain task create --project . --input task.json --apply
scopegrain task transition --project . <UUID> ACT --revision 0 --apply
scopegrain task transition --project . <UUID> VERIFY --revision 1 --evidence evidence.json --apply
scopegrain task transition --project . <UUID> EVALUATE --revision 2 --apply
scopegrain task transition --project . <UUID> REVIEW --revision 3 --apply
scopegrain task transition --project . <UUID> ACCEPT --revision 4 --apply
scopegrain task transition --project . <UUID> CLOSE --revision 5 --apply
```

Without that evidence `ACCEPT` fails closed.

The metric is not “init finished”: it is **the first task in `CLOSE`
with evidence**. The measured result of this version's E2E is stored in
`.scopegrain/reports/2026-11-30-quickstart-e2e.json`. That path is maintainer-machine local evidence and is Git-ignored; it is not part of the artifact reproducible from a clone.

Note (post-close state): after `CLOSE`, `doctor` drops to
`needs-attention` with `failures: 0` on the legacy warnings from
`verification-evidence` (and, with a label-only `fresh` review,
`review-independence`): this is the expected, non-blocking state for
daily operation with declared evidence, not a failure — each check's
own `detail` says so. Success for this flow is the task in `CLOSE`
with evidence, as defined above. The exact definition of "green" by
context (init: strict `ready`; daily operation: legacy
`needs-attention`; release: `ready` required) is in
[verification](../internal/en/verification.md#green-by-context-ready-versus-legacy-needs-attention).

## Demo

**Demo and text equivalent (historical, 0.2.0/2026-12-14).** The ~46-second
recording of an earlier quickstart, with burned-in ES or EN captions and no
audio, lives in [demo](../internal/demo/README.md):
[ES](../internal/demo/scopegrain-demo-es.webm) · [EN](../internal/demo/scopegrain-demo-en.webm).
It is historical evidence predating the viewer redesign and the current
release (0.2.x); this quickstart is the current source. Text equivalent of the
recording (same commands; observed on 2026-12-14):

1. `scopegrain init --project . --defaults --install-hooks --apply` → `"mode": "applied"`, 469 files created in the demo project.
2. `scopegrain doctor --project .` → `"status": "ready"` (41 ok, 0 warnings, 0 failures) right after init in an empty project with no docs of its own (the demo fixture), with no Scopegrain global state or with the project already registered and in sync. If global state is configured and the project is unregistered, or the project's own docs declare a stale surface, the same init reports `"needs-attention"` with 0 failures and warnings (`global-state`, `docs-cli-drift`): they are warnings, not failures.
3. `scopegrain task create --project . --input task.json --apply` → task in `PLAN`, revision 0.
4. `scopegrain task transition --project . <UUID> ACT --revision 0 --apply` → `ACT`, revision 1; the host agent writes the scoped file.
5. `scopegrain doctor --project .` → `"needs-attention"` with `failures: 0` and one `docs-cli-drift` warning once the scoped `docs/en/quickstart.md` exists (see [demo notes](../internal/demo/README.md); it is a warning, not a failure).
6. `scopegrain task transition --project . <UUID> VERIFY --revision 1 --evidence evidence.json --apply` → `VERIFY`, revision 2, one passing check and an approving review.
7. EVALUATE, REVIEW, ACCEPT and CLOSE (`--revision 2`, `3`, `4` and `5` respectively) → `CLOSE`, revision 6.

## If something fails

```bash
scopegrain doctor --project .
```

Every failing check carries a `fix`. Do not look for `--force` or
`--yes`: they are not bypasses. Generated-file conflicts are reviewed
with `update --reconcile` and remain an explicit decision.
