<!-- translated-from: docs/internal/pilots/telemetry-export.md @ 2026-12-11 -->
# Opt-in telemetry export — pilot v1

Tooling status: the pilot-specific exporter
`scopegrain journal export-telemetry` exists. It is offline, aggregated and
create-only. `scopegrain backup` is **not** telemetry and must not be reused
for this purpose.

## 1. What the exporter produces

From the pilot project root, first run the local review without writing:

```powershell
scopegrain journal export-telemetry --project .
```

The dry run prints the complete artifact plus a plan containing `path`,
`bytes`, `createOnly: true` and `readOnly: true`. It does not create or modify
any file. Review the artifact before applying; the participant — not the
owner — decides whether it is exported.

When you approve the content:

```powershell
scopegrain journal export-telemetry --project . --apply
scopegrain journal verify-telemetry .\pilot-export\telemetry-<window>-<digest>.json --fail-on-error
```

`--apply` creates exactly one file at:

```text
pilot-export/telemetry-<window>-<digest>.json
```

`pilot-export/` is in the project root but **outside `.scopegrain/`**. The
aggregation reads `.scopegrain/` without mutating it; the only possible write
is that explicit export artifact. Re-exporting unchanged state produces the
same name and bytes, so it is a no-op. If the existing file differs, the
command exits with `CONFLICT` and never overwrites it.

The artifact embeds its own closed schema and anonymization contract.
`journal verify-telemetry` validates the closed shape offline and recomputes
`contentDigest`; it detects file editing or corruption, but does not
authenticate the participant or prove that the source state was honest.

## 2. Operational allowlist of the artifact

The exporter copies only:

- `project-*`, `workspace-*` and `task-*` pseudonyms derived with truncated
  SHA-256; never raw UUIDs (the per-export salt decision is in section 11);
- workflow states, terminality, revisions, counts and sequences;
- timestamps truncated to UTC hour buckets and relative minute offsets;
- lifecycle events limited to `created`, `transition`, `meta-update`,
  `authorized`, `reassessed` or `other`;
- `FROM->TO` transition pairs, rework counts by origin state and relative
  duration to a terminal state;
- journal aggregates: operation counts by state, event count, `create`/`update`
  operation types, `sourceKind` values and sequence range;
- coverage metadata: number of tasks, malformed tasks, operations and events
  considered.

It never exports titles, contracts, descriptions, notes, analysis, evidence,
file contents, snapshots, prompts, absolute or source-relative paths,
hostnames, usernames, actors, references or raw workspace, project,
repository, operation, event or task UUIDs. It does not export memory, worklog
or free-form journal recovery text.

Timestamps are bucketed by hour; internal ordering is preserved through
`sequence` and `offsetMinutes`. This transformation reduces exposure but does
not guarantee anonymity in small samples: a public calendar or unusual task
can remain recognizable. Read the artifact before sending it.

## 3. Protocol metrics covered

In the harness arm:

| Metric | Artifact field |
|---|---|
| `M01` | `tasks[N].state` + `tasks[N].terminal`; use the exact workflow state, not a pseudo-state `BLOCKED` |
| `M03` | `tasks[N].transitionCount` (or `totals.transitions` only for whole-project aggregates) |
| `M04` | `tasks[N].reworkCount` and `tasks[N].reworksByOrigin` |
| Temporal context | `tasks[N].createdAt`, `terminalAt`, `timeToTerminalMinutes`, `lifecycle[]` |

`M02` and `M05` remain human-sourced: the exporter does not observe the
participant and does not know when the session started. `M10`–`M12` and the
`M06`–`M09` consumption postures are completed in the form. `M13`–`M14`
belong to benchmark E1 and are produced by its independent runner.

Tasks appear in `tasks[]` ordered by creation-hour bucket and, for ties, by
pseudonym. Reference the position (`tasks[0]`, `tasks[1]`) in `notes.md` or in
the form. Do not try to reverse `taskKey` or include the task's local UUID.

## 4. Generate complementary local evidence

From the pilot project root:

```powershell
scopegrain doctor --project .
scopegrain report save --project . --apply
scopegrain report list --project . --tail 1
scopegrain metrics --project .
```

What each command produces:

- `doctor` prints the complete local diagnosis; review it and do not forward
  it raw.
- `report save` runs `doctor` and persists a report under `.scopegrain/reports/`;
  its stdout carries `rel`, `status` and `summary.failures`, sufficient for
  `M11`.
- `report list` confirms the latest persisted report.
- `metrics` prints aggregate metrics to stdout; it does not write a file.
  Copy the JSON manually or redirect the output locally.

