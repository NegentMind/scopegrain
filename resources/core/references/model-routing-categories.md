# Model Routing Categories

A work category is a declared intent recorded on a task at brief time. It
guides which `agentRole` and abstract model tier (`fast`, `standard` or
`reasoning` — the tiers of `policy/agent-routing.json` and the task record's
`modelTier` field, see `references/backlog-format`) the orchestrator should
propose. The host owns the actual model selection and its cost; this
reference names no provider or model, and neither the category nor the tier
authorizes, dispatches or executes anything.

Provenance: the category idea is paraphrased here in original wording. The
source taxonomy's licence (SUL-1.0) prohibits copying its texts or prompts,
so only the idea is reused — no wording, prompt or code is taken from it.

## Classification rule

Classify the work by its dominant uncertainty and judgment load, not by
title keywords and not by who happens to be available. When a task already
declares `agentRole`/`modelTier`, preserve the declaration; a category only
supplies the proposal when the declaration is absent, or when the lead
reclassifies the work and records the reason. Under-tiering deep work as
`quick` is the expensive error: it surfaces later as repeated failure
instead of as an explicit escalation.

## Categories

| Category | Typical work | `agentRole` | `modelTier` |
|---|---|---|---|
| `quick` | Settled, bounded, low-risk work: mechanical edits, lookups, format fixes, a single verification check | `implementer` (or `verification-engineer` when the deliverable is only a recorded check) | `fast` |
| `deep-low` | Substantial implementation or debugging whose scope is settleable up front: multi-file features, a reproduced defect with a known investigation path | `implementer` | `standard` |
| `deep-high` | Decision-shaped or high-uncertainty work: architecture consequences, contradictory evidence, irreversible or security-sensitive calls | `implementer` (the same delegate, continued at the higher tier; `architect` when the open question is itself a design decision) | `reasoning` |
| `visual-engineering` | Interface work whose acceptance depends on rendered output: layout, responsive behavior, visual states | `implementer` | `standard` |
| `writing` | Prose deliverables: documentation, reports, release notes, structured explanations | `documentation` | `standard` |
| `unspecified` | The category cannot be settled at brief time | `lead` (orchestrator default; preserves any declared role) | — (no category tier: `task.modelTier`, else the policy `defaultModelTier`) |

Notes per category:

- `quick` work that stops being mechanical (an unexpected design question,
  a failing check with no known cause) is no longer `quick`: reclassify
  explicitly instead of grinding at `fast`.
- `visual-engineering` acceptance is not met by text alone where the host
  can render: the evidence should include the rendered result (for example
  screenshots at the declared viewports), not only the source diff.
- `writing` at `standard` is the baseline for judgment-bearing prose;
  purely mechanical text edits belong to `quick`.
- `unspecified` never invents a persona: an absent match preserves the
  task's declared role or the orchestrator default (the same fallback rule
  the routing table uses).

## Deep-high escalation: the delegate asks, never re-delegates

`deep-high` is entered by escalation, not by spawning a second delegate:

1. The working delegate stops and returns an escalation request to the
   lead/orchestrator carrying its findings: what was tried, what the
   evidence shows, and the precise open question that needs the higher
   tier. Partial verified progress is preserved and reported, not redone.
2. The lead decides: continue the same delegate at `reasoning`, re-brief
   with the findings packet, reclassify the task, or take the decision to
   the owner. Personas do not invoke personas (`references/orchestration-patterns`):
   a delegate never commissions another delegate to do the escalated work.
3. If the top tier is already in use and the question remains open, the
   escalation goes to the owner as a decision request — never to a silent
   retry loop.

This judgment-driven escalation is distinct from the policy's failure-driven
one: `policy/agent-routing.json` (`modelEscalation`) advises a one-tier step
after repeated same-error failures, climbing `fast` → `standard` →
`reasoning` before recommending human escalation. Both are advisory routing
evidence for the host; neither mutates task state nor bypasses owner gates.

## Relation to `policy/agent-routing.json`

The shipped policy is intentionally unchanged by this reference:

- The tier → capability baseline is already data in the policy (one rule per
  tier). What a category adds is a human judgment — applied when the
  orchestrator classifies the work and sets the declared
  `agentRole`/`modelTier` — which the current policy schema cannot match
  on: its rules match only key prefix, backlog and declared tier, and
  unknown keys fail closed. Expressing "category" as a match field would
  require a schema extension, a separate backward-compatibility decision.
- Consumption stays where it already lives: `coordinate-plan` resolves the
  delegate role from the workflow packet's routing resolution, and
  `prompts/task-brief` fixes the brief; this reference is cited from
  `coordinate-plan` as the classification input to those steps.
- A matching policy rule (by key prefix/backlog) still supplies role and
  additive capabilities exactly as before; a category proposal never
  overrides an explicit task declaration or a matched rule silently.
