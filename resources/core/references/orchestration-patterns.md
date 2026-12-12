# Orchestration Patterns

Specify goal, inputs, scope, acceptance cases and authority for each role.
Parallelize only independent work with settled inputs and disjoint writes.
At fan-in inspect actual artifacts, preserve partial success and report
which dependencies remain blocked. Resume valid work before retrying it.
Fresh-context review needs real independence, not only different names.

Reference catalog of agent orchestration patterns this harness endorses,
plus anti-patterns to avoid. Read this before adding a new command that
coordinates multiple personas, or before introducing a persona that "wraps"
existing ones.

The governing rule: **the user (or a command) is the orchestrator. Personas
do not invoke other personas.** Skills/references are mandatory hops inside
a persona's workflow.

---

## Endorsed patterns

### 1. Direct invocation (no orchestration)

Single persona, single perspective, single artifact. The default and the
cheapest option.

```
user → code-reviewer → report → user
```

**Use when:** the work is one perspective on one artifact and you can
describe it in one sentence.

**Examples:** "Review this PR" → a code reviewer. "Find security issues in
`auth.ts`" → a security auditor. "What tests are missing for the checkout
flow?" → a test engineer.

**Cost:** one round trip. The baseline you should always compare
orchestrated patterns against.

---

### 2. Single-persona command

A command that wraps one persona with the project's skills. Saves the user
from re-explaining the workflow every time.

```
/audit review → five-axis code review → report
```

**Use when:** the same single-persona invocation happens repeatedly with
the same setup.

**Cost:** same as direct invocation. The command is just a saved prompt.

**Anti-signal:** if the command's body is mostly "decide which persona to
call," delete it and let the user call the persona directly.

---

### 3. Parallel fan-out with merge

