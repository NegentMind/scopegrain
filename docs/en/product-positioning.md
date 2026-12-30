<!-- translated-from: docs/product-positioning.md @ 2026-12-30 -->
# Positioning: host-neutral layer for contract, evidence and continuity

Product positioning document (2026-12-30 revision, no network access: it
synthesizes only existing repository documents). It does not replace the
[product contract](product-contract.md) or the [MVP](mvp.md); it fixes the
positioning statement and its limits.

## Statement

**Scopegrain is a local, host-neutral layer for contract, evidence and
continuity in coding-agent work.** It is not an agent, not a model, not an
agent executor and not a sandbox. The host agent investigates and executes;
Scopegrain records what was requested, what was authorized, what was verified
and where the work stopped, so another session or another host can continue
without depending on one conversation's memory.

## What it integrates and what it does not compete with

- **Integrates** what the ecosystem already uses: `AGENTS.md`/`CLAUDE.md` as
  entry point, skills and commands as projections, MCP as tool surface.
  Scopegrain demands no proprietary agent format and does not replace the host.
- **Does not compete as an agent** nor as a model engine: it runs no models,
  chooses no provider, sells no inference. That layer belongs to the host and
  the owner.
- **Avoids commoditized features**: it does not chase a chat, an IDE, a
  general vector store or an agent orchestrator. The differentiator is the
  auditable record: contract, scope, state, declared verification, review and
  recoverable journal under `.scopegrain/`.
- **Host-neutral by design**: the core (`src/core/`) imports no agent APIs;
  hosts receive thin, declared projections (`src/hosts/`). The current posture
  is OpenCode V2 as the primary supported host, `generic` as an optional
  minimal adapter and the rest as experimental legacy with no support promise.

## Honest scope

- **Local-first and single operator.** State lives in `.scopegrain/` and does
  not travel in a clone by default; there is no multi-user server and no
  authenticated identity. Hashes bind records and declared evidence; they do
  not prove real execution or identity.
- **No outcome-improvement claim.** The paired benchmark does not discriminate
  today; the demonstrable value is process, evidence and continuity.
- **OpenCode as the current focus.** The most recent live evidence is OpenCode
  V2 (pilot 2026-11-23 with `opencode v2.3.2`; revalidation 2026-12-29 with
  `opencode v2.6.7`). Other hosts are not promised.
- **The operator guide is the single source** for the first-task path
  ([OpenCode](opencode-quickstart.md), [quickstart](quickstart.md)).

## Landscape review (existing documents only)

With no web access in this revision, the contrast is limited to what is
already recorded in the repository: [research](research.md),
[evaluations](mcp-http-eval.md), [skills distribution](skills-distribution-eval.md),
[external anchoring](external-anchoring-eval.md) and [ecosystem](ecosystem.md).
The reading matches the positioning:

| Neighbouring category | Where it competes | Relation to Scopegrain |
|---|---|---|
| Coding agents (OpenCode and similar) | Executing work in the repository | Scopegrain is a layer on top; the agent remains the host |
| MCP protocol | Exposing tools and resources | Scopegrain exposes its own MCP server; it does not compete with the protocol |
| Memory / RAG | Remembering and retrieving | Scopegrain stores contractual operational state and continuity; hybrid memory is optional and frozen |
| Multi-agent orchestrators | Splitting tasks across agents | Scopegrain defaults to a single planner and justifies subagents; it is not a model orchestrator |
| Gateways / model proxies | Routing calls | Out of scope: Scopegrain calls no models |

Any strategic decision based on an external comparison requires repeating the
landscape with approved web access and dating the evidence (see
[public claims](public-claims-evidence.md)); this note is a dated internal
synthesis, not a verified market comparison.

## Periodic evidence review

- Public claims are reviewed against recorded evidence; a claim without
  evidence is labelled pending ([public claims](public-claims-evidence.md)).
- The positioning is reviewed when the supported host, a host tier or pilot
  evidence changes; the review is dated and recorded under `.scopegrain/`
  (not in this document as history).
