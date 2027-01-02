<!-- translated-from: docs/internal/quality-scorecard.md @ 2027-01-02 -->
# Quality scorecard and reproducible baseline

> Measured 2027-01-02 (third measurement after the hard-gap closing wave, task
> `66e857e0`) on the `spike/quality-hard-gaps` worktree (base `8b070d6c`),
> Windows, Node v26.8.1, with a local read-only copy of the real `.scopegrain/`
> state (53 active tasks, 20 plans, 0 pending outbox projections). The raw copy
> of this run is at `docs/quality-scorecard.baseline.json`; this document invents
> no figures and separates what was measured from what was not.

## Hard-gap closing wave 2027-01-02 (task `66e857e0`)

| Metric | 2027-01-02 value | Note |
| --- | --- | --- |
| `doctor` | 3,003 ms in `quality-scorecard.mjs` (60% CPU); 3 cold CLI runs: 3,428 / 3,460 / 3,243 ms (54% CPU); 62 checks (53 ok / 2 warnings / 7 failures) | `< 5,000 ms` target met; the 7 failures and `structure-index` are worktree-copy artifacts (`generated`, `integrity-key`, `git-hook`) |
| `task list` | 10,757 bytes / 2,690 estTok / 274 ms default on non-TTY (53 tasks) | `< 100 KB` target met; aligned with `src/cli/surface.mjs` (summary by default on non-TTY; `--fields tasks` or TTY return full records, 356,222 B) |
| `context` | 345 ms in-process (`assembleContextPacket`, 29,147 B / 7,287 estTok / 1 warning) | `< 1,000 ms` target met |
| Pending outbox | 0 pending projections | `0` target met |
| `src/**` coverage (`npm run test:coverage:gate`) | **85.43% lines / 83.29% branches / 91.95% functions**; 231 `src/` files, 0 unloaded, 0 floor failures across all 11 areas | per-area: `core` 93.21%, `cli` 89.42%, `api` 96.23%, `hosts` 96.59%, `mcp` 97.67%, `discovery` 94.87%, `telemetry` 96.34%, `integrations` 92.94%, `adapters` 100%, `root` 97.98%, `experimental` 82.37%. The gate exited 1 due to 2 tests in the full run: `viewer-follow-wave-crit.test.mjs:67` (fixed afterwards and re-verified 3/3 green) and `opencode-follow-wave-opencode-smoke.test.mjs:52` (requires gitignored `.opencode/` and `opencode.jsonc`, absent in the worktree) |

## Fix wave 2027-01-01

Local measurement after the wave of UX defects, performance, onboarding, support and the `0.3.2` release (Windows, Node v26.8.1, real checkout state):

| Metric | 2027-01-01 value | Note |
| --- | --- | --- |
| `doctor` | 57 ok / 1 legacy warning / 0 failures, ~7.6 s in one loaded run | `doctor` is still above 5 s; the only warning is the declared legacy `verification-evidence` |
| Pending outbox | 0 (137 retired with `journal compact --retire-pending --reason`) | journal warning removed; VantaDB frozen/optional |
| `context` | CLI cold median 836 ms (721-989) and warm 845 ms with `--no-vantadb`; in-process cold 652 ms / warm 288 ms; `lstat` 15,224 -> 3,726 | with slow enrolled VantaDB its 15 s timeout dominates; <1 s achieved in controlled medians |
| Plans with archived members | 19/20 plans with `readinessError` -> 0; example 65/65, 100% | `ec1a52b3` fixed; the API keeps TASK_NOT_FOUND only for truly missing IDs |
| Viewer endpoints (cold / warm) | `/api/metrics` 660/25 ms; journal operations 86/19 ms; journal pending 274/20 ms; vantadb 267/16 ms; workspace 283/5 ms | budgets in `docs/viewer.md`; previously 3,390/944/624/779/370 ms in the smoke |
| Viewer | strict CSP with external `/theme-boot.js`; GraphView 25/25 tests; lint/typecheck green | no inline script or CSP console error; map excludes archived members from the count |
| Interactive TUI | OpenCode v2.7 with 6 plugins over real PTY; OK session, `/quota`, toasts, Ensemble dashboard, clean reporter | smoke documented in `docs/internal/tui-smoke-interactive-2027-01-01.md`; OpenCode agent metadata moved to body comment |
| Onboarding | `init`/`doctor` nextSteps; copyable quickstart without manual UUID; scripted before/after measurement and human protocol | real-human measurement was not executed; it remains an explicit limit |
| Support and contribution | Discussions enabled; issues 11-14 open; SUPPORT.md/FAQ queue; CONTRIBUTING maintainer checklist | guide not validated by an external human contributor; good first issue/help wanted/needs-info labels created |
| Release and distribution | npm 0.3.2, GitHub Release, MCP Registry 0.3.2 (OIDC), Pages and skills mirror published | see internal runbooks; public benchmark remains unpublished |

