# Context-efficiency measurement (B5)

Status: **tool and tests are built; it is run on demand, it is not a gate.**
It answers one falsifiable question: how many estimated tokens does a host pay
for the eager catalog index and for the session-start packet, per selection
profile and per section?

Everything is measured with the harness's own APIs and estimator
(`utf8-bytes/4`, `src/core/tokens.mjs`); no figure is invented and no model is
called.

## How to run

```text
node eval/benchmarks/context/measure.mjs
node eval/benchmarks/context/measure.mjs --project <initialized-project> --out b5.json
node eval/benchmarks/context/measure.mjs --profiles minimal,core --index-ceiling 16000
```

- Without `--project` only the index is measured (`packet.skipped`).
- `--catalog <root>` measures another installation catalog (tests use a
  fixture).
- `--index-ceiling` / `--intake-ceiling` override the declared thresholds for
  an experiment; the defaults are the decided ones below.
- `--out <file>` also writes the JSON; stdout always carries it.

## What is measured

**Index** (`index.profiles[]`, per profile `minimal`, `core`, `full`):

- `unbounded` - the selection without a budget: entries, `estimatedTokens`
  of the exact projected `catalog.json`, `byKind` (each kind rendered as its
  own JSON array; comparable across kinds but not additive to the total,
  because array punctuation and aliases belong to the total) and `aliases`.
- `bounded` - the same selection with `budgetTokens` (default 16000):
  kept/total entries, `truncated`, `estimatedTokens`, the selection's own
  `selectionEstimate` and `withinBudget`.
- `bodies` - bytes of resource bodies; they stay on demand, never injected.

**Packet** (`packet.profiles[]`, per profile, needs `--project`):

- `estimatedTokens` - the whole serialized packet;
- `sections` - every top-level section measured separately (sorted keys);
- `catalogBudget` - the catalog sub-block: entries, index summary, bodies,
  per-kind summary and its warnings.

## Decided ceilings

| Ceiling | Value | Basis |
| --- | --- | --- |
| Intake packet | 7000 estTok | what a session-start packet should cost on a real project with long history (fixture 992/1038/1103); revised from 5000 by owner decision 2026-12-21 |
| Eager index | 16000 estTok | what a host discovers at mount |

They are advisory thresholds, not gates: exceeding one adds a line to
`warnings` (with the profile and the figure) and the command still exits 0.
A trimmed index is reported as trimmed - never as if the profile were small.

## How to read it

- Compare `unbounded.estimatedTokens` between profiles to see what a preset
  really mounts; compare `bounded` to see what a budget leaves.
- `bounded.truncated: true` means the budget dropped entries: the index fits
  because it is smaller, not because the profile is cheap.
- Packet sections rank where session-start cost lives; `catalogBudget` is the
  injected summary only (its `index.estimatedTokens` is the eager index, the
  rest of the catalog is on demand).
- A warning is a measurement result to discuss, not a failure to suppress.

## Recorded result

`results.json` is the versioned raw output of `measure.mjs --project .` on
this repository (regenerate with the same command; never edit it by hand).
It records the ceilings, the per-profile index figures and the packet
sections so the prose in `docs/verification.md` is backed by an artifact.
Note the honest split it documents: on an initialized fixture the packet is
992/1038/1103 estTok, while on this repository it is 6821/6866/6933 estTok,
within the revised 7000 intake ceiling (the ceiling was revised from 5000 by
owner decision on 2026-12-21; the measurer still warns for the full index). The
artifact is the real-repository measurement; the fixture figures come from the
test suite.

## Limits

- `estimatedTokens` is a heuristic (UTF-8 bytes / 4), not the provider's
  tokenizer; it is stable and comparable across profiles, not exact billing.
- Difference between the selection estimate (4-space rows) and the projected
  document (2-space rows) is visible in `bounded.selectionEstimate` vs
  `bounded.estimatedTokens`: the budget is enforced on the former.
- The packet is measured on one project at one moment; task/session content
  changes the figures. Compare runs on the same project state.
- Bodies are measured in bytes only: nothing here proves what a host actually
  loads at runtime.
