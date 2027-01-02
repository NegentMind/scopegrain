# Rules legacy → actuales: mapeo y carga lazy

Las 14 rules del árbol legacy (inventario 2026-11-24, más su `README.md`) están todas cubiertas hoy: ninguna queda huérfana. Este documento fija el mapeo y qué recursos cargan cada rule.

## Tabla de mapeo

| Legacy | Actual | Estado |
|---|---|---|
| `api-contract` | `resources/core/rules/api-contract.md` | movida a core |
| `concurrency-async` | `resources/advanced/rules/concurrency-async.md` | igual |
| `core-engine` | `resources/advanced/rules/core-engine.md` | igual |
| `durability` | `resources/advanced/rules/durability.md` | igual |
| `frontend-web` | `resources/advanced/rules/frontend-web.md` | igual |
| `indexes` | `resources/advanced/rules/indexes.md` | igual |
| `js-ecosystem` | `resources/advanced/rules/js-ecosystem.md` | igual |
| `mcp-integration` | `resources/advanced/rules/mcp-integration.md` | igual |
| `memory-budget` | `resources/advanced/rules/memory-budget.md` | igual |
| `open-core-licensing` | `resources/advanced/rules/licensing-and-provenance.md` | **renombrada** (`resources/manifest.json` → `aliases`) |
| `python-bindings` | `resources/advanced/rules/python-bindings.md` | igual |
| `query-dsl` | `resources/advanced/rules/query-dsl.md` | igual |
| `release-ci` | `resources/advanced/rules/release-ci.md` | igual |
| `server-mcp` | `resources/advanced/rules/server-mcp.md` | igual |

El inventario de procedencia (`provenance/legacy-inventory.json`) registra las mismas 14 entradas con su origen y reemplazo; el rename vive como alias en el manifest, no como copia.

## Carga lazy por consumidor

Las rules no se cargan todas: un paquete resuelve solo las que declara su comando/tarea (la postura lazy es el defecto de `src/core/workflows.mjs`). Referencias reales hoy:

