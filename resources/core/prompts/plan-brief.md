---
name: plan-brief
description: Build a verified execution plan from a backlog — reality check, triage gate, risks and stop conditions per task.
---
# Plan Brief

Build an execution plan from a backlog. Loaded by `plan-work` once an
authorized input exists (a recorded backlog, a settled specification or an
explicit owner request). Apply the triage gate
(`do | defer | skip | blocked`) to EVERY candidate task. Persist the plan
record under the configured plans path (`.scopegrain/plans`) containing only
`do` tasks. Finish by confirming the defer/skip set with the owner and
showing the recommended next command. The output is the persisted plan
record plus the owner-confirmed triage summary. When the input is a
PRD/long document, run §PRD / long-document decomposition first; its
candidates then enter Step 0 like any other candidate.

Load relevant capabilities first (`planning-and-task-breakdown`,
`writing-plans`, `brainstorming`/`clarify-intent`, `session-handoff`; add
`spec-driven-development` when substantial work lacks a settled
specification).

## Step 0 — Reality check (mandatory, per task)

Verify the task is **real and applicable against current code** before any
gate decision: the files/symbols it names exist, the described behavior or
gap persists (not already implemented), and the proposed work is not stale.
This prevents the pipeline from consuming an obsolete task and discovering
it at VERIFY.

**Skills by situation (load only matching ones):**

| Task situation | Skill | Why |
|---|---|---|
| Reported bug (crash, broken behavior) | `systematic-debugging` | Confirm the bug exists with a repro, not just the description |
| Touches public API / bindings / breaking change | `source-driven-development` | Verify the symbols exist and documented behavior is real |
| Ambiguous or high-risk | `doubt-driven-development` | Adversarial: do not trust the backlog's premise |
| Any code task | reuse-ladder convention (`code-simplification`) | YAGNI check before including the task in the plan |
| Migrating/completing prior work | `session-handoff` | Avoid duplicating already-recorded progress |

Also run the skill-discovery pass (`select-capabilities`): task files +
lifecycle `PLAN` phase + contract keywords against the catalog; record
`SKILLS_LOADED` in the plan.

**Per task (deeper as effort/ambiguity grows):**

1. **Extract references** from the task text: file paths, symbols (functions,
   types, tests, endpoints), feature flags, public API.
2. **Verify in real code** with the available structural capability
   (reference `graph-investigation`; grep/read fallback):
   - Does the file/symbol exist? (missing → stale or renamed path)
   - Is the behavior already implemented? (a "fix X" with X fixed → STALE)
   - What calls it / what does it affect? (blast radius — reused later in
     the task record)
   - Do referenced docs/API match current code?
3. **Classify the gate** from the evidence:

| Real evidence | Gate |
|---|---|
| References exist + real behavior gap + bounded change | `do` |
| References exist but gap ambiguous / effort ≫ impact | `defer` |
| References missing, already implemented, or done in another plan | `skip` |
| Depends on a not-ready or blocked task | `blocked` |
| Unverifiable without investigation (bug with no repro, external API) | note it; apply `do` only if impact justifies |

4. **Write the evidence into the plan** — verification is part of the
   contract: `Verified: symbol X exists at file:line, real gap, callers: A, B`
   plus the gate justification. If the symbol is missing, record that as the
   `skip` evidence.

## Pre-mortem (mandatory for every `do` candidate)

List the 2–3 most probable failure modes BEFORE committing effort — the
cheapest way to expose rabbit holes before the chosen approach becomes an
expensive commitment. Record each as `Likely failure N: ...`. A
high-probability high-impact failure mode lowers the gate to `defer` or
enters the risk register.

## Stop conditions / appetite (circuit breaker)

Define explicit CANCELLATION triggers BEFORE the task starts:

| Stop condition | Trigger | Action |
|---|---|---|
| Appetite exceeded | time invested > declared appetite | abort → re-triage as `defer` |
| Rabbit hole | N iterations with no verifiable progress | abort → re-plan the approach |
| Budget exhausted | declared operation budget spent | abort → record in notes |
| Premise invalidated | new evidence contradicts Step 0 | abort → re-evaluate the gate |

