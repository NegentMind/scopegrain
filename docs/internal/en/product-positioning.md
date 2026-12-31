<!-- translated-from: docs/internal/product-positioning.md @ 2026-12-31 -->
# Positioning: host-neutral layer for contract, evidence and continuity

Product positioning document (2026-12-31 revision, aligned with the owner
decisions of 2026-12-31: local-first single-operator + opt-in export, optional
areas, hidden experimental GitHub/Repo view, unified reports in report V2 and
machine-only policy). No network access in this revision: it synthesizes only
existing repository documents. It does not replace the
[product contract](product-contract.md) or the [MVP](../../en/mvp.md); it fixes the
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
  not travel in a clone by default; there is no multi-user server,
  synchronization or authenticated identity. Sharing evidence is an
  [opt-in read-only export](../../en/evidence-export.md) (ADR 0011); multi-user
  collaboration is not promised. Hashes bind records and declared evidence;
  they do not prove real execution or identity.
- **Current product simplifications (ADR 0010).** Workspace areas are
  optional/opt-in (enrollment does not require areas); the GitHub/Repo view is
  experimental and hidden from default navigation (18 views, 19 with
  `experimental.viewer.repo: true`); the canonical report is `outcome create`
  (report V2) with `report save` / `artifact add report` as compatible
  deprecated aliases; `policy/workflow.json` is machine-only and narrative
  lives in ADRs/docs.
- **No outcome-improvement claim.** The paired benchmark does not discriminate
  today; the demonstrable value is process, evidence and continuity.
- **OpenCode as the current focus.** The most recent live evidence is OpenCode
  V2 (pilot 2026-11-23 with `opencode v2.3.2`; revalidation 2026-12-29 with
  `opencode v2.6.7`). Other hosts are not promised.
- **The operator guide is the single source** for the first-task path
  ([OpenCode](../../en/opencode-quickstart.md), [quickstart](../../en/quickstart.md)).

## Landscape review (existing documents only)

With no web access in this revision, the contrast is limited to what is
already recorded in the repository: [research](../../en/research.md),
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
synthesis, **not a verified market comparison**. Declared limitation of this
revision (2026-12-31): there was no network access, so no new comparison or
market figures were added; the table above only contrasts neighbouring
categories from existing internal documents.

Next external review criterion and date: **before 2027-03-31**, or earlier if
the supported host, a host tier, pilot evidence or the local-first/export
positioning changes. The review must record under `.scopegrain/` (not as this
document's history):

- review date and author, approved web-access window and executed queries;
- primary sources cited by URL and consultation date for each comparison claim
  (at least: coding agents, MCP, memory/RAG, orchestrators, model gateways);
- which claims in this table are confirmed, corrected or withdrawn, with
  linked evidence in [public claims](public-claims-evidence.md);
- verification checklist: no invented comparison, every row with a verifiable
  source, internal ES/EN links reviewed.

## Periodic evidence review

- Public claims are reviewed against recorded evidence; a claim without
  evidence is labelled pending ([public claims](public-claims-evidence.md)).
- The positioning is reviewed when the supported host, a host tier or pilot
  evidence changes, and at least once per quarter; the review is dated and
  recorded under `.scopegrain/` (not in this document as history). Next
  external review target: 2027-03-31 or earlier if an assumption changes.
