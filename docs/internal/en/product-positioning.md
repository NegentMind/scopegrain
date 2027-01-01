<!-- translated-from: docs/internal/product-positioning.md @ 2026-12-31 -->
# Positioning: host-neutral layer for contract, evidence and continuity

Product positioning document (2026-12-31 revision, aligned with the owner
decisions of 2026-12-31: local-first single-operator + opt-in export, optional
areas, hidden experimental GitHub/Repo view, unified reports in report V2 and
machine-only policy). Includes a landscape review with owner-approved public
web access on 2026-12-31 (sources cited below). It does not replace the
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
  minimal adapter and the rest as experimental legacy with no support promise
  ([ADR 0013](../../adr/0013-opencode-only-host-scope.md)).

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

## Landscape review (with web access, consulted 2026-12-31)

Revision performed with owner-approved public web reading (no login, no
external writes). Sources consulted on 2026-12-31 and claims supporting the
positioning:

- **Code execution with MCP** (Anthropic Engineering, 2025-11-04):
  https://www.anthropic.com/engineering/code-execution-with-mcp . Confirms that
  exposing many MCP tools as native definitions consumes context and that code
  execution against MCP reduces context overhead (the article cites up to
  98.7%). Scopegrain uses OpenCode Code Mode by default, core/full MCP profiles
  and progressive discovery; it does not compete with the protocol.
- **A Gated Spec-Driven Workflow: An Audit-Trail Study of Coding-Agent Work**
  (arXiv:2611.05094, 2026-11-03): https://arxiv.org/abs/2611.05094 . Studies an
  SDD workflow with stage approval and reviewer/executor subagents, and notes
  that almost every control is an instruction carried out by the same model it
  constrains. Reinforces Scopegrain's differentiator: state and evidence
  outside the model, deterministic gates and an auditable journal.
- **6 Best Spec-Driven Development Tools for AI Coding in 2026** (Augment Code):
  https://www.augmentcode.com/tools/best-spec-driven-development-tools .
  Compares Augment Cosmos, Amazon Kiro, GitHub Spec Kit, OpenSpec, BMAD-METHOD
  and Cursor rules; concludes static specs drift from implementation and the
  difference is spec lifecycle and orchestration. Scopegrain is not a
  single-host SDD tool: it is the host-neutral layer for contract, evidence and
  continuity those tools do not cover by themselves.
- **Best Memory Tooling for AI Coding Agents: A Developer Guide (2026)**
  (Cognee, updated 2026-09-03):
  https://www.cognee.ai/memory-tooling-ai-coding-agents . Describes memory via
  native MCP servers (cognee, Mem0, Zep, Pieces) for conversational and code
  context. Scopegrain stores contractual operational state (tasks, gates,
  evidence, journal) and keeps hybrid memory optional/frozen; it is not a
  general vector store.

| Neighbouring category | Where it competes | Relation to Scopegrain | Source |
|---|---|---|---|
| Coding agents (OpenCode, Claude Code, Cursor and similar) | Executing work in the repository | Scopegrain is a layer on top; the agent remains the host | 2026-12-31 review and internal documents |
| SDD tools (Spec Kit, Kiro, OpenSpec, BMAD, Cursor rules) | Turning specs into plan/tasks | Scopegrain adds host-neutral gate, evidence, journal and continuity; it fixes no proprietary agent format | Augment Code 2026; arXiv:2611.05094 |
| MCP protocol / context efficiency | Exposing tools and resources | Scopegrain exposes its own MCP server and uses Code Mode/profiles; it does not compete with the protocol | Anthropic Engineering 2025-11-04 |
| Memory / RAG | Remembering and retrieving context | Scopegrain stores contractual operational state and continuity; hybrid memory is optional and frozen | Cognee 2026 |
| Multi-agent orchestrators | Splitting tasks across agents | Scopegrain defaults to a single planner, justifies subagents and keeps the contract outside the model | arXiv:2611.05094 |
| Gateways / model proxies | Routing calls | Out of scope: Scopegrain calls no models | - |

This comparison is a qualitative synthesis of public sources consulted on
2026-12-31; it includes no market figures or unproven superiority claims.
Public claims are checked against evidence in
[public claims](public-claims-evidence.md). Next external review: **before
2027-03-31**, or earlier if the supported host, its tier, pilot evidence or
the local-first/export positioning changes.

Verification checklist: no invented comparison; every row has a verifiable source; internal ES/EN links reviewed.

## Periodic evidence review

- Public claims are reviewed against recorded evidence; a claim without
  evidence is labelled pending ([public claims](public-claims-evidence.md)).
- The positioning is reviewed when the supported host, a host tier or pilot
  evidence changes, and at least once per quarter; the review is dated and
  recorded under `.scopegrain/` (not in this document as history). Next
  external review target: 2027-03-31 or earlier if an assumption changes.
