<!-- translated-from: docs/internal/good-first-issues.md @ 2027-01-01 -->
# Contributor program: `good first issue` candidates

> Creation queue for the owner/lead. **No label or issue has been created on
> GitHub from the repository**: this page leaves each candidate ready to paste
> (title, labels, body with scope, acceptance and verification). It serves
> task 474 (`dbd904fe-9cfd-4384-a378-25183ceeed3a`) and the response policy of
> [`.github/SUPPORT.md`](../../../.github/SUPPORT.md).

## Status, sources and limits

- Cut-off date: 2027-01-01, branch `spike/community-support` (base `1abf21c2`).
- Sources: real open tasks in `.scopegrain/tasks/` (`PLAN` or `STALL` state)
  and observed defects in the
  [viewer and TUI UX smoke](ux-smoke-viewer-tui-2026-12-31.md). No candidate
  invents a problem: each one cites its task record or the documented
  observation with file and line.
- The candidate list reviewed by task 474 (740, 738, 737, 728, 415, 739, 594
  and 386) is stale: on 2027-01-01 all those tasks are in
  `.scopegrain/archive/tasks/` as `CLOSE` or `ABANDON`. They are not reopened.
- `good first issue` criterion (from [CONTRIBUTING.md](../../../CONTRIBUTING.md)):
  bounded to named files and an observable criterion; free of product,
  pricing, licensing or owner decisions; runnable locally without an account
  or network; covered by an existing test lane or an exact command; reviewable
  in one sitting.
- There are **4 clearly starter-level candidates and 1 intermediate one**
  (GFI-5: a mentor is advisable and it may be labeled `help wanted` instead).
  No other open task met the criterion without deciding new scope; the
  excluded ones are listed at the end with their reason.

## Labels to create before opening the issues

The owner must create them on GitHub before applying any (they do not exist
today):

- `good first issue` - used by the
  [`.github/ISSUE_TEMPLATE/good_first_issue.md`](../../../.github/ISSUE_TEMPLATE/good_first_issue.md)
  template and the first-contribution guide in `CONTRIBUTING.md`.
- `help wanted` - useful work that is larger or needs specific context.

Already wired in the templates: `bug` and `enhancement`. The triage labels
`question`, `needs-info` and `duplicate` remain marked "create at activation"
in `SUPPORT.md`.

## Ready-to-open candidates

| # | Proposed title | Labels | Source | Difficulty |
| --- | --- | --- | --- | --- |
| GFI-1 | Viewer: CSP blocks the inline theme script (console error on every load) | `good first issue`, `bug` | task 913 `f587ae6b-c611-457a-b722-2618d4b2b524` | starter |
| GFI-2 | Viewer Map: header mixes plan nodes with active tasks (`253 of 48 linked tasks`) | `good first issue`, `bug` | task 915 `e6221965-f880-4459-8d57-bc1e0503bcc1` | starter |
| GFI-3 | Plans: derived status does not resolve archived tasks (`TASK_NOT_FOUND`) | `good first issue`, `bug` | task 912 `ec1a52b3-d6c6-49fd-8f22-68a4fd3027cd` | starter with mentor |
| GFI-4 | Viewer Reports: show the foreign JSON counter the API already returns (`foreignCount`) | `good first issue`, `enhancement` | 2026-12-31 smoke observation | starter |
| GFI-5 | API: `/api/journal/pending` and `/api/journal/operations` take ~600-950 ms locally | `good first issue`, `enhancement` (or `help wanted`) | task 914 `130965b3-3e7a-4693-97db-152fa01ea21d` (slice) | intermediate |

### GFI-1 - Viewer: CSP blocks the inline theme script

- **Labels:** `good first issue`, `bug`.
- **Source:** task 913 (`f587ae6b-c611-457a-b722-2618d4b2b524`); UX smoke
  defect 2.
- **Body:**

