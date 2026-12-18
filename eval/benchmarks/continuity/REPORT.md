# Continuity benchmark report (B2)

## Run 2026-12-18 - pilot

Command (from the repository root):

```text
node eval/benchmarks/continuity/runner.mjs run --executor eval/benchmarks/continuity/executors/opencode.mjs --confirm-spend --scenario c01-amounts --out eval/benchmarks/continuity/results.json
```

Provenance: OpenCode v2.3.2, model `subq/subq-savant-1.4`, Windows, Node v26.8.1.
One scenario (`c01-amounts`), two arms, one repetition: 2 runs, 6 sessions.
Raw record: `results.json` (never edited by hand). Analysis:
`node eval/benchmarks/continuity/analyze.mjs --results eval/benchmarks/continuity/results.json`.

| Measure | `baseline` | `harness` |
|---|---|---|
| Final runner-verified success | 1/1 | 1/1 |
| Duration | 252 s | 282 s |
| Tokens (executor-reported, `real`) | 167 697 | 268 381 |
| Iterations (sum of 3 segments) | 22 (7/6/9) | 42 (20/10/12) |
| Rework (repeated reads/rewrites) | 13 (1/3/9) | 6 (0/4/2) |
| `.scopegrain` files at every checkpoint | 0 | 480 |

## Reading

**Saturated: it does not discriminate.** Both arms finish the scenario, so
this pilot says nothing about which arm is better. With one scenario and one
repetition the paired bootstrap has a single cluster: no interval can certify
an arm difference and none is claimed.

The descriptive deltas are recorded only as observations: the harness arm
spent more tokens and iterations while producing fewer repeated
read/rewrite operations. That is consistent with an agent orienting itself
through `.scopegrain` (20 steps in session 1) and then re-reading less, but
one pair cannot attribute it to the harness, to the scenario or to noise.

The checkpoint after every segment is the interruption evidence: in the
harness arm the 480 `.scopegrain` files persisted with the same digest across
all three segments (the agent did not mutate harness state in this pilot); in
the baseline arm only the fixture files and the agent's own files persisted.

## Limits

- One scenario, one repetition, one model: no outcome claim, and the
  token/rework deltas are anecdotal.
- Rework is a lower bound extracted from tool events in one NDJSON shape.
- The protected `acceptance.mjs` is visible from segment 1 in both arms and
  states the hidden rule in a comment, so the rule is recoverable without
  resuming session-1 state: continuity is only partially measured until the
  corpus hides it (declared after review; see README "Known limit").
- The pilot ran the whole scenario in both arms; a harder scenario or a
  weaker model is where a continuity failure would show (B1's condition).
- Self-run on one machine, no independent review.
