---
title: Workflows, plans and operational continuity
kind: guide
---
<!-- translated-from: docs/internal/workflows.md @ 2026-12-29 -->
# Workflows and continuity

> English translation. The canonical Spanish document is
> [`../workflows.md`](../workflows.md); the Spanish text prevails if they diverge.

All commands on a project take `--project P` and accept
`--config relative/path/config.json`. The examples are syntax and
synthetic data, not execution evidence.

## Catalog and procedures

```powershell
node bin/scopegrain.mjs catalog list
node bin/scopegrain.mjs catalog show agent reviewer
node bin/scopegrain.mjs catalog check
node bin/scopegrain.mjs catalog select --project P --profile minimal --with capability:database
node bin/scopegrain.mjs catalog legacy skill
node bin/scopegrain.mjs catalog legacy-show skill ponytail
node bin/scopegrain.mjs workflow audit --project P --mode review --profile core
```

A package resolves command, roles, skills, rules, references, profile,
configured paths and, with `--task UUID`, state and permitted actions.
Resource paths are relative to `resourceRoot`, which identifies the
configuration directory inside the project. `paths` contains artifact
destinations relative to the project root. The core profile always
complements any chosen profile. No instruction is executed
automatically and no agent is created.

The packet carries `resourceCost`: a local `utf8-bytes/4` heuristic
estimate over the resolved contents (post `composeResource`/presets) —
never the host tokenizer count. It reports a `total` and a `byBucket`
breakdown (`command`, `profile`, `agents`, `skills`, `rules`,
`references`, `prompts`, `mcps`); resources contributed by active
extensions add into their bucket. Advisory metadata counted inside the
packet document limit.

Rules carry a declared activation filter, traced in `rulesFiltered`:
a rule whose `meta.status` is not `active` never enters the packet
(`proposed` is not approved policy; `archived` is dead) and, when the
packet is built with `--task`, `activation.globs` is evaluated against
`task.scope` with a built-in matcher (`*`, `?`, `**`; case-insensitive).
Globs match literal scope entries — a directory entry does not expand
to its descendants. A rule without `activation.globs` is transversal
and always applies; an empty scope excludes every glob-scoped rule
(fail closed). `activation.stacks`/`languages` are data for hosts and
do not gate packaging. Without `--task` every declared active rule is
included. The gate covers extension-contributed rules too, and each
exclusion lands in `rulesFiltered` with its reason — never silent.

A rule declaring `enforcement.verificationRef` gets an advisory
`verifyRef` projection: `{id, exists, approved?, cwd?}` resolved
against the owner-curated `verification.commands` store — declared
rules and extension-contributed ones alike (`approved`/`cwd` appear
only when `exists === true`). An unknown id produces a packet warning,
never a failure; an unreadable store degrades to `exists: null`
(indeterminate) plus one store-level warning, since claiming a miss
there would report unverifiable data as verified. The harness never executes commands discovered in rules —
the ref is a pointer into a store the owner already vetted, nothing
more.

Packets also carry an advisory rule lint in `warnings`: pairs whose
`activation.globs` may share a path while `enforcement.level` differs,
non-active siblings overlapping an active rule, and declared deps on
filtered or missing rules. `doctor` reports the same lint as a
warning-level `rule-lint` check — advisory only, never blocking.

Local rules can also be imported from existing instruction files
(`scopegrain rule import --from AGENTS.md`): the file is segmented on
headings and each section lands as a `Status: Proposed` draft with
`origin.source: imported` — one-way, hash-deduped, never executing or
rewriting the source.

The full rule file contract (bounded frontmatter, activation,
lifecycle, no-inline-commands) lives in
`resources/core/references/rules-format.md`.

Compatible aliases use the same `workflow` interface, not divergent
implementations. Declared modes are validated; unknown names or modes
are rejected. The web/rust/python/database profiles are optional and do
not install stacks, tools or services.

## Plans with dependencies

The following V1 example of `plan create --input plan.json` requires
`manual` mode. In Organic/SDD mode, use real structured references
`specId`, `designId` and per-task scenarios; see
[methodology](methodology.md).

```json
{
  "key": "entrega",
  "title": "Cambio acotado",
  "authorContext": "implementacion-a",
  "tasks": [
    {"key": "base", "title": "Base", "contract": "Contrato verificable", "scope": ["src"], "dependsOn": []},
    {"key": "api", "title": "Interfaz", "contract": "Contrato de interfaz", "scope": ["src"], "dependsOn": ["base"]}
  ]
}
```

The preview does not write. `--apply` creates exclusively plan and
tasks. A plan with the same key is not overwritten. Keys are lowercase
alphanumeric with hyphens, up to 64 characters; 1..100 tasks are
allowed. Cycles, nonexistent dependencies and unsafe scopes are
rejected. Persisted records are also revalidated: altering the JSON
does not bypass the DAG, identity, timestamp or size checks.

`plan list`, `plan show entrega` and `plan next entrega` read current
records. A dependency releases its successor when it reaches CLOSE, not
when it is declared finished in a conversation. The ready, active,
blocked and closed states do not replace each task's state machine.
Execution uses [transitions and evidence](../../en/task-workflow.md).

`plan run entrega` computes the full execution agenda as waves derived
from the DAG: each wave groups tasks whose pending dependencies were all
scheduled in earlier waves and marks `parallel: true` when they can run
concurrently. Tasks triaged `defer|skip|blocked` are reported under
`triaged`; active or closed tasks are not rescheduled. Without
`--apply` the verb is read-only and returns `{plan, waves, triaged,
unscheduled}`; with `--apply` it persists progress checkpoints under the
project state so a resume does not repeat waves. The host/agent performs
each task's work and records transitions and evidence itself;
Scopegrain orders, it does not execute.

