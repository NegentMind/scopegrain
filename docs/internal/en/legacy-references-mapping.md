<!-- translated-from: docs/internal/legacy-references-mapping.md @ 2026-12-21 -->
# Legacy → current references: mapping and selection by task

The legacy tree (`legacy/opencode/references`) and the provenance inventory (`provenance/legacy-inventory.json`) hold the same 24 entries: every one resolves to a current catalog resource and none is orphaned. The contract mentioned 25 because it listed `agent-skills-selection`, which does not exist in that tree or in the inventory; it is discarded with a recorded reason below. This document fixes the mapping and when to load each reference according to the task or action type.

## Mapping table

| Legacy | Current | State |
|---|---|---|
| `REFERENCE-SYNTHESIS` | `resources/core/references/reference-maintenance.md` | **renamed** (`resources/manifest.json` → `aliases`) |
| `accessibility-checklist` | `resources/advanced/references/accessibility-checklist.md` | direct |
| `architecture` | `resources/core/references/architecture.md` | direct |
| `backlog-format` | `resources/core/references/backlog-format.md` | direct |
| `build-system` | `resources/core/references/build-system.md` | direct |
| `clean-code-clean-architecture` | `resources/core/references/clean-code-clean-architecture.md` | direct |
| `definition-of-done` | `resources/core/references/definition-of-done.md` | direct |
| `dev-tools` | `resources/core/references/dev-tools.md` | direct |
| `floor-guard` | `resources/core/references/quality-floor.md` | **renamed** (`resources/manifest.json` → `aliases`) |
| `frontend-web` | `resources/advanced/references/frontend-web.md` | direct |
| `mcp-tools` | `resources/advanced/references/mcp-tools.md` | direct |
| `observability-checklist` | `resources/advanced/references/observability-checklist.md` | direct |
| `ocr-review` | `resources/advanced/references/ocr-review.md` | direct |
| `orchestration-patterns` | `resources/core/references/orchestration-patterns.md` | direct |
| `performance-checklist` | `resources/advanced/references/performance-checklist.md` | direct |
| `python-sdk` | `resources/advanced/references/python-sdk.md` | direct |
| `research-modules` | `resources/core/references/research-modules.md` | direct |
| `security-checklist` | `resources/advanced/references/security-checklist.md` | direct |
| `ship-runbook` | `resources/advanced/references/ship-runbook.md` | direct |
| `skills-engineering` | `resources/core/references/skills-engineering.md` | direct |
| `task-system` | `resources/core/references/task-domain.md` | **renamed** (`resources/manifest.json` → `aliases`, `task-system` → `task-domain`) |
| `test-suite` | `resources/core/references/test-suite.md` | direct |
| `testing-patterns` | `resources/core/references/testing-patterns.md` | direct |
| `understand-anything` | `resources/core/references/graph-investigation.md` | **renamed** (`resources/manifest.json` → `aliases`) |

The provenance inventory records every entry with its source and replacement; renamed ones live as aliases in the manifest, not as a copy of the file.

## Selection by task or action

Each reference is loaded on demand when the task or action type requires it; the "Declared by" column is derived from the `references` field of non-reference manifest entries and `tests/references-index.test.mjs` compares it row by row. A reference with no declared consumer is not dead: it is selected by topic when the task needs it.