A triggered stop condition marks the task `cancelled` (not `skip`) with the
reason recorded. Stop conditions live in the plan record beside each
contract (`stopConditions`, `appetite` fields).

## Gate rules (applied AFTER Step 0)

> **Decision gates:** every critical task or ambiguous contract is confirmed
> with the owner per `decision-request` (Gate P) BEFORE fixing the gate; for
> feature-add/new logic, a mini-spec per `spec-brief` resolved by one
> question round before `do`.

1. Bug already absent or feature already implemented (**verified**) → `skip`
2. Cosmetic with no user complaint → `defer`
3. Effort ≫ impact → `defer` or `skip`
4. Dependency not ready → `blocked`
5. Original priority is a suggestion, not an ordering
6. Step-0 verification grounds the gate — do not re-decide from backlog
   prose when the code contradicts it

## "Is it NOW" checklist (mandatory before any `do`)

Triage classifies; it does not decide the work is right NOW. Before a `do`,
answer three questions — any "no" degrades to `defer` with the reason:

1. **Is it the right problem?** — fits the current goal/strategy, or lateral
   backlog noise?
2. **Is the appetite/scope right?** — does the work fit the declared
   appetite? A known-insufficient appetite is a `defer`, not a `do` with a
   failure date. For complex-classified tasks, validate appetite first.
3. **Is it NOW?** — does urgency justify pulling it over the other tasks?

## Cynefin + top-3 risks (mandatory for every task)

Classify complexity BEFORE fixing effort/priority:

| Domain | Signal | Approach implication |
|---|---|---|
| Clear | known cause-effect, known best practice | execute directly → small effort |
| Complicated | cause-effect analyzable by expertise | needs analysis → medium effort; record choice among valid approaches |
| Complex | cause-effect emerges only by probing | do NOT plan everything upfront: probe-sense-respond, short steps, frequent verify |
| Chaotic | no visible causal relation (crisis) | act-first: stabilize before planning; high uphill → `defer` unless on fire |

Record in the plan per task: `Cynefin: <class> — why` plus the **top-3
prioritized risks** (most probable / highest impact / the one that would
break the contract). These seed the task's risk register — an identified
triage risk cannot be absent from it.

## Register every `do` task

- Unique key/id, short description (≤80 chars)
- **Appetite:** the time we WILL invest, declared before effort; triggers
  the "appetite exceeded" stop condition
- **Effort / priority / severity / type** per the semantic layer
- **Key files**, **real verification** (Step-0 evidence), **gate
  justification**, **gate result**
- **Contract:** mechanically verifiable condition
- **Pre-mortem**, **stop conditions**, **risk register** (≤5-8 live risks:
  likelihood×impact, mitigation, trigger)
- **Cynefin** + **top-3 risks**
- **Uphill/downhill**: open unknowns vs settled pending work
- **DoD** per level (below)
- **Appetite-vs-effort consistency:** appetite ≥ estimated effort; if
  appetite < effort → re-estimate, widen appetite, or scope down to `defer`
  BEFORE fixing `do`
- **Methodology bindings** (`rules/methodology`): SDD tasks carry the
  settled spec/design references and assigned scenarioRefs; light work
  carries classification facts and recorded bounded authorization instead —
  never fabricate formal approvals for a light task
- **Dependencies** (plan task keys — the DAG); initial state PLAN; task
  record under `.scopegrain/tasks` created on demand

In the JSON plan record those per-member planning answers live on the
member entry itself, not on the generated task record: `premortem` (string),
`stopConditions` (non-empty string array), `cynefin`, `riskRegister`
(`risk` plus optional `likelihood`, `impact`, `mitigation`, `trigger`),
`gateJustification`, `verifiedEvidence` and `isItNow` (free-form strings —
the harness preserves the answer to the three NOW questions without
inventing a boolean structure). `estimate.appetite` must be greater than or
equal to the member `effort` bucket when both are declared.

