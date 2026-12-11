# Parallel Scope Guard

## Purpose

Decide, **before execution**, whether tasks may run in the same parallel
wave. The guard is predictive: in PLAN each task records the paths it
expects to write, and parallelism is allowed only when those predicted
write scopes are provably disjoint. It introduces no new agent and no
new dispatch path — the lead/coordinator still owns dispatch depth
(≤ 1), and this reference only restricts which already-ready tasks may
share a wave.

The guard is distinct from its two neighbours:

| Artifact | When | Question it answers |
|---|---|---|
| This guard (predicted scope) | PLAN | "Which paths will this task probably write?" |
| Declared TouchSet (`rules/touchset-scope`) | Task record, consumed in VERIFY | "Which paths is this task *allowed* to write?" |
| Actual diff | VERIFY | "Which paths did this task *actually* write?" |

## The predicted-scope artifact

For every task that could share a wave, record one scope artifact in the
plan/task record (style: FlowDeck's `affect.md`). Derive it by inspecting
the real code the task will change — never from backlog prose alone.

```yaml
predictedScope:
  task: <stable key / id / slug>
  writes:                # globs or exact paths, repo-relative, "/" separators
    - references/parallel-scope-guard.md
  reads: []              # context only; read overlap never blocks a wave
  tier: standard         # standard | tier-3 (see below)
  sharedSurfaces: []     # e.g. manifest, lockfile, generated index
  unknowns: []           # non-empty ⇒ not parallel-eligible (fail-closed)
  evidence:              # files/symbols inspected to justify `writes`
    - resources/core/commands/plan-work.md
```

Rules for the artifact:

- `writes` covers create, modify, delete and rename targets (both sides
  of a rename). Generated outputs the task will regenerate count as
  writes.
- Keep globs as narrow as the inspection supports. A catch-all glob
  (`**`, `src/**`) is an overlap with everything and makes the task
  sequential in practice — that is the honest result, not a defect to
  work around by narrowing on paper.
- A path predicted by guesswork goes in `unknowns`, not in `writes`.
- Re-predict when scope changes. A stale artifact is not evidence; the
  wave decision must use the artifact current at dispatch time.

## The intersection rule

For two candidate tasks A and B, compare their predicted write scopes:

- **Empty intersection ⇒ parallel-eligible.** A and B may share a wave
  (subject to dependencies, settled inputs and the coordinator's other
  limits).
- **Non-empty intersection ⇒ sequential.** Run one, then predict again
  for the other against the result, or keep them in separate waves.

Overlap is judged conservatively and fail-closed:

- Compare globs, not just literal paths: `resources/core/rules/*.md`
  and `resources/core/rules/evidence.md` intersect.
- If disjointness cannot be *proven* from the two artifacts (glob
  algebra unclear, unknown paths, missing artifact), treat the pair as
  overlapping. Sequential is the default; parallelism must be earned
  with evidence.
- Shared surfaces are overlap by definition: a manifest, lockfile,
  generated index, migration sequence or any file both tasks must edit
  (even in different lines) intersects. Editing different regions of the
  same file is still overlap — there is no line-level parallelism.
- A solo integration task that owns the shared surface (e.g. registering
  new artifacts in the manifest) is the remedy: it runs sequentially
  after the parallel wave, instead of every lane editing the shared
  file concurrently.

## Tier-3 paths: always sequential, fail-closed

A task whose predicted writes include a Tier-3 path is **never**
parallel-eligible, even when its intersection with the wave is empty.
Tier-3 means trust-boundary material and its equivalents, for example
paths whose names or inspected content concern:

- authentication, authorization, sessions, permissions or ACLs;
- security controls, sanitization, sandboxing or signature checks;
- cryptography, key handling, signing or hashing implementations;
- secrets, credentials, tokens or private configuration material.

Classification is fail-closed in both directions:

- If a predicted path *might* match Tier-3 (sensitive name, unclear
  content, trust-boundary import), classify it Tier-3. Disproving
  Tier-3 requires inspection evidence recorded in the artifact.
- A Tier-3 task runs alone, sequentially, with its usual review and
  owner gates intact. The guard never weakens them; it only removes
  the task from waves.

## Scaffold pattern (Mission Control)

When a feature naturally wants parallelism but the tasks would collide
on boundaries that do not exist yet, create the boundaries first:

1. **Scaffold task (sequential, solo).** Create the file boundaries:
   directory layout, stub/interface files with the exact public shapes
   each lane will fill, and any shared-surface registrations the lanes
   must not touch. The scaffold's own writes are recorded like any
   task's; if it touches Tier-3 paths it is Tier-3 itself.
2. **Re-predict.** Each lane's predicted scope is now a disjoint set of
   scaffolded files. Verify the intersections are empty against the
   artifacts — do not assume the scaffold achieved disjointness.
3. **Parallel lanes.** Each lane fills only its own scaffolded files.
   New shared needs discovered mid-lane are *not* improvised into a
   neighbour's file; they return to the lead as a scope change.

**Anti-pattern — forced parallelism.** Do not manufacture disjointness
to fill a wave: splitting one logical file into per-lane fragments just
to claim empty intersection, running lanes that both edit a shared file
"in different places", or declaring narrow predicted scopes that the
inspection does not support. If the honest predicted scopes overlap,
the correct outcome is a sequential wave or a scaffold step — never a
relabelled overlap. The TouchSet check in VERIFY
(`rules/touchset-scope`) is the backstop: a lane that stayed parallel by
writing outside its declared scope is a finding there, not a success
here.

## Coordinator checklist (before forming a wave)

1. Every candidate task has a current predicted-scope artifact. Missing
   artifact ⇒ sequential.
2. No candidate is Tier-3, and no artifact lists unknowns. Either ⇒
   sequential (fail-closed).
3. Pairwise write intersections are demonstrably empty, including shared
   surfaces and generated outputs.
4. Dependencies and settled-input requirements still hold — empty
   intersection is necessary, never sufficient.

Failure of any item removes the task (or the pair) from the wave; it
does not block the rest of the plan.