Do not run `vantadb sync*` or share external-host output as part of this
export.

## 5. Build the reviewable submission folder

Copy — do not move yet — the approved artifacts to a folder outside the
repository or in a location agreed with the owner:

```text
pilot-export-review/
  telemetry-artifact.json
  telemetry-form.md
  participant-log.md
  doctor-save-output.json
  metrics-cli.json
  notes.md
```

Minimum content: the artifact generated by `journal export-telemetry`,
completed copies of [`telemetry-form.md`](telemetry-form.md) and
[`participant-log-template.md`](participant-log-template.md), complete stdout
from `report save` and `metrics`, and `notes.md` with limitations, incidents,
the `tasks[]` indices used and any `unavailable` fields.

Do not add manual task extracts for `M03`/`M04`: they are no longer needed and
would mix a manual source with a reproducible export. If the exporter fails,
record the metric as `unavailable` and report the error; do not reconstruct
counts from raw `task show` output.

## 6. What to include and exclude from `.scopegrain/`

Default rule: **no raw `.scopegrain/` file is included**. The only optional
exception is a redacted copy of the `doctor` report if the owner needs it to
audit `M11`.

| Path | Decision |
|---|---|
| `pilot-export/telemetry-*.json` | include only the generated file you reviewed; do not include other files from the folder |
| `.scopegrain/reports/<timestamp>-status.json` | optional, redacted copy only; the `report save` stdout is the minimum |
| `.scopegrain/config.json` | exclude by default; low value and may reveal names/paths |
| `.scopegrain/context.md` | always exclude: persistent user knowledge |
| `.scopegrain/state/integrity/**` | always exclude: journal signing material, including the private key |
| `.scopegrain/state/verify-commands.json` | always exclude: approved commands and local paths |
| `.scopegrain/state/journal/**` | exclude raw: operations and snapshots may contain complete documents |
| `.scopegrain/tasks/**` or the configured task path | exclude raw: titles, contracts, scope, evidence and notes |
| `.scopegrain/memory/**` | exclude raw: JSONL with free text, titles, summaries or paths |
| `.scopegrain/plans/**`, `research/**`, `decisions/**` | exclude raw: free-text artifacts |
| `.scopegrain/state/cache/**` | exclude: structure indexes and file names |
| `.scopegrain/integrations/**`, `.scopegrain/vantadb.json` | exclude: machine-local absolute paths |
| Any backup generated with `scopegrain backup` | exclude: broad dump, not selective telemetry |
| Any unlisted path | exclude by default and ask before adding it |

## 7. Why `scopegrain backup` is prohibited as telemetry

`backup` is designed for local continuity/restoration. It bulk-copies the
configuration and declared paths, including artifacts that may contain titles,
paths, free text, snapshots, approved commands or sensitive material. It does
not apply the pilot allowlist or bucket/hash transforms. Sending it would
break consent and contaminate the dataset. Although convenient, it is not a
"more complete" export: it violates the minimization design.

Use only `journal export-telemetry` for operational outcome data. If harness
debugging is needed, share redacted stdout or a specific reviewed report,
never a backup.

## 8. Benchmark E1 (`results.json`)

`M13`/`M14` are produced only by `eval/benchmarks/v1/runner.mjs`. Do not run
the benchmark unless the owner explicitly instructs it: it consumes
credentials and spend. If the owner organizes it, keep `results.json` raw
because editing invalidates the evidence. Before sending it, check that it
does not contain credentials or paths you cannot share; if it does, do not
redact it by hand: stop and agree with the owner to mark the run as
non-exportable.

## 9. Redacting complementary copies

The telemetry artifact is already minimized; do not edit it because that
would break `contentDigest`. Redact only complementary copies inside
`pilot-export-review/`; never edit originals under `.scopegrain/`.

1. Replace absolute paths and machine usernames with `[redacted-path]`.
2. Replace project, client and person names with `T01`, `T02`, `p-____` or
   `[redacted-name]`.
3. Remove secrets and authentication material: tokens, cookies, PEM keys,
   `Bearer` values, passwords and credential-bearing URLs.
4. Remove code, prompts, file contents and traces reproducing sensitive
   content.
5. Do not alter counts, states, timestamps or metric values: redaction
   protects identity and content; it does not beautify results.
6. If a metric cannot be verified without exposing sensitive content, use
   `unavailable` and explain the limitation in `notes.md`.

## 10. Checklist before sending

