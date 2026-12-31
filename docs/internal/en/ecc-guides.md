<!-- translated-from: docs/internal/ecc-guides.md @ 2026-12-29 -->
# Inherited ECC guides (adapted)

> English translation. The canonical Spanish document is
> [`../ecc-guides.md`](../ecc-guides.md); the Spanish text prevails if they diverge.

This page collects the working guides Scopegrain adapted from ECC's root
documents. The source is pinned by SHA at
`4adeee6732a12d1540f49a4d50a38ce8c97f9a53` (ECC's MIT license; declared
family `MIT-ECC-AFFAAN`) and was read as untrusted data, with nothing from it
executed. The adaptation is task 581 of the `ecc-integration` chain.

The guides are catalog resources, not top-level files: read them from the
project snapshot after `scopegrain init` or `scopegrain update`. Their
canonical text is English, with a Spanish mirror under `resources/i18n/es/`.

## What was ported

| ECC document | Scopegrain resource |
|---|---|
| `AGENTS.md`, `CLAUDE.md`, `SOUL.md`, `agent.yaml` | [agent-instruction-files](../../../resources/core/references/agent-instruction-files.md) - prompt defense, mapped principles, delegation without a copied roster, portable manifest |
| `COMMANDS-QUICK-REF.md`, `the-shortform-guide.md`, `the-longform-guide.md` | [agentic-workflow-guide](../../../resources/core/references/agentic-workflow-guide.md) - context and memory, subagents, MCPs, parallel sessions, evals, command map |
| `the-security-guide.md` | [agentic-security-guide](../../../resources/core/references/agentic-security-guide.md) - attack surfaces, isolation, sanitization, least agency, observability, kill switches |

## How they were adapted

- The behavioral substance is kept: every claim in the source that changes how
  an agent works survives, adapted to Scopegrain's vocabulary.
- Paths and commands are re-pointed at real Scopegrain surfaces (`rules/`,
  `skills/`, `commands/`, `references/`, `scopegrain ...`); ECC checkout paths
  are never cited as if they existed here.
- No executable content is copied: no shell fragments, hook JSON or permission
  configurations. The guides describe the practice in prose.
- No other product's rules are imported: ECC's agent roster, slash commands,
  plugin marketplace, hooks and model ids stay out, and each guide says so.

## Warning: do not stack installers

Never run ECC's installer on top of a host root Scopegrain already manages, or
the other way around. One writer per surface: Scopegrain is the single writer
of its managed files (inside the sections it administers); a second installer
on the same surface leaves ownership ambiguous and produces unreviewable
diffs. ECC content is read as a source in a read-only checkout, or exercised
in a separate, disposable sandbox. No installer, dependency or hook runs
merely because a guide suggests it: Scopegrain asks before network access,
installations or changes to host roots.

## How to use them

- Read them as judgment references, not as project policy: operative authority
  remains with the catalog rules and the authorized task.
- If a guide and a Scopegrain rule disagree, the rule wins and the
  disagreement is reported instead of resolved silently.
- The canonical text is the catalog's English; the Spanish mirror exists for
  reading and goes through the same parity check as every other translation.

## What was not ported

ECC's named agents and their namespace, its slash commands, its plugin
marketplace, its hook workflow, its model ids and its coverage mandate as a
universal rule. Scopegrain sets its quality floor in the catalog's
`quality-floor` reference and in each task's acceptance criteria.
