<!-- translated-from: docs/viewer.md @ 2027-01-01 -->
# Viewer (block G)

> English translation. The canonical Spanish document is
> [`../viewer.md`](../viewer.md); the Spanish text prevails if they diverge.

Read-only-by-default local viewer - **3 opt-in UI editors and 1 catalog PUT API-only** - for Scopegrain stores. Two pieces:

- `src/api/` - a localhost-only JSON API over the configured stores
  (`node:http`, zero dependencies, read-only by default; the only writes
  are four bounded opt-in PUTs: catalog documents —API-only route—, safe fields of the
  project configuration, governed project data and onboarding defaults of
  the user's global configuration, see below). The UI uses three opt-in
  editors (project config, global config and data); the catalog PUT has no
  UI editor and is API-only.
- `viewer/` - a self-contained Vite + React + TypeScript + Tailwind +
  shadcn/ui package that renders the API data.

The API exposes what already exists on disk through the core getters and
store locations. It does not adopt files, execute commands or activate
hosts. The explicit `--allow-write` opt-in enables one bounded write
channel (the catalog document edit described below),
`--allow-config-write` enables the governed project-configuration editor
(safe fields, preview and CAS), `--allow-data-write` the governed
project-data editor (owner context.md, superseding notes and task
semantic fields) and `--allow-global-config-write` the governed global
user-configuration editor (onboarding defaults only; never a workspace
configuration); without them the API
stays strictly GET. It is a local convenience surface, not a production
host: there is no authentication beyond the loopback bind (and, in
write mode, the per-startup token described below), no multi-user
model and no TLS. Do not expose the port.

## Running

```powershell
scopegrain view --project PATH [--host 127.0.0.1|::1] [--port N] [--allow-write] [--allow-config-write] [--allow-data-write] [--allow-global-config-write] [--no-reload]
```

Auto-reload (default): the API runs inside a Worker thread with its own
module registry — the supervisor polls the install root's `src/` tree
(stat-only fingerprint, ~1.5 s interval) and respawns the worker on
change, so a long-lived `view` process never serves stale code (old
validators against new records, freshly added routes 404ing). The bind
and walked port are preserved across respawns and the result reports
`reloadMode: "supervised"`. `--no-reload` disables the supervisor for
embedders and tests that manage the process lifecycle by hand; with
it, the API runs in-process as before. `GET /api/health` exposes
`startedAt`, `stamp` (live tree fingerprint), `stale` (changed since
boot — actionable only in manual mode) and `reloadMode` so the viewer
can warn or refresh data.

`--allow-write` (opt-in): enables `PUT /api/catalog/:kind/:id`, the
bounded edit of a catalog entry's projected file. The body is
`{content, expectedSha256}`: `expectedSha256` must equal the sha256 of
the file's current bytes (CAS; divergence → 409 `WRITE_CONFLICT`) and
`content` shares the document byte cap (`maxDocumentBytes`; over → 422
`DOCUMENT_TOO_LARGE`). The write is atomic (exclusive temp + fsync +
rename inside the configDir, no symlinks) and, once applied, the entry's
`sha256` pin is updated in `catalog.json` (or `mounted-catalog.json` for
bundle-mounted entries) so the snapshot still verifies. A later `update`
reports the file as diverged from the install catalog: edits are never
silently reverted; `update --reconcile` is the owner's explicit revert.
Without the flag, PUT answers 403 `WRITE_DISABLED`.

`--allow-config-write` (opt-in, independent of the previous one): enables
the governed editing of the project configuration from the System view.
It is not a free-form JSON editor: the field catalog is CLOSED and defined
by `src/core/config-edit.mjs`:

- Editable: `locale` (`es`|`en`), `intake.mode`
  (`off`|`capture`|`suggest`|`auto`) and every declared `paths` key
  (`plans`, `tasks`, `reports`, `research`, `decisions`, `memory`,
  `state`, `reviews`, `strategy`, `avance`, `specs`, `wiki`,
  `references`, `scratch`).
- Excluded and declared in the response itself: `hosts`
  (integrations), `versioning`, `methodology`, `verification`,
  `discovery`, `project.name`, `project.root`, `catalog.selection`
  (the preset must be resolved against the mounted catalog before it is
  persisted), `schemaVersion`, and the workspace, journal and integrity
  keys (they are not `config.json` fields; their stores have their own
  governed commands).

Every value goes through the real config validators (`validateLocale`,
`validateIntake`, the `paths` destination and overlap rules and the whole
object with `validateConfigObject`): an invalid value, an unknown key or a
field outside the catalog fails with a typed error and writes nothing.
The flow is preview then apply:

- `PUT /api/config` with `{field, value}` -> `{mode:"dry-run", current,
  proposed, digest, changed, ...}`; it writes nothing.
- `PUT /api/config` with `{field, value, expectedDigest}` -> applies only
  when the sha256 of the file's current bytes matches (CAS; otherwise 409
  `WRITE_CONFLICT`) and returns `{mode:"applied", previous, current,
  digest, backup}`.

The write takes an exclusive verified lock, copies the previous bytes into
`<paths.state>/config-backups/` (an existing backup is never overwritten)
and replaces the file atomically (exclusive temp + fsync + rename),
re-serializing the JSON in the same format `init` writes (2 spaces and a
trailing newline). The running API keeps its startup context: a path change
takes effect when `view` restarts (or on the next CLI invocation). Without
the flag, PUT answers 403 `WRITE_DISABLED`.

`--allow-data-write` (opt-in, independent of the previous ones): enables
governed manual editing of project data from the System view. Like the
configuration editor it is not a free-form editor: the catalog is CLOSED
and defined by `src/core/data-edit.mjs`:

- `context-md`: the content of `<configDir>/context.md`, the OWNER's
  persistent knowledge file. It is only edited by an explicit owner
  action: the preview returns the line-by-line current -> proposed diff
  and the `digest` (sha256 of the live bytes; `null` when the file does not
  exist), and applying requires that digest as CAS, saves a backup under
  `<paths.state>/data-backups/` and writes with a verified lock +
  exclusive temp + fsync + rename. A context.md that is a symlink, not a
  regular file, over the document limit or not valid UTF-8 fails with a
  typed error and is never rewritten.