Open gaps after the wave: `doctor` <5 s (not reached), `task list` <100 KB (active state with 53 task files is still ~300 KB), `src/**` coverage unmeasured in this wave, and qualitative scores below 9/10 in several dimensions. Task `66e857e0` remains open with these gaps; concrete defect tasks (`ec1a52b3`, `f587ae6b`, `130965b3`, `e6221965`, `701fc008`, `c358c131`) and onboarding/support tasks were closed with evidence.

## Reproducible baseline

The raw report regenerates with:

```text
node scripts/quality-scorecard.mjs --project . --with-doctor --with-task-list --out docs/quality-scorecard.baseline.json
node scripts/context-cost.mjs --project . --no-index
node scripts/strong-checks.mjs
node bin/scopegrain.mjs --help
node bin/scopegrain.mjs --help --full
```

The worktree has no `.scopegrain/` of its own (it is gitignored). To measure
the real corpus, `.scopegrain/` was copied read-only from the main checkout
into this worktree before running the scripts; the main checkout was not
modified. `--project .` therefore points at the copied real state, not an
empty project.

| Metric | Measured 2026-12-31 | Basis |
| --- | --- | --- |
| Default context packet | 31,716 bytes / 7,929 estTok / 1,726 ms / 2 warnings | in-process `assembleContextPacket`, `noVantadb: true`; later manual runs: 1,726-3,090 ms under concurrent load |
| Catalog index minimal / core | 1,421 / 13,743 estTok | default ceiling 16,000; both within; duration 797 ms |
| Catalog index full | 62,969 estTok untrimmed; 15,856 trimmed | over default ceiling, emits warning |
| CLI help (brief default) | 1,038 bytes / 260 estTok / 130 ms | `scopegrain --help` |
| CLI help (full) | 65,333 bytes / 16,334 estTok / ~185 ms | `scopegrain --help --full` |
| Task list | 299,855 bytes / 413 ms | `scopegrain task list --project .` on 48 active tasks |
| Doctor | 6,034 ms (first run); 62 checks; summary 51 ok / 4 warnings / 7 failures; 11 warnings in the array; no `failures` array | `scopegrain doctor --project .`; two later runs: 9,343 and 12,587 ms under session load |
| MCP status (`scopegrain_status`) | 51 ok / 4 warnings / 7 failures | same computation as `doctor`; 5 divergent `generated` + `integrity-key` (copy ACL) + `git-hook` (worktree pointer) |
| Pending outbox | 137 projections; oldest index 2026-12-04T20:07:40.721Z | `.scopegrain/state/journal/outbox` |
| Test files | 422 top-level + 5 under `tests/eval`; 4 fixtures | `tests/` count |
| `src/` modules | 234 | `src/**/*.mjs` count |
| Coverage | not measured in this run | requires `npm run test:coverage:gate` |
| Review and defect escape | 13 accepted tasks out of 48 active, 0 `ACCEPT -> ACT` (rate 0); 13 `waived` | post-accept rework proxy; the active corpus shrank from the 958 tasks of the previous snapshot |
| Approvals | 52 total; 51 approved, 1 rejected; 52 answers, 0 re-answers | `decisions/approvals` ledger |
| Approval latency | first response p50 8,492 ms, p95 59,099,355 ms, max 71,884,921 ms; pending 0 | aggregate `approvalTelemetry` |
| Strong checks | 7/7 mutants killed, 0 false passes, 0.086 s (86 ms) | `scripts/strong-checks.mjs` (13 policy JSON, 145 core modules scanned, 80 fuzz cases, 60 differential) |
| Mechanical docs contradictions | `generate-docs --check` OK; `check-doc-claims` OK (package 0.2.1, catalog 0.2.6); `docs-cli-drift` 64 docs no drift | `node scripts/generate-docs.mjs --check`, `node scripts/check-doc-claims.mjs`, doctor |

### Doctor / MCP status breakdown