The derived markdown projection (`scopegrain plan doc`, stored as
`<key>.plan.md` so handwritten `<key>.md` files are not overwritten) uses
the same planning shape: frontmatter identity, a summary with member count,
triage counts (`do/defer/skip/blocked`) and aggregated uphill/downhill
uncertainty, then one member section with contract, verified evidence,
risk register and iterations (`steps`). JSON remains authoritative; the
markdown is a regenerated view, never a second plan format.

## PRD / long-document decomposition

Applies only when the input is a source document (PRD/note) the owner
asked to decompose; backlog and settled-specification inputs skip this
section. Flow: source document -> analysis -> candidate tasks with
dependencies -> human review -> plan. The flow is reproduced in this
project's own wording; no external text is copied.

### 1. Ingest with coverage

- Record the source reference exactly as the owner gave it (path, URL
  or id) — never invent one. The plan record's `Source` header repeats
  it verbatim (plan record format below).
- Read the document section by section (headings are the natural chunks
  of a long document) and record coverage in the plan:
  `section | read | anchors extracted`. Extract anchors (heading or
  requirement identifiers) exactly as written.
- Sections never read, or unparseable, are uphill unknowns listed in
  the plan; they cannot ground a `do`. An unrecognized format is
  interpreted conservatively with the assumption stated (see Backlog
  intake).
- Contradictions or duplicates inside the source: flag both anchors to
  the owner and gate the affected candidate `blocked` until the owner
  resolves it — never silently pick one reading.

### 2. Candidate decomposition (per candidate)

| Candidate key | Source anchor | Scope | Acceptance contract | Depends on |
|---|---|---|---|---|
| <candidate key> | <PRD §/requirement, verbatim> | in: … · out: … | <mechanically verifiable> | <candidate keys> |

- **Anchor:** every candidate traces to at least one anchor read during
  ingestion. Paraphrasing the source into a stronger requirement is
  inventing scope.
- **Acceptance:** the mechanically verifiable contract (the `Contract`
  field of §Register every `do` task), derived from the source wording.
  If the source gives no verifiable criterion, the candidate is
  `blocked` pending an owner-agreed scenario — never an invented one.
- **Dependencies:** candidate keys only, over an acyclic DAG. Neither
  source order nor source priority is an execution order: execution
  waves are derived later (Kahn levels — `derivedWaves` in plan
  validation), so do not author wave order in this table.
- Step 0 reality check, the triage gate, "is it NOW" and Cynefin then
  apply per candidate, unchanged.

### 3. Human review before persisting

Present the candidate table, the ingestion coverage and any source
contradictions to the owner, who confirms or edits (merge, split, drop,
re-scope) — critical or ambiguous candidates use `decision-request`
(Gate P) as in the gate rules. Only confirmed `do` candidates are
persisted, and persistence still leaves every task in PLAN.

### 4. Verifiable document -> plan -> tasks link

Before persisting, check (any failure gates the candidate
`blocked`/`defer` with the reason, never `do`):

1. The plan `Source` header resolves to the document recorded in §1.
2. Every `do` candidate has a traceability row (anchor -> task key ->
   verification); every cited anchor exists in the document and was
   read (coverage, §1).
3. Every `do` candidate's acceptance contract is non-empty and its
   `dependsOn` keys resolve inside the plan over an acyclic DAG (plan
   validation reports the derived waves/topological order).
4. Contradictions and unread sections are recorded — none silently
   resolved or dropped.

### 5. Lazy expansion of a candidate/task

When a candidate proves too coarse later, expand it by re-planning, not
by editing inside ACT: record a `plan-adjust` event (§plan-adjust) that
splits it into new member keys; each new member keeps the same source
anchor and records its parent key beside that anchor in its
traceability row; rewire `dependsOn` in the plan record and re-validate
the DAG and derived waves. A task already in ACT is never expanded in
place — stop and re-plan with owner visibility when scope or gate
changes. Expanded members are ordinary members thereafter: per-task
close by their own contract, wave close by `references/wave-gate`, and
review by the fresh-judge primitive (`references/fresh-judge`) — cite
both, expansion waives neither.

## Requirement -> task traceability matrix (contract lock)

When the plan consumes a locked specification (`specify-change` +
digest-bound approval; see `amend-spec` for post-lock changes), persist
this matrix in the plan record before fixing any `do` gate:

