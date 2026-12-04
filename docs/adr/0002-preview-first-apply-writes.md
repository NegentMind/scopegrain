# ADR 0002: Preview-first mutation with explicit `--apply`

- Status: accepted
- Rationale: mixed
- Date: unknown (present since early consent-based onboarding)

## Context

Scopegrain is operated by coding agents that can otherwise write project
files immediately. The harness needs a consistent point at which the owner
or operator can inspect the exact proposed effect before authorizing it.
Implicit bulk confirmation flags would weaken that boundary, especially in
non-interactive sessions.

The exact original rationale was not written down as an ADR. The current
contract is documented, and later commits repeatedly correct verbs that
bypassed the convention.

## Decision

Make read-only preview the default for file-tree mutating verbs and
require an explicit `--apply` for the write. `--yes` and `--force` are not
supported. Interactive prompts default to no; approval of one artifact or
operation does not authorize another operation.

Lifecycle applies re-run or re-validate their preview before mutating so a
stale preview is not treated as fresh authority. Creation remains
create-only: diverged or foreign bytes conflict instead of being merged or
overwritten.

Scope correction: the rule is **not literally universal for every state
mutation**. `docs/en/cli-reference.md` documents bounded local-registry
`dist` verbs that mutate immediately because they are non-destructive
registry appends/flips rather than file-tree mutations. Any exception must
remain bounded, non-destructive and explicitly documented; it must not
become a general bypass pattern.

## Consequences

- Operators can inspect planned bytes, conflicts and no-op classifications
  before state changes.
- Every mutation has at least two testable paths: preview must not write;
  apply must write exactly the previewed effect or report drift/conflict.
- There is a deliberate time-of-check/time-of-use window between preview
  and apply. The design reduces it by re-preflighting or revalidating in
  apply; it does not claim operating-system isolation.
- The interface is more verbose than a direct-write CLI. That friction is
  intentional because it carries authority information.

## Evidence

- `README.md` — states that nothing writes without `--apply` or explicit
  confirmation and that `--yes`/`--force` are not bypass options.
- `docs/en/cli-reference.md` — common CLI contract: mutating verbs show
  `mode: 'dry-run'` unless `--apply`; it also documents the bounded `dist`
  registry exception.
- `5dc2f87` — initial harness commit describes consent-based project
  discovery and onboarding.
- `337663d` — lifecycle core introduced read-only previews and create-only
  applies, with previews re-run inside apply.
- `b9e7609` — lifecycle, investigate, host, capture and view commands were
  wired as preview-first with explicit `--apply`.
- `27c8afa` — fixes verbs that wrote immediately and bypassed the preview
  convention; calls the convention shared CLI surface behavior.
- `a139e44` — brings remaining destructive `dist` verbs back under the
  preview/`--apply` contract.

The safety rationale is reconstructed; the current contract and several
corrective implementations are directly documented.