**Task.** `viewer/index.html` serves an inline script (lines 7-31) that
applies the stored theme before the first paint. The `Content-Security-Policy`
header emitted by `src/api/server.mjs` (lines 151-154) declares
`script-src 'self'`, so the browser blocks that script on every load with
`Executing inline script violates ... 'script-src 'self'' ... has been
blocked` (`/`, line 7). The stored theme is not applied before the first paint
and the console shows a permanent error. Observed in the UX smoke
(`docs/internal/ux-smoke-viewer-tui-2026-12-31.md`, defect 2).

**Why this is a good first issue.** Named files, no product decision or
network; the likely fix is externalizing the script or allowing its hash in
the CSP, and the test asserting the CSP already exists
(`tests/api-server.test.mjs:179,910`).

**Scope.**
- `viewer/index.html` (theme boot script, lines 7-31)
- `src/api/server.mjs` (only the CSP construction, lines 151-154)
- `tests/api-server.test.mjs` (or a new viewer test)
- `docs/viewer.md` and `docs/en/viewer.md` only if the CSP explanation changes

Out of scope: `viewer/src/lib/theme.ts` as the `initialTheme()` reference,
other security headers, and anything outside `viewer/` and the server CSP.

**Acceptance criteria.**
- [ ] The HTML served at `/` loads without a CSP violation in the console.
- [ ] The stored theme (`localStorage['scopegrain-viewer-theme']`) is still
      applied before the first paint, or the declared mechanism keeps its
      documented behaviour.
- [ ] A test checks that the server CSP is consistent with the scripts of the
      served `index.html` (or with the expected theme attribute/class).

**Verification.**

```powershell
node --test tests/api-server.test.mjs
npm --prefix viewer run test -- theme.test.ts
```

### GFI-2 - Viewer Map: header mixes plan nodes with active tasks

- **Labels:** `good first issue`, `bug`.
- **Source:** task 915 (`e6221965-f880-4459-8d57-bc1e0503bcc1`); UX smoke
  defect 4.
- **Body:**

**Task.** The Map header uses `graph.context` (`viewer/src/lib/i18n.ts`):
`{linked}` is `linkedIds.size`, built from all plan DAG nodes plus the task
graph nodes (`viewer/src/views/GraphView.tsx:231-289`), while `{total}` is
`tasksData.tasks.length` (active tasks). On the real corpus it reads
"253 of 48 linked tasks", an impossible ratio, because plans include archived
members (UX smoke defect 4; the underlying plan status cause is task 912 and
is not part of this issue).

**Why this is a good first issue.** It is a presentation fix in one component
and its i18n, with an existing view test
(`viewer/src/views/GraphView.test.tsx`), and it touches neither the API nor
plan status.

**Scope.**
- `viewer/src/views/GraphView.tsx` (`linkedIds` computation and its label)
- `viewer/src/lib/i18n.ts` (`graph.context` or a new key, ES and EN)
- `viewer/src/views/GraphView.test.tsx`
- `docs/viewer.md` and `docs/en/viewer.md` only if they describe that header

Out of scope: resolving archived tasks in `/api/plans/:key/status` (task 912)
or changing the data the API returns.

**Acceptance criteria.**
- [ ] The header never shows a linked count greater than its denominator, or
      it explicitly states that it counts DAG nodes rather than "active
      tasks".
- [ ] The ES and EN wording is consistent and says what is being counted.
- [ ] A test with a fixture where plan nodes exceed the loaded active tasks
      asserts the expected text or counts.

**Verification.**

```powershell
npm --prefix viewer run test -- GraphView.test.tsx
npm --prefix viewer run typecheck
```

### GFI-3 - Plans: derived status does not resolve archived tasks

- **Labels:** `good first issue`, `bug`.
- **Source:** task 912 (`ec1a52b3-d6c6-49fd-8f22-68a4fd3027cd`); UX smoke
  defect 1.
- **Body:**

