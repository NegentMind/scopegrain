# Local retention signals (task dd8f1293)

Internal/local surface in the viewer for measuring retention from data the
project already records, with no external telemetry and no automatic
upload. It is not a vanity dashboard (stars or downloads do not count as
adoption): every figure comes from local state on disk and is derived on
read.

## Contract and privacy

- `GET /api/metrics` adds `retentionSignals` (schema 1) and the Metrics view
  renders it in the "Local retention signals" panel.
- `privacy` always declares: `localOnly:true`, `externalTelemetry:false`,
  `automaticUpload:false`, `aggregateOnly:true`, `recordedDataOnly:true`.
- There are no network calls, writes or external processes: it is pure
  aggregation over live tasks, gate decisions, outcome close evidence and
  session records already present.
- Every section exposes `status` (`ok` or `empty`) and `limits` with stable
  codes translated in the viewer (ES/EN). Missing data never reads as a
  measured zero and no aggregate is labeled `real`.

## Signals

| Signal | Local definition | Recorded source | Empty state |
| --- | --- | --- | --- |
| `conversion` | Every live task is an issue; a result is a task in `CLOSE` whose canonical close measure (`closeProgressOutcome`) is `ok` (every check passes and the review verdict is `approve`). `conversionRate = results / issues`; `outcomeRate = results / (results + resultsFail)`. | Live tasks (`listTasks`) and their recorded `verification`/`review`. | `status:'empty'` when `issues = 0`; rates are `null`, never 100%. |
| `repeatedTeams` | Repeated-team proxy: non-empty author contexts (`authorContext`) appearing across 2+ tasks; also tasks whose `reviewerContext` differs from the author. | `authorContext` and `review.reviewerContext` on live tasks. | `status:'empty'` when there are no contexts; `repeatRate:null`. |
| `hosts` | Per-host activity and retention: distinct UTC days with gate decisions tagged with `host`; `returning` = at least 2 days (`thresholds.returningMinActiveDays`). Configured hosts come from `config.hosts`. | `gate-decisions.jsonl` (live and archived) under operational state. | `status:'empty'` when no decision carries a host token; configured hosts are listed with 0 decisions. |
| `defaultCost` | Measured default cost as already recorded proxies: terminal outcome snapshot estimate (`utf8-bytes/4`, `total` and `p50`), session tokens separated by posture (`declared`/`estimated`) and observed context bytes from the opt-in OpenCode log when `surfaceUsage` is in the payload. | `outcomes.estTok`, `sessionConsumption` and `surfaceUsage.opencode.context`. | `status:'empty'` and `posture:'unavailable'` when there is no estimate, tokens or context bytes. |

## Declared limits (`limits` codes)

- `live-tasks-only`: conversion and contexts use the live task store only;
  archived records are excluded to keep the metrics read bounded.
- `requires-verification-and-review`: a result is `ok` only with every check
  in `pass` and an `approve` verdict; a close without that evidence counts
  as closed without ok.
- `no-external-issues`: issues are recorded tasks, not GitHub or other
  tracker issues; no service is contacted.
- `free-text-contexts` and `no-authenticated-identity`: author and reviewer
  contexts are free-text labels with no authenticated team or account
  identity; repeated teams are a proxy.
- `repeat-focus-is-proxy`: measures label recurrence across tasks, not
  retention of an organization.
- `gate-decisions-only`, `no-host-in-tasks`, `zero-not-unused`: per-host
  activity only comes from host-tagged `task gate` decisions; tasks, sessions
  and outcomes do not record a host; zero means no attributed signal, not
  proven non-use.
- `no-observed-metering`, `estimated-from-bytes`, `declared-self-reported`:
  no observed LLM billing exists locally; estimates use utf8 bytes/4 of the
  latest verified snapshot and session tokens are self-reported, never
  blended with estimates.
- `no-external-telemetry`, `no-automatic-upload`, `derived-on-read`,
  `live-reference-state`: nothing is sent or uploaded automatically; figures
  reflect the store at read time.

## Viewer location

Panel inside the Metrics view (`viewer/src/views/MetricsView.tsx`,
`RetentionSignalsSection`): heading and note, four blocks (conversion,
repeated teams, hosts, default cost) with accessible tables or empty-state
boxes, and the translated limit list. ES/EN strings live in
`viewer/src/lib/i18n.ts` (`metrics.retention*`).

## Verification

Focused commands run in the `spike/viewer-retention` worktree:

```bash
node --test tests/retention-signals.test.mjs
node --test tests/api-metrics-telemetry.test.mjs tests/api-viewer-contract.test.mjs tests/outcome-telemetry.test.mjs tests/api-wave-metrics-i18n.test.mjs
npm --prefix viewer test
npm --prefix viewer run lint
npm --prefix viewer run typecheck
npm --prefix viewer run build
node scripts/generate-docs.mjs --check
node scripts/check-doc-claims.mjs
npm run lint:core
npm run typecheck:core
```

`tests/retention-signals.test.mjs` covers: empty project with empty states
and limits, conversion and repeated teams from task evidence, retention by
host (configured, tagged, untagged and two-day recurrence), default cost
with postures kept apart, session record fallback and `GET /api/metrics`
wiring. `tests/api-viewer-contract.test.mjs` pins the payload shape and
privacy flags; `viewer/src/views/MetricsView.test.tsx` covers rendering,
empty states and ES/EN.

## Open limits

- There is no team identity or per-task/session host in the recorded format;
  when the corpus has no host-tagged gate decisions or author contexts, the
  signals stay in the empty state instead of inventing data.
- Cost is a token/byte proxy, not provider billing; the paid-model default
  cost benchmark lives in [real-token-ab-2026-12-31](real-token-ab-2026-12-31.md)
  and is not persisted in the project store.
- No new telemetry is added: expanding a signal first requires recording the
  corresponding data explicitly and under governance.