- [ ] I signed the form consent and use a pseudonymous Participant ID.
- [ ] I first ran `journal export-telemetry` as a dry run and reviewed the artifact.
- [ ] I verified the file with `journal verify-telemetry --fail-on-error`.
- [ ] The submission folder contains only files I manually reviewed.
- [ ] I did not include a `.zip` of `.scopegrain/`, a backup or the whole directory.
- [ ] I did not include `.scopegrain/state/integrity/`, `verify-commands.json`,
      `context.md`, raw journal, raw tasks or raw memory.
- [ ] I searched complementary files for absolute paths, usernames, tokens,
      `Bearer`, PEM keys, credential-bearing URLs and commercial names.
- [ ] `doctor-save-output.json` contains the final `report save` summary.
- [ ] `metrics-cli.json` contains the complete reviewed `metrics` output.
- [ ] `M01` uses a real workflow state and `M03`/`M04` come from the artifact.
- [ ] `M02` and `M05` come from the human log, not later estimates.
- [ ] Every absence is declared as `unavailable`; I did not fill gaps by inference.
- [ ] I confirmed the recipient and delivery channel with the owner.

## 11. SEC-09 decision (task 536): no per-export salt — accepted residual risk

Security audit 381 (SEC-09, low severity) noted that pseudonyms are derived
with truncated SHA-256 without a salt (`keyed()` in
`src/core/journal/telemetry.mjs`): anyone who already knows a candidate UUID
can confirm it against the artifact. Task 536's contract allowed two
outcomes — implement only if the cost/benefit is clear, or document the
decision not to do so with the residual risk—. Three options were evaluated
against the current code and **(c) introducing neither a salt nor minimum
aggregation for now** is chosen, for the following reasons.

Precision on the premise: the only hashed values are the project, workspace
and task UUIDs (high entropy, ~122 bits). States and counts are **not**
hashed: they travel in plaintext because they are part of the section 2
allowlist (metrics M01/M03/M04). There is therefore no dictionary over states
or counts to close; the real risk is *confirming* an already-known UUID and
*linking* the same pseudonym across exports.

| Option | Does it close the risk? | Real cost against the current code |
|---|---|---|
| (a) Salt stored in the artifact (new field) | No: the salt travels with the artifact, so a dictionary over a candidate list still works per artifact. It only removes cross-export equality and precomputed tables | New field in a closed format: dual contract in the verifier (v1/v2 blocks), a decision on whether the salt enters `contentDigest`, explicit versioning. High cost, marginal benefit |
| (a′) Secret salt outside the artifact (operator option/env) | Yes, for anyone who does not hold the salt (the verifier never recomputes pseudonyms —only shape and digest—, so it would need neither the salt nor a format change) | Breaks the central guarantee of section 1 (review the dry run and apply *the same bytes*) if the salt is missing or differs between reviews; there is no safe custody story for external participants (storing it alongside the submission annuls it; losing it makes the export non-reproducible); a CLI flag would leak it to history/processes. Disproportionate for a low finding in an opt-in internal pilot |
| (b) Minimum aggregation / small-cell suppression (k-anonymity) | It does not close pseudonym confirmation: `taskKey` would remain confirmable | Suppressing cells destroys M01/M03/M04 (section 3) precisely at the pilot's small n and would break the totals coherence the verifier requires. A future complement if the context changes, not a SEC-09 closure |
| (c) No code change, documented decision | Leaves the residual risk declared below | Zero cost and zero format risk: `schemaVersion` stays 1, no new field. A frozen v1 artifact in `tests/fixtures/pilot-telemetry-v1-golden.json` guarantees already-exported artifacts keep verifying offline |

**Accepted residual risk.** Anyone holding a candidate UUID list —which in
practice requires a copy of `.scopegrain/`, i.e. exactly the material section
6 prohibits combining with the artifact and which the artifact's own
`recipientObligations` forbid— can confirm which rows belong to those tasks
and link the same pseudonym across exports. Without that prior list, a
dictionary attack is infeasible by entropy. A badly custodied salted
pseudonym would also travel through the same channel as the artifact and
give a false sense of anonymity over small samples, whose re-identification
risk via rhythms and calendars is already declared in section 2.

**Triggers to reopen this decision** (then implement the secret
outside-artifact salt, with the dry-run/apply flow designed for it): the
export stops being an internal pilot and becomes a broad or external
dataset; participants work on publicly linkable code; a legal or regulatory
requirement demands it; or pseudonyms start deriving from low-entropy
values. Until then, the standing mitigation remains the existing one: human
review of the artifact before sending, never combining it with raw material,
and treating small samples as re-identifiable.
