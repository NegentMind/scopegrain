<!-- translated-from: docs/internal/legacy-rules-mapping.md @ 2026-12-21 -->
# Legacy → current rules: mapping and lazy loading

All 14 rules in the legacy tree (inventory 2026-11-24, plus its `README.md`) are covered today: none is orphaned. This document fixes the mapping and which resources load each rule.

## Mapping table

| Legacy | Current | State |
|---|---|---|
| `api-contract` | `resources/core/rules/api-contract.md` | moved to core |
| `concurrency-async` | `resources/advanced/rules/concurrency-async.md` | same |
| `core-engine` | `resources/advanced/rules/core-engine.md` | same |
| `durability` | `resources/advanced/rules/durability.md` | same |
| `frontend-web` | `resources/advanced/rules/frontend-web.md` | same |
| `indexes` | `resources/advanced/rules/indexes.md` | same |
| `js-ecosystem` | `resources/advanced/rules/js-ecosystem.md` | same |
| `mcp-integration` | `resources/advanced/rules/mcp-integration.md` | same |
| `memory-budget` | `resources/advanced/rules/memory-budget.md` | same |
| `open-core-licensing` | `resources/advanced/rules/licensing-and-provenance.md` | **renamed** (`resources/manifest.json` → `aliases`) |
| `python-bindings` | `resources/advanced/rules/python-bindings.md` | same |
| `query-dsl` | `resources/advanced/rules/query-dsl.md` | same |
| `release-ci` | `resources/advanced/rules/release-ci.md` | same |
| `server-mcp` | `resources/advanced/rules/server-mcp.md` | same |

The provenance inventory (`provenance/legacy-inventory.json`) records the same 14 entries with their source and replacement; the rename lives as a manifest alias, not as a copy.

## Lazy loading per consumer

Rules are not all loaded: a packet resolves only the ones its command/task declares (lazy is the default posture of `src/core/workflows.mjs`). Real references today:

