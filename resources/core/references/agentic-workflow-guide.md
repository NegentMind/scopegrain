# Working with agents - adapted guide from ECC's workflow docs

Source: ECC `COMMANDS-QUICK-REF.md`, `the-shortform-guide.md` and
`the-longform-guide.md` at
`4adeee6732a12d1540f49a4d50a38ce8c97f9a53` (MIT-ECC-AFFAAN), task 581 of the
`ecc-integration` chain. Adapted for Scopegrain: the durable techniques are
kept and re-pointed at Scopegrain surfaces; ECC's slash commands, plugins,
installers, hook JSON and model names are not reproduced, and no example here
is meant to be executed. This is documentation, not a program.

## The durable unit is the workflow, not the shortcut

ECC's shortform guide makes one point that outlives its command list: slash
entries are convenient, but the durable unit is the underlying workflow -
the reusable prompt, structure and supporting files behind it. Its own
policy then says `skills/` is canonical and `commands/` a legacy shim.

In Scopegrain a command is a catalog packet that resolves its skills, rules
and references (see `references/workflow-profiles`); there is no legacy
tier. The transferable habit: when a shortcut and its workflow disagree,
fix the workflow once instead of maintaining two entry points.

## Automation belongs at lifecycle boundaries, with consent

ECC hooks fire on tool calls and lifecycle events - before a tool runs,
after it finishes, on a submitted prompt, at stop, before compaction, on
notification - and the guide's advice is to create them conversationally
rather than by hand-writing JSON.

Scopegrain's position is narrower and stated in `templates/project-instructions.md`:
native host hooks are projected as reviewable artifacts, listed in an
activation plan, and installed only with explicit consent
(`scopegrain host activate --project . --host NAME --gate-only --apply`);
they evaluate edit-class and —where a host surface is wired— exec-class
tools through `scopegrain task gate` and are
workflow control, not a sandbox. The lesson kept: automation at a lifecycle
boundary is useful only when the boundary is declared, reviewable and
revocable - and a hook is never a security control.

## Subagents: scope first, tools second

ECC delegates to subagents with limited scopes, optionally sandboxed to
specific tools, and warns that the orchestrator holds semantic context the
subagent lacks. The longform guide's fix is the iterative-retrieval loop:
evaluate every return, ask follow-ups, let the subagent go back to the
source, and stop at a small cycle limit - passing objective context, not
just the literal query.

Scopegrain already carries this in `references/orchestration-patterns` and
`references/parallel-scope-guard`: a role is briefed with its input, its
boundary and its output contract (`prompts/plan-brief`,
`prompts/plan-execution`, `prompts/iteration-loop`), independent work can run
in parallel only when scopes do not overlap, and a delegated result is
evidence to be judged - not an authority.

The sequential-phase pattern also transfers as-is: one clear input and one
clear output per phase, each phase's output feeding the next, never skipping
a phase, and intermediate results stored in files instead of in context.

## Rules and memory: modular, narrow, disposable

ECC keeps always-follow guidance as modular rule files by concern and
warns that memory is useful and also gasoline - a payload can be planted,
wait and assemble later.

Scopegrain: catalog rules are the always-follow layer
(`rules/safety`, `rules/workflow`, `rules/evidence`, ...), and the memory
store under the configured state path is the session layer. Keep memory
narrow (`rules/memory-budget`): no secrets in memory files, project memory
separate from user-global memory, reset or rotate after untrusted runs, and
disable long-lived memory for high-risk work.

## MCPs and the context budget

ECC's rule of thumb: keep many MCP servers configured but disable everything
unused - "under 10 enabled, under 80 tools" - because every tool definition
eats the context window before the work starts. It also suggests replacing a
thin MCP wrapper with a skill or command over the platform's own CLI when
that is cheaper.

Scopegrain treats MCP descriptors as catalog entries projected per host as
reviewable proposals: nothing is auto-enabled or auto-registered, and an
external server is an operator decision with its own transport and
credentials. The transferable rule is the budget discipline: enable only the
servers the current work needs, and prefer a governed local surface over a
chatty remote tool when both can do the job.

## Plugins and extensions

ECC installs plugins from marketplaces. Scopegrain's equivalent is
governed distribution: extensions, presets and bundles are registered
explicitly from a `file://` catalog (`scopegrain dist extension-register`,
`scopegrain dist preset-register`, `scopegrain dist bundle-install`), with
file and size caps, and remote catalogs are refused. There is no marketplace
and no implicit download: adopting third-party content is an explicit,
reviewed act.

## Context and memory management

The longform guide's techniques, kept in substance:

- At the end of a session, write a summary file: what worked (with
  evidence), what was attempted and failed, what is left. Review it, edit
  it, then start the next session from it instead of from a polluted
  context.
- Clear context strategically: once the plan is settled, work from the plan
  rather than from accumulated exploration.