- `note`: mutates no note. Notes are append-only, so a correction is a NEW
  note carrying a `supersedes` link to the existing one (keeping its tags
  and covering the workspace areas). It is validated by the same note
  store (`createNoteStore`), including the 446 secret scan and the proof
  that the target is still a proven note; the CAS token is the canonical
  digest of the superseded note.
- `task-disposition`, `task-priority`, `task-backlog` and `task-meta` (by
  task id): they go through `updateTaskMeta` (CAS on the revision, history
  entry and task-shape validation). `task-meta` accepts only the closed
  keys `backlog`, `priority`, `severity`, `type`, `effort`, `source`,
  `dependsOn` and `goalIds`. Setting a named backlog keeps the task-400
  freeze (a bound registered-decision reference in `source` is required).

Excluded and declared in the response itself: state and lifecycle,
evidence/verification/review, contract and other content fields, task
steps and notes, `estimate`/`relations`/`analysis`/`dataClassification`/
`budget` inside `task-meta`, journal, workspace, identity, active rules,
any deletion, captures, catalog documents and configuration (they have
their own governed channels), and the context.md lifecycle itself (move,
rename or delete).

The flow is preview then apply on the same route:

- `PUT /api/data` with `{field, target?, value}` -> `{mode:"dry-run",
  mechanism, current, proposed, diff|..., digest|revision, changed, ...}`;
  it writes nothing.
- `PUT /api/data` with the same body plus ONE CAS token (`expectedDigest`
  for `context-md`/`note`, `expectedRevision` for tasks) ->
  `{mode:"applied", ...}`. A stale token is 409
  `WRITE_CONFLICT`/`REVISION_MISMATCH` and writes nothing; the body is
  closed (unknown keys 400) and both tokens at once are rejected.

Without the flag, PUT answers 403 `WRITE_DISABLED`.

`--allow-global-config-write` (opt-in, independent of the previous ones):
enables the governed editing of the GLOBAL user configuration (onboarding
defaults at `~/.config/scopegrain/config.json`,
`$XDG_CONFIG_HOME/scopegrain/config.json` or `SCOPEGRAIN_USER_CONFIG`;
`none` disables it) from the System view. It is not a free-form JSON
editor: the CLOSED catalog lives in `src/core/global-config-edit.mjs`,
validates with `validateUserConfig` and NEVER reads or writes a workspace
configuration. Editable: `locale`, `hosts` (non-empty known-host list
without duplicates), `methodology` and `preferences.style` /
`preferences.model`. Excluded and declared: `schemaVersion`, `versioning`,
`analytics.projects`, workspace/paths and every key the contract does not
allow (verification, approvals, journal, catalog, personal). Writes use
CAS on the sha256 of the current bytes (sha256 of empty bytes when the
file does not exist yet), a verified lock, a backup under
`<paths.state>/global-config-backups/` and exclusive temp + rename. Same
preview/apply flow on `PUT /api/global-config`: `{field, value}` ->
`{mode:"dry-run", current, proposed, digest, changed, ...}` without
writing; with `expectedDigest` -> `{mode:"applied", previous, current,
digest, backup, ...}`. Without the flag, PUT answers 403 `WRITE_DISABLED`;
when the global config is disabled the API reports `available:false` and
answers 403 `USER_CONFIG_DISABLED`.