The `doctor` summary in this copy is 51 ok / 4 warnings / 7 failures. The
`warnings` array has 11 entries and the object has no `failures` array; the
script's `failures: 0` field means the array is absent, not that failures are
zero. The 7 failures in the summary are:

- 5 divergent `generated` checks (`.scopegrain/integrations/opencode-mcp.json`,
  `.scopegrain/policy/agent-routing.json` and 3 native OpenCode files): they
  are generated fragments copied from state produced by an older harness
  version; they need an owner decision (`update --apply`), not a doctor
  runtime fix.
- `integrity-key`: the copied Ed25519 key inherits ACLs readable by others on
  the temporary worktree path; copy artifact.
- `git-hook`: `.git` is a worktree pointer escaping the project root;
  worktree artifact, not main checkout.

The 4 warnings in the summary (11 entries including the ones above) are:
journal/outbox (137 pending), `structure-index` stale in the copy,
`verification-evidence` (52 legacy declared checks without a verify-run) and
`review-independence` (1 legacy review without registered sessions). A later
run also showed `host-roots` for two command files written by the OpenCode
telemetry plugin during the TUI smoke; that is documented in
`docs/internal/en/ux-smoke-viewer-tui-2026-12-31.md` and both ignored files
were removed from the worktree. After task 701fc008, `doctor` recognizes
those two exact templates as known plugin artifacts without warning
(`knownPluginArtifacts`), with the contract and limits in
`docs/en/native-hosts.md`.

## Before/after comparison

Contract baseline (2026-12-29 deep review), the previous snapshot of this
document (same date, first wave) and the current measurement:

| Metric | Contract 2026-12-29 | Previous snapshot 2026-12-31 | Current 2026-12-31 | Honest reading |
| --- | --- | --- | --- | --- |
| Doctor | 22,600-30,500 ms | 13,577 ms | 6,034 ms (range 6,034-12,587 ms) | large improvement but still >5 s; concurrent load drives the tail |
| Context | 1,400-2,100 ms | 1,468 ms (39,728 B / 9,932 estTok / 3 warnings) | 1,726 ms (31,716 B / 7,929 estTok / 2 warnings; up to 3,090 ms) | smaller packet, but <1 s target not met |
| `listJournalPending` | 900 ms (0.9 s) | not measured in the snapshot | 624 ms (API `pending?limit=5`); 944 ms (`journal/operations?limit=5`) | still slow for UI; measured in smoke, not in the baseline script |
| `task list` | 6.1 MB | 6,318,509 B | 299,855 B on 48 active tasks | active corpus dropped from 958 to 48 tasks (archive); per task still ~6.2 KB, the <100 KB target is unresolved |
| Help | 64.5 KB | 64,908 B (full by default) | brief 1,038 B / 260 estTok; full 65,333 B / 16,334 estTok | brief default resolved; full still unbudgeted and +425 B |
| MCP status | 47 ok / 7 warnings / 104 failures (102 generated) | 51 ok / 10 warnings / 4 failures | 51 ok / 4 warnings / 7 failures | non-OpenCode host noise removed; 5 generated + 2 environment artifacts remain |
| Pending outbox | 137 | 137 | 137 | unchanged |
| Tests | 329 files | 390 + 5 eval | 422 + 5 eval | +32 test files in this wave |
| `src/` modules | 211 | 229 | 234 | +5 modules |
| Coverage | 129/211 | not measured | not measured | no new evidence |
| Strong checks | not measured | 7/7, 0.256 s | 7/7, 0.086 s | green and faster |
| Mechanical docs | contradictions reported | not measured in snapshot | `generate-docs`, `check-doc-claims`, `docs-cli-drift` green | mechanically green; not a semantic review |

Honesty notes:

- `estimatedTokens` is `utf8-bytes/4`, never the host tokenizer.
- The active corpus for this measurement has 48 tasks and 20 plans; its
  task/review/test figures are not 1:1 comparable with the 958-task snapshot
  of the first wave. The drop in `task list` and accepted tasks mostly tracks
  the archived corpus, not a payload optimisation.
- `src/**` coverage was not run here because the full coverage suite takes
  tens of minutes; the script leaves it unmeasured and the exact command is
  above.
- Defect escape is `ACCEPT -> ACT` over the record; Scopegrain has no
  semantic defect labels and therefore it is not a defect count.
- Opt-in worklog-tail compression is validated in code and in a deterministic
  fixture A/B; no real-model A/B was run.
- Doctor has worktree-copy environment noise (`integrity-key`, `git-hook`)
  and stale generated state (`generated`); they are separated in the
  breakdown so they are not attributed to a product regression.

