<!-- translated-from: docs/internal/context-perf-wave.md @ 2027-01-01 -->
# `context` performance wave (2027-01-01)

Profiling and optimization of the `scopegrain context` hot path (task
`c358c131-7be8-4e85-9370-423b1f53e630`). Branch/worktree `spike/context-perf`
(develop base `1abf21c2`). The main checkout and VantaDB were not touched: the
operational state was copied read-only into the worktree (`.scopegrain/` is
gitignored) to measure against the real corpus.

## Summary

- **Cold CLI `context`** (structure status cache deleted, `--no-vantadb`):
  median **1222 ms -> 836 ms** (range 1119-1548 -> 721-989, n=5). Under 1 s in
  every measured run.
- **In-process `assembleContextPacket`** (`scripts/context-cost.mjs`):
  - cold structure: median **1010 ms -> 652 ms** (-35.4%, n=7);
  - warm structure cache: median **432 ms -> 288 ms** (-33.3%, n=7).
- **`scanStructure(..., { statOnly: true })`** over 2019 files:
  `lstatSync` **14,398 -> 3,038** (-78.9%); 5-run median **561 ms -> 250 ms**.
- **`context --no-vantadb` CLI syscalls** (cold structure): `lstatSync`
  **15,224 -> 3,726** (-75.5%); bounded reads (`readFileLimited`) **151 -> 138**
  (-8.6%: 12 duplicate task re-reads and 1 duplicate workspace bind removed).
- No packet shape or freshness-semantics change: same flags, same sections,
  same error codes and the same 30 s debounce for structure status.

## Reproducible method

1. `spike/context-perf` worktree at `1abf21c2` with `node_modules` installed.
2. Read-only copy of the main checkout's `.scopegrain/` state into the
   worktree (gitignored): 53 JSON tasks, 20 JSON plans, 137 pending outbox
   entries, 21 sessions, structure index over 2019 files. The index is
   refreshed inside the worktree (`structure refresh --apply`) so the state is
   fresh.
3. Equivalent base tree: `git archive 1abf21c2` extracted to a temp directory
   with the same `.scopegrain/` copy and its index refreshed there (extracted
   files have different mtimes, hence the refresh on both sides).
4. Interleaved base/current runs in the same machine session:
   - in process: `node scripts/context-cost.mjs --project <tree> --no-index`
     (`assembleContextPacket` with `noVantadb: true`);
   - CLI: `node bin/scopegrain.mjs context --project <tree> --no-vantadb`;
   - "cold" = delete `state/cache/structure-status.json` before every run;
     "warm" = the packet runs inside the 30 s debounce window, so
     `structureStatus` serves the cache;
   - syscall counts: `node --require <tracer> ...` wrapping
     `fs.lstatSync`/`fs.openSync` and counting calls (diagnostic only, not
     versioned).
5. Noise limit: the machine showed high I/O variance (Defender/indexer), so
   evidence includes deterministic syscall counts and tests that bound calls,
   not only wall times.

## Bottlenecks found

- `scanStructure` stat-only resolved every file through `resolveInside`, which
  walks the segment chain with `assertNoSymlinkChain` (one `lstat` per
  segment) and then did another `lstat` of the file: ~15,200 `lstat` calls for
  2018 files.
- `readStructureIndex` opened and parsed the whole index on every call
  (status, packet relevant slice, doctor) with no process memo.
- `evaluateMethodology` (light route) called `planBlockersForTask` without the
  already-loaded task; `planMembershipsForTask` reopened 12 candidate task
  JSON files in the packet.
- `assembleContextPacket` performed a second `bindWorkspace` for the savepoint
  (another `workspace.json` read and another root identity `statSync`).
- `listPlans` resolved `plansDirAbs` per plan (full `resolveInside`) and
  `lstat`ed each file twice (listing and `getPlan`).

## Changes

- `src/discovery/structure.mjs`:
  - one `verifiedDirs` `Set` per walk via `resolveInside(..., {
    verifiedDirs })`; direct children of an already-verified directory are
    joined by name (names come from `readdir` and already passed
    `toCanonicalRelative`) and `lstat`ed once for the fingerprint stat;
  - process memo for `readStructureIndex` under the
    `(size, mtimeMs, ctimeMs, ino)` signature with `forgetStructureIndex()`
    and invalidation in `writeStructureIndex`; same contract as
    `task-registry.mjs` (shared immutable document, failures never cached).
- `src/core/paths.mjs`: `assertNoSymlinkChain` records the validated root in
  the same operation's `verifiedDirs` (a symlink or non-directory root still
  throws on first validation and is never cached); TOCTOU residual matches the
  P-02b pattern already used by catalog/doctor.
- `src/core/methodology.mjs`: passes `task` into `planMembershipsForTask` and
  `planBlockersForTask` (light route and closeContract).
- `src/core/context-packet.mjs`: reuses the journal's authenticated binding
  for the savepoint; every journal read still revalidates the descriptor
  through the binding.
- `src/core/plans/read.mjs`: `listPlans` reuses the directory resolution and
  the listing `lstat` (`readPlanFile(file, key, fst)`).
- `tests/perf-wave-context-hotpath.test.mjs`: deterministic guards for
  `lstat` count in the stat-only scan, `readStructureIndex` memo/invalidation,
  a single open per candidate task during readiness, and workspace binding
  reuse (<= 3 `workspace.json` reads).

## Before / after

| Measurement | Base `1abf21c2` | Current | Change |
| --- | --- | --- | --- |
| `scanStructure` stat-only, `lstatSync` (2019 files) | 14,398 | 3,038 | -78.9% |
| `scanStructure` stat-only, 5-run median | 561 ms (475-659) | 250 ms (216-365) | -55.4% |
| `context-cost` cold structure, n=7 median | 1010 ms (669-1229) | 652 ms (460-726) | -35.4% |
| `context-cost` warm structure, n=7 median | 432 ms (298-478) | 288 ms (260-420) | -33.3% |
| CLI `context --no-vantadb` cold, n=5 median | 1222 ms (1119-1548) | 836 ms (721-989) | -31.6% |
| CLI `context --no-vantadb` warm, n=5 median | 1037 ms (884-1235) | 845 ms (642-1072) | -18.5% |
| CLI, `lstatSync` per invocation | 15,224 | 3,726 | -75.5% |
| CLI, `readFileLimited` opens | 151 | 138 | -8.6% |

Owner objective (`context < 1 s`): met in the in-process measurements (cold
and warm) and in the CLI cold/warm medians; one warm CLI run under heavy load
reached 1072 ms, within the observed I/O noise.

## Limits and open items

- **VantaDB dominates time when enrolled and slow**: without `--no-vantadb`,
  `context` took 17.9 s on this machine because `vantadb-server.exe` hit the
  documented 15 s timeout (`VANTADB_TIMEOUT`, `docs/cli-reference.md`). The
  default timeout was not changed (documented semantic change); measurements
  use `--no-vantadb`. If the owner wants `<1 s` with VantaDB enrolled, the
  pending decision is a smaller rehydration budget or decoupling it.
- Contract validation work is not reduced (tasks, plans, derived docs and the
  archive manifest are still read and validated with the same codes); no gate
  is weakened and symlink detection is not skipped.
- The structure status cache remains opt-in per `debounceMs` (30 s default in
  `context`); `structureStatus` with `debounceMs: 0` still writes nothing and
  performs the stat-only walk, now cheaper.
- ESM startup (107 modules loaded by `context`) was not touched; it remains
  future headroom for CLI times around ~700-850 ms.
- Tests do not assert time limits (flake avoidance); they bound syscalls and
  opens, and timing measurements are recorded here.