**Task.** `scanPlanMembers` (`src/core/plans/status.mjs:59-87`) resolves plan
members only through `getTask` (the active store in `src/core/tasks.mjs`), and
`planTaskBreakdown` (`src/api/queries/index.mjs:1139-1180`) repeats that read.
Archived tasks live in `.scopegrain/archive/tasks/`, so 19 of 20 plans in the
real corpus stay in draft: for example
`GET /api/plans/audit-remediation-2026-11-24/status` returns `status: draft`,
`derivedStatus: draft`, `counts.unreadable: 65` (65/65), and the Plans view
shows `preparation unavailable: TASK_NOT_FOUND` (UX smoke defect 1).

**Why this is a good first issue.** The fix is bounded to member resolution
and its regression test; it requires no product decision. It touches
`src/core/**`, so a mentor and the independent review required by
`CONTRIBUTING.md` for core changes are recommended.

**Scope.**
- `src/core/plans/status.mjs` (plan member resolution)
- `src/api/queries/index.mjs` (only the plan member breakdown)
- `tests/plans.test.mjs` or a new regression test in `tests/plans-*.test.mjs`
- Documentation describing the derived status or `unreadable` under `docs/`

Out of scope: changing the archived record format, migrating data, or touching
the viewer.

**Acceptance criteria.**
- [ ] A member present in the archive is resolved as a real member (counted by
      its terminal state), not as `TASK_NOT_FOUND`.
- [ ] If a member cannot be read, it is explicitly reported as unreadable
      without losing the rest of the progress.
- [ ] `/api/plans/:key/status` stops reporting `unreadable` for archived tasks.
- [ ] Regression test mixing active, archived and missing members; the rest of
      the plan tests stay green.
- [ ] Documentation updated if the described behaviour changes.

**Verification.**

```powershell
node --test tests/plans.test.mjs tests/plans-v2.test.mjs tests/plans-v3.test.mjs tests/api-server.test.mjs
```

### GFI-4 - Viewer Reports: show the foreign JSON counter (`foreignCount`)

