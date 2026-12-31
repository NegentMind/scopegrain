<!-- translated-from: docs/internal/dogfood-daily-flow.md @ 2026-12-21 -->
# Daily-flow dogfood: metrics and findings (2026-12-11 to 2026-12-21)

> Historical report (2026-12-21). View-count figures (18 vs 19) were
> superseded by ADR 0010: 18 default views plus the opt-in experimental
> 19th GitHub/Repo view. The original text is kept as evidence.

Report of real internal use of Scopegrain while this repository was being
developed. It is not an external pilot or independent product validation:
the owner and coding agents used the harness for real work on this project.
The figures are a snapshot as of 2026-12-21 taken from the project's local
versioned/ignored state.

## Scope and method

- **Window:** 2026-12-11 to 2026-12-21 (11 calendar days; 10 days with at
  least one closed task).
- **Task source:** `.scopegrain/tasks/*.json`; history transitions with
  `to: "CLOSE"` are counted. Time to `CLOSE` is `createdAt` to the
  transition timestamp and includes queue wait, not only active work.
- **Context source:** `eval/benchmarks/context/results.json` (B5 measurement
  with the local `utf8-bytes/4` estimator, not the provider tokenizer).
- **Friction source:** `doctor` state, verification runs and review findings
  recorded during the same window.

## Minimum metrics

Data recorded in the snapshot as of 2026-12-21:

| Metric | Observed value | Reading |
|---|---|---|
| Real tasks closed in the window | **445** (665 in `CLOSE` across the whole store) | 10 active days; 117 and 169 closures on 2026-12-11 and 2026-12-12 include bulk closure of accumulated work |
| Tasks created and closed inside the window | **401** | cohort without tasks inherited from earlier dates |
| Time to `CLOSE`, all tasks closed in the window | median **977.5 min** (~16.3 h); p90 **6026.8 min** (~4.2 days); max **9500 min** (~6.6 days) | includes queue wait |
| Time to `CLOSE`, cohort created in the window | median **784.3 min** (~13.1 h); p90 **5039.3 min** (~3.5 days) | more representative of the daily cycle |
| Plan `daily-flow-2026-12` | **32 of 36** tasks in `CLOSE`; median **1025.3 min** (~17.1 h); p90 **1872.7 min** (~31.2 h); max **2079.7 min** (~34.7 h) | tasks of the daily-flow planning, created on 2026-12-20 and closed between 2026-12-20 (19) and 2026-12-21 (13) |
| `estTok` of the session context packet | **6116** (minimal) / **6161** (core) / **6227** (full) estTok on this repository | ceiling declared at snapshot time: 5000 exceeded; later revised to 7000 estTok (see verification); context-packet proxy, not provider tokens |

No real per-session token consumption counters were found in the local
session store (old records with `used: 0` and no consumption field);
therefore per-session `estTok` is reported from the context-packet
measurement as an explicit proxy, never as billed tokens.

## Prioritized findings

| Priority | Finding | Evidence and recommendation |
|---|---|---|
| P1 | Clean-clone dependency reproducibility is weak | The repo `node_modules` is empty and the MCP runtime dependencies (`zod`, `@modelcontextprotocol/sdk`) resolved from an ancestor `node_modules` in the maintainer's environment. A clean clone needs `npm ci` or those dependencies installed; declare it as a verified prerequisite and do not depend on the maintainer's environment. |
| P1 | The full suite exceeds `verify run` timeout | `npm test` ended with 3589 tests / 3587 pass / 0 fail / 2 skipped and `duration_ms` ~1790812 (~29.8 min) against the 600000 ms (10 min) operational maximum used in `verify run`. Full-run evidence stayed as an attached log instead of a direct verify-run; split into verifiable lanes or allow an explicit, bounded per-command timeout. |
| P1 | Context packet above the ceiling on the real repo | 6116 / 6161 / 6227 estTok against the 5000 ceiling (the `activity` section dominates the minimal profile with 3306 estTok). Review activity/task trimming or revisit the ceiling for long-history repositories; the result must be declared, not hidden. Later update: the owner revised the ceiling to 7000 estTok on 2026-12-21 and the snapshot measurement fits within it; the historical finding is kept. |
| P2 | Residual `doctor` noise and incomplete `update --reconcile` | At close (source: `docs/internal/verification.md`, snapshot as of 2026-12-21): 48 ok / 9 warnings / 0 failures. Four warning checks remain (`rule-lint` with 27 advisories, `agentshield-diagnostic` informational, `verification-evidence` 167 legacy and `review-independence` 94 legacy) and five discovery/stale notices (`SCAN_TRUNCATED`, `SCAN_PARTIAL_DEPTH`, manifest fingerprint changed, stale decisions `discovery.fingerprint` and `verification.commands`). `update --reconcile` does not re-pin discovery. Separate actionable items from informational ones or allow an explicit re-pin. Later update: `init --repin --apply` cleared 3 discovery/stale notices and left 48 ok / 6 warnings / 0 failures (see verification); task 804 implemented informational classification and discovery re-pinning in `update --reconcile`. |
| P2 | Documentation drift outside the gate's coverage | `docs-cli-drift` scans 64 documents of 124 candidates (60 outside the declared cap; 122/58 before adding this report). The `f6-docs` R1 review found corrupted glossary rows, missing index links and a stale `doctor` figure in the runbook; the gate caught only part of it. Also `PRODUCT.md` still says 18 views against the real 19. Raise coverage or add structural index/table checks and fix `PRODUCT.md` in a docs task. Later update: cap raised to 128 and the gate fixed to enumerate all resource READMEs; it scans 126/126 without drift and 0 beyond the cap, and `PRODUCT.md` now declares 19 views (see verification). |
| P2 | Flakes and environment coupling in tests | During the window `api-scan-cache` (injected clock), `gate-bridge-hardening` (deadline seam) and `task-registry-coherence` (ctime polling with deadline) were stabilized, and PBTs dropped the `fast-check` dependency in favor of `tests/pbt-support.mjs`; `fast-check` is still declared in `devDependencies` though unused. Keep the regressions and clean up dependencies or justify keeping them. |
| P3 | Product contract and documentation drifted from code | The `f6-docs` contract said 18 views and the real code has 19 (`viewer/src/App.tsx`); documentation was aligned to 19 but the contract and `PRODUCT.md` stayed at 18. Review task metadata and product docs when closing the views vocabulary. |
| P3 | Cost of maintaining 58 bilingual pairs (57 before this report) | Decision 672 keeps English canonical and Spanish only for the user core, but the parity gate still requires declared Spanish mirrors. Bilingual coverage is costly to sustain; revisit the gate's scope when the owner decides. |

## Overall reading

- The daily flow was used steadily: 445 real tasks closed in 11 days, 401
  created and closed inside the window, and the daily-flow plan closed 32 of
  36 tasks with a median time of ~17 h since creation.
- The dominant friction was not the task lifecycle but environment
  reproducibility, full-suite cost, context-packet size on a long-history
  repository and partial coverage of the documentation gate.
- These findings come from internal use and a single project; they do not
  replace the external pilot with design partners or a provider token
  measurement.
