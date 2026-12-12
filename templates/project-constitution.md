# Project Constitution

> **Version:** 0.1.0
> **Status:** Draft — set to Adopted with the adoption date and decision
> reference when the owner adopts this document.
> **Adopted:** <date> by <owner decision reference recorded in the
> configured decisions path>
> **Governs:** <project name>. Instantiate as `constitution.md` in the
> project's Scopegrain configuration directory (by default
> `.scopegrain/constitution.md`). Principles state what the project
> holds; the mapped catalog rule remains sole authority for how.
> **Source of truth:** `constitution.json` in the same configuration
> directory (managed by `scopegrain constitution set`) owns the
> version, principle statements and amendment history. Keep
> **Version** above equal to its `version` — on conflict the JSON
> prevails; this file carries reasons and mapping rationale only.

## Principles

State each principle as one falsifiable sentence plus its reason.
Delete examples you do not adopt; add project-specific principles the
catalog does not cover. Do not restate a catalog rule's operative text
here — map to it below.

1. <Principle name> — <statement a reviewer could check>. Because
   <reason>.
2. <Principle name> — <statement>. Because <reason>.

## Principle-to-rule mapping

| Principle | Governing catalog rule (sole authority) | Project-specific note |
|---|---|---|
| <principle> | `rules/methodology` | <none / note> |
| <principle> | `rules/evidence` | |
| <principle> | `rules/review` | |

Canonical areas to consider: proportionate work (`methodology`),
owner consent and boundaries (`human-decisions`, `safety`), honest
evidence (`evidence`), recorded workflow (`workflow`), independent
review or recorded waiver (`review`), deviation handling
(`deviation`), public contracts (`api-contract`), resource integrity
(`resource-integrity`).

## Contradiction handling

Work that contradicts an adopted principle stops and goes to STALL
for an owner/lead decision (deviation 4). It resumes only through an
amendment below or an explicit scoped owner waiver recorded with
owner, reference and reason. Silence is never consent.

## Amendment log

| Version | Date | Change | Decision reference |
|---|---|---|---|
| 0.1.0 | <date> | Initial adoption | <ref> |

Material amendments (principle added, removed or weakened) require a
recorded owner decision before they take effect and bump the version.
Specifications and tasks cite the version they were approved under.
