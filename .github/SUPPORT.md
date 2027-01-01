# Support

Scopegrain is a local-first engineering harness. This page is the map of
where to ask, where to report, and what response to honestly expect.
GitHub shows it in the repository's community surface so the channel is
visible before anyone adopts the tool.

## Before asking

Many questions are already answered in the repository documentation:

- [README](../README.md) — what Scopegrain is, quickstart, and the host
  support matrix.
- [Documentation index](../docs/en/index.md) (English) and
  [índice documental](../docs/index.md) (Spanish) — operator, contributor
  and evaluator guides.
- [Known limitations](../docs/known-limitations.md) — declared limits of
  the current implementation, so known behaviour is not re-reported as a
  surprise defect.
- [Compatibility](../docs/compatibility.md) — what host compatibility
  does and does not certify.
- [Security and trust model](../docs/security.md) — what the code
  guarantees locally and what it explicitly does not.

Please also search existing
[issues](https://github.com/NegentMind/scopegrain/issues) and
discussions before opening a new one (see "Duplicates" below).

## Channels

| Your situation | Channel |
| --- | --- |
| Usage question: how to configure, run or understand something; pilot feedback | [GitHub Discussions (Q&A)](https://github.com/NegentMind/scopegrain/discussions) |
| Defect: something concrete broke and you can show executed evidence | Issue, using the bug report template |
| Concrete proposal for a change | Issue, using the feature request template |
| Vulnerability: a flaw whose details would disclose an unpatched weakness | [SECURITY.md](../SECURITY.md) private reporting — never a public issue |
| Want to contribute code, documentation or tests | [CONTRIBUTING.md](../CONTRIBUTING.md) "First contribution", then an open issue labeled `good first issue` |

> **Discussions — pending owner enablement.** The intended usage channel
> is GitHub Discussions, following the same pattern `SECURITY.md`
> already uses for private vulnerability reporting: the feature must be
> enabled by the repository owner in the GitHub settings before it can
> be used, and this page intentionally does not pretend it is already
> live. Until the owner enables Discussions and removes this note, a
> usage question that cannot be answered from the documentation above
> may be opened as an issue marked as a question; maintainers will
> redirect it once Discussions is enabled.

Questions about contributing code changes belong to
[CONTRIBUTING.md](../CONTRIBUTING.md): read its evidence gate,
architectural invariants and "First contribution" path before proposing
harness changes. The starter issues are the ones labeled
`good first issue`; the review cadence a contributor can expect is
declared there and matches the best-effort policy on this page.

## What to include in a report

A useful report carries executed evidence, not plausibility
([CONTRIBUTING.md](../CONTRIBUTING.md) evidence gate). Include only what
is relevant; do not paste credentials, tokens, absolute local paths or
private project content — redact first.

- Scopegrain version (`node ./bin/scopegrain.mjs --version`), Node
  version, operating system, and the host/agent in use, if relevant.
- The exact commands or inputs, in order, with the output actually
  produced.
- Expected behaviour versus actual behaviour.
- When the failure involves setup, discovery or project state, the
  relevant `scopegrain doctor --project .` output (redacted).
- Checks you did **not** run, with the exact command a maintainer
  should run instead. Never claim an unexecuted check passed.

The bug report template already asks for this; filling it in is faster
than being asked for it afterwards.

## Response policy

Support is **best effort, with no SLA**. Scopegrain does not promise a
first-response time, a resolution time, or any other response window,
and no numeric first-response objective is declared here: none has been
approved and sustained yet, and publishing one that is not kept would
be worse than publishing none. If the owner adopts a measurable
objective in the future, it will be declared in this section together
with the period over which it was actually sustained.

What triage does aim to do, as time permits:

1. Send the report to the right channel above when it arrived in the
   wrong one.
2. Label it (see below) and, for defects, confirm whether it is
   reproducible from the evidence provided.
3. Ask for the specific missing evidence when it is not enough
   (`needs-info`), naming the exact command to run.
4. Close duplicates pointing at the canonical report.

Supported versions follow [SECURITY.md](../SECURITY.md): the project is
pre-1.0, security fixes land on `develop` and ship in the next release,
with no backport or support-window guarantee. Host support follows the
README matrix: hosts classified `experimental` receive best-effort
attention to questions, but projection scaffolding alone is not
validated product support and is not presented as such.

## Triage labels and duplicates

Labels used in triage:

- `bug` — a reproducible defect with executed evidence.
- `enhancement` — a concrete feature request or change proposal.
- `question` — a usage question (normally in Discussions; in issues
  only until Discussions is enabled, per the note above).
  _(create at activation)_
- `needs-info` — blocked on specific evidence requested from the
  reporter; providing it reopens triage. _(create at activation)_
- `duplicate` — already reported; closed pointing at the canonical
  issue or discussion. _(create at activation)_

**Duplicates:** search existing issues and discussions first. If the
same behaviour is already tracked, add your executed evidence to the
canonical report instead of opening a new one. If you are unsure
whether yours is the same defect, open one report and say what you
found; maintainers may close it as a duplicate of the canonical report.
Please do not open several variants of the same report.

## Frequently asked questions

There is **no FAQ yet**, deliberately. The FAQ will be fed only by
questions real users actually repeat — answered discussions and issues
promoted into this page or into the guides above — not by invented
entries written before anyone has asked. Until the first recurring
questions exist, the documentation linked at the top is the answer
surface, and repeated questions in Discussions will be the source from
which the first FAQ entries are promoted.

## Out of scope

- Vulnerabilities: follow [SECURITY.md](../SECURITY.md); never post
  unpatched vulnerability details, exploit code or credentials in a
  public issue or discussion.
- Flaws in external host tools, shells or MCP servers: report them to
  their vendors; Scopegrain's native gate covers edit-class and —where a
  hook surface is wired— exec-class tools (see
  [docs/security.md](../docs/security.md)).
- The `legacy/` archive: it is not part of the distributed product and
  receives no support.
- Machine-local configuration with no product flaw (for example a
  reporter's own generated host fragments): describe it as a normal
  bug with the evidence above, or as a Discussions question.