## Gap against targets

| Target | Measured (2027-01-02) | Status |
| --- | --- | --- |
| `doctor` < 5,000 ms | 3,003 ms in baseline (3,243-3,460 ms across 3 cold CLI runs) | met on local Windows measurement |
| `context` < 1,000 ms | 345 ms in-process | met |
| `task list` < 100 KB | 10,757 B (53 active tasks, default non-TTY summary) | met |
| Bounded help budget | brief 260 estTok (within); full 16,334 estTok | brief closed; full still over budget (4f9bdead, e6fd1d54) |
| Pending outbox 0 or approved retirement | 0 | met |
| `src/**` coverage with floors | 85.43% lines / 83.29% branches / 91.95% functions; 231 files, 0 unloaded, 0 floor failures | met in direct measurement (`coverage.measured: false` in the quick JSON because `quality-scorecard.mjs` does not run the full suite) |
| Docs contradictions | mechanical checks green | mechanical green; semantic/claims review pending |
| Real independent review | 30 accepted out of 53 active, 0 escapes, 30 `waived` | no registered reviewers in the active corpus; protocol ready (58ecf626) |

## Scorecard and concrete tasks

Scores are not inflated: no dimension reaches 9/10. Qualitative scores are
updated only where new measured evidence exists:

| Dimension | Score | Data blocking a raise |
| --- | --- | --- |
| Core | 7/10 | outbox at 0, `doctor` <5 s and `context` <1 s locally; needs multi-platform evidence and closure of independent-review debt |
| Security | 7.5/10 | no new security evidence in this run |
| OpenCode | 6/10 | `opencode v2.7.0` lists 6 plugins and the TUI starts/renders; live smoke in the worktree fails without `.opencode/`/`opencode.jsonc` and interactive reporter was not exercised in a model session |
| Verification | 7.5/10 | `src/**` coverage measured (85.43% L / 83.29% B / 91.95% F, 0 unloaded, 0 floor failures), strong checks and mechanical docs green; 30 accepted with 30 `waived` without registered independent reviewers |
| Performance | 7/10 | `doctor` 3.0-3.5 s (<5 s), `context` 345 ms (<1 s), `task list` 10.8 KB; local measurement on a single Windows machine |
| CLI/MCP | 7/10 | `task list` default 10,757 B (<100 KB), brief help 260 estTok, outbox 0; `help --full` stays at 16,334 estTok and the worktree has local artifacts in `doctor` |
| Viewer | 6/10 | all 18 views render without page errors; full re-verification after CSP/plan fixes pending in the main checkout |
| Docs | 6/10 | `generate-docs --check`, `check-doc-claims`, `check-requirements` and `docs-cli-drift` green; semantic claims not re-audited |
| Product | 5.5/10 | onboarding, plan and performance improvements measured locally; validation with external human users/contributors still missing |

Concrete gap-closing tasks already recorded:

- `doctor`/`context` performance: c358c131.
- `task list` payload and filters: 97e0e148.
- Brief help by default: 4f9bdead and e6fd1d54 (brief resolved; full pending).
- Operational debt of doctor/context (outbox, index, derived docs): 85e6d370.
- Full coverage with floors: 3588f1df.
- Real independent review and defect escape: 58ecf626.
- Context/memory and opt-in compression: 9e465b01.
- Approval checkpoints and telemetry: c926ff54.
- Clock and late delivery in resources: b61257a5.
- Off-Windows OpenCode evidence: cdeb8fec; live OpenCode smoke: 762721ec.
- UX smoke 2026-12-31 defects (archived plans, CSP, Graph, latencies):
  see `docs/internal/en/ux-smoke-viewer-tui-2026-12-31.md`.

## Limits

- The report is a local measurement on one machine and one worktree; it is
  not a CI benchmark nor a performance promise on another machine. Runs
  happened with concurrent session load, hence the timing ranges.
- The scripts download, install and write no project state; they only read
  files and, with `--out`, write the named JSON. Copying `.scopegrain` and
  `viewer/node_modules` for the smoke was a read from the main checkout; the
  main checkout was not written to.
- No metric replaces human review or proves authenticated identity; trust
  boundaries remain those of methodology and security.
- `scripts/strong-checks.mjs` is safe for local or CI use (no network, no
  writes); it costs ~0.09 s per run and covers two pure modules, not the whole
  codebase. It can run as an informational step or its own gate.
