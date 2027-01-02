# Eval promotion registry contract

Local deterministic state to evaluate candidates over `eval/outcomes`
without network, shell evaluators or auto-promotion into runtimes. It ports
the guarantees of `ecc2/src/harness_eval.rs` and its promotion store
(content-addressed candidate, trace/evidence references, paired seeds,
minimum thresholds and rollback with evidence) to Scopegrain local state.

## Store

Everything lives under `<paths.state>/eval/`:

- `candidates/<sha256>.json`: immutable self-contained record
  (`schemaVersion:1, id, canonicalConfig, traceRefs, evidenceRefs`).
- `active.json`: active pointer (`schemaVersion:1, slot:"default",
  candidateId, updatedAt`).
- `audit.jsonl`: append-only log of canonical JSON entries chained by
  `prevHash`/`hash` (64-zero genesis).
- `eval.lock`: verified single-writer lock (`EVAL_LOCKED`).

Files are published with temp + verified rename inside the operational
root; containment and the anti-symlink chain are `paths.mjs`/
`mkdirpVerified` ones. Reads create nothing.

## Candidate

Closed `eval record` input:
`{schemaVersion:1, config, traceRefs:[..], evidenceRefs:[..]}`.

- `config` is serialized as canonical JSON (key-sorted) and bounded to
  1 MiB of UTF-8 bytes; `canonicalConfig` is kept as text.
- References are trimmed, sorted and deduped; at least one of each kind,
  at most 100, each <= 4096 chars with no control characters.
- `id = sha256(canonicalJSON({config, traceRefs, evidenceRefs}))` as
  64-character lowercase hex.
- Verification recomputes the id and canonical shape: a tampered file,
  non-normalized refs or an id not addressing its content fail with
  `EVAL_MALFORMED`.
- Re-applying identical content is idempotent (`alreadyRecorded:true`); an
  existing id with different content is a collision and fails closed.

## Comparison and policy

Closed `eval promote` input:

```json
{
  "schemaVersion": 1,
  "candidateId": "<64 hex>",
  "baselineId": "<64 hex>",
  "seeds": [1, 2, 3],
  "measurements": {
    "evaluator": "recorded-v1",
    "scores": {
      "<candidateId>": {"1": 0.9, "2": 0.85, "3": 0.8},
      "<baselineId>": {"1": 0.6, "2": 0.55, "3": 0.5}
    },
    "health": {"<candidateId>": true}
  },
  "policy": {"minSamples": 3, "minMeanDelta": 0.2, "minWinRate": 0.9},
  "evidenceRef": "evidence://promotion-example"
}
```

- `seeds`: non-negative safe integers, unique, 1..10000; declared order
  fixes the paired sample order.
- `scores`: 64-hex candidate keys; canonical decimal seed keys; up to
  20000 entries total; finite scores in `[0,1]`. Every seed requires the
  candidate and baseline scores; a missing one fails.
- `health`: exactly one candidate-keyed boolean assertion; it must match
  the promoted candidate.
- `policy`: positive integer `minSamples`, finite `minMeanDelta`, finite
  `minWinRate` in `[0,1]`.
- Metrics: arithmetic means, `meanDelta = candidateMean - baselineMean`,
  `winRate` = share of seeds with a strict win (`candidateScore >
  baselineScore`; a tie adds nothing). Every condition must hold;
  insufficient samples, low delta or low win rate are reported in
  `failures[]` with `passed:false`, not as an error.
- The baseline must be the active candidate and differ from the candidate.

Decision with `--apply`:

| Situation | Audit event | Active |
| --- | --- | --- |
| Failed comparison | `promotion_rejected` (no health evidence) | unchanged |
| Passed comparison + `health=true` | `promoted` | candidate |
| Passed comparison + `health=false` | `promotion_rolled_back` | baseline (automatic rollback with evidence) |

Health evidence is the snapshot
`{schemaVersion:1, evaluator:"recorded-v1", candidateId, assertedHealthy}`;
the `sha256` field is the SHA-256 of the canonical JSON snapshot without
the `sha256` field itself.

## Activation, rollback and audit

- `eval activate` only creates the first baseline (`initial_activation`);
  with an existing active one it fails `INVALID_STATE`.
- `eval rollback` restores the candidate active before the last activation
  change, requires `--evidence-ref` and records `rollback` with the
  restored `candidateId` and `priorCandidateId`; initial activation has no
  prior candidate (`INVALID_STATE`). A second rollback reverses the first.
- Each `audit.jsonl` entry is `{schemaVersion, seq, prevHash, hash,
  eventType, candidateId, priorCandidateId, evidenceRef, createdAt,
  evaluation, healthEvidence, healthCheckStatus}`; `hash` covers every
  field except `hash`. Reading validates the whole chain, recomputes each
  stored comparison over its samples and replays active transitions
  before comparing with `active.json`; any mismatch fails with
  `EVAL_MALFORMED`.
- `eval registry` exposes `{store, active, candidates, audit, summary}`.

## Limits and non-goals

- Local and deterministic: no network, no spawn, no shell evaluator; the
  only admitted evaluator is `recorded-v1` (already-measured scores).
- The active pointer is inert Scopegrain state: this module never changes
  host configuration, runtimes, policies or catalogs.
- Inputs use the bounded CLI reader (1 MiB per document); `--input`
  outside the project emits `INPUT_OUTSIDE_PROJECT`; the audit is bounded
  to 4 MiB and fails closed when exceeded.
- Canonical example: `eval/promotion-example.json`.