| Reference | When to load it (task or action type) | Declared by |
|---|---|---|
| `architecture` | Structural changes, design or audit of the project's architecture; plans and specs that touch it. | amend-spec, analyze-structure, audit-project, plan-work, specify-change |
| `backlog-format` | Writing or reading backlogs, triage, plans, operational logs and derived metrics. | analyze-structure, audit-harness, audit-project, audit-web-performance, implement-task, investigate, plan-work, review-change, triage-work, verify-work |
| `build-system` | Read build or verification manifests and commands without inventing them. | verify-work |
| `clean-code-clean-architecture` | Review code clarity and boundaries without arbitrary style scores. | review-change, simplify-code |
| `definition-of-done` | Separate task acceptance, commit readiness and release readiness. | amend-spec, assess-release, implement-task, review-change, specify-change |
| `dev-tools` | Discover optional local tooling without assuming it as a prerequisite. | (no declared consumer) |
| `quality-floor` | Preserve approved quality requirements without weakening them to pass. | audit-project, verify-work |
| `frontend-web` | Web interface work: project evidence and inspection boundaries. | (no declared consumer) |
| `mcp-tools` | Review read-only harness tools and explicit transport boundaries. | audit-harness |
| `observability-checklist` | Instrumentation, evidence and correlation for operational claims. | audit-web-performance |
| `ocr-review` | Separate observed visual or text defects from inaccessible evidence in visual reviews. | (no declared consumer) |
| `orchestration-patterns` | Add commands or roles coordinating several agents; dependency-aware delegation and fan-in. | coordinate-plan |
| `performance-checklist` | Web performance changes: workload, environment, baseline and actual result. | audit-web-performance |
| `python-sdk` | Review the Python SDK contract and boundaries. | (no declared consumer) |
| `research-modules` | Derive research areas from the selected repository. | audit-harness, compare-options, coordinate-plan, implement-task, investigate, plan-recovery, plan-work |
| `security-checklist` | Review inputs, identity, permissions, sensitive data and dependencies. | audit-project |
| `ship-runbook` | Delivery preflight and action-specific recovery authorization; releases and rollbacks. | assess-release, plan-recovery, rollback-release |
| `skills-engineering` | Decide which skills to load by phase, task type and keywords; single catalog and provenance. | audit-harness |
| `test-suite` | Select verification from real scripts and declared acceptance criteria. | audit-project, verify-work |
| `testing-patterns` | Design regression, boundary, fault-injection and no-write assertions. | implement-task, simplify-code, verify-work |
| `graph-investigation` | Investigate symbols, call paths and blast radius with explicit fallback when no graph exists. | analyze-structure, audit-harness, compare-options, coordinate-plan, implement-task, investigate, plan-recovery, plan-work, specify-change |
| `accessibility-checklist` | Accessible names, semantics, operation and verified evidence in interfaces. | (no declared consumer) |
| `reference-maintenance` | Maintain evidence-backed references and avoid documentation drift. | (no declared consumer) |
| `rules-format` | Write or review rules with bounded frontmatter, activation and lifecycle without inline commands. | (no declared consumer) |
| `task-domain` | Task lifecycle, plans and preserved continuation state; agent integration with the task tool. | coordinate-plan, intake, report-status |
| `external-runner-contract` | Design or review resumable external plan runners (CAS claim, brief, RESULT, checkpoint). | (no declared consumer) |
| `workflow-profiles` | Per-type phase guides (bug, feature, refactor, research); advisory only, policy governs. | (no declared consumer) |
| `fresh-judge` | Create fresh-context reviews or judgments with bounded evidence and a typed verdict per check. | (no declared consumer) |
| `parallel-scope-guard` | Run tasks in parallel: predict disjoint write scopes and fail-closed paths. | orch-review |
| `review-gate-contract` | Define human review gates for plans with scopes, anchors, drift and human-only resolution. | orch-review |
| `model-routing-categories` | Choose agent role and model tier by work category and deep escalation. | (no declared consumer) |
| `telemetry-retention` | Define local telemetry retention (raw, daily rollup, purge) and disk budget. | (no declared consumer) |
| `merge-train` | Merge a reviewed task into the plan branch, run its verification and roll back on failure. | (no declared consumer) |
| `acp-subagent-contract` | Work with the experimental ACP-as-subagent contract (selector, permissions and LLM-mediated selector risk). | (no declared consumer) |
| `wave-gate` | Close a wave with a recorded evidence package, fresh review and bounded remediation. | coordinate-plan, verify-work |
| `opencode-backend-executor` | Explore the experimental backend execution substrate on win32 and its contract limits. | (no declared consumer) |
| `tool-risk-gate` | Assess tool risk in OpenCode and the opt-in hold queue; it is not a sandbox. | (no declared consumer) |
| `opencode-console-interop` | Consume declared OpenCode Console workspace budgets and policies without credentials or parallel billing; degrades to local budgets without federation. | (no declared consumer) |
| `verifier-policy` | Independent verifier policy: typed checks and a deterministic security-first decision. | (no declared consumer) |
| `workflows-readme` | Consult the declarative ECC workflows documentation (orch-review, contract and invocation). | orch-review |
| `agent-instruction-files` | Write or adapt agent instruction files; prompt defense and managed sections. | (no declared consumer) |
| `agentic-workflow-guide` | Design lifecycle automation with consent, subagents, memory, MCPs and worktrees. | (no declared consumer) |
| `agentic-security-guide` | Review attack surfaces, isolation, sanitization, least agency, observability and kill switches. | (no declared consumer) |

## Discarded candidates

- `agent-skills-selection`: the contract listed it as a possible missing item, but it does not exist in `legacy/opencode/references`, in `provenance/legacy-inventory.json` or in `provenance/legacy-source-manifest.json`. It is neither ported nor given an invented alias: skill selection is already standardized in `resources/core/references/skills-engineering.md` (SDP protocol) and references are selected with the table above.

## Limits

- The mapping declares coverage, not verbatim equivalence: the inventory classifies the work as `fresh-portable-procedure-not-verbatim-equivalence`, so the current references are fresh adapted material (they may generalize or rewrite the legacy) and are the current truth.
- `task-system` keeps its legacy id as an alias in `resources/manifest.json` toward `task-domain`, without duplicating the file; the other renamed ones already had a declared alias.
- `tests/references-index.test.mjs` pins this index: every legacy reference in the inventory must resolve to a current resource, the aliases must exist in the manifest and the mapping and selection tables must match the catalog.