| Rule | La referencian |
|---|---|
| `angular-coding-style` | (sin referencia directa) |
| `angular-hooks` | (sin referencia directa) |
| `angular-patterns` | (sin referencia directa) |
| `angular-testing` | (sin referencia directa) |
| `api-contract` | amend-spec, analyze-structure, architect, integration-engineer, plan-work, review-change, simplify-code, specify-change |
| `arkts-coding-style` | (sin referencia directa) |
| `arkts-hooks` | (sin referencia directa) |
| `arkts-patterns` | (sin referencia directa) |
| `arkts-security` | (sin referencia directa) |
| `arkts-testing` | (sin referencia directa) |
| `clean-code` | clean-code-clean-architecture |
| `common-agents` | (sin referencia directa) |
| `common-code-review` | (sin referencia directa) |
| `common-coding-style` | (sin referencia directa) |
| `common-development-workflow` | (sin referencia directa) |
| `common-git-workflow` | (sin referencia directa) |
| `common-hooks` | (sin referencia directa) |
| `common-patterns` | (sin referencia directa) |
| `common-performance` | (sin referencia directa) |
| `common-security` | (sin referencia directa) |
| `common-testing` | (sin referencia directa) |
| `concurrency-async` | architect |
| `constitution` | agent-instruction-files, specify-change |
| `core-engine` | (sin referencia directa) |
| `cpp-coding-style` | (sin referencia directa) |
| `cpp-hooks` | (sin referencia directa) |
| `cpp-patterns` | (sin referencia directa) |
| `cpp-security` | (sin referencia directa) |
| `cpp-testing` | (sin referencia directa) |
| `csharp-coding-style` | (sin referencia directa) |
| `csharp-hooks` | (sin referencia directa) |
| `csharp-patterns` | (sin referencia directa) |
| `dart-coding-style` | (sin referencia directa) |
| `dart-hooks` | (sin referencia directa) |
| `dart-patterns` | (sin referencia directa) |
| `dart-testing` | (sin referencia directa) |
| `deviation` | task-brief |
| `durability` | agent-instruction-files, architect, plan-recovery, resilience-tester, rollback-release |
| `ecc-csharp-testing` | (sin referencia directa) |
| `ecc-fsharp-testing` | (sin referencia directa) |
| `ecc-golang-patterns` | (sin referencia directa) |
| `ecc-golang-testing` | (sin referencia directa) |
| `ecc-kotlin-patterns` | (sin referencia directa) |
| `ecc-perl-patterns` | (sin referencia directa) |
| `ecc-perl-security` | (sin referencia directa) |
| `ecc-perl-testing` | (sin referencia directa) |
| `ecc-python-patterns` | (sin referencia directa) |
| `ecc-react-patterns` | (sin referencia directa) |
| `ecc-react-testing` | (sin referencia directa) |
| `ecc-rust-patterns` | (sin referencia directa) |
| `ecc-rust-testing` | (sin referencia directa) |
| `ecc-typescript-patterns` | (sin referencia directa) |
| `evidence` | SKILL, a11y-architect, agent-evaluator, agentic-workflow-guide, analyze-structure, audit-project, audit-web-performance, bengali-reviewer, build-error-resolver, chief-of-staff, code-architect, code-explorer, code-simplifier, comment-analyzer, commit-reviewer, compare-options, conversation-analyzer, cpp-build-resolver, cpp-reviewer, csharp-reviewer, dart-build-resolver, django-build-resolver, django-reviewer, doc-updater, docs-lookup, e2e-runner, ecc-architect, fastapi-reviewer, flutter-reviewer, fsharp-reviewer, gan-evaluator, gan-generator, gan-planner, gdscript-reviewer, go-build-resolver, go-reviewer, harmonyos-app-resolver, harness-optimizer, healthcare-reviewer, homelab-architect, implement-task, implementer, investigate, java-build-resolver, java-reviewer, kotlin-build-resolver, kotlin-reviewer, lead, loop-operator, marketing-agent, mle-reviewer, network-architect, network-config-reviewer, network-troubleshooter, opensource-packager, opensource-sanitizer, orch-review, parallel-scope-guard, planner, pr-test-analyzer, python-reviewer, pytorch-build-resolver, rag-pipeline-reviewer, react-build-resolver, react-reviewer, refactor-cleaner, release-engineer, report-status, review-gate-contract, reviewer, rollback-release, ruby-reviewer, rust-build-resolver, rust-reviewer, security-auditor, security-reviewer, seo-specialist, silent-failure-hunter, spec-miner, swift-build-resolver, swift-reviewer, tdd-guide, triage-work, type-design-analyzer, typescript-reviewer, verification-engineer, verify-work, vue-reviewer |
| `frontend-web` | audit-web-performance |
| `fsharp-coding-style` | (sin referencia directa) |
| `fsharp-hooks` | (sin referencia directa) |
| `fsharp-patterns` | (sin referencia directa) |
| `golang-coding-style` | (sin referencia directa) |
| `golang-hooks` | (sin referencia directa) |
| `golang-security` | (sin referencia directa) |
| `human-decisions` | SKILL, a11y-architect, agent-evaluator, bengali-reviewer, build-error-resolver, chief-of-staff, code-architect, code-explorer, code-simplifier, comment-analyzer, commit-reviewer, compare-options, conversation-analyzer, cpp-build-resolver, cpp-reviewer, csharp-reviewer, dart-build-resolver, django-build-resolver, django-reviewer, doc-updater, docs-lookup, e2e-runner, ecc-architect, fastapi-reviewer, flutter-reviewer, fsharp-reviewer, gan-evaluator, gan-generator, gan-planner, gdscript-reviewer, go-build-resolver, go-reviewer, harmonyos-app-resolver, harness-optimizer, healthcare-reviewer, homelab-architect, intake, java-build-resolver, java-reviewer, kotlin-build-resolver, kotlin-reviewer, lead, loop-operator, marketing-agent, mle-reviewer, network-architect, network-config-reviewer, network-troubleshooter, opensource-packager, opensource-sanitizer, plan-recovery, planner, pr-test-analyzer, python-reviewer, pytorch-build-resolver, rag-pipeline-reviewer, react-build-resolver, react-reviewer, refactor-cleaner, release-engineer, requirements-analyst, review-gate-contract, rollback-release, ruby-reviewer, rust-build-resolver, rust-reviewer, security-reviewer, seo-specialist, silent-failure-hunter, spec-miner, swift-build-resolver, swift-reviewer, tdd-guide, type-design-analyzer, typescript-reviewer, vue-reviewer |
| `indexes` | algorithm-specialist |
| `java-coding-style` | (sin referencia directa) |
| `java-hooks` | (sin referencia directa) |
| `java-patterns` | (sin referencia directa) |
| `java-testing` | (sin referencia directa) |
| `js-ecosystem` | (sin referencia directa) |
| `kotlin-coding-style` | (sin referencia directa) |
| `kotlin-hooks` | (sin referencia directa) |
| `kotlin-testing` | (sin referencia directa) |
| `licensing-and-provenance` | assess-release |
| `mcp-integration` | audit-harness, integration-engineer |
| `memory-budget` | agent-instruction-files, agentic-security-guide, agentic-workflow-guide, coordinate-plan |
| `methodology` | agent-instruction-files, amend-spec, implement-task, implementer, intake, lead, plan-brief, plan-work, specify-change |
| `nuxt-coding-style` | (sin referencia directa) |
| `nuxt-hooks` | (sin referencia directa) |
| `nuxt-patterns` | (sin referencia directa) |
| `nuxt-security` | (sin referencia directa) |
| `nuxt-testing` | (sin referencia directa) |
| `perl-coding-style` | (sin referencia directa) |
| `perl-hooks` | (sin referencia directa) |
| `php-coding-style` | (sin referencia directa) |
| `php-hooks` | (sin referencia directa) |
| `php-patterns` | (sin referencia directa) |
| `php-security` | (sin referencia directa) |
| `php-testing` | (sin referencia directa) |
| `python-bindings` | (sin referencia directa) |
| `python-coding-style` | (sin referencia directa) |
| `python-fastapi` | (sin referencia directa) |
| `python-hooks` | (sin referencia directa) |
| `python-security` | (sin referencia directa) |
| `python-testing` | (sin referencia directa) |
| `query-dsl` | (sin referencia directa) |
| `react-coding-style` | (sin referencia directa) |
| `react-hooks` | (sin referencia directa) |
| `react-native-accessibility` | (sin referencia directa) |
| `react-native-coding-style` | (sin referencia directa) |
| `react-native-hooks` | (sin referencia directa) |
| `react-native-patterns` | (sin referencia directa) |
| `react-native-performance` | (sin referencia directa) |
| `react-native-production-readiness` | (sin referencia directa) |
| `react-native-security` | (sin referencia directa) |
| `react-native-testing` | (sin referencia directa) |
| `release-ci` | assess-release, rollback-release |
| `research-escalation` | implement-task, investigate |
| `resource-integrity` | SKILL, a11y-architect, agent-evaluator, agent-instruction-files, agentic-security-guide, audit-harness, bengali-reviewer, build-error-resolver, chief-of-staff, code-architect, code-explorer, code-simplifier, comment-analyzer, commit-reviewer, conversation-analyzer, cpp-build-resolver, cpp-reviewer, csharp-reviewer, dart-build-resolver, django-build-resolver, django-reviewer, doc-updater, docs-lookup, e2e-runner, ecc-architect, fastapi-reviewer, flutter-reviewer, fsharp-reviewer, gan-evaluator, gan-generator, gan-planner, gdscript-reviewer, go-build-resolver, go-reviewer, harmonyos-app-resolver, harness-optimizer, healthcare-reviewer, homelab-architect, java-build-resolver, java-reviewer, kotlin-build-resolver, kotlin-reviewer, loop-operator, marketing-agent, mle-reviewer, network-architect, network-config-reviewer, network-troubleshooter, opensource-packager, opensource-sanitizer, planner, pr-test-analyzer, python-reviewer, pytorch-build-resolver, rag-pipeline-reviewer, react-build-resolver, react-reviewer, refactor-cleaner, ruby-reviewer, rust-build-resolver, rust-reviewer, security-reviewer, seo-specialist, silent-failure-hunter, spec-miner, swift-build-resolver, swift-reviewer, tdd-guide, type-design-analyzer, typescript-reviewer, vue-reviewer |
| `review` | SKILL, a11y-architect, agent-evaluator, bengali-reviewer, build-error-resolver, chief-of-staff, code-architect, code-explorer, code-simplifier, comment-analyzer, commit-reviewer, conversation-analyzer, cpp-build-resolver, cpp-reviewer, csharp-reviewer, dart-build-resolver, django-build-resolver, django-reviewer, doc-updater, docs-lookup, e2e-runner, ecc-architect, fastapi-reviewer, flutter-reviewer, fsharp-reviewer, gan-evaluator, gan-generator, gan-planner, gdscript-reviewer, go-build-resolver, go-reviewer, harmonyos-app-resolver, harness-optimizer, healthcare-reviewer, homelab-architect, implement-task, java-build-resolver, java-reviewer, kotlin-build-resolver, kotlin-reviewer, loop-operator, marketing-agent, mle-reviewer, network-architect, network-config-reviewer, network-troubleshooter, opensource-packager, opensource-sanitizer, orch-review, planner, pr-test-analyzer, python-reviewer, pytorch-build-resolver, rag-pipeline-reviewer, react-build-resolver, react-reviewer, refactor-cleaner, review-change, review-gate-contract, ruby-reviewer, rust-build-resolver, rust-reviewer, security-reviewer, seo-specialist, silent-failure-hunter, simplify-code, spec-miner, swift-build-resolver, swift-reviewer, tdd-guide, type-design-analyzer, typescript-reviewer, vue-reviewer |
| `ruby-coding-style` | (sin referencia directa) |
| `ruby-hooks` | (sin referencia directa) |
| `ruby-patterns` | (sin referencia directa) |
| `ruby-security` | (sin referencia directa) |
| `ruby-testing` | (sin referencia directa) |
| `rust-coding-style` | (sin referencia directa) |
| `rust-hooks` | (sin referencia directa) |
| `rust-security` | (sin referencia directa) |
| `safety` | SKILL, a11y-architect, agent-evaluator, agent-instruction-files, agentic-security-guide, agentic-workflow-guide, audit-project, bengali-reviewer, build-error-resolver, chief-of-staff, code-architect, code-explorer, code-simplifier, comment-analyzer, commit-reviewer, conversation-analyzer, cpp-build-resolver, cpp-reviewer, csharp-reviewer, dart-build-resolver, django-build-resolver, django-reviewer, doc-updater, docs-lookup, e2e-runner, ecc-architect, fastapi-reviewer, flutter-reviewer, fsharp-reviewer, gan-evaluator, gan-generator, gan-planner, gdscript-reviewer, go-build-resolver, go-reviewer, harmonyos-app-resolver, harness-optimizer, healthcare-reviewer, homelab-architect, java-build-resolver, java-reviewer, kotlin-build-resolver, kotlin-reviewer, loop-operator, marketing-agent, mle-reviewer, network-architect, network-config-reviewer, network-troubleshooter, opensource-packager, opensource-sanitizer, planner, pr-test-analyzer, python-reviewer, pytorch-build-resolver, rag-pipeline-reviewer, react-build-resolver, react-reviewer, refactor-cleaner, ruby-reviewer, rust-build-resolver, rust-reviewer, security-reviewer, seo-specialist, silent-failure-hunter, spec-miner, swift-build-resolver, swift-reviewer, tdd-guide, type-design-analyzer, typescript-reviewer, vue-reviewer |
| `server-mcp` | (sin referencia directa) |
| `swift-coding-style` | (sin referencia directa) |
| `swift-hooks` | (sin referencia directa) |
| `swift-patterns` | (sin referencia directa) |
| `swift-testing` | (sin referencia directa) |
| `touchset-scope` | parallel-scope-guard, verify-work |
| `typescript-coding-style` | (sin referencia directa) |
| `typescript-hooks` | (sin referencia directa) |
| `typescript-testing` | (sin referencia directa) |
| `vue-coding-style` | (sin referencia directa) |
| `vue-hooks` | (sin referencia directa) |
| `vue-patterns` | (sin referencia directa) |
| `vue-security` | (sin referencia directa) |
| `vue-testing` | (sin referencia directa) |
| `web-coding-style` | (sin referencia directa) |
| `web-design-quality` | (sin referencia directa) |
| `web-hooks` | (sin referencia directa) |
| `web-patterns` | (sin referencia directa) |
| `web-performance` | (sin referencia directa) |
| `web-security` | (sin referencia directa) |
| `web-testing` | (sin referencia directa) |
| `workflow` | SKILL, a11y-architect, agent-evaluator, agentic-workflow-guide, bengali-reviewer, build-error-resolver, chief-of-staff, code-architect, code-explorer, code-simplifier, comment-analyzer, commit-reviewer, conversation-analyzer, coordinate-plan, cpp-build-resolver, cpp-reviewer, csharp-reviewer, dart-build-resolver, django-build-resolver, django-reviewer, doc-updater, docs-lookup, e2e-runner, ecc-architect, fastapi-reviewer, flutter-reviewer, fsharp-reviewer, gan-evaluator, gan-generator, gan-planner, gdscript-reviewer, go-build-resolver, go-reviewer, harmonyos-app-resolver, harness-optimizer, healthcare-reviewer, homelab-architect, implement-task, intake, java-build-resolver, java-reviewer, kotlin-build-resolver, kotlin-reviewer, loop-operator, marketing-agent, mle-reviewer, network-architect, network-config-reviewer, network-troubleshooter, opensource-packager, opensource-sanitizer, plan-work, planner, pr-test-analyzer, python-reviewer, pytorch-build-resolver, rag-pipeline-reviewer, react-build-resolver, react-reviewer, refactor-cleaner, ruby-reviewer, rust-build-resolver, rust-reviewer, security-reviewer, seo-specialist, silent-failure-hunter, spec-miner, swift-build-resolver, swift-reviewer, tdd-guide, type-design-analyzer, typescript-reviewer, vue-reviewer |

Una rule sin referencia directa no está muerta: se resuelve por selección de tarea/catálogo cuando el trabajo la necesita (p. ej. un cambio en el motor de consultas monta `query-dsl`). La tabla registra el estado real, no una asignación inventada: se deriva de las menciones `rules/<id>` en cualquier recurso `.md` de los tiers `core`, `advanced` y `experimental` que no sea una rule ni una traducción (comandos, agentes, skills, prompts y references), y `tests/rules-index.test.mjs` la compara fila a fila con el árbol.

## Límites

- El mapeo declara cobertura, no equivalencia verbatim: el inventario clasifica el trabajo como `fresh-portable-procedure-not-verbatim-equivalence`, así que las rules actuales son procedimientos frescos adaptados (pueden generalizar o reescribir el legacy) y son la verdad vigente.
- `tests/rules-index.test.mjs` fija este índice: toda rule legacy del inventario debe tener recurso actual, el rename debe existir en el manifest y las dos tablas de este documento deben coincidir con el árbol real.