With any of the four write opt-ins, the PUT additionally requires the random
per-startup token in the `X-Scopegrain-Write-Token` header (BAJA-1 of
audit 425): no header answers 403 `WRITE_TOKEN_REQUIRED`, a wrong token
403 `WRITE_TOKEN_INVALID`; in both cases nothing is written, and the CAS
still applies after the check. How each client obtains it: the SPA
fetches it same-origin from `GET /api/write-token` before previewing or
saving (that endpoint passes the same loopback Host/Origin guard and never
grants CORS, so a page on another loopback port cannot read it); a
non-SPA client takes it from the `writeToken` field of the `view`
startup JSON on stdout, or from `api.writeToken` on the
`createApiServer` handle — the same value on all three channels, stable
for the whole life of the `view` process (supervised respawns do not
rotate it). Threat model: the token stops browser pages on other
loopback ports (e.g. someone else's dev server) from firing the PUT
blindly on the strength of the origin guard alone; a local non-browser
process can read the endpoint or the startup JSON, but it already has
direct access to the files on disk. It is still not multi-user
authentication: the loopback bind remains the boundary.

Own server bounds (BAJA-3): header timeout 10 s, request timeout 30 s,
keep-alive 5 s and at most 64 connections (`SERVER_*` constants in
`src/api/server.mjs`), instead of the Node defaults (60 s / 300 s /
unbounded) meant for public servers; a legitimate loopback client
finishes in milliseconds, and a stalled or slow-drip client stops
holding the socket at those deadlines. No response shapes change.

`view` starts the loopback API and, when the viewer build ships with the
package (`viewer/dist`), mounts it same-origin: `/` serves the SPA with
`index.html` fallback for client paths, hashed assets under `/assets/`
are cache-immutable, and traversal escapes are rejected. Without a build
present the API alone still answers under `/api`. At startup, `view`
warns in its stdout JSON output (`viewerBuild.status` and, when the
build is missing or `viewer/src` is newer than `viewer/dist/index.html`,
a `warning` field with the exact `npm run build:viewer` command); the
warning never blocks the API and nothing is built automatically.

Started from the module:

```js
import { createApiServer } from './src/api/server.mjs';

const api = createApiServer({
  project: 'C:/path/to/project',   // explicit project root (required)
  config: '.scopegrain/config.json', // optional project-relative override
  host: '127.0.0.1',               // default; loopback only
  port: 7731,                      // default; 0 = ephemeral
});
const { host, port } = await api.listen();
// ... await api.close();
```

`createApiServer` resolves the context eagerly, so a bad project or config
fails before the socket opens. The host must be the literal `127.0.0.1`
or `::1`; `localhost`, `0.0.0.0`, `::` and any other name throw
`INVALID_HOST` before
binding. The workspace binding used by journal and capture endpoints is
the same all-areas grant the local CLI uses.

Viewer (development):

```powershell
cd viewer
npm install
npm run dev          # http://127.0.0.1:5173, /api proxied to the API
```

The Vite dev server proxies `/api` to `VITE_API_TARGET`
(default `http://127.0.0.1:7731`), so no CORS is needed or granted.
`npm run build` typechecks (`tsc --noEmit`) and emits `dist/`; `npm run
typecheck` runs the type gate alone.

## Endpoints

All responses are JSON. Errors use `{error:{code,message}}` with matching
HTTP status: `*_NOT_FOUND` 404,
`INVALID_*`/`UNKNOWN_*`/`PATH_OVERLAP`/`PATH_COLLISION`/`RESERVED_PATH`/
`OUTSIDE_ROOT` 400,
`*_MALFORMED`/`*_DRIFT`/`DOCUMENT_TOO_LARGE` 422,
`SCOPE_DENIED`/`WRITE_DISABLED`/`WRITE_TOKEN_REQUIRED`/
`WRITE_TOKEN_INVALID`/`USER_CONFIG_DISABLED` 403, `*_CONFLICT`/`WORKSPACE_STALE` 409,
anything else 500. The bare `MALFORMED` code (invalid UTF-8 in a worklog)
is 422 as well. Non-GET methods on any path return 405 (PUT to the
catalog endpoint without `--allow-write`, to `/api/config` without
`--allow-config-write`, to `/api/data` without `--allow-data-write` or to
`/api/global-config` without `--allow-global-config-write`
returns 403 `WRITE_DISABLED`);
unknown paths 404; unknown query parameters 400.

| Endpoint | Payload |
| --- | --- |
| `GET /api/health` | `{status, api, schemaVersion, serverTime, startedAt, stamp, stale, reloadMode}` |
| `GET /api/workspace` | project summary (including the closed `experimental.viewer.repo` opt-in), workspace descriptor (or `null` when not enrolled), store counts, areas |
| `GET /api/tasks?limit=&offset=&order=` | task summaries + `malformed[]` + `total` (paginable valid records) + `truncated`/`scanTruncated` |
| `GET /api/tasks/:id` | full task record (`contract`/`authorContext` capped) |
| `GET /api/tasks/link-suggest` | candidate edges the registry lacks (plan-DAG gaps, similar titles): `{sourceId, targetId, kind, reason, evidence, sourceRevision, sourceTitle, targetTitle}` - read-only, applied via `task link --apply`; the Map view lists them |
| `GET /api/tasks/:id/doc` | rendered task document (`<paths.tasks>/<uuid>.md` via `task doc`) or `doc: null` |
| `GET /api/plans` | plans + per-task readiness (or `readinessError`) + `malformed[]`; opt-in `?limit=&offset=` pagination with `total`/`truncated`/`scanTruncated` (no params: legacy full list) |
| `GET /api/plan-docs` | plan file listing (`<paths.plans>/*.md`: name, bytes, updatedAt); opt-in `?limit=&offset=` pagination with `total`, `truncated` (has-next-page) and `scanTruncated` (scan cap, 501) as separate fields; no params: full scanned list |
| `GET /api/plan-docs/:name` | plan file contents (`*.md` slug resolved inside the plans dir) |
| `GET /api/plans/:key` | plan document + readiness + execution `waves` + persisted `runState`; per-section derived failures in `readinessError`/`wavesError`/`runStateError` (the detail still opens) |
| `GET /api/plans/:key/status` | derived lifecycle status + `runState` (`runStateError` when the run record cannot be read); API-only route with no viewer consumer (decision `be411e22`; the detail uses `/api/plans/:key`) |
| `GET /api/graph/files?limit=&offset=` | Meta→Plan→Task graph crossed with the structure index: per-task declared (`scope`, `steps[].files`) and recorded (progress/activity `files`) paths; `indexed:null`/`matched:null` mark absent data, `index.present:false` when no index; `scanTruncated` is always `false` (the task list has no scan cap; shape parity with `plans`); a worklog with invalid UTF-8 answers 422 `MALFORMED` |
| `GET /api/artifact-docs?kind=` | loose `.md` documents per kind (canonical + legacy `.scopegrain/<kind>/` dirs): name, title, status, date, bytes; `truncated`/`total` when a directory scan exceeds 501 |
| `GET /api/artifact-docs/:kind/:name?dir=` | artifact document contents (`*.md` slug bounded to the kind's dirs); optional `dir` (one of the kind's dirs, from the listing entry) disambiguates equal names in canonical/legacy dirs; without `dir`, first match |
| `GET /api/artifacts?kind=&limit=&offset=&order=` | `kind` required, one of `spec design migration report research decision lesson handoff review` |
| `GET /api/artifacts/:kind/:id` | artifact document (`body` capped) |
| `GET /api/journal/operations?limit=&offset=&order=&archived=` | operation summaries: `state`, `eventCount`, `sourceKinds`, `recordIds`; `archived=1` lists `journal/archive/operations` instead of the live ones (any other value: 400 `INVALID_QUERY`) |
| `GET /api/journal/operations/:id` | full intent with events + recovery receipt + `commitConfirmedAt` (commit confirmation instant, `null` when the record does not carry it) |
| `GET /api/journal/pending?limit=&afterSequence=` | committed/prepared events without remote ack (journal outbox), sequence-cursor paged: `{pending, nextAfterSequence}`; the Journal view lists them with a loaded count (`+` when more pages exist) |
| `GET /api/journal/operations/:id/events/:eventId/snapshot` | bounded content of one event's snapshot, resolved only inside the journal by `(operationId, eventId)` and hash-verified (`readJournalSnapshot`): `{content, contentType, encoding, truncated, bytes, servedBytes, maxBytes=262144}`; past the cap it serves a prefix with `truncated:true` and the real totals; JSON/UTF-8 as `utf8`, binary as `base64` `application/octet-stream`; malformed ids 400 `INVALID_ID`, unknown or cross-operation event/operation 404 `JOURNAL_NOT_FOUND`, ref outside `journal/snapshots` 422 `JOURNAL_SNAPSHOT_REF_INVALID`, tampered blob 422 `JOURNAL_SNAPSHOT_MISMATCH`; the Journal view shows it on demand in the operation detail |
| `GET /api/captures?limit=&offset=&order=` | per-capture `status` + `ownershipConfirmed` + scoped record or error; the Proposals view filters by `category` over the loaded set (rule proposals are captures with `category='rule'`) |
| `GET /api/notes?q=&limit=` | the project's proven notes (same core reader as the CLI, `createNoteStore`): `{notes:[{id,title,body,bodyTruncated,tags,createdAt,scope:{areaIds}}], malformed[], truncated}`; optional `q` searches title/body/tags case-insensitively (blank → 400 `INVALID_QUERY`), `limit` is 1..500 (default 200) and `truncated` declares the cut; `body` is capped at 16384 chars with `bodyTruncated` as the sole signal. Read-only: no write route exists |
| `GET /api/memory?log=&tail=&archives=` | bounded JSONL worklogs (`lessons`, `outcomes`, `progress`, `activity`): `{log, entries, malformed}`; `archives=1` includes archived segments; a worklog with invalid UTF-8 answers 422 `MALFORMED` (not 500) |
| `GET /api/checklists` | reviewer-owned verification checklists bound to tasks (`{checklists, malformed, truncated, scanTruncated}`), with items and per-status counts; `?limit=&offset=&order=` pagination |
| `GET /api/constitution` | project constitution (`{constitution}`: principles, complexity and history) or `{constitution: null}` when not adopted |
| `GET /api/active-task` | active-task pointer resolved from `SCOPEGRAIN_TASK` or the persisted file: `{task, source}` (`source`: `env`\|`file`\|`null`); when the pointer fails, `task: null` plus a declared `error` |
| `GET /api/goals` | project goals + linked tasks and completion progress; `truncated` (bool) and `tail` (1000) report whether the read window covers `goals.jsonl` |
| `GET /api/goals/:id` | single-goal rollup (goal, linked tasks, counts, percentage, plans and health); API-only route with no viewer consumer (decision `be411e22`; the Goals view uses `/api/goals`) |
| `GET /api/metrics` | aggregates by state/backlog/priority/type/disposition and verification; terminal `outcomes` (coverage, reworks, duration, estTok, real tokens), `verifyRuns` (verify-run durations per approved command: p50/p95, samples, declared coverage and deviation from `scripts/verify-timing-baseline.json`, read-only), declared `sessionConsumption` and `retentionSignals` (local retention signals derived on read: issues→results conversion, repeated teams, retention by host and measured default cost; each section declares `status` ok/empty and `limits`, and the `privacy` block declares `localOnly:true`, `externalTelemetry:false` and `automaticUpload:false`); when the server process received the CLI surface catalog, adds `surfaceUsage` (the same report as `metrics --usage`: window, coverage, `cli`/`mcp`/`unknown` and limits) |
| `GET /api/reports` / `GET /api/reports/:name` | `<stamp>-status.json` snapshots saved by `report save`, where `<stamp>` is the canonical ISO instant with `:`/`.` → `-` in fixed width (`YYYY-MM-DDTHH-MM-SS-SSS-Z`); only stamps that are real dates are snapshots, so name order is chronological by construction. Other co-resident `.json` files in `paths.reports` (UUID `kind=report` artifacts, evidence dumps) count toward `foreignCount`, never `malformed`; `malformed` is reserved for real snapshot corruption (non-regular `*-status.json`, a name that is not a valid CLI stamp — e.g. `zzz-status.json` — or unreadable JSON) |
| `GET /api/sessions` / `GET /api/sessions/:id` | bounded sessions + `resumeContext` (linked task, budget bar, CLI resume command) |
| `GET /api/approvals` / `GET /api/approvals/:id` | HITL approval queue and answer/revocation detail |
| `GET /api/catalog` | workspace resource catalog and hash verification |
| `GET /api/catalog/:kind/:id` | projected file body of a catalog entry (confined to configDir, bounded, `sha256` included); resolves aliases; `writable` reports whether PUT is enabled for this doc. `?locale=xx` serves the display variant at `resources/i18n/<locale>/<entry.path>` when it exists: it resolves against the harness install root (falling back to the project's `resources/i18n`) so an installed project without `resources/` still receives the translation (read-only, `writable:false`); the response `doc.locale` reports which language was served |
| `PUT /api/catalog/:kind/:id` | projected file edit, only with `--allow-write` and the `X-Scopegrain-Write-Token` header: `{content, expectedSha256}` → `{kind,id,path,sha256,applied}`; CAS 409 `WRITE_CONFLICT`, 403 `WRITE_DISABLED`/`WRITE_TOKEN_REQUIRED`/`WRITE_TOKEN_INVALID` |
| `GET /api/config` | CLOSED catalog of editable project-configuration fields with their current value, `digest` (sha256 of the current bytes), `writable` (whether the server started with `--allow-config-write`) and `excluded[]` (dangerous fields declared with their reason); read-only |
| `PUT /api/config` | governed edit of one catalog field, only with `--allow-config-write` and the `X-Scopegrain-Write-Token` header: `{field, value}` → preview `{mode:"dry-run", current, proposed, digest, changed}` without writing; `{field, value, expectedDigest}` → `{mode:"applied", previous, current, digest, backup, changed}` with CAS 409 `WRITE_CONFLICT`; invalid field/value 400, 403 `WRITE_DISABLED`/`WRITE_TOKEN_REQUIRED`/`WRITE_TOKEN_INVALID` |
| `GET /api/global-config` | CLOSED catalog of user-level global onboarding defaults: `path`, `source` (`env`/`xdg`/`default`/`disabled`), `available`, `exists`, `digest` (sha256 of the current bytes; sha256 of empty when missing; `null` when disabled), `writable` (whether the server started with `--allow-global-config-write`), editable fields (`locale`, `hosts`, `methodology`, `preferences.style`, `preferences.model`) with their current value and declared `excluded[]`; never reads or writes a workspace configuration; read-only |
| `PUT /api/global-config` | governed edit of one global catalog field, only with `--allow-global-config-write` and the `X-Scopegrain-Write-Token` header: `{field, value}` → preview `{mode:"dry-run", current, proposed, digest, changed}` without writing; `{field, value, expectedDigest}` → `{mode:"applied", previous, current, digest, backup, changed}` with CAS 409 `WRITE_CONFLICT`; invalid field/value 400, 403 `WRITE_DISABLED`/`WRITE_TOKEN_REQUIRED`/`WRITE_TOKEN_INVALID`/`USER_CONFIG_DISABLED`, 422 malformed or oversized global config; a workspace is never modified |
| `GET /api/data` | CLOSED catalog of editable data fields (fields, per-field mechanism - `digest` or `revision` -, options, closed `task-meta` keys), current context.md state (existence, bytes, digest, bounded content) and `excluded[]` declared with its reason; `writable` reports whether the server started with `--allow-data-write`; read-only |
| `PUT /api/data` | governed edit of ONE catalog field, only with `--allow-data-write` and the `X-Scopegrain-Write-Token` header: `{field, target?, value}` → preview without writing; with `expectedDigest` (context.md/note) or `expectedRevision` (task) → applies under CAS. 403 `WRITE_DISABLED`/`WRITE_TOKEN_REQUIRED`/`WRITE_TOKEN_INVALID`, 400 invalid field/value/body, 409 conflict or stale revision, 422 malformed or oversized context.md |
| `GET /api/write-token` | the per-startup token the opt-in PUTs require (`{writeToken}`, same value as the `writeToken` field of the startup JSON); without any write opt-in (`--allow-write`, `--allow-config-write`, `--allow-data-write`, `--allow-global-config-write`) → 403 `WRITE_DISABLED` |
| `GET /api/rules` | rules index (snapshot, mounted and local overlay): `{id, status, origin, category, activation, enforcement, path}` hydrated from verified bytes; a rule whose meta fails closed lands in `malformed` with its code - it never fabricates a status. The Catalog view's Rules panel renders it and links proposals to the Proposals inbox |
| `GET /api/verify` | discovered and approved verification commands |
| `GET /api/vantadb` | VantaDB enrollment status (never spawns binary) |
| `GET /api/workflow` | canonical state machine and allowed transitions |
| `GET /api/repo?limit=` | read-only GitHub status through `gh` for the experimental GitHub view: PRs, issues and workflow runs with their aggregates (`prsOpen`, `issuesOpen`, `runsFailing`, `runsInProgress`, last run) and per-command declared `errors[]`; `limit` 1..100 (default 30) bounds each section; `available:false` when `gh` is not installed; no `gh api`, no writes and no token exposure |

`outcomes.estTok` (per terminal task) declares `estimatedTokens`, `estimator`
(`utf8-bytes/4`), `basis` (`latest-snapshot-bytes`), `documents` and
`supersededSnapshots`: it sums the bytes of the newest verified version of
each journal document (key `sourceKind:recordId`) instead of counting every
snapshot, so N commits of the same record never inflate the figure;
`documents` reports how many distinct documents the window covers and
`supersededSnapshots` how many snapshots were replaced (events minus
documents). The estimate is lower than the previous `snapshot-bytes` basis
and remains a local heuristic, never the host tokenizer count. The
`outcomes.estTok` aggregate on `GET /api/metrics` summarizes those
estimates as `total` and `p50`.

`surfaceUsage` (optional) appears only when the `view` server was started
from the CLI with the surface catalog available: it is the same report as
`metrics --usage` over the default window, derived only from already
recorded signals (worklogs, gate decisions and journal operations), with
no new telemetry and no writes. A zero row means no attributed signal,
not proven non-use; `limits` declares the known attribution biases.
Embedders that call `createApiServer` without a catalog keep the previous
payload without the key.

`verifyRuns` (always present) aggregates the durations of the
`<paths.state>/verify-runs/*.json` artifacts per approved command in the
verification store: `samples`, `durationMs.p50/p95/last`, `pass/fail/error`
counts and a read-only comparison against `scripts/verify-timing-baseline.json`
(`threshold = max(baseline × multiplier, baseline + slack)`; status `ok`,
`regression`, `undeclared` or `no-samples`). Declared coverage counts
approved commands with/without runs and valid, malformed, unmatched or
truncated artifacts; missing data stays `null` and is never invented. The
Metrics view renders the table and thresholds.

`retentionSignals` (always present) is the internal/local retention signal
surface derived only from already recorded state, with no external
telemetry and no automatic upload (`privacy.localOnly:true`,
`externalTelemetry:false`, `automaticUpload:false`). Every section carries
`status` (`ok` or `empty`), `limits` with stable codes and no invented
figures:

- `conversion`: every live task is an issue; a result is a task in `CLOSE`
  with the canonical close measure `ok` (every check passes and the review
  verdict is `approve`). `conversionRate = results / issues` and
  `outcomeRate = results / (results + resultsFail)`, both `null` without a
  denominator.
- `repeatedTeams`: repeated-team proxy; counts non-empty author contexts
  (`authorContext`) appearing across 2+ tasks and tasks with a distinct
  reviewer context. No authenticated team or account identity exists: these
  are free-text labels.
- `hosts`: per-host activity read only from host-tagged gate decisions
  (`gate-decisions.jsonl`, live and archived). Configured hosts come from
  `config.hosts`; `activeDays` counts distinct UTC days and `returning`
  requires >= 2 days (`thresholds.returningMinActiveDays`). A configured
  host with zero decisions is "no recorded activity", never proven non-use;
  decisions without a host are counted in `untaggedDecisions`.
- `defaultCost`: measured default-cost proxies already on record: terminal
  outcome snapshot estimate (`utf8-bytes/4`, `total` and `p50`), session
  tokens separated by posture (`declared` vs `estimated`) and observed
  context bytes from the opt-in OpenCode log when the payload carries
  `surfaceUsage`. No observed LLM billing exists locally, so no figure is
  labeled `real`.

Per-signal limits and the privacy contract live in
[internal/en/retention-signals](../internal/en/retention-signals.md).
Archived tasks are excluded from conversion and contexts to keep the
metrics read bounded; the "Local retention signals" panel renders inside
the Metrics view.

Journal operation `state` values: `committed`, `prepared` (unconfirmed),
`abandoned`. Capture `status` values:

| status | meaning |
| --- | --- |
| `proved` | sidecar canonical + committed two-event operation + current bytes equal the snapshot |
| `drifted` | current source bytes differ from the proved snapshot (`CAPTURE_SOURCE_CHANGED`) |
| `unconfirmed` | owning operation is not committed (`CAPTURE_NOT_COMMITTED`) |
| `unproved` | no ownership proof found (`CAPTURE_NOT_FOUND`) |
| `malformed` | proof or record failed validation (`CAPTURE_MALFORMED`) |
| `error` | any other read failure |

### Notes

`GET /api/notes` exposes the read half of the proven note store
(`<paths.memory>/notes`, the same `createNoteStore` the `scopegrain note create`
CLI uses): each note comes back as
`{id, title, body, bodyTruncated, tags, createdAt, scope:{areaIds}}`, with
`malformed[]` for unproven files (never adopted) and `truncated` when
`limit` cuts the page.

- `q` (optional): case-insensitive text search over title, body and tags.
  A blank `q` is 400 `INVALID_QUERY`, never a silent full list.
- `limit` (optional): 1..500, default 200. As in every other list, an
  out-of-range or non-numeric value is 400 `INVALID_QUERY`.
- `body` is capped at 16384 characters (`maxBodyChars`) with the
  `[truncated by api]` marker; `bodyTruncated` is the client's signal.
- It requires an enrolled workspace (404 `WORKSPACE_NOT_FOUND`). This route
  is read-only: correcting a note is the `note` field of `PUT /api/data`
  (a superseding creation, never a mutation) when the server starts with
  `--allow-data-write`; ordinary creation stays in the CLI/MCP.

The Memory view's "Notes" panel consumes this endpoint with a debounced
search box, the note list (title, body excerpt, tags, date and copyable
id) and empty/loading/error states. It adds no new navigation view.

## Static mount, CSP and theme

The viewer's static mount serves `viewer/dist` with a strict CSP:
`default-src 'self'`, `script-src 'self'` (no inline scripts, no
`eval`), `style-src 'self' 'unsafe-inline'`, `img-src 'self' data:`,
`frame-ancestors 'none'` and `base-uri 'none'`. Only content-addressed
assets under `assets/` are cached immutably; `index.html` and other
root entries (such as `/theme-boot.js`) use `no-store` so a new build is
picked up immediately.

The initial theme (light/dark/system, with dark as the product default)
is applied before first paint by an external same-origin classic script,
`/theme-boot.js`, copied from `viewer/public/theme-boot.js` by Vite and
loaded in `<head>` before the application module. There is no inline
`<script>`: loading the page records no CSP violations and the stored
theme does not flash. The script mirrors `initialTheme()` in
`viewer/src/lib/theme.ts` and a parity test pins both decisions.

### Read performance

Hot read-only endpoints share the process scan cache (`createScanCache`): a
cheap directory/file fingerprint plus a 12 s TTL backstop, so an atomic write
(directory mtime or entry names) invalidates immediately and an in-place edit
surfaces at most one TTL later. `/api/journal/operations`,
`/api/journal/pending` and `/api/vantadb` now use that cache; the journal
kernel also resolves/validates the workspace binding once per read call
(previously once per event, ~3 ms each on Windows) and reads the journal head
once per batch. Archived plan members resolve through a stat-signature cached
manifest and parsed-record cache, so derived plan status does not re-read the
~878 KB manifest for every member.

Reference budget measured locally on the real reference corpus (48-53 active
tasks, 20 plans, 139 journal operations, 137 pending) through
`createApiQueries`; first call is cold, warm reuses the cache:

| Route | Before (2026-12-31 smoke) | Measured now (cold / warm) | Budget |
| --- | --- | --- | --- |
| `/api/metrics` | 3,390 ms | 660 ms / 25 ms | <= 1,500 ms cold, <= 100 ms warm |
| `/api/journal/operations?limit=5` | 944 ms | 86 ms / 19 ms | <= 500 ms cold, <= 100 ms warm |
| `/api/journal/pending?limit=5` | 624 ms | 274 ms / 20 ms | <= 1,000 ms cold, <= 100 ms warm |
| `/api/vantadb` | 779 ms | 267 ms / 16 ms | <= 1,000 ms cold, <= 100 ms warm |
| `/api/workspace` | 370 ms | 283 ms / 5 ms | <= 750 ms cold, <= 100 ms warm |
| `/api/plans` (with archived members) | 197 ms unresolvable | 807 ms / 2 ms | <= 2,000 ms cold, <= 100 ms warm |

Archived-member resolution in `/api/plans` pays one read the first time per
process; later polls (cache TTL/fingerprint) serve the cached scan. The cold
`/api/metrics` cost still includes the verify-runs artifact scan (~0.3 s).
The budget is a local reference ceiling, not a cross-machine promise.

## Bounds

- `limit` defaults to 200, max 500; `offset` is a non-negative integer.
  `order` is `asc` or `desc` (default `desc` = most recent first) on the
  date-ordered paginated lists (`tasks`, `artifacts`,
  `journal/operations`, `captures`, `checklists`, `reports`, `sessions`,
  `approvals`): ordering applies before pagination and entries without a
  known date always sort last. Checklists require canonical timestamps
  (`...sssZ`, the same round-trip as tasks and sessions): a record with
  a non-canonical timestamp (a `+02:00` offset, missing milliseconds)
  lands in `malformed[]` instead of being silently date-ordered.
- `plan-docs`, `journal/operations` and `reports` scans cap at 501
  entries: there, `truncated` means a next page is reachable via
  `limit`/`offset` and `scanTruncated` means the scan itself was capped
  (records unreachable by offset). The JSON-store lists (`tasks`,
  `artifacts`, `captures`, `checklists`, `sessions`, `approvals`)
  enumerate every `.json` record in the store — non-record files (e.g.
  task `.md` docs) do not consume the scan — and paginate over the full
  list: `scanTruncated` is `false` and `truncated` marks exactly the
  reachable next page; `tasks` also exposes `total`. `artifact-docs`
  is not paginated: its `truncated` marks the scan cap and `total`
  keeps the real name count.
- Every truncated response is declared in the UI: a suffix next to the
  affected figure or a window note; no per-record cut text is presented
  as whole (`bodyTruncated`, `titleTruncated`, `contractTruncated`,
  `authorContextTruncated`, `summaryTruncated`, `textTruncated`,
  `docTruncated`, `filesTruncated`).
- Artifact `body` truncates at 16384 chars with `[truncated by api]` and a
  `bodyTruncated` flag; capture `summary` at 4096; task `contract`/
  `authorContext`/`title` at 2048.
- Malformed entries are surfaced in `malformed[]` (`file` + `{code,
  message}`), never silently dropped - same contract as `listTasks`.
- Request URIs over 4096 bytes return 414. Request bodies are only read
  on the opt-in PUT channels (catalog, configuration and data): bounded JSON
  (`maxDocumentBytes` plus a
  small envelope allowance; over → 422); every other request never reads
  a body.

The API reads only inside the configured store paths
(`paths.tasks/plans/reports/research/decisions/memory/state`); no dynamic
filesystem access derives from request input beyond UUID/slug validation.

## Non-goals

- No writes beyond the bounded opt-in channels: catalog-document edits
  (`--allow-write`), safe project-config fields (`--allow-config-write`),
  governed project data (`--allow-data-write`) and user-level global
  onboarding defaults (`--allow-global-config-write`, which never touches
  a workspace); nothing else mutates.
  No recovery actions, ack submission or previews.
- No authentication, authorization or multi-user isolation. The loopback
  bind is the entire access boundary; the API is not a production host.
- No websockets or push - the viewer polls/refreshes.
- No adoption of plausible files: reads go through the same strict
  getters/ownership proofs as the CLI; malformed stored data surfaces as
  errors, not guesses.
- Workspace-scoped endpoints (`journal`, `captures`) return
  `WORKSPACE_NOT_FOUND` (404) on unenrolled projects; `/api/workspace`
  still answers with `workspace: null`.

## UI capabilities (what a user can and cannot do)

The viewer is **read-only by default** (loopback-only, no authentication): its only writes are the governed project-configuration, global user-configuration (onboarding defaults) and project-data editors in the System view, and only when the API starts with `--allow-config-write`, `--allow-global-config-write` or `--allow-data-write`; catalog resources are edited from the CLI. It supports instant **English / Español** language switching from the top bar (100% parity) and a light/dark/system theme. The default navigation groups 18 views; the experimental GitHub/Repo view (19th) stays hidden unless `experimental.viewer.repo: true` and the `/api/repo` endpoint remains read-only available.

### What users CAN do across the 18 default views

| View | Inspected data & interactions |
|---|---|
| **Summary** | Day panel: open tasks by state, blocked work, pending approvals, health, recent activity and plans; project identity and store counts. |
| **Domains** | Compact per-domain status with shortcuts: tasks, plans, goals, governance, sessions, approvals, journal, artifacts, proposals, memory, reports, map, metrics, catalog and system. |
| **Tasks** | Combined filters (text, state, backlog, priority, type, disposition); full task detail with contract, methodology assessment (`request`, `authorization`, `understanding`, `uncertainty`, `risk`, `continuity`, `evidence`), verification, review, steps, dependencies, notes, history and rendered Markdown doc. |
| **Board** | Kanban derived from the lifecycle-state records: one column per state, cards capped per column and a move proposal validated against the allowed transitions (the proposal prints the command; the viewer never writes). |
| **Plans** | Semantic DAG plans (status, progress %, `specId`/`designId`, `appetite`, `cynefin`, per-task readiness, dependencies, clickable wave task chips, persisted `runState` checkpoints) and rendered Markdown plan files (`*.md`). |
| **Goals** | Open/achieved/dropped goals, horizon, progress bars and clickable linked tasks per goal. |
| **Governance** | Active task, project constitution and reviewer checklists with each item's state (icon + word, never color alone). |
| **Sessions** | Bounded operation-budget sessions; detail card includes `resumeContext` (linked task state/refs, budget progress bar, last action, exact `session resume` CLI command). |
| **Approvals** | HITL digest-bound approval queue, scoped paths and answer/revocation history. |
| **GitHub (`Repo`)** | **Experimental and hidden by default**: shown only with `experimental.viewer.repo: true` in `.scopegrain/config.json` (19th view). Depends on external `gh`; shows an experimental notice and reads repository status in read-only mode: PRs, issues, workflow runs and aggregates; per-section errors declared. No writes, no `gh api` and no tokens. |
| **Journal** | Journal operations (`committed`/`prepared`/`abandoned`), event lists, hashes and recovery receipts. |
| **Artifacts** | Per-kind tabs (`spec`, `design`, `migration`, `report`, `research`, `decision`, `lesson`, `handoff`, `review`) covering both structured JSON artifacts with bindings and Markdown documents. |
| **Proposals** | Selective capture notes with ownership proof status (`proved`, `drifted`, `unconfirmed`, `unproved`, `malformed`) and area scopes. |
| **Memory** | JSONL worklogs (`progress`, `lessons`, `outcomes`, `activity`) with commit and task links, plus a read-only Notes panel with search over the project's proven notes. |
| **Reports** | Historical status snapshots saved via `report save` (legacy alias; the canonical report is `outcome create` / report V2). |
| **Map** | C0 lifecycle funnel (`PLAN → ACT → VERIFY → COLLATERAL → EVALUATE → REVIEW → ACCEPT → CLOSE` + `RESEARCH`/`STALL`/`ABANDON`) and SVG task dependency map. The `N of M tasks linked` counter counts active tasks only; archived plan members stay visible in their plan DAGs and are reported on a separate line. |
| **Metrics** | Store breakdowns by state/backlog/priority/type/disposition, verification rates, local retention signals (issues→results conversion, repeated teams, retention by host and measured default cost, with visible empty states and limits) and read-only surface usage when the API delivers it. |
| **Catalog** | Projected workspace resources (commands, agents, skills, rules, references, prompts, profiles) and hash integrity. Read-only: it lists and searches every resource; to edit, locate the file with `scopegrain catalog show` and edit it from the CLI. |
| **System** | Human operator essentials, live C0 workflow state machine, VantaDB enrollment status, approved/discovered verification commands and, with the opt-in API, the governed project-configuration editor (safe fields with preview and confirmation; dangerous fields are listed as non-editable), the governed global user-configuration editor (only onboarding defaults allowed by the contract, never touching workspaces; excluded keys declared) and the governed project-data editor (owner context.md with a diff, note correction through `supersedes`, task disposition/priority/backlog/metadata; everything previewed, CAS-checked and confirmed, with non-editable surfaces declared). |

### What users CANNOT do from the UI (and the CLI/MCP equivalent)

| Mutating action | Why it is outside the UI | CLI / MCP equivalent |
|---|---|---|
| Create or transition tasks | Transitions enforce CAS, evidence and methodology gates | `scopegrain task create` / `scopegrain task transition` |
| Create plans or persist wave checkpoints | Writes require explicit `--apply` | `scopegrain plan create --apply` / `scopegrain plan run KEY --apply` |
| Answer HITL approvals | Answers bind content digests and explicit actors | `scopegrain approval answer --apply` |
| Approve or run verification commands | Manual whitelist execution, never triggered from a browser | `scopegrain verify approve --apply` / `scopegrain verify run ID` |
| Activate hosts, hooks, VantaDB or recover journal | Privileged workspace mutations | `host activate`, `hooks install`, `vantadb setup`, `journal recover` |
| Edit hosts, versioning, methodology or free-form configuration JSON | Outside the editor's closed catalog: an arbitrary JSON document is never written | `scopegrain init` (reconfiguration) or a reviewed manual edit |
| Change a task's state/lifecycle or evidence, delete project data, or move/rename/delete `context.md` | The data editor only covers the closed catalog and never offers transitions or deletion: evidence is bound to the approval digest and transitions pass their gates | `scopegrain task transition`, `verify`, the review flow, or a reviewed manual edit by the owner |

## Screenshots and recorded walkthrough

Verified in headless Chromium (1440×900 desktop & 390×844 mobile, 0 console/page/HTTP errors, 0 horizontal overflow):

> **Pending recapture:** these `docs/assets` images (and the walkthrough
> video) predate the 2026-12-16 viewer redesign and do not show the
> "grano" visual system or the current views (18 default plus the opt-in experimental GitHub/Repo view). They are kept as
> historical reference until recaptured in a browser; they have not been
> deleted.

- Full walkthrough video (EN + ES): [`../assets/viewer-walkthrough.webm`](../assets/viewer-walkthrough.webm)
- Summary (EN): ![Summary EN](../assets/viewer-workspace-en.png)
- Tasks & detail (EN): ![Tasks detail EN](../assets/viewer-task-detail-en.png)
- Goals & linked tasks (EN): ![Goals EN](../assets/viewer-goals-en.png)
- Session context & resume handoff (EN): ![Sessions EN](../assets/viewer-session-detail-en.png)
- Lifecycle funnel & dependency map (EN): ![Graph EN](../assets/viewer-graph-en.png) — the graph is the structure; the view is called Map.

## Accessibility (WCAG 2.2)

Condensed checklist from the viewer audit (G23). Claims reflect what the
tests and code cover; they do not replace a manual screen-reader audit:

| Criterion | Status and evidence |
| --- | --- |
| Contrast (1.4.3/1.4.11) | Color tokens with computed AA contrast documented in `viewer/src/index.css` (text ≥4.5:1, components ≥3:1 in light and dark). |
| Keyboard and focus (2.1.1/2.4.3/2.4.7) | Tab navigation moves focus to the view heading (`App.test.tsx`), roving tabindex in lists, global `:focus-visible` and skip link. |
| Accessible names (2.5.3) | The task-doc trigger includes its label plus the visible bytes/date (`TaskDetailPanel.test.tsx`); `CopyValue` names the copied object. |
| Forms and labels (1.3.1/3.3.2) | Governed editor fields carry translated `label`/`aria-label` (`ProjectDataEditor`, `ProjectConfigEditor`, `GlobalConfigEditor`). |
| Target size ≥24 px (2.5.8) | Interactive controls use a minimum 24 px height (button/input `h-*` scale). |
| Reduced motion (2.3.3) | Global `@media (prefers-reduced-motion: reduce)` guard neutralizes animations and transitions. |
| Reflow at 200% (1.4.10) | Header and views use wrapping layouts; 320 px reflow and 200% zoom are verified manually in a browser (visual recapture pending). |
| Errors and i18n (3.3.1) | `ErrorBox`/`ErrorBoundary` with retry action; ES/EN dictionaries with key parity and glossary terms (`i18n.test.ts`); curated ES resources complete, including `profiles/*.json` and `mcps/*.json`, with overlay parity (`catalogEs.test.ts`) and hash anchors (`cli-mcp-wave-i18n.test.mjs`). |
| Automated check | `axe.test.tsx` (base harness) and `A11ySmoke.test.tsx` (axe smoke across the 18 default views (plus the experimental GitHub/Repo view) with representative fixtures: Summary, Domains, Tasks, Board, Plans, Goals, Governance, Sessions, Approvals, GitHub, Journal, Artifacts, Proposals, Memory, Reports, Map, Metrics, Catalog and System); zero critical/serious violations in jsdom (also zero in minor impacts with the current fixtures). |

## Viewer structure

```text
viewer/
  public/theme-boot.js external theme boot script (CSP script-src 'self')
  src/lib/api.ts       typed client for the API surface used by the viewer
  src/lib/i18n.ts      EN/ES dictionaries with 100% key parity
  src/lib/useApi.ts    loading/error/reload fetch hook
  src/components/ui/   shadcn/ui components
  src/components/      StatusBits, ErrorBoundary, Markdown, PlansCard, viz,
                       ProjectConfigEditor (opt-in config editor),
                       GlobalConfigEditor (opt-in global config editor),
                       ProjectDataEditor (opt-in data editor)
  src/views/           18 default views (Summary, Domains, Tasks, Board,
                       Plans, Goals, Governance, Sessions, Approvals,
                       Journal, Artifacts, Proposals, Memory, Reports, Map,
                       Metrics, Catalog, System) + opt-in experimental
                       GitHub/Repo view (19th)
```
