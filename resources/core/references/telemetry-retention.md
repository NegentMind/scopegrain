# Derived-telemetry retention bands (task 427)

Retention policy for **derived local telemetry only**: host summaries
produced by the telemetry adapters and the external
`opencode-telemetry` plugin's local database. It runs on demand from
the runner script — there is no daemon, no scheduler and no continuous
collection.

Boundary, stated once and enforced by construction:

- The **records journal** (`src/core/journal`, `.scopegrain/state/journal`)
  is evidence: it archives intact and is never deleted. Compaction
  preserves evidence by design. This policy never reads, folds or
  deletes it, and no code path here touches it.
- The pilot-telemetry export format (task 536 salt decision,
  `docs/pilots/telemetry-export.md` section 11) is unchanged. Rollups
  derive from existing summaries/exports; no format change, no new salt.

## What actually accumulates (measured 2026-12-11, this machine)

Method: recursive file-size walk plus read-only SQLite inspection
(`mode=ro`) of the plugin database; counts re-measured at each step
because the database is live while the host runs.

| Artifact | Location | Measured size | Contents |
|---|---|---|---|
| Plugin DB (external, not owned by this repo) | `%LOCALAPPDATA%\opencode-telemetry\data.db` (+ `-wal`, `-shm`) | 12,107,568 B total (db 7,897,088 + wal 4,177,712 + shm 32,768) at 22:28Z and growing | 227 sessions, 8,798 turns, 14,610 tool calls — all dated 2026-12-11 (plugin installed that day) |
| Pilot exports | `pilot-export/telemetry-*.json` at project root | absent (0 files) | exporter is create-only and has not been applied in this project |
| Adapter-361 summaries | — | not persisted | `summarizeOpenCodeTelemetry` is pure; its only in-repo consumers are tests. No summary files accumulate today |
| f3 telemetry reports | `.scopegrain/reports/f3-telemetry-*.json` | 6,331 B across 3 files | report/verification records, not raw telemetry streams; not retention targets |

The plugin database is therefore the only real accumulable store, and
it is outside this repository. The deliverable for it is this policy
plus the fold-and-purge procedure below, demonstrated on a **temporary
copy first** — the real database is never purged without that proof,
and was not purged in the 427 lot (dry-run only).

## Bands

A declared policy has exactly three fields (closed shape; unknown keys
fail closed):

```json
{ "rawRetentionDays": 8, "maxDiskBytes": 8388608 }
```

- `rawRetentionDays` (required, integer >= 0): raw events younger than
  this many days are retained untouched. The reference value is 8
  (the agentglass pattern the task contract cites: fold at 8 days).
- `maxDiskBytes` (required, positive integer): declared disk budget
  for the store. Budget pressure is **reported** (`overBudget`), never
  enforced by deleting retained or unfolded data.
- `rollupRetentionDays` (optional): rollups are permanent by default
  (`null`). When declared, rollups older than the band are reported as
  expired by the pure planner; deleting stored rollups stays an
  explicit adapter decision, never implied by the budget.

Flow per pass:

1. **Raw band** — events with a parseable timestamp at or after the
   cutoff (`now - rawRetentionDays`) stay exactly as they are.
2. **Fold** — older events roll up into daily aggregates grouped by
   (day, chain/root, declared task, declared plan, cost posture,
   currency). Token totals (input/output/cacheRead/cacheWrite/
   reasoning, with total = input + output), turn and tool-call counts,
   durations, byte sizes and cost all sum into the rollup. Cost
   postures are never blended: declared, estimated, real and
   unavailable amounts fold into separate groups, preserving the
   361 adapter's per-figure postures (a host-declared amount stays
   `declared`; it is never upgraded to `real`).
3. **Verify (cuadre)** — rollup totals must square exactly with the
   pre-purge totals of the folded subset, per group, before any raw
   row may be deleted. Any mismatch aborts the pass with nothing
   deleted.
4. **Purge** — only folded, verified, expired raw rows are deleted.

Events without a parseable timestamp or without an id are never folded
by the planner and never purged; they are counted as
`invalidRetained` so the operator sees them.

## Safe default

No policy configured (no policy file, no policy flags) means:
`configured: false`, zero rollups written, zero rows deleted — in the
pure planner, in the events runner and in the SQLite adapter alike.
A present-but-invalid policy (negative days, missing budget, unknown
keys) fails closed with `RETENTION_POLICY_INVALID` before any plan is
produced. There is no implicit retention value anywhere.

