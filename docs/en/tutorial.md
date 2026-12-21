<!-- translated-from: docs/tutorial.md @ 2026-12-21 -->
# Tutorial: from zero to a working project

Complete, verified walkthrough. Every command was run in a temporary
directory with a minimal `package.json` (Node.js >= 22). The first-task path
(installation, init, workspace, viewer and close with evidence) has its
single source in [quickstart](quickstart.md); this tutorial prepares the
project and links to that source without duplicating it.

## 0. Requirements

```powershell
node --version   # >= 22
npm install      # in the Scopegrain checkout
npm link         # puts `scopegrain` on the PATH
```

Without `npm link`, use `node ./bin/scopegrain.mjs` from the repo root.

## 1. Inspect (read-only, writes nothing)

```powershell
scopegrain inspect --project "C:\path\demo"
```

Returns the detected manifest snapshot (stack `node`, lockfiles...). It does
not execute the commands it discovers.

## 2. Initialize

```powershell
scopegrain init --project "C:\path\demo" --defaults --apply
```

Creates `.scopegrain/config.json`, instructions, discovery and host
fragments. Without `--apply` it only shows the plan. `--defaults` skips the
interactive wizard. If files with different content already exist it fails
with `PLAN_CONFLICT` and does **not** overwrite: reconcile by hand.

## 3. Enroll the workspace

`context` works without a workspace (its `workspace` section becomes a declared marker with a `fix`), but enrolling once enables owned records, savepoints and journal operations:

```powershell
scopegrain workspace init --project "C:\path\demo" --apply
```

Without `--apply` it shows the descriptor it would create (dry-run).

## 4. Check health

```powershell
scopegrain doctor --project "C:\path\demo"
```

Freshly initialized: `status: ready`, 0 warnings, 0 failures. It is
read-only and never repairs on its own: every failing check carries its
`fix`.

## 5. Session-start packet

```powershell
scopegrain context --project "C:\path\demo"
```

One bounded packet: instructions, workspace, task distribution, ready work,
recent progress, open goals, pending journal, sessions, `structure`,
`vantadb` and `tokenEstimate`. Add `--token-budget N` so it trims
low-value payload and declares what it dropped; `--explain` for the
per-section provenance.

## 6. Workflow

Run these commands from the example project root: `--input task.json`
resolves against the current directory, not against `--project`. That
`task.json` is not a minimal object either: with the default methodology
that step 2 creates (`organic-sdd`), a bare
`{title, contract, authorContext, scope}` fails creation with
`METHODOLOGY_REQUIRED`, because the `methodology` assessment is
required. The complete, runnable example —`task.json` with its
`methodology` block and `evidence.json` through `CLOSE`— lives in the
[quickstart](quickstart.md) ("First closed task"); copy it from there
instead of inventing fields, and we do not duplicate it here.

```powershell
scopegrain task create   --project "C:\path\demo" --input task.json   # preview
scopegrain task create   --project "C:\path\demo" --input task.json --apply
scopegrain task list     --project "C:\path\demo"
scopegrain task transition <id> ACT --revision 0 --project "C:\path\demo" --apply
```

Every mutation previews by default and needs `--apply`. Methodology gates
(`organic-sdd`) are revalidated on each transition. The transition `<id>`
is the one `--apply` returns (the preview does not reserve an id). To
complete the walkthrough through `CLOSE` with verifiable evidence,
follow the `VERIFY` → `CLOSE` steps of the same
[quickstart](quickstart.md).

## 7. Optional: MCP server

```powershell
scopegrain mcp --project "C:\path\demo"          # stdio (default)
scopegrain mcp --project "C:\path\demo" --http    # HTTP on 127.0.0.1:7732
```

HTTP is opt-in and loopback only: it refuses a non-loopback `Host` or a
foreign `Origin` with `421 MISDIRECTED_REQUEST` (the same anti-rebinding
guard as the `view` server; a loopback `Origin` passes). Over HTTP, write
tools start disabled (`WRITE_DISABLED`): they only run when the start
carries the explicit opt-in, e.g.
`scopegrain mcp --project "C:\path\demo" --http --allow-write`. Read tools
work without the opt-in, and the default stdio transport is unchanged:
writes there stay available with no extra flag.

## Common errors

- `PLAN_CONFLICT`: files with other content already exist; nothing is
  overwritten.
- `WORKSPACE_NOT_FOUND`: returned by owned records, savepoints and journal operations without an enrolled workspace (`workspace init --apply`, step 3); `context` no longer fails on it and declares the marker instead.
- `INVALID_ARGS` (exit 2): unknown flag or extra positional.
