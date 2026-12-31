<!-- translated-from: docs/internal/core-vs-pro.md @ 2026-12-18 -->
# Free core and Pro: the boundary

> Status: 2026-12-18. No prices are published. This document fixes WHAT is free, WHAT is reserved for Pro and WHAT is not promised; figures will be published only after validation with real users (owner decision, 2026-12-16).

## Free core (everything that exists today)

The license is Apache-2.0 and **everything built so far stays in the free core**: the full CLI, the MCP server with its profiles, the viewer, catalog and profiles, packs and mounting, host adapters, journal integrity, memory and learning with human approval, methodology and gate guards, the guided wizard, benchmarks and documentation. There are no retroactive cuts: none of this moves to Pro.

The local core needs no account, server or connection. VantaDB is **optional** external memory (frozen until that project matures) and is required by no free feature.

## Pro (reserved, not implemented yet)

Pro will be **Team and audit** (decision 698, 2026-12-16):

- shared team dashboard;
- signed audit export;
- SSO and roles;
- organization policies.

It will be implemented when there is validated demand. Today **none of this exists** and nothing is for sale.
The 2026-12-31 product decision (ADR 0011) confirms that the current product
is local-first and single-operator, and that sharing evidence is only an
[opt-in read-only export](../../en/evidence-export.md); no multi-user synchronization
is promised in the core or in Pro.

## What is not promised

- No public price or Pro date; internal anchors are hypotheses (Team 199-499 USD/month, Enterprise 15-50k/year, services 5-25k), not an offer.
- Pro does not include "a stronger model": Scopegrain does not run models.
- ECC Pro's hosted GitHub App, if used, is external coexistence: it is not part of Scopegrain or its Pro.
- No contractual SLA at this stage; the security channel is security@negentmind.com with a best-effort 5-business-day response.

## Who it is for

Agencies and teams that use several AI agents and need traceability, evidence and continuity without locking into a vendor. The design-partner pilots will define which part of Pro is actually worth money.
