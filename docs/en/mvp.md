<!-- translated-from: docs/mvp.md @ 2026-12-30 -->
# MVP: the minimum usable product

> Status: 2026-12-20; updated 2026-12-31. Defines what is really supported, what is experimental and what Scopegrain does NOT promise. The rest of the `daily-flow-2026-12` plan refers to this surface.

## In one sentence

**Local auditable process for one agent**: one project, one agent, one task with a contract, executed evidence and independent review, with continuity across sessions and a local viewer to consult it.

## What the MVP includes

- **MVP-01** — **Tasks**: intake, plan, triage, the `PLAN→ACT→VERIFY→EVALUATE→REVIEW→ACCEPT→CLOSE` cycle, methodology and policy gates, repair and disposition.
- **MVP-02** — **Plans**: creation from input, readiness and waves, `plan next`, `merge-step` and conclusion.
- **MVP-03** — **Evidence and review**: `verify run` executed by the runner, a different-context review required at ACCEPT, an explicit waiver if used.
- **MVP-04** — **Context and continuity**: session-start packet, resumable sessions, savepoints, an intact recoverable journal.
- **MVP-05** — **Record and memory**: captures and notes, memory worklogs, rule proposals with human approval, progress and activity.
- **MVP-06** — **Catalog**: harness resources, selection profiles (`minimal/core/full`), SHA-pinned mountable packs.
- **MVP-07** — **Supported hosts**: OpenCode V2 is the primary supported host. `generic` is an optional minimal adapter; the remaining known hosts are experimental legacy with no promised support.
- **MVP-08** — **MCP**: own server with a `core` profile (20 of the 79, including the discovery meta-tool) and the full profile (79, without it); stdio transport by default and opt-in loopback `mcp --http` (writes over HTTP require `--allow-write`).
- **MVP-09** — **Viewer**: local, read-only by default; 3 opt-in UI editors (project config, global config and data) and 1 catalog PUT API-only; 18 views by default (the 19th, GitHub/Repo, is experimental, depends on `gh` and is enabled only with `experimental.viewer.repo: true`), Spanish or English, grouped Today/Log/System.
- **MVP-10** — **Verifications**: `doctor`, the repo suites, edit+exec hook gates where the host has a wired surface.

## What stays experimental (exists, not promised)

- The remaining known hosts (experimental legacy) and `generic` as an optional minimal scaffold.
- The VantaDB integration (frozen until that project matures).
- ECC content replication (paused until the benchmark shows signal).
- Enterprise journal features (SIEM export, legal hold) and owned stores without a CLI/MCP surface.
- Non-core MCP profiles without real use.

## What it does NOT promise

- It runs no models or agents: the agent and the model belong to the host.
- It is not a sandbox and does not intercept every host tool (network, MCP and host UI stay outside; the gate covers edit+exec where wired).
- It authenticates neither identity nor evidence: they are recorded declarations.
- There is no multi-user server or synchronization: state is local (single operator) and does not travel in a clone by default; sharing evidence is an [opt-in read-only export](evidence-export.md).
- **No outcome-improvement claim**: the paired benchmarks v1/v2 with a real model saturated and do not discriminate; the demonstrable value today is process, evidence and continuity.
- The npm release `0.3.2` is published; changes after that release that follow the repo's open guide appear in [CHANGELOG](../../CHANGELOG.md) under `Unreleased`.

## How the MVP is validated

1. The owner uses it daily for 1-2 weeks (`f6-dogfood`): tasks closed, time to CLOSE, recorded friction.
2. The metrics of the `Flujo diario personal usable y publicable` goal (onboarding <10 min, packet <7000 estTok revised on 2026-12-21, release published, legacy equivalence documented).
3. Full suite green and `doctor` with 0 failures before publishing.

## What extends the MVP (outside it)

VantaDB legacy equivalence, importing and personalizing every ECC agent/skill, viewer-side configuration, standard project folders, the project's own working area and the tool registry: they are later phases of the `daily-flow-2026-12` plan, not part of the minimum.