- Inject context deliberately (a host flag or a scoped file) instead of
  loading everything in every session; prefer appending to replacing the
  host's system prompt.
- Persist memory at lifecycle events (before compaction, at stop, at session
  start) if the host supports it.

Scopegrain equivalents: `skills/session-handoff`, `scopegrain context` (the
read-only session packet), `scopegrain session record` and
`scopegrain session resume`, and plans as durable state. The substance:
an explicit continuation record beats trusting context not to rot.

## Continuous learning: a repeat is evidence, not a write

ECC's advice: if you had to repeat a prompt, the pattern belongs in a skill.
Scopegrain keeps the observation and adds a gate: repeated corrections are
evidence for a capture or a rule proposal (`scopegrain capture create`,
`scopegrain capture review --apply`), reviewed by the owner - never an
automatic write into the catalog.

## Token economics

ECC's points: delegate to the cheapest model that is sufficient, keep files
modular because small files are cheaper to read and easier to get right, and
prefer precise search over broad dumps.

Scopegrain does not choose models - that is the host's and the owner's
decision (`references/model-routing-categories` declares the categories).
What transfers: narrow reads, focused tasks, small files, and delegating
exploration instead of pulling a whole tree into the main context.

## Verification loops and evals

- Eval styles: checkpoint-based (verify against defined criteria before
  proceeding) and continuous (full suite plus lint after major changes).
- pass@k - at least one of k attempts succeeds - answers "can it work?".
  pass^k - all k attempts succeed - answers "does it work every time?".
  Choose by whether reliability or possibility is the question.
- Benchmark a skill by forking the same request with and without it and
  comparing the logged output.

Scopegrain equivalents: `commands/verify-work`, the evidence rule
(`rules/evidence`: never claim an unexecuted check passed), and
`scopegrain eval replay` for recorded scenarios. A verification loop is
only as good as the honesty of its record.

## Parallel sessions

ECC's parallelization advice: fork conversations for non-overlapping work,
use git worktrees for overlapping work, keep each instance's scope
well-defined, and add a terminal only out of necessity - the goal is the
minimum viable parallelization. The cascade method: open tasks to the right,
sweep left to right, focus on three or four at a time, and name every chat.

Scopegrain: `scopegrain worktree` and `references/parallel-scope-guard` give
the same discipline inside the harness - one task per worktree, declared
scope, no commit or push without authorization, and a lead that owns the
record.

## Groundwork that compounds

ECC's kickoff pattern - one instance scaffolding, one researching, then
reusable patterns (subagents, skills, commands, planning patterns, MCP tools,
context-engineering patterns) compounding over time - maps to Scopegrain's
onboarding posture: `skills/project-onboarding`, `scopegrain init` and
`scopegrain doctor` investigate first and propose, and the owner approves
before anything is written. Build the reusable pattern once, in the catalog.

## Command families, mapped

ECC's quick reference groups roughly 94 slash commands and a memory CLI.
The table below maps the families to existing Scopegrain surfaces. It is a
map, not a promise: a row with no equivalent says so.

| ECC family | Examples in the source | Scopegrain surface |
|---|---|---|
| Planning | `/plan`, `/multi-plan`, `/plan-prd` | `commands/plan-work`, `commands/specify-change`, `skills/writing-plans` |
| Review | `/code-review`, `/review-pr`, `/quality-gate`, `/santa-loop` | `commands/review-change`, `skills/unified-review`, `skills/independent-review`, `references/review-gate-contract` |
| Orchestrated review | `/orch-review` | `commands/orch-review` (declarative replica, task 580) |
| Build and debug | `/build-fix`, language build resolvers | `skills/systematic-debugging`, `skills/debugging-and-error-recovery` |
| Testing | `/test-coverage`, per-language `/test` | `skills/test-driven-development`, `references/test-suite`, `references/testing-patterns` |
| Session management | `/save-session`, `/resume-session`, `/checkpoint` | `skills/session-handoff`, `scopegrain session record/resume` |
| Learning | `/learn`, `/learn-eval`, `/evolve`, instincts | `scopegrain capture create/review`, `scopegrain memory add` |
| Project setup | `/project-init`, `/auto-update`, `/setup-pm` | `skills/project-onboarding`, `scopegrain init`, `scopegrain update` |
| Harness audit | `/harness-audit`, `/security-scan` | `commands/audit-harness`, `commands/audit-project`, `skills/security-and-hardening` |
| Cost and usage | `/cost-report`, `/token-card` | No direct equivalent: Scopegrain records self-reported session operations and folds local telemetry (`references/telemetry-retention`); it does not price models |
| Marketing and content | `/marketing-campaign` | No equivalent in the catalog |

## Not adopted here

ECC's slash-command set, plugin marketplace, hookify workflow, model names
and the 80% coverage mandate as a universal rule. Scopegrain's quality floor
is set by `references/quality-floor` and by each task's acceptance criteria,
not by importing another product's threshold.
