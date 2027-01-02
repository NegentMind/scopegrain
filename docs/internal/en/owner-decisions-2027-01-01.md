<!-- translated-from: docs/internal/owner-decisions-2027-01-01.md @ 2027-01-01 -->
# Owner decisions (2027-01-01)

Record of the decisions taken on the open items of task `1d7c3ee8` (owner
decision inbox). Operational task state lives in the main checkout store and
was **not** modified from this front; this document is the written source of
the decision and its limits.

Input context: triage 399 (2026-12-11/29), the 2026-12-29 backlog
reorganization and the internal deep-review reports cited per item. The
decisions were resolved one at a time, not as one block.

## Summary

| Item | Decision | Effect in this front |
|---|---|---|
| Executable standing grants in approvals | **Defer** and document the limit | No code or schema change |
| `1b8c1fa2` continuation driver | **Already resolved/closed** | Nothing to do; not reopened |
| Mandatory Outcome V2 for light tasks under `closeContract` | **Make mandatory now** | Implemented with tests, schema and docs |
| 85 `ABANDON` tasks (`75de3c62`) | **Review case by case** | Read-only report; main store untouched |
| Hybrid projection `9dd442a8` | **Another front** | Not touched |
| Viewer code-splitting | **Defer** and document | No change |
| Plan-task membership index | **Defer** and document | No change |
| Tags/blastRadius in secondary views | **Defer** and document | No change |
| Light intake route with deferred assessment | **Defer** and document | No change |

## Detail per decision

### 1. Executable standing grants in approvals: deferred with declared limit

**Decision.** No executable permanent standing grants are introduced in the
approvals registry. The current registry remains a content-bound decision
checkpoint: each approval targets an exact target/digest/scope and does not
authorize future objectives by identity or time.

**Consequences.** Approving once does not delegate to the approver for later
targets; any byte, scope or plan change requires a new approval, and an
approval is not identity authentication (`actor` is declared).
`standingAuthorizations` on a plan remain declarative audit references, not
executable permissions.

**Limit.** If an executable delegation is designed later it must be a new
primitive with an explicit content-bound binding and its own contract;
`approvals` will not be silently stretched to simulate it.

### 2. `1b8c1fa2` (continuation driver): already resolved

**Decision.** Task `1b8c1fa2` is in `CLOSE` in `.scopegrain/tasks/`; it is not
reopened or duplicated. This closes the inbox item with no extra work. The
completion evidence is the task record itself and the `plan continue` verb
already documented in `docs/cli-reference.md`; this front did not re-audit
its implementation.

### 3. Mandatory Outcome V2 for light tasks under `closeContract`: implemented

**Decision.** When a plan declares `closeContract.outcome: "required"`, its
light members must also close with typed, content-bound and approved Outcome
V2 evidence instead of being exempt or accepting a V1/merely existing report.
This resolves the open gap where the outcome factory only accepted formal
tasks and the validator required non-null spec/design fields.

**Implementation.**

- `src/core/outcomes.mjs`: `prepareOutcomeEvidence` accepts a light task
  (V2/V3 without `specId` or `designId`) only when it belongs to a plan with
  `closeContract.outcome: "required"`. It produces the same V2 report with
  nine fields; `specId`, `specDigest`, `designDigest` and `planDigest` stay
  `null`, and `taskId`, `taskRevision`, `taskDigest` and
  `verificationDigest` are bound. References include the task and the plan
  JSON imposing the contract. Without that closeContract it fails with
  `OUTCOME_INVALID`.
- `src/core/outcome-data.mjs` and `schemas/outcome-data.schema.json`: the
  three spec/design fields accept `null` as a complete set (light) or as a
  typed trio (formal); a partial mix fails with `OUTCOME_DATA_MALFORMED`.