| Rule | Referenced by |
|---|---|
| `angular-coding-style` | (no direct reference) |
| `angular-hooks` | (no direct reference) |
| `angular-patterns` | (no direct reference) |
| `angular-testing` | (no direct reference) |
| `api-contract` | amend-spec, analyze-structure, architect, integration-engineer, plan-work, review-change, simplify-code, specify-change |
| `arkts-coding-style` | (no direct reference) |
| `arkts-hooks` | (no direct reference) |
| `arkts-patterns` | (no direct reference) |
| `arkts-security` | (no direct reference) |
| `arkts-testing` | (no direct reference) |
| `clean-code` | clean-code-clean-architecture |
| `common-agents` | (no direct reference) |
| `common-code-review` | (no direct reference) |
| `common-coding-style` | (no direct reference) |
| `common-development-workflow` | (no direct reference) |
| `common-git-workflow` | (no direct reference) |
| `common-hooks` | (no direct reference) |
| `common-patterns` | (no direct reference) |
| `common-performance` | (no direct reference) |
| `common-security` | (no direct reference) |
| `common-testing` | (no direct reference) |
| `concurrency-async` | architect |
| `constitution` | agent-instruction-files, specify-change |
| `core-engine` | (no direct reference) |
| `cpp-coding-style` | (no direct reference) |
| `cpp-hooks` | (no direct reference) |
| `cpp-patterns` | (no direct reference) |
| `cpp-security` | (no direct reference) |
| `cpp-testing` | (no direct reference) |
| `csharp-coding-style` | (no direct reference) |
| `csharp-hooks` | (no direct reference) |
| `csharp-patterns` | (no direct reference) |
| `dart-coding-style` | (no direct reference) |
| `dart-hooks` | (no direct reference) |
| `dart-patterns` | (no direct reference) |
| `dart-testing` | (no direct reference) |
| `deviation` | task-brief |
| `durability` | agent-instruction-files, architect, plan-recovery, resilience-tester, rollback-release |
| `ecc-csharp-testing` | (no direct reference) |
| `ecc-fsharp-testing` | (no direct reference) |
| `ecc-golang-patterns` | (no direct reference) |
| `ecc-golang-testing` | (no direct reference) |
| `ecc-kotlin-patterns` | (no direct reference) |
| `ecc-perl-patterns` | (no direct reference) |
| `ecc-perl-security` | (no direct reference) |
| `ecc-perl-testing` | (no direct reference) |
| `ecc-python-patterns` | (no direct reference) |
| `ecc-react-patterns` | (no direct reference) |
| `ecc-react-testing` | (no direct reference) |
| `ecc-rust-patterns` | (no direct reference) |
| `ecc-rust-testing` | (no direct reference) |
| `ecc-typescript-patterns` | (no direct reference) |
| `evidence` | SKILL, a11y-architect, agent-evaluator, agentic-workflow-guide, analyze-structure, audit-project, audit-web-performance, bengali-reviewer, build-error-resolver, chief-of-staff, code-architect, code-explorer, code-simplifier, comment-analyzer, commit-reviewer, compare-options, conversation-analyzer, cpp-build-resolver, cpp-reviewer, csharp-reviewer, dart-build-resolver, django-build-resolver, django-reviewer, doc-updater, docs-lookup, e2e-runner, ecc-architect, fastapi-reviewer, flutter-reviewer, fsharp-reviewer, gan-evaluator, gan-generator, gan-planner, gdscript-reviewer, go-build-resolver, go-reviewer, harmonyos-app-resolver, harness-optimizer, healthcare-reviewer, homelab-architect, implement-task, implementer, investigate, java-build-resolver, java-reviewer, kotlin-build-resolver, kotlin-reviewer, lead, loop-operator, marketing-agent, mle-reviewer, network-architect, network-config-reviewer, network-troubleshooter, opensource-packager, opensource-sanitizer, orch-review, parallel-scope-guard, planner, pr-test-analyzer, python-reviewer, pytorch-build-resolver, rag-pipeline-reviewer, react-build-resolver, react-reviewer, refactor-cleaner, release-engineer, report-status, review-gate-contract, reviewer, rollback-release, ruby-reviewer, rust-build-resolver, rust-reviewer, security-auditor, security-reviewer, seo-specialist, silent-failure-hunter, spec-miner, swift-build-resolver, swift-reviewer, tdd-guide, triage-work, type-design-analyzer, typescript-reviewer, verification-engineer, verify-work, vue-reviewer |
| `frontend-web` | audit-web-performance |
| `fsharp-coding-style` | (no direct reference) |
| `fsharp-hooks` | (no direct reference) |
| `fsharp-patterns` | (no direct reference) |
| `golang-coding-style` | (no direct reference) |
| `golang-hooks` | (no direct reference) |
| `golang-security` | (no direct reference) |
| `human-decisions` | SKILL, a11y-architect, agent-evaluator, bengali-reviewer, build-error-resolver, chief-of-staff, code-architect, code-explorer, code-simplifier, comment-analyzer, commit-reviewer, compare-options, conversation-analyzer, cpp-build-resolver, cpp-reviewer, csharp-reviewer, dart-build-resolver, django-build-resolver, django-reviewer, doc-updater, docs-lookup, e2e-runner, ecc-architect, fastapi-reviewer, flutter-reviewer, fsharp-reviewer, gan-evaluator, gan-generator, gan-planner, gdscript-reviewer, go-build-resolver, go-reviewer, harmonyos-app-resolver, harness-optimizer, healthcare-reviewer, homelab-architect, intake, java-build-resolver, java-reviewer, kotlin-build-resolver, kotlin-reviewer, lead, loop-operator, marketing-agent, mle-reviewer, network-architect, network-config-reviewer, network-troubleshooter, opensource-packager, opensource-sanitizer, plan-recovery, planner, pr-test-analyzer, python-reviewer, pytorch-build-resolver, rag-pipeline-reviewer, react-build-resolver, react-reviewer, refactor-cleaner, release-engineer, requirements-analyst, review-gate-contract, rollback-release, ruby-reviewer, rust-build-resolver, rust-reviewer, security-reviewer, seo-specialist, silent-failure-hunter, spec-miner, swift-build-resolver, swift-reviewer, tdd-guide, type-design-analyzer, typescript-reviewer, vue-reviewer |
| `indexes` | algorithm-specialist |
| `java-coding-style` | (no direct reference) |
| `java-hooks` | (no direct reference) |
| `java-patterns` | (no direct reference) |
| `java-testing` | (no direct reference) |
| `js-ecosystem` | (no direct reference) |
| `kotlin-coding-style` | (no direct reference) |
| `kotlin-hooks` | (no direct reference) |
| `kotlin-testing` | (no direct reference) |
| `licensing-and-provenance` | assess-release |
| `mcp-integration` | audit-harness, integration-engineer |
| `memory-budget` | agent-instruction-files, agentic-security-guide, agentic-workflow-guide, coordinate-plan |
| `methodology` | agent-instruction-files, amend-spec, implement-task, implementer, intake, lead, plan-brief, plan-work, specify-change |
| `nuxt-coding-style` | (no direct reference) |
| `nuxt-hooks` | (no direct reference) |
| `nuxt-patterns` | (no direct reference) |
| `nuxt-security` | (no direct reference) |
| `nuxt-testing` | (no direct reference) |
| `perl-coding-style` | (no direct reference) |
| `perl-hooks` | (no direct reference) |
| `php-coding-style` | (no direct reference) |
| `php-hooks` | (no direct reference) |
| `php-patterns` | (no direct reference) |
| `php-security` | (no direct reference) |
| `php-testing` | (no direct reference) |
| `python-bindings` | (no direct reference) |
| `python-coding-style` | (no direct reference) |
| `python-fastapi` | (no direct reference) |
| `python-hooks` | (no direct reference) |
| `python-security` | (no direct reference) |
| `python-testing` | (no direct reference) |
| `query-dsl` | (no direct reference) |
| `react-coding-style` | (no direct reference) |
| `react-hooks` | (no direct reference) |
| `react-native-accessibility` | (no direct reference) |
| `react-native-coding-style` | (no direct reference) |
| `react-native-hooks` | (no direct reference) |
| `react-native-patterns` | (no direct reference) |
| `react-native-performance` | (no direct reference) |
| `react-native-production-readiness` | (no direct reference) |
| `react-native-security` | (no direct reference) |
| `react-native-testing` | (no direct reference) |
| `release-ci` | assess-release, rollback-release |
| `research-escalation` | implement-task, investigate |
| `resource-integrity` | SKILL, a11y-architect, agent-evaluator, agent-instruction-files, agentic-security-guide, audit-harness, bengali-reviewer, build-error-resolver, chief-of-staff, code-architect, code-explorer, code-simplifier, comment-analyzer, commit-reviewer, conversation-analyzer, cpp-build-resolver, cpp-reviewer, csharp-reviewer, dart-build-resolver, django-build-resolver, django-reviewer, doc-updater, docs-lookup, e2e-runner, ecc-architect, fastapi-reviewer, flutter-reviewer, fsharp-reviewer, gan-evaluator, gan-generator, gan-planner, gdscript-reviewer, go-build-resolver, go-reviewer, harmonyos-app-resolver, harness-optimizer, healthcare-reviewer, homelab-architect, java-build-resolver, java-reviewer, kotlin-build-resolver, kotlin-reviewer, loop-operator, marketing-agent, mle-reviewer, network-architect, network-config-reviewer, network-troubleshooter, opensource-packager, opensource-sanitizer, planner, pr-test-analyzer, python-reviewer, pytorch-build-resolver, rag-pipeline-reviewer, react-build-resolver, react-reviewer, refactor-cleaner, ruby-reviewer, rust-build-resolver, rust-reviewer, security-reviewer, seo-specialist, silent-failure-hunter, spec-miner, swift-build-resolver, swift-reviewer, tdd-guide, type-design-analyzer, typescript-reviewer, vue-reviewer |
| `review` | SKILL, a11y-architect, agent-evaluator, bengali-reviewer, build-error-resolver, chief-of-staff, code-architect, code-explorer, code-simplifier, comment-analyzer, commit-reviewer, conversation-analyzer, cpp-build-resolver, cpp-reviewer, csharp-reviewer, dart-build-resolver, django-build-resolver, django-reviewer, doc-updater, docs-lookup, e2e-runner, ecc-architect, fastapi-reviewer, flutter-reviewer, fsharp-reviewer, gan-evaluator, gan-generator, gan-planner, gdscript-reviewer, go-build-resolver, go-reviewer, harmonyos-app-resolver, harness-optimizer, healthcare-reviewer, homelab-architect, implement-task, java-build-resolver, java-reviewer, kotlin-build-resolver, kotlin-reviewer, loop-operator, marketing-agent, mle-reviewer, network-architect, network-config-reviewer, network-troubleshooter, opensource-packager, opensource-sanitizer, orch-review, planner, pr-test-analyzer, python-reviewer, pytorch-build-resolver, rag-pipeline-reviewer, react-build-resolver, react-reviewer, refactor-cleaner, review-change, review-gate-contract, ruby-reviewer, rust-build-resolver, rust-reviewer, security-reviewer, seo-specialist, silent-failure-hunter, simplify-code, spec-miner, swift-build-resolver, swift-reviewer, tdd-guide, type-design-analyzer, typescript-reviewer, vue-reviewer |
| `ruby-coding-style` | (no direct reference) |
| `ruby-hooks` | (no direct reference) |
| `ruby-patterns` | (no direct reference) |
| `ruby-security` | (no direct reference) |
| `ruby-testing` | (no direct reference) |
| `rust-coding-style` | (no direct reference) |
| `rust-hooks` | (no direct reference) |
| `rust-security` | (no direct reference) |
| `safety` | SKILL, a11y-architect, agent-evaluator, agent-instruction-files, agentic-security-guide, agentic-workflow-guide, audit-project, bengali-reviewer, build-error-resolver, chief-of-staff, code-architect, code-explorer, code-simplifier, comment-analyzer, commit-reviewer, conversation-analyzer, cpp-build-resolver, cpp-reviewer, csharp-reviewer, dart-build-resolver, django-build-resolver, django-reviewer, doc-updater, docs-lookup, e2e-runner, ecc-architect, fastapi-reviewer, flutter-reviewer, fsharp-reviewer, gan-evaluator, gan-generator, gan-planner, gdscript-reviewer, go-build-resolver, go-reviewer, harmonyos-app-resolver, harness-optimizer, healthcare-reviewer, homelab-architect, java-build-resolver, java-reviewer, kotlin-build-resolver, kotlin-reviewer, loop-operator, marketing-agent, mle-reviewer, network-architect, network-config-reviewer, network-troubleshooter, opensource-packager, opensource-sanitizer, planner, pr-test-analyzer, python-reviewer, pytorch-build-resolver, rag-pipeline-reviewer, react-build-resolver, react-reviewer, refactor-cleaner, ruby-reviewer, rust-build-resolver, rust-reviewer, security-reviewer, seo-specialist, silent-failure-hunter, spec-miner, swift-build-resolver, swift-reviewer, tdd-guide, type-design-analyzer, typescript-reviewer, vue-reviewer |
| `server-mcp` | (no direct reference) |
| `swift-coding-style` | (no direct reference) |
| `swift-hooks` | (no direct reference) |
| `swift-patterns` | (no direct reference) |
| `swift-testing` | (no direct reference) |
| `touchset-scope` | parallel-scope-guard, verify-work |
| `typescript-coding-style` | (no direct reference) |
| `typescript-hooks` | (no direct reference) |
| `typescript-testing` | (no direct reference) |
| `vue-coding-style` | (no direct reference) |
| `vue-hooks` | (no direct reference) |
| `vue-patterns` | (no direct reference) |
| `vue-security` | (no direct reference) |
| `vue-testing` | (no direct reference) |
| `web-coding-style` | (no direct reference) |
| `web-design-quality` | (no direct reference) |
| `web-hooks` | (no direct reference) |
| `web-patterns` | (no direct reference) |
| `web-performance` | (no direct reference) |
| `web-security` | (no direct reference) |
| `web-testing` | (no direct reference) |
| `workflow` | SKILL, a11y-architect, agent-evaluator, agentic-workflow-guide, bengali-reviewer, build-error-resolver, chief-of-staff, code-architect, code-explorer, code-simplifier, comment-analyzer, commit-reviewer, conversation-analyzer, coordinate-plan, cpp-build-resolver, cpp-reviewer, csharp-reviewer, dart-build-resolver, django-build-resolver, django-reviewer, doc-updater, docs-lookup, e2e-runner, ecc-architect, fastapi-reviewer, flutter-reviewer, fsharp-reviewer, gan-evaluator, gan-generator, gan-planner, gdscript-reviewer, go-build-resolver, go-reviewer, harmonyos-app-resolver, harness-optimizer, healthcare-reviewer, homelab-architect, implement-task, intake, java-build-resolver, java-reviewer, kotlin-build-resolver, kotlin-reviewer, loop-operator, marketing-agent, mle-reviewer, network-architect, network-config-reviewer, network-troubleshooter, opensource-packager, opensource-sanitizer, plan-work, planner, pr-test-analyzer, python-reviewer, pytorch-build-resolver, rag-pipeline-reviewer, react-build-resolver, react-reviewer, refactor-cleaner, ruby-reviewer, rust-build-resolver, rust-reviewer, security-reviewer, seo-specialist, silent-failure-hunter, spec-miner, swift-build-resolver, swift-reviewer, tdd-guide, type-design-analyzer, typescript-reviewer, vue-reviewer |

A rule without a direct reference is not dead: it is resolved by task/catalog selection when the work needs it (e.g. a query-engine change mounts `query-dsl`). The table records the real state, not an invented assignment: it is derived from `rules/<id>` mentions in any `.md` resource of the `core`, `advanced` and `experimental` tiers that is neither a rule nor a translation (commands, agents, skills, prompts and references), and `tests/rules-index.test.mjs` compares it row by row with the tree.

## Limits

- The mapping declares coverage, not verbatim equivalence: the inventory classifies the work as `fresh-portable-procedure-not-verbatim-equivalence`, so the current rules are fresh adapted procedures (they may generalize or rewrite the legacy) and are the current truth.
- `tests/rules-index.test.mjs` pins this index: every legacy rule in the inventory must have a current resource, the rename must exist in the manifest and both tables of this document must match the real tree.