- **Labels:** `good first issue`, `enhancement`.
- **Source:** 2026-12-31 UX smoke observation (viewer section: "the 219
  foreign JSON files are split into `foreignCount` and do not show as
  malformed; the view does not show the foreign counter").
- **Body:**

**Task.** `GET /api/reports` separates non-report JSON files into
`foreignCount` (`src/api/queries/index.mjs:1721-1755`), but the viewer does
not show it: the `ReportList` type in `viewer/src/lib/api.ts` (lines
1288-1292) does not include the field and `viewer/src/views/ReportsView.tsx`
(lines 45-60) only uses `reports`, `malformed` and `truncated`. The real
corpus holds 219 foreign files that stay invisible to someone looking at the
view.

**Why this is a good first issue.** The API already returns the datum; the
change is a type field, one i18n string and one indicator in a view with its
own test (`viewer/src/views/ReportsView.test.tsx`).

**Scope.**
- `viewer/src/lib/api.ts` (`ReportList` type)
- `viewer/src/views/ReportsView.tsx`
- `viewer/src/lib/i18n.ts` (ES and EN)
- `viewer/src/views/ReportsView.test.tsx` and `viewer/src/lib/api.test.ts`
- `docs/viewer.md` and `docs/en/viewer.md` only if they describe the reports
  view

Out of scope: changing how the API classifies foreign files or adding actions
on them.

**Acceptance criteria.**
- [ ] `ReportList` includes `foreignCount` and the view shows how many foreign
      JSON files are being ignored when the count is greater than zero, in ES
      and EN.
- [ ] With `foreignCount` zero or absent (older payload) no new notice is
      shown.
- [ ] View and type tests cover both cases.

**Verification.**

```powershell
npm --prefix viewer run test -- ReportsView.test.tsx
npm --prefix viewer run typecheck
node --test tests/api-viewer-contract.test.mjs
```

### GFI-5 - API: `/api/journal/pending` and `/api/journal/operations` take ~600-950 ms locally

- **Labels:** `good first issue`, `enhancement` (or `help wanted` if the
  mentor prefers to reserve it).
- **Source:** task 914 (`130965b3-3e7a-4693-97db-152fa01ea21d`), sliced to two
  endpoints; UX smoke defect 3.
- **Body:**

**Task.** In the local smoke, `GET /api/journal/operations?limit=5` took
944 ms and `GET /api/journal/pending?limit=5` took 624 ms. `journalOperations`
walks and summarizes every operation with `listUuidDirs`
(`src/api/queries/index.mjs:1287-1303`) and `journalPending` reads the core
outbox (`:1308-1334`); both rescan on every request. The API already has a
scan cache pattern used by `/api/tasks` (task 549 cache, with invalidation by
real store change; see `tests/api-viewer-cache.test.mjs`).

**Why this is a good first issue.** It is a bounded slice of task 914: two
adjacent handlers, a measured baseline and existing test lanes. It is
intermediate difficulty (cache and invalidation): a mentor is advisable.

**Scope.**
- `src/api/queries/index.mjs` (the two journal handlers and the shared cache
  helper, if added)
- `tests/api-server.test.mjs`, `tests/api-journal-surface.test.mjs`,
  `tests/api-viewer-cache.test.mjs`
- Before/after measurement note in the PR evidence

Out of scope: `/api/metrics`, `/api/vantadb` and `/api/workspace` (they stay
in task 914), and changing the response shape.

**Acceptance criteria.**
- [ ] Repeated reads stop rescanning the whole journal, with invalidation on
      real store change (not a blind TTL that serves stale data).
- [ ] Before/after measurement with the same method (local fetch, first call
      and repeated call) recorded in the PR evidence.
- [ ] Tests for cache hit without changes and refresh after a change; journal
      and API suites green.

**Verification.**

```powershell
node --test tests/api-server.test.mjs tests/api-journal-surface.test.mjs tests/api-viewer-cache.test.mjs
```

## Open tasks that are NOT proposed (and why)

| Task | Reason not to label it `good first issue` |
| --- | --- |
| 914 (rest: `/api/metrics` ~3.39 s, `/api/vantadb` ~779 ms, `/api/workspace` ~370 ms) | Larger scope and performance work across several modules; belongs to `help wanted`, not a first contribution. |
| 916 (`opencode-telemetry` dirties host-roots) | Caused by an OpenCode plugin external to the repository (ignored `.opencode/commands/telemetry-*.md` files); needs a decision about the plugin and a host environment, not a bounded repo change. |
| 695 (measured onboarding) | Requires measurement with real people; not a closed code task. |
| 378 (Crit end-to-end validation) | Deferred and dependent on a human browser session. |
| 377 (Ensemble pilot) | Operational, with owner and environment; not repo code. |
| 702 (retention signals in the viewer) | New feature with a product decision. |
| 868 and 892 (doctor/context performance; quality program) | Broad p1 scope; does not fit one review. |
| 300 (owner's open decisions) | Only the owner can resolve it. |
| 469 and 474 (support channel and this program) | Programs whose external half (enable Discussions, create labels, open issues, validate with a non-author) is the owner's queue. |

## Activation checklist (owner queue, outside the repo)

- [ ] Create the `good first issue` and `help wanted` labels.
- [ ] Open each issue with its title and body from this page using the
      `.github/ISSUE_TEMPLATE/good_first_issue.md` template.
- [ ] Record the created issue numbers in this document and link them from the
      source tasks (912, 913, 914, 915).
- [ ] Remove the pending Discussions note in `SUPPORT.md` once the channel is
      enabled.
- [ ] Record where the first non-author person following `CONTRIBUTING.md`
      gets stuck; the guide is not declared tested until that happens.
