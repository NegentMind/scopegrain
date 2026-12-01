# Quickstart: from zero to the first closed task

Measurable goal: **under 10 minutes** from installation to a first task
in `CLOSE` with verifiable evidence.

## The 3 steps

### 1. Install

```powershell
npm install
npm link
scopegrain --version
```

Without `npm link`, use `node .\bin\scopegrain.mjs` for every command.

### 2. Initialize with hook consent

```powershell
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

```powershell
scopegrain doctor --project .
```

### 3. Open the viewer

```powershell
scopegrain view --project .
```

Starts the local API and viewer; `Ctrl+C` stops it. The viewer is
read-only unless `--allow-write` is passed.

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

```powershell
scopegrain task create --project . --input task.json --apply
scopegrain task transition --project . <UUID> ACT --revision 0 --apply
scopegrain task transition --project . <UUID> VERIFY --revision 1 --evidence evidence.json --apply
scopegrain task transition --project . <UUID> EVALUATE --revision 2 --apply
scopegrain task transition --project . <UUID> REVIEW --revision 3 --apply
scopegrain task transition --project . <UUID> ACCEPT --revision 4 --apply
scopegrain task transition --project . <UUID> CLOSE --revision 5 --apply
```

`evidence.json` must carry non-empty `verification.checks` with
`status:"pass"` and `review.verdict:"approve"` (`fresh` or `waived`).
Without that evidence `ACCEPT` fails closed.

The metric is not “init finished”: it is **the first task in `CLOSE`
with evidence**. The measured result of this version's E2E is stored in
`.scopegrain/reports/2026-11-30-quickstart-e2e.json`. That path is maintainer-machine local evidence and is Git-ignored; it is not part of the artifact reproducible from a clone.

## If something fails

```powershell
scopegrain doctor --project .
```

Every failing check carries a `fix`. Do not look for `--force` or
`--yes`: they are not bypasses. Generated-file conflicts are reviewed
with `update --reconcile` and remain an explicit decision.
