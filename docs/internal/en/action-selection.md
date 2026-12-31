<!-- translated-from: docs/internal/action-selection.md @ 2026-12-21 -->
# Agent and skill selection by action (f5-selection)

Closed action -> canonical agent + personalized catalog skills map, with
deterministic inference from task metadata and explicit CAS recording. It
covers planning and task-file/contract design actions (`plan`, `task-file`).
It is suggestive and read-only by default: it never writes
`task.agentRole`/`task.skills` nor injects resources into a packet without an
explicit selection.

## Action -> agent/skills map

| Action | Canonical agent | Skills | Inference signals |
|---|---|---|---|
| `plan` | `architect` | `planning-and-task-breakdown`, `writing-plans`, `spec-driven-development`, `discernment-nudge` | plan, planning, backlog, roadmap, planificar, planificacion, planes, plan de ejecucion |
| `task-file` | `requirements-analyst` | `clarify-intent`, `writing-plans`, `discernment-nudge` | task file(s), task-file, taskfile, ficha(s) de tarea, task contract, contrato de tarea, task record, task template |
| `implement` | `implementer` | `incremental-implementation`, `test-driven-development`, `code-review-and-quality` | implement(ar), implementation, feature, build, crear, anadir, develop |
| `debug` | `implementer` | `systematic-debugging`, `debugging-and-error-recovery`, `test-driven-development` | bug, fix, crash, error, failure, debug, depurar, corregir, fallo |
| `review` | `reviewer` | `code-review-and-quality`, `independent-review`, `unified-review` | review, revisar, revision, audit, auditoria |
| `research` | `researcher` | `web-research`, `source-driven-development`, `resolve-ambiguity` | research, investigar, compare, comparar, explore |
| `security` | `security-auditor` | `security-and-hardening`, `agent-security-hardening` (ECC adapted) | security, seguridad, auth, vulnerability, secret |
| `test` | `verification-engineer` | `test-driven-development`, `verification-loop` (ECC adapted), `unified-review` | test(s), testing, pruebas, coverage, cobertura, qa |
| `docs` | `documentation` | `documentation-and-adrs`, `article-writing` (ECC adapted), `session-handoff` | docs, documentation, adr, readme, guide, guia, changelog |
| `release` | `release-engineer` | `shipping-and-launch`, `release-notes-one-pager`, `git-workflow-and-versioning` | release, lanzamiento, deploy, publish, version |
| `performance` | `performance-engineer` | `performance-optimization`, `benchmark-methodology` (ECC adapted), `code-simplification` | performance, rendimiento, latency, benchmark, optimize |
| `frontend` | `implementer` | `react-patterns`, `angular-developer`, `accessibility` (ECC adapted) | frontend, ui, ux, css, react, angular, accessibility |
| `migration` | `architect` | `deprecation-and-migration`, `code-simplification`, `chained-pr` | migration, migracion, migrate, deprecate, refactor, upgrade |
| `integration` | `integration-engineer` | `api-connector-builder` (ECC adapted), `api-and-interface-design`, `source-driven-development` | integration, integracion, connector, webhook, api client |
| `ops` | `resilience-tester` | `kubernetes-patterns`, `agent-runtime-gateway-smoke-test` (ECC adapted), `shipping-and-launch` | ops, operations, kubernetes, docker, infra, gateway |

Every map target exists in the current canonical catalog (507 entries);
`tests/action-selection.test.mjs` pins it. Skills marked ECC adapted come
from `f5-agents-skills`/`f5-personalize` and are selected with their declared
`advanced` tier.

## Inference and overrides

- `resolveTaskAction(task)` normalizes `title`, `type`, `scope` and the
  `contract` without its acceptance clause (`Aceptacion:`/`Acceptance:`, so
  verification prose such as "a test that pins..." cannot invent an
  action), accent-stripped and lowercase. Weights: `title` and `type` x3,
  `scope` x2, `contract` x1; `authorContext` contributes no signal. It
  scores the declared signals (whole word or phrase; phrases/hyphens x3) and
  picks the highest score; ties follow map declaration order. No signals
  falls back to `implement` with `actionSource: "fallback"` and
  `matchedSignals: []`. `availableActions` is a frozen array.
- `--action A` (CLI) or `action` (MCP) forces the action; an unknown id fails
  with `INVALID_ARGS` listing the declared actions.
- `suggestActionSelection(ctx, task, { action })` returns
  `{action, actionSource, matchedSignals, availableActions, agent, skills,
  missing, declaredAgent, declaredSkills, note}`. Every agent/skill carries
  `kind`, `id`, `tier` and `reasons: ["action:<action>"]`. A map target
  missing from the workspace snapshot is declared in `missing` and never
  fabricated.
- The CLI (`task suggest`) and MCP tool `scopegrain_task_suggest` add the
  `selection` field to their response; the previous skill heuristic
  (`suggestions`, default `core` tiers) is unchanged.

## Real selection record (dogfood)

The dogfood task `f5-selection` (`f3bca8c9-4fe4-4c88-8198-da051887584b`)
recorded its real selection on the flow itself:

```text
scopegrain task suggest --project . f3bca8c9-4fe4-4c88-8198-da051887584b \
  --action task-file --record --agent requirements-analyst \
  --skills clarify-intent,writing-plans,discernment-nudge --apply
```

Result persisted in the task record (revision 2, a single CAS `meta-update`):

- `agentRole: "requirements-analyst"`, `skills: ["clarify-intent",
  "writing-plans", "discernment-nudge"]` (action `task-file`).
- Auditable note: `SKILLS_CARGADAS[ACT]: ... action:task-file (action
  mapping) ...` and `AGENTE_SELECCIONADO[ACT]: requirements-analyst -
  action:task-file (action mapping)`.
- The same task without `--action` infers `task-file` with
  `matchedSignals: ["task files"]` (checked in the same session).

The `--record` route requires an explicit selection (`--agent` and/or
`--skills`); the heuristic never self-records. Without `--apply` it
previews; with `--apply` it writes `agentRole`, the union of `skills` and the
notes in ONE CAS mutation through `task meta` (`updateTaskMeta`). Unknown
agent/skills or a `--phase` outside `policy/workflow.json` fail closed with
`INVALID_ARGS`.

## Declared limits

- The map is closed (15 actions); new actions require extending the map and
  its test. It is not a model-routing policy: model lanes remain in
  `policy/agent-routing.json`.
- Selection is a traceable proposal, not authorization or execution: it does
  not change task state, grant permissions or inject skills into the packet;
  only `task suggest --record --apply` persists the explicit selection.
- In a project with an outdated workspace snapshot (pre-ECC import), adapted
  skills may appear in `missing` until `update`; the curated targets used by
  `plan`/`task-file` already exist in earlier snapshots.

## Validation

```text
node --test tests/action-selection.test.mjs
node --test tests/task-suggest.test.mjs tests/task-suggest-feedback.test.mjs
node --test tests/mcp.test.mjs tests/mcp-methodology.test.mjs
node scripts/generate-docs.mjs --check
```