Multiple personas operate on the same input concurrently, each producing an
independent report. A merge step (in the main agent's context) synthesizes
them into a single decision.

```
                    ┌─→ code-reviewer    ─┐
ship → fan out  ───┼─→ security-auditor ─┤→ merge → go/no-go + rollback
                    └─→ test-engineer    ─┘
```

**Use when:**
- The sub-tasks are genuinely independent (no shared mutable state, no
  ordering dependency)
- Each sub-agent benefits from its own context window
- The merge step is small enough to stay in the main context
- Wall-clock latency matters

**Cost:** N parallel sub-agent contexts + one merge turn. Higher than
direct invocation, but faster wall-clock and produces better reports
because each sub-agent stays focused on its single perspective.

**Validation checklist before adopting this pattern:**
- [ ] Can I run all sub-agents at the same time without ordering issues?
- [ ] Does each persona produce a different *kind* of finding, not just the
      same finding from a different angle?
- [ ] Will the merge step fit in the main agent's remaining context?
- [ ] Is the user's wait time long enough that parallelism is actually
      noticeable?

If any answer is "no," fall back to direct invocation or a single-persona
command.

---

### 4. Sequential pipeline as user-driven commands

The user runs commands in a defined order, carrying context (or commit
history) between them. There is no orchestrator agent — the user IS the
orchestrator.

```
user runs:  spec  →  plan  →  task  →  task (bug)  →  review  →  ship
```

**Use when:** the workflow has dependencies (each step needs the previous
step's output) and human judgment between steps adds value.

**Cost:** one sub-agent context per step. Free for the orchestration layer
because there is no orchestrator agent.

**Why not automate it:** an LLM "lifecycle orchestrator" would (a) lose
nuance between steps because it has to summarize for hand-off, (b) skip the
human checkpoints that catch wrong-direction work early, and (c) double the
token cost via paraphrasing turns.

---

### 5. Research isolation (context preservation)

When a task requires reading large amounts of material that shouldn't
pollute the main context, spawn a research sub-agent that returns only a
digest.

```
main agent → research sub-agent (reads 50 files) → digest → main agent continues
```

**Use when:**
- The main session needs to stay focused on a downstream task
- The investigation result is much smaller than the input it consumes
- The decision quality benefits from the main agent having room to think
  after

**Examples:** "Find every call site of this deprecated API across the
monorepo," "Summarize what these 30 decision records say about caching."

**Cost:** one isolated sub-agent context. Worth it any time the alternative
is loading hundreds of files into the main context.

If the host provides a built-in read-only explore/search subagent, prefer
it over defining a custom research persona; define a custom one only when
you need a domain-specific system prompt the default wouldn't infer.

---

## Host capability mapping

This catalog is harness-agnostic, but hosts differ in what they enforce:

| Capability | Implication |
|---|---|
| Subagents | Pattern 3: the main agent fans out; sub-agents only report back. Parallel execution requires issuing the spawn calls **in a single turn** — sequential turns serialize. |
| Teammate-style agents ("teams") | Peers that message each other and share a task list. Right for adversarial/collaborative work; higher cost. Often experimental. |
| Platform-enforced limits | Some hosts forbid subagents spawning subagents, or nested teams — anti-patterns B and D then fail by construction. Do not rely on this; keep the rule anyway. |
| Per-persona frontmatter | Fields like `tools`, `model`, `disallowedTools`, `maxTurns` may be honored only in subagent mode — check the host. If a persona depends on a skill or tool being loaded, configure it at session level so it works in both modes. |
| Built-in read-only agents | Many hosts ship explore/plan/general-purpose agents. Don't redefine them; layer specialist personas on top. |
| Cost knobs | If the host allows per-persona model selection, cheap models for coverage scans and strong models for security review is a legitimate optimization. |
| Declarative routing | A project routing table (`.scopegrain/policy/agent-routing.json`) may map task/plan key prefixes or backlog domains to `agentRole` and baseline `requiredCapabilities`. This is data consumed when the orchestrator builds a brief, not a router persona and not an execution mechanism. First matching rule wins; absent matches preserve the declared role/default. |

### Worked example: teammate mode for competing-hypothesis debugging

Use teammates instead of fan-out when the value comes from investigators
**challenging each other**, not from parallel coverage:

> *Checkout occasionally hangs ~30 s before completing, roughly once in 50
> sessions, no errors in logs, started after last week's release.*

Plausible mutually-exclusive causes: a race in the new confirmation flow, an
auth check falling through to a slow synchronous call, a missing index that
scales with cart size, a flaky third-party retrying silently.

| | Fan-out (subagents) | Teammates |
|---|---|---|
| Sub-agents see | The same diff, different lenses | A shared task list, each other's messages |
| Output | Independent reports → one merge | Adversarial debate → consensus root cause |
| Right when | You want a verdict on a known artifact | You want to *find* the artifact among hypotheses |

A fan-out is a verdict; a team is an investigation. Trigger by describing
the symptom and naming which persona lenses to spawn and instructing them
to challenge each other's theories until two can disprove the others'.

**Do not** rebuild this as a command that fans out subagents — subagents
can't message each other, and you'd lose the adversarial debate that makes
the pattern work. Document the trigger prompt as a snippet instead.

**When *not* to use teammates:** production-bound verdict on a known diff
(fan-out), one perspective on one artifact (direct invocation), sequential
lifecycle (Pattern 4), read-heavy research with a small digest (Pattern 5).

---

## Topology and lifecycle vocabulary

Brief glossary fixing the words for the topologies and lifecycle points
above. The topology names are borrowed as vocabulary only (task 424,
claude-flow/Ruflo wording; licence unverified) — no runtime or memory is
adopted. The canonical term wins in new docs and briefs; the "avoid"
column lists synonyms that already collide or imply a mechanism this
repo does not have. **Status** is literal: *implemented* names a mechanism
in `src/` or a normative reference here; *host/experimental* is provided
by some hosts, not by harness core; *not implemented* must not be claimed.

### Topologies

| Canonical term | Definition (anchored to this repo) | Maps to | Status; avoid |
|---|---|---|---|
| hierarchical (depth-1) | A lead/command dispatches personas or subagents that only report back, and the merge stays in the lead's context — orchestration depth at most 1. | Patterns 2–3; anti-pattern D bounds it | Implemented as discipline (`parallel-scope-guard`: dispatch depth ≤ 1), not as a runtime. Avoid "hierarchical swarm" or "coordinator tree" for multi-layer routing — that is anti-patterns A/D. |
| fan-out with barrier | Independent, write-disjoint lanes run in one wave and fan-in waits for every member result, inspects the actual artifacts, and the wave gate decides before the next wave starts. | Pattern 3 + `references/parallel-scope-guard.md` (empty write intersection) + `references/wave-gate.md` | Implemented procedurally (lead fan-in + wave gate over `derivedWaves`). Avoid bare "parallel batch"/"swarm run" when the barrier is required, and avoid implying a sandbox barrier primitive — the runner has none. |
| pipeline | Dependent steps run in a defined order, each consuming the previous step's output, with the user carrying context (or commit history) between steps. | Pattern 4; `pipeline` command modes `plan`/`task`/`run` | Implemented as user-driven commands. Avoid "automated pipeline" or "lifecycle orchestrator" as endorsed — that is anti-pattern C. Avoid "chain" unqualified: it also names a model-lane fallback chain. |
| mesh (teammate mesh) | Peers share a task list and message each other, challenging each other's hypotheses until a consensus cause survives. | Worked example above (host teammate mode); no numbered pattern | Host/experimental only: harness core provides no peer-messaging runtime, and subagents cannot message each other. Avoid "mesh" for Pattern 3 fan-out and avoid implying a core mesh topology exists. |

Patterns 1–2 are the degenerate depth-1 cases (no fan-out, no barrier):
direct invocation and the single-persona command. Research isolation
(Pattern 5) is a depth-1 hierarchical dispatch whose payload is a digest.

### Fixed terms already in use

| Canonical term | Definition (anchored to this repo) | Avoid |
|---|---|---|
| wave (ES: oleada) | The set of plan tasks at one Kahn dependency level (`derivedWaves` in `src/core/plans`), dispatched together only when their predicted write scopes are disjoint; waves are sequential by construction. | "Sprint"/"round" as synonyms in plan records; "batch" is generic prose only. |
| lane — always qualify | (a) *write lane*: one wave member's disjoint predicted write scope (`parallel-scope-guard`). (b) *model lane*: the scalar model/variant or ordered fallback chain resolved per role/tier (`src/core/agent-routing.mjs`, tasks 359/360/397). The bare word names both mechanisms. | Unqualified "lane" in new briefs and docs — say "write lane" or "model lane". |
| job | One declared command execution inside a sandbox (`JobSpec`: command, argv, cwd, env, timeout and capture bounds) ending in a terminal `JobResult` (`exited`/`timeout`/`spawn-error`); `runJobForTask` resolves, creates, execs and destroys around it (task 372, `src/runner/sandbox.mjs`). | Calling a task, a subagent session or a worker a "job" — a job is the sandbox unit, not the task unit. |
| gate — always qualify | (a) *pre-action gate* (`task gate`): the machine decision asked before an edit-class tool runs — exit 0 allow, 2 deny, 3 require-gate, 1 error fail-closed; gate hosts are devin/opencode/antigravity (`src/hosts/gate-proposal.mjs`). (b) *wave gate*: the evidence-package close contract at a wave boundary (`references/wave-gate.md`). | Bare "gate" for any checkpoint or approval; name which gate, or it is ambiguous. |
| risk hold | A persisted entry in the opt-in tool-risk queue (task 370): at/above the declared `minRisk`, medium/high is held (ask) and critical is denied, with a TTL; release requires a desk credential separate from the raising token — the raiser can never release its own hold. | Generic "hold"/"pause"/"lock"/"block" interchangeably. `STALL` is a lifecycle state, not a risk hold. |
| stencil | Not a term of this repo (no occurrence in `src/` or `resources/` at the task-424 audit): do not import it as a synonym. | Using "stencil" for the nearest real mechanisms: a *scaffold* task that creates file boundaries before parallel lanes (`parallel-scope-guard`), or a catalog profile/template where one is actually named. |

### Lifecycle hook points and runner primitives

| Canonical point | What exists in this repo | Status; avoid |
|---|---|---|
| pre-task | Before dispatch: the predicted-scope/wave-formation check in PLAN (`parallel-scope-guard`) and methodology gates, plus declarative `before` hooks from `policy/hooks.json` projected into the packet (`hooksFor` in `src/core/workflows.mjs`). | The guard is a lead procedure; `before` hooks are advisory data the harness never executes (`src/core/hooks-policy.mjs`). Avoid "a pre-task hook runs…" for core. |
| post-task | Declarative `after` hooks (same advisory projection, never executed by the harness); the real closing path is per-task contract commands, fresh review, and — on the runner path — the independent verifier policy over the terminal `JobResult` and observed artifacts, then the lead's close/STALL ladder. | The verifier (task 369, `src/runner/verifier-policy.mjs`) is evaluation, not a hook callback. Avoid "post-task hook" for any core execution. |
| pre-tool / pre-action | Two distinct mechanisms: (1) `preAction`, the bounded executable layer in `hooks-policy` — closed `when` conditions over task metadata (`action`, `stateIn`, `scopeOverlapIn`, `dataClassificationIn`, `budgetExhausted`, …) mapped to `block`/`require-gate`/`record`, never argv or scripts; (2) the `task gate` host bridge asked *before* an edit-class tool runs on gate hosts. | Conflating `preAction` with the generic declarative `before` hook. `task gate` covers edit-class tools only — shell, network and MCP calls are not intercepted by it. |
| post-tool | No executable post-tool hook exists in core (no `postAction` counterpart in `src/` at the task-424 audit). The nearest post-execution records are the verifier policy over the `JobResult` (task 369) and the gate-decision log of `task gate` outcomes — neither is a post-tool callback. | Claiming post-tool hooks fire in the harness. Mark the term foreign/experimental when an external vocabulary uses it. |

Runner primitives behind "job" and the barrier vocabulary are the sandbox
provider contract in `src/runner/sandbox.mjs` — `create → exec → destroy`,
with `pause`/`checkpoint`/`restore`/`sync` declared on the same contract —
and its realised path `runJobForTask` (resolve → create → exec → destroy,
destroy failure never masks the job outcome). That lifecycle is per-job:
it contains no wave, lane or barrier concept; those stay lead/wave-gate
vocabulary above.

---

## Anti-patterns

### A. Router persona ("meta-orchestrator")

A persona whose job is to decide which other persona to call.

```
/work → router-persona → "this needs a review" → code-reviewer → router (paraphrases) → user
```

**Why it fails:**
- Pure routing layer with no domain value
- Adds two paraphrasing hops → information loss + roughly 2× token cost
- The user already knew they wanted a review; they could have invoked it
  directly
- Replicates the work that commands and intent-mapping already do

**Instead:** add or refine commands; document intent → command mapping in
the project's agent instructions.

### B. Persona that calls another persona

A `code-reviewer` that internally invokes a `security-auditor` when it sees
auth code.

**Why it fails:**
- Personas were designed to produce a single perspective; chaining defeats
  that
- The summary the caller passes loses context the callee needs
- Failure modes multiply (whose output format wins? whose rules apply?)
- Hides cost from the user

**Instead:** the calling persona *recommends* a follow-up audit in its
report. The user or a command runs the second pass.

### C. Sequential orchestrator that paraphrases

An agent that runs spec → plan → task → … on the user's behalf.

**Why it fails:**
- Loses the human checkpoints that catch wrong-direction work
- Each hand-off summarizes context — accumulated drift over a long pipeline
- Doubles token cost: orchestrator turn + sub-agent turn per step
- Removes user agency exactly where judgment matters most

**Instead:** keep the user as orchestrator; document the recommended
sequence and let users invoke it.

### D. Deep persona trees

A ship command calling a pre-ship coordinator calling a quality coordinator
calling the actual reviewer.

**Why it fails:**
- Each layer adds latency and tokens with no decision value
- Debugging becomes a multi-level investigation
- Leaf personas lose context to multiple summarization steps

**Instead:** keep orchestration depth at most 1 (command → personas); the
merge happens in the main agent.

---

## Decision flow

```
Is the work one perspective on one artifact?
├── Yes → Direct invocation. Stop.
└── No  → Will the same composition repeat?
         ├── No  → Direct invocation, ad hoc. Stop.
         └── Yes → Are sub-tasks independent?
                  ├── No  → Sequential user-driven commands (Pattern 4).
                  └── Yes → Parallel fan-out with merge (Pattern 3).
                           Validate against the checklist above.
                           If any check fails → single-persona command (Pattern 2).
```

## When to add a new pattern to this catalog

Add a new entry only after:

1. You've used the pattern at least twice in real work
2. You can name a concrete artifact in this repo that demonstrates it
3. You can explain why an existing pattern wouldn't have worked
4. You can describe its anti-pattern shadow (what people will mistakenly
   build instead)

Premature catalog entries become aspirational documentation that no one
follows.

<!-- Cross-references: → see ship-runbook.md, skills-engineering.md, task-domain.md -->