- `src/core/methodology.mjs`: `checkOutcomeTaskBinding` requires a light
  report to carry `specId`/`specDigest`/`designDigest`/`planDigest` as
  `null` (a light report faking formal bindings fails with
  `OUTCOME_BINDING_MISMATCH`/`CLOSE_CONTRACT_OUTCOME_INVALID`). The
  `evaluateMethodology` result propagates the closeContract claims
  (`outcomeEnforced`, `outcomeNotEnforced`, `requirementsEnforced`) when
  applicable contracts exist.
- The ACCEPT/CLOSE gate already required `outcomeEvidenceId` under
  `closeContract.outcome: "required"`; the requirement is now legitimately
  satisfiable for light tasks and remains mandatory.

**Not broken.** Light tasks without a closeContract requiring outcome keep
their behaviour: no outcome evidence is required, the factory does not create
light outcomes, and if a locator is supplied at ACCEPT it is validated with
the same task-bound subset with formal fields as `null`. Plans whose
closeContract only requires verification or other postures gain no undeclared
outcome requirement.

**Limits.** The closeContract gate does not compare real spec/design/plan
digests or scenario coverage for light members (no such bindings exist) and
declares this in `outcomeNotEnforced`. The report body is an operator
declaration; approval is content-bound, not proof of truth or authenticated
identity.

### 4. `ABANDON` tasks (`75de3c62`): case-by-case review without touching the store

**Decision.** The real main-checkout archive was reviewed read-only. The
historical number 85 matches the 2026-11-26 context packet snapshot
(`byState.ABANDON = 85`); as of 2027-01-01 the real store holds 149 records
in `ABANDON` state (148 in `.scopegrain/archive/tasks/` and 1 in
`.scopegrain/tasks/`). The outcome and the full list with ID, title,
recommended disposition and evidence are in
[ABANDON archive review](abandon-archive-review-2027-01-01.md).

**Consequences.** No task in the main store was modified or restored. The
review concludes none needs immediate reopening: candidates are either
duplicates/absorbed or archived because of a decision, remediation, delivery
or end of scope.

**Limit.** The review is documentary (task JSON, disposition, history and
linked sources); it did not re-run the work or revalidate the underlying code
of each archived task.

### 5. Hybrid projection `9dd442a8`: not this front's work

**Decision.** Task `9dd442a8` (hybrid projection of native bridges) follows
its own lane and remains `PLAN`. This front did not touch its contract, code
or associated documentation.

### 6. Viewer code-splitting: deferred

**Decision.** The viewer bundle is not split in this front. The current
`dist` keeps being served as one load; no chunks or build changes are added.

**Limit.** It waits until load cost or bundle size justify it with
measurement; any future change must preserve the view contracts and the
viewer smoke.

### 7. Plan-task membership index: deferred

**Decision.** No reverse plan-task index is persisted. The current lookup
(`planMembershipsForTask` / `buildPlanRegistry`) scans plans in a bounded,
fail-closed way when governance is unreadable.

**Limit.** Cost grows with the number of plans; if measurement shows it
dominates context reads it will be handled as an optimization with
invalidation and integrity tests, not as a silent cache.

### 8. `tags`/`blastRadius` in secondary views: deferred

**Decision.** `tags` and `blastRadius` are already stored and projected in
task records; they are not added to secondary viewer views in this front.

**Limit.** The visual surface stays as is; any future extension must respect
the API/viewer contracts and ES/EN parity.

### 9. Light intake route with deferred assessment: deferred

**Decision.** No intake route for `PLAN` that defers the methodological
assessment is implemented. Current intake keeps the complete record and the
methodology evaluation is not skipped.

**Limit.** Deferring assessment without a new contract would open a window to
bypass `ACT` gates; it will only be reconsidered with a specification that
preserves fail-closed behaviour and assessment traceability.

## Relation to ADRs

No new ADR was created: the deferred decisions change no public contracts,
`1b8c1fa2` and `9dd442a8` are already recorded states, and the light Outcome
V2 change is documented in the internal methodology and the
`schemas/outcome-data.schema.json` schema. Approval limits follow the existing
product and evidence ADRs (`docs/adr/0010-product-simplifications.md`,
`docs/adr/0011-local-first-and-evidence-export.md`).
