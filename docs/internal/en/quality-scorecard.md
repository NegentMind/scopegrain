<!-- translated-from: docs/internal/quality-scorecard.md @ 2026-12-31 -->
# Quality scorecard and reproducible baseline

> Measured 2026-12-31 on this worktree (Windows, Node v26.8.1) with
> `scripts/quality-scorecard.mjs`, `scripts/context-cost.mjs` and
> `scripts/strong-checks.mjs`. Raw copy at
> `docs/quality-scorecard.baseline.json`; this document invents no figures and
> separates what was measured from what was not.

## Reproducible baseline

The raw report regenerates with:

```text
node scripts/quality-scorecard.mjs --project . --with-doctor --with-task-list --out docs/quality-scorecard.baseline.json
node scripts/context-cost.mjs --project . --no-index
node scripts/strong-checks.mjs
```

| Metric | Measured value | Basis |
| --- | --- | --- |
| Default context packet | 39,728 bytes / 9,932 estTok / 1,468 ms / 3 warnings | in-process `assembleContextPacket`, `noVantadb: true` |
| Catalog index minimal / core | 1,421 / 13,743 estTok | default ceiling 16,000; both within |
| Catalog index full | 62,969 estTok untrimmed; 15,856 trimmed | over default ceiling, emits warning |
| CLI help | 64,908 bytes / 16,227 estTok / 211 ms | `scopegrain --help` |
| Task list | 6,318,509 bytes / 1,199 ms | `scopegrain task list --project .` |
| Doctor | 13,577 ms; 61 checks; summary 51 ok / 10 warnings / 4 failures; 14 warnings; 0 listed failures | `scopegrain doctor --project .` |
| Pending outbox | 137 projections; oldest index 2026-12-04T20:07:40.721Z | `.scopegrain/state/journal/outbox` |
| Test files | 390 top-level + 5 under `tests/eval`; 4 fixtures | `tests/` count |
| `src/` modules | 229 | `src/**/*.mjs` count |
| Coverage | not measured in this run | requires `npm run test:coverage:gate` |
| Review and defect escape | 702 accepted tasks, 0 `ACCEPT -> ACT` (rate 0) | post-accept rework proxy |
| Review arms | 19 `fresh-registered`, 621 `fresh-declared`, 62 `waived` | `defectEscapeReport` over tasks |
| Approvals | 52 total; 51 approved, 1 rejected; 52 answers, 0 re-answers | `decisions/approvals` ledger |
| Approval latency | first response p50 8,492 ms, p95 59,099,355 ms, max 71,884,921 ms; pending 0 | aggregate `approvalTelemetry` |
| Strong checks | 7/7 mutants killed, 0 false passes, 0.256 s | `scripts/strong-checks.mjs` (13 policy JSON, 143 core modules scanned, 80 fuzz cases, 60 differential) |

Honesty notes:

- `estimatedTokens` is `utf8-bytes/4`, never the host tokenizer.
- `src/**` coverage was not run here because the full coverage suite takes
  tens of minutes; the script leaves it unmeasured and the exact command is
  above.
- The worktree was measured while other changes were in flight; two
  consecutive packet runs differed in bytes because of that state. The raw
  JSON is the reference artifact for this date.
- Defect escape is `ACCEPT -> ACT` over the record; Scopegrain has no
  semantic defect labels and therefore it is not a defect count.
- Opt-in worklog-tail compression is validated in code and in a deterministic
  fixture A/B (fewer `estTok`, latest entry kept); no real-model A/B was run,
  so model-perceived quality improvement remains pending.
- `scripts/context-cost.mjs` accepts a JSON baseline to compare before/after;
  this date's comparison is against the raw JSON artifact itself.

## Gap against targets

| Target | Measured | Status |
| --- | --- | --- |
| `doctor` < 5,000 ms | 13,577 ms | gap; task c358c131 and performance family |
| `context` < 1,000 ms | 1,468 ms | gap; task c358c131 |
| `task list` < 100 KB | 6,318,509 B | gap; task 97e0e148 |
| Bounded help budget | 16,227 estTok | gap; tasks 4f9bdead and e6fd1d54 |
| Pending outbox 0 or approved retirement | 137 | gap; task 85e6d370 and `vantadb sync` or `journal compact --retire-pending` |
| `src/**` coverage with floors | not measured | evidence gap; task 3588f1df |
| Real independent review | v1/v2 declared arms; 0 observed escapes | protocol and fixture ready; real runs pending (58ecf626) |

## Scorecard and concrete tasks

The qualitative scores from the 2026-12-29 deep review remain the reference:
Core 7/10, Security 7.5/10, OpenCode 6/10, Verification 6.5/10, Performance
5/10, CLI/MCP 5.5/10, Viewer 6/10, Docs 6/10, Product 4.5/10. This wave does
not re-score dimensions: it provides reproducible measurement and the missing
mechanisms needed to raise them with evidence.

Concrete gap-closing tasks already recorded:

- `doctor`/`context` performance: c358c131.
- `task list` payload and filters: 97e0e148.
- Brief help by default: 4f9bdead and e6fd1d54.
- Operational debt of doctor/context (outbox, index, derived docs): 85e6d370.
- Full coverage with floors: 3588f1df.
- Real independent review and defect escape: 58ecf626.
- Context/memory and opt-in compression: 9e465b01.
- Approval checkpoints and telemetry: c926ff54.
- Clock and late delivery in resources: b61257a5.
- Off-Windows OpenCode evidence: cdeb8fec; live OpenCode smoke: 762721ec.

## Limits

- The report is a local measurement on one machine and one worktree; it is
  not a CI benchmark nor a performance promise on another machine.
- The scripts download, install and write no project state; they only read
  files and, with `--out`, write the named JSON.
- No metric replaces human review or proves authenticated identity; trust
  boundaries remain those of methodology and security.
- `scripts/strong-checks.mjs` is safe for local or CI use (no network, no
  writes); it costs ~0.25 s per run and covers two pure modules, not the whole
  codebase. It can run as an informational step or its own gate.