| Requirement (spec) | Scenario(s) | Task key/id | Verification (evidence) |
|---|---|---|---|
| R1 | S1, S2 | <task key> | <check/outcome that proves the scenario> |

Rules:

- Every requirement and scenario in the locked spec is assigned to at
  least one `do` task (the task's `scenarioRefs` are the assignment); an
  uncovered scenario is a plan gap — gate the affected work `blocked`
  or `defer` with the reason, never silently `do`.
- Every formal `do` task traces to at least one requirement/scenario;
  a formal task with no trace row is not ready for PLAN -> ACT (the
  spec lock gate enforces populated sections + current approval).
- Light tasks record `n/a (light: <classification evidence>)` in the
  matrix instead of fabricating a requirement link.
- PRD-decomposed plans without a locked spec put the source anchor
  (§PRD / long-document decomposition) in the Requirement column; the
  light-task `n/a` does not apply there — a `do` without an anchor is a
  plan gap.
- Amending the spec (`amend-spec`) requires updating this matrix in the
  same change: changed scenarios re-map to tasks and list the
  re-verification they owe.

## Definition of Done — per level (gate, not afterthought)

| Level | Minimum |
|---|---|
| Task | mechanical contract verified (recorded verification) · task record synced · continuation updated |
| Commit | declared commit convention · declared checks pass · no net new debt · learnings recorded |
| Release | changelog/version policy · docs synced · declared release gate |

Checkboxes are marked only with mechanical evidence, never intent.

## Uncertainty reporting (mandatory)

Report plan state on TWO axes, not just % done:

- ⬆ **uphill** — open unknowns: undecided choices, unverified external
  dependencies, ambiguous behavior, unresolved Cynefin.
- ⬇ **downhill** — settled pending execution: atomic steps with a clear
  contract, no unknowns.

Moving a task to in-progress without a known approach is uphill until the
contract is defined. The per-task counters live in the task record; the plan
reports the aggregate.

## `plan-adjust` event (re-planning)

Re-planning (pending→do, re-estimation, contract change) is not free: it
changes the uncertainty report. Record in plan notes:

```
plan-adjust [YYYY-MM-DD]: <id> — what changed (gate / re-estimate / contract)
- uphill before: <resolved or new unknown>
- uphill after: <state after the adjust>
- downhill before/after: <pending steps>
```

Without the event, "progress" and "resolved unknown" are indistinguishable.

## Backlog intake

Read the project's backlog in its declared format (named backlog records or
the owner's file). Parse deterministically where a schema is declared;
exclude terminal dispositions (`icebox`, `future`, `discarded`, `cancelled`)
from triage unless explicitly decided otherwise. If the format is
unrecognized, interpret conservatively and mark unparseable items.

## Plan record format

```markdown
# Execution Plan: <name>
> Started: YYYY-MM-DD · State: in-progress · Source: <backlog/PRD ref>
> Autonomous: false   # true = only Gate V + Gate C safety cases apply

## Summary
| Result | Count |
| do | N |  defer | N |  skip | N |  blocked | N |
Status: ⬆ uphill = <open unknowns> · ⬇ downhill = <pending steps>

## Traceability (locked spec)
| Requirement | Scenario(s) | Task | Verification |

## Tasks
### Task 1: <key> — <description>
- Appetite / Effort / Priority / Type
- Key files: `path`
- Verified: ✅ real-code (symbol X at file:line, gap confirmed) |
  🟡 verify-in-discovery | ❌ stale
- Gate justification · Gate result: do
- Contract: "<mechanical check>"
- Task record: <tasks path>/<id> · State: PLAN
- Branch: · Commit:
- Risk register: | likelihood×impact | risk | mitigation | trigger |
- Iterations: | # | action | result | tool |
- Notes:
```

## On finish

Before persisting the plan: **confirm the complete defer/skip set with the
owner** (`decision-request`, Gate P — final triage summary). Then show the
exact next command: `coordinate-plan` — which loads `plan-execution` — for
the new plan record, or `implement-task` for a single task.