## Plugin database specifics

Tables: `sessions` (per-session aggregate incl. `est_cost_usd`),
`turns`, `tool_calls`. The adapter (`src/telemetry/retention-sqlite.mjs`,
Node >= 22.5 for `node:sqlite`):

- folds expired `turns`/`tool_calls` into `telemetry_rollups_daily`
  grouped by (day, root session) using the parent chain, plus a
  `cost_posture` dimension;
- attributes a session's `est_cost_usd` to the rollup only once **all**
  of its present turns are foldable, recorded with posture
  `estimated` — that figure is the plugin's own pricing estimate, and
  Scopegrain practices the same non-upgrading discipline it requires
  of adapters: it is not relabelled `declared` or `real`. (Adapter-361
  summaries keep whatever posture the host declared, `declared`
  included; the label follows the source, never the convenience.)
- tracks watermarks (`_scopegrain_retention_state`) and cost-folded
  markers (`_scopegrain_retention_cost_folded`) so re-runs are
  incremental and idempotent — already-folded rows are never counted
  twice;
- **never deletes from `sessions`**: it is the permanent per-session
  cost aggregate. Its own growth (one row per session) is a much
  slower leak than raw turns/tool calls and is flagged as residual
  work, not solved silently here.

Apply procedure (one transaction, all-or-nothing):

1. Dry-run first (`--db PATH` without `--apply`): read-only plan with
   counts, bytes, budget pressure and the purge set.
2. Close the host/plugin so the database is quiescent.
3. `--apply` takes an online backup first (`VACUUM INTO`, synchronous
   and consistent under WAL; never overwrites an existing backup),
   then folds, verifies against pre-purge totals **inside** the
   transaction, deletes the folded rows, and commits only if every
   check squares. Any failure rolls back everything.
4. `VACUUM` (reclaiming disk) runs only with explicit `--vacuum`.
5. The report carries before/after counts and bytes, deleted counts,
   backup path and verification booleans.

## Invocation

```bash
# SQLite plugin DB (dry-run by default)
node scripts/telemetry-retention.mjs --db %LOCALAPPDATA%\opencode-telemetry\data.db \
  --raw-days 8 --max-disk-bytes 8388608
node scripts/telemetry-retention.mjs --db PATH --policy-file policy.json --apply [--vacuum]

# JSON event files derived from adapter summaries
node scripts/telemetry-retention.mjs --events FILE.json --raw-days 8 --max-disk-bytes 8388608
node scripts/telemetry-retention.mjs --events FILE.json --policy-file policy.json --apply
```

Events mode backs up the input file (`.bak-<timestamp>`, never
overwritten), writes merged rollups to `FILE.json.rollups.json`
**before** rewriting the events file without the purged rows — a crash
in between can duplicate a fold on re-run but can never lose one
silently. Exit codes: 0 ok (including the no-policy no-op), 2
usage/policy error, 1 verification or runtime failure (nothing purged).

## Evidence from the 427 lot (temporary copy, never the real DB)

Consistent copy of the live plugin DB made with the SQLite backup API
(8,792 turns, 14,601 tool calls, 227 sessions), then one apply pass
with `rawRetentionDays: 0`:

- deleted: 8,792 turns + 14,601 tool calls; sessions untouched (227,
  est-cost sum 8.02608512 before and after);
- rollup sums equal pre-purge totals exactly: input 82,693,803,
  output 3,033,536, cached-read 2,230,717,420, reasoning 2,463,831,
  latency 119,738,167 ms, tool args 6,332,392 B, tool results
  126,234,529 B, tool duration 59,407,057 ms, cost 8.02608512;
- file size 7,909,376 B -> 294,912 B after explicit VACUUM;
  pre-purge backup retained alongside the copy.

A read-only dry-run against the real database with the reference
policy (8 days, 8 MiB budget) reported 0 purgeable rows (all data is
younger than 8 days) and `overBudget: true` at 12,107,568 B — a
finding for the operator, with nothing deleted.

## Limitations

- Windows file locking can make naive in-process SQLite plumbing slow
  (the async `node:sqlite` `backup()` stalled ~30 s on a second
  in-process call during development; the adapter therefore uses
  synchronous `VACUUM INTO`).
- `sessions` grows by one aggregate row per session forever under this
  policy; bounding it needs its own declared decision (it carries the
  only per-session cost record).
- Events mode assumes the operator runs one pass at a time on a file;
  concurrent writers are out of scope.
