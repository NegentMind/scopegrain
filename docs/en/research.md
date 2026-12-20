<!-- translated-from: docs/research.md @ 2026-12-20 -->
# Research: record, run and archive

## Where it lives
Research is stored under the configured `research` path (default `.scopegrain/research/`), one folder per topic: `.scopegrain/research/<topic>/`. Since `.scopegrain/` is git-ignored it is local state: it does not travel with a clone unless copied explicitly.

Real examples archived in this project: `audit-2026-12-16/` (four-front audit), `benchmark-program-2026-12-18/` (external landscape and measurement program design), `ecc-integration/` (per-task ECC integration evidence), `viewer-redesign-2026-12-16/` (before/after captures).

## Record a topic
1. Pick a short stable slug: `<topic>`. The date always goes in the report header; if the research is a dated event (audit, redesign), the folder may carry it too, as in the existing examples.
2. If it is an idea for later, capture it first as a note (`note create`) or capture: the inbox is not a research record.
3. If the system can add project context, run `scopegrain investigate --project . [--save] [--diff]`: it investigates the repository semantically and, with `--save`, writes a JSON record under the configured research folder; `--diff` shows what would change.

## Run and archive the report
When an agent produces the research, it is archived **complete and literal** in `<topic>/<name>.md`:

- Provenance header (this project's convention): the agent and session that produced it, or the task that originated it, plus date and consulted sources.
- Full body of the agent's response: never summarized, trimmed or reordered.
- External sources: URLs with access date; if there was no web access, say so.
- One document per finding, or a `README.md` index in the folder when there are several.

The human summary goes in chat or in the folder's `README.md`, never replacing the archived report.

## What is NOT research
- A decision (`decisions/`), a rule (`rules/`) or a memory entry (`memory/`): they have their own records and formats.
- A task report (`reports/`): research is study material, not the result of a run.

## Limits
- No Git by default: to share research, copy it outside `.scopegrain/` or pass it through a note/artifact.
- Quality depends on the producing agent; the archive preserves provenance and sources, it does not certify them.