## Immutable artifacts

```powershell
node bin/scopegrain.mjs artifact add review --project P --input review.json
node bin/scopegrain.mjs artifact list review --project P
node bin/scopegrain.mjs artifact show review UUID --project P
```

Input: `{"title":"Revision","body":"Hallazgos y limites","references":[]}`.
References are safe relative project paths; external citations can be
documented in the body. `--apply` authorizes the creation. Identity is
its own UUID; a historic artifact is not edited to rewrite evidence.
Contextual provenance is written in the body. The document limit
applies to the complete serialized JSON, not only the input text; an
oversized document is rejected before persisting
(`DOCUMENT_TOO_LARGE`).

| Type | Configured destination |
| --- | --- |
| spec | plans/specs |
| design (V2) | plans/designs |
| report | reports |
| review | reports/reviews |
| research | research |
| decision | decisions |
| lesson | memory/lessons |
| handoff | memory/handoffs |

By default, all those destinations live under `.scopegrain/`, not
`docs/`. A project may keep explicitly chosen old paths; existing files
are never moved or deleted because of a change of defaults.

The generic V1 `spec` does not satisfy a formal reference. Typed
operations distinguish structured specification, design bound to its
digest and a `report` bound to a REVIEW revision; `outcome create` with report
V2 is the canonical path and `artifact add report` / `report save` remain
compatible deprecated aliases (ADR 0010). An outcome is not a
new folder type or a certification of the cited files.

## Approvals and actions

Suite figures change with each run and are not pinned here: the last recorded
local full run (2026-12-29, post 0.2.1) and its scope are in
[verification](verification.md) (3603 tests reported, 3600 pass, 1 failure in a
fixture fixed afterwards and 2 platform skips; the historical 1540/1440 figure
is from 2026-11-24). Recorded self-run native pilots are Devin Local
(2026-11-17), Antigravity App/CLI (2026-11-19) and OpenCode V2 (2026-11-23,
revalidated 2026-12-29 with `opencode v2.6.7`); the other projected hosts and
surfaces remain experimental legacy without promised support.
See results and limits in [verification](verification.md).

The `approval target/create/show/answer` operations separate content
identification, question, read and answer. Previewing an answer does
not modify persisted consent. Applying it requires current revision and
`expectedTargetDigest`, revalidated under lock; it is not a generic
overwrite nor an approval of native tools.

`methodology check` queries ACT or ACCEPT without writing. The workflow
package includes mode and methodological result and obtains its actions
from the same evaluation. A revocation removes `edit` where applicable;
querying the metadata does not replace the workflow edge or host
permissions. Session budgets use those effective actions.

## Sessions and recovery

```powershell
node bin/scopegrain.mjs session create --project P --task UUID --limit 20
node bin/scopegrain.mjs session record SESSION_UUID --project P --revision 0 --input event.json
node bin/scopegrain.mjs session resume SESSION_UUID --project P
```

Event: `{"action":"read","evidence":"Fuente inspeccionada","context":"paso-1"}`.
Creating or recording requires `--apply`. Recording uses CAS, exclusive
lock and action validation against the task's current state. The
explicit limit is 1..10000 registered operations. Exhaustion, stale
revision or disallowed action do not advance the session. An append
whose clock goes backwards relative to the last event is rejected,
without reordering history or modifying existing bytes.

`resume` returns current state and evidence, events and remaining
budget; it does not repeat commands, clean locks or reactivate work on
its own. Operational documents have a 1 MiB limit. The budget does not
count unregistered native calls, tokens, money or time.
The optional per-event `tokens` field and `tokenLimit` are caller
self-reported declarations (`self-reported-unverified`), never observed
by the harness.

## Review-to-check promotion, cold review, briefs and lanes

These four team rules complement the task cycle; they live here and in
`CONTRIBUTING.md` so they do not depend on a reviewer's memory.

### From review comment to check

If a review comment shows up **twice** in the same change, it is not answered in
prose again: it becomes a deterministic check in the same PR (a test, a lint
rule or a `doctor` check). A repeated comment is the signal that an automated
check is missing; the check names the rule and stays in the verification
evidence.

### Mandatory cold review

Changes in `src/core/**` and at trust boundaries (paths, CAS, journal,
verification, hooks and host adapters) require a **cold review**: a reviewer
with context distinct from the author (another session or person) who reads the
complete diff. If none exists, an explicit owner waiver with its reference is
recorded; a reviewer identifier in evidence is a declaration, not an
authenticated identity.

### Slice brief

Every work slice is delivered with a short brief containing:

- **Goal**: the observable outcome in one or two sentences.
- **Files**: the exact list of files the slice may edit.
- **Requirement IDs**: the requirements or scenarios it covers.
- **DoD**: the concrete commands that must pass and the evidence attached.

A slice that cannot name its files or its DoD is not ready yet.

### Lane discipline

Wave plans (`plan lanes/wave`), workspace areas and `worktree`s are used as
lanes with an owner: a lane edits only its files. Crossings are resolved by
explicit **handoff** (who hands over, which files and what comes next), never
by two agents editing the same file at once.

## Integrations

Native bridges and MCP fragments are delivered for review inside the
harness's `integrations/`. Activating them requires copying or merging
the appropriate ones into the host after reviewing their version and
permissions. See [native integrations](../../en/native-hosts.md) and
[security model](../../en/security.md). There is no universal interception.
