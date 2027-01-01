# Contributing to Scopegrain

This file is for changes to the Scopegrain harness itself. Read
`README.md`, `AGENTS.md` and `docs/internal/architecture.md` before touching core
behavior; read `docs/security.md` before changing trust, path, process or
host-integration boundaries.

## Evidence gate

A contribution is evaluated on the evidence it carries, not on how
plausible its reasoning sounds. Claims about behavior must cite executed
checks; "could theoretically fail" is not a bug report, and "should work"
is not verification. Never claim an unexecuted check passed. When a check
was not run, say so explicitly and name the exact command the reviewer
should run.

## First contribution

You do not need to understand the whole harness before making a useful first
change. This section is the shortest honest path from "I want to help" to an
opened pull request.

### Where to start

Start from issues labeled [`good first issue`](https://github.com/NegentMind/scopegrain/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22).
An issue carries that label only while it is:

- bounded to named files and an observable acceptance criterion;
- free of product, pricing, licensing or owner-only decisions;
- runnable locally with the setup below, without an external account, paid
  service or network dependency beyond that setup;
- covered by an existing test lane, or by an exact command a reviewer can run;
- small enough to review in one sitting, with a maintainer available to answer
  questions in the issue.

If a labeled issue stops meeting those criteria, say so in the issue. The label
is a promise about the work, not a judgement about the contributor.

### Claim the issue

Comment that you intend to work on it and wait for a maintainer to confirm or
assign it before investing more than a short investigation. If you cannot
finish, comment again so the issue is not silently blocked. Releasing an issue
carries no penalty.

### Your first pull request, step by step

1. Read the issue, its scope and its acceptance criteria. Ask in the issue when
   something is ambiguous; do not guess a product decision.
2. Branch from `develop`, not `main` (see "Branch governance"):
   `git switch -c <type>/<issue>-<short-name> develop`.
3. Follow [Local setup](#local-setup) and activate the versioned hooks
   ([Git hooks](#git-hooks-versioned)).
4. For a behavioral change, write the failing test first and keep its output.
   The issue should name the test file or the behavior to pin.
5. Make the smallest change that satisfies the issue. Do not fold in unrelated
   refactors, formatting or dependency updates.
6. Run the focused test, then the core lane in
   [Verification commands](#verification-commands). Report exactly what ran and
   what did not; never claim an unexecuted check passed.
7. Update documentation when public behavior changes, and regenerate generated
   blocks instead of editing them by hand.
8. Commit with the AI-generation disclosure described in "Review and
   authorization expectations", then open a pull request against `develop`
   using the template and linking the issue.

### Labels

The defect and usage triage labels are listed in
[`SUPPORT.md`](.github/SUPPORT.md); this table covers what a contributor should
expect, including the contributor-facing labels.

| Label | Meaning |
| --- | --- |
| `good first issue` | Curated starter task meeting the criteria above. Claim it in the issue. |
| `help wanted` | Useful work that is larger or needs specific context; ask before starting. |
| `bug` | Reproducible defect with executed evidence (see the evidence gate). |
| `enhancement` | Concrete change proposal, not yet a decision. |
| `needs-info` | Blocked on specific evidence from the reporter; providing it reopens triage. |
| `question` | Usage question; normally Discussions (see SUPPORT.md). |
| `duplicate` | Already tracked; follow the canonical issue. |

### Review cadence

Review is **best effort with no SLA**, exactly as declared in
[`SUPPORT.md`](.github/SUPPORT.md): no first-response time, resolution time or
numeric target is promised, and none is published here that the project does
not sustain. A contributor can expect:

- an acknowledgement on the issue or pull request when a maintainer reads it;
- one maintainer review pass, with concrete evidence requests instead of a
  vague "needs work" when something is missing;
- a separate independent review for changes touching trust, path, process or
  host-integration boundaries (see "Review and authorization expectations");
- an explicit outcome (merge, change request, or close with a reason) rather
  than silent aging.

The maintainer entries are in [`.github/CODEOWNERS`](.github/CODEOWNERS). If a
pull request has had no response, a polite comment on it is the right
escalation; no private channel promises a faster answer.

### Maintainer checklist for a starter issue

Maintainers use this list when opening or approving a `good first issue`, and
when mentoring its pull request. It carries no timing promise of its own: the
response policy is the best-effort one in
[`SUPPORT.md`](.github/SUPPORT.md).

Before applying the `good first issue` label:

- [ ] The issue follows
  [`good_first_issue.md`](.github/ISSUE_TEMPLATE/good_first_issue.md) and
  fills scope, acceptance and verification — nothing is left to guess.
- [ ] Scope names files or one directory, fits one review sitting and one
  pull request, and does not require an owner decision (pricing, licensing,
  public contract, host support, network or a paid service).
- [ ] The verification command runs locally on Node 22+ from the lockfile
  setup, and the test lane it names exists.
- [ ] The source task, issue or documented evidence is linked so scope can be
  checked later.

While mentoring:

- [ ] Answer scope questions in the issue and confirm or assign the claim
  ("Claim the issue") before the contributor invests in a full change.
- [ ] Point at the existing pattern, test file or documentation to extend
  instead of prescribing the implementation.
- [ ] If the scope outgrows the criteria above, remove `good first issue`, add
  `help wanted` and say why in the issue.

On review:

- [ ] Check the evidence gate: executed checks, or the exact command to run
  plus the explicit statement that it did not run.
- [ ] Keep one review pass with concrete change requests, using the pull
  request template's verification and review-discipline sections.
- [ ] Record an explicit outcome — merge, change request with reasons, or
  close with a reason — instead of silent aging.
- [ ] Preserve the contributor's authorship and credit; do not rewrite the
  pull request to erase it.

## Local setup

- Node.js **22 or later** is required (`package.json` `engines.node`).
- Install from the committed lockfile:

```powershell
npm ci --ignore-scripts
```

- The CLI can run in place without global installation:

```powershell
node ./bin/scopegrain.mjs --version
```

- `npm link` is optional and only needed when testing the global
  `scopegrain` binary name. Do not install or write outside the checkout
  without owner authorization.

## Git hooks (versioned)

The repository ships tracked git hooks under `.githooks/`, complementary
to the managed activity hook described below. They are **not active in a
fresh clone until activated** (git never activates `core.hooksPath` by
itself), and activation is per-clone local git config only — nothing
outside the clone changes.

Activate after the install step above (a plain `npm ci` / `npm install`
**without** `--ignore-scripts` already runs the same activation through
the `prepare` script in `package.json`; with `--ignore-scripts`, as in
the local-setup command above, `prepare` is skipped, so run it
explicitly):

```powershell
node .githooks/install.mjs
git config --get core.hooksPath
```

Expected output of the second command: `.githooks`. The equivalent
manual activation is `git config core.hooksPath .githooks`. The install
script refuses to overwrite a pre-existing different `core.hooksPath`
(fail visible, never silent), and is idempotent. Deactivate with
`git config --unset core.hooksPath`.

What runs once activated:

- `pre-commit` (shim) → `.githooks/pre-commit.mjs`: scans staged
  changes for credential-shaped material reusing the single pattern
  catalog in `src/core/secret-patterns.mjs` (`secretPatternTag`) — the
  same catalog that screens journal ingest and VantaDB egress; no
  regex is copied into the hook. It checks every staged pathname and
  every added line of the staged diff. A hit blocks the commit and
  reports only the path and pattern tag (`secret-pattern-<i>` /
  `secret-filename`), never the matched value. Binary contents are not
  content-scanned (their diff has no added lines); the
  sensitive-filename check still applies. Any git/node failure exits
  non-zero with a visible message (fail-closed, never silent skip).
- `pre-push` (shim) → `.githooks/pre-push.mjs`: runs the fast smoke
  suite (mirrors the `test:smoke` script) via `process.execPath` argv
  spawning; a failing suite blocks the push.
- `post-commit` (shim): delegates to the managed activity hook when
  present — see coexistence below.

Coexistence with the managed hook: `scopegrain hooks install --apply`
installs a managed activity block into `.git/hooks/post-commit` (the
doctor `git-hook` check reads that location and remains valid). Setting
`core.hooksPath=.githooks` makes git read hooks **only** from
`.githooks/`, which would shadow that managed block, so the versioned
`post-commit` delegates to the managed file in the git common dir when
it exists and is a different file. It copies none of the managed logic
and activates nothing when the managed hook is absent. While
`core.hooksPath` is unset the versioned hooks are inactive and the
managed hook behaves exactly as before.

Punctual escape hatch (exceptional, never routine): git's own
bypass flag skips **all** hooks for that single operation —

```powershell
git commit --no-verify -m "one-off message"
git push --no-verify
```

Use it only for a reviewed false positive. Never use it to commit
material the pre-commit scan detected: remove the credential (and
rotate it if it was ever real) instead. The hooks honor no
environment-variable skip flag.

## Verification commands

The canonical core lane is:

```powershell
npm test
node --test --test-concurrency=4 tests/*.test.mjs
npm run lint:core
npm run typecheck:core
node scripts/generate-docs.mjs --check
```

Notes:

- `npm test` is exactly the `node --test --test-concurrency=4
  tests/*.test.mjs` script declared in `package.json`; use either form.
  For a focused file, use `node --test tests/<file>.test.mjs` and report
  that narrower scope.
- `npm run lint:core` runs ESLint over `src/` with correctness rules only;
  it is not a formatter gate.
- `npm run typecheck:core` runs `tsc -p tsconfig.core.json` over all
  `src/**/*.mjs` with `checkJs`, then `scripts/typecheck-strict-gate.mjs`
  enforces the strict scope over the critical modules (journal, integrity,
  locks, transition, tasks, evidence). Strict debt is tracked per file and
  TS code in `scripts/typecheck-strict-baseline.json` and may only go down;
  do not suppress findings with blanket `@ts-ignore`/`@ts-nocheck`. New
  critical modules must be added to the baseline with
  `node scripts/typecheck-strict-gate.mjs --update`.
- `node scripts/generate-docs.mjs --check` is read-only. Use
  `node scripts/generate-docs.mjs` (or `npm run docs:generate`) after a
  public-surface change, then rerun `--check`.
- `npm run test:eval` runs `node --test tests/eval/*.test.mjs`: both the
  deterministic scenario parity suite and the golden replay. The golden
  replay is **environment-sensitive and local-only**; CI deliberately runs
  only `node --test tests/eval/scenarios.test.mjs`. Record or compare
  goldens locally after changing eval scenarios, and report the machine
  context when they drift.
- Viewer changes have a separate lane. The viewer package declares
  `npm --prefix viewer run lint`, `npm --prefix viewer run typecheck`,
  `npm --prefix viewer run test` and `npm --prefix viewer run build`.

## Architectural invariants

Breaking these is not a style issue; it changes the product contract.

1. **Host-neutral core.** `src/core/` must stay independent of any coding
   agent API, vendor product domain, LLM client or host SDK. Host-specific
   translation belongs in `src/hosts/`, adapters or templates.
2. **Domain package boundaries.** `src/core/journal.mjs`,
   `src/core/plans.mjs` and `src/api/queries.mjs` are compatibility shims
   and must remain pure re-exports. The public implementation surface is
   the corresponding `index.mjs` package; never import package internals
   directly from outside the package, and never move logic into a shim.
   `doctor` has a `domain-packages` check for this boundary.
3. **Canonical workflow policy.** `policy/workflow.json` is the canonical
   workflow contract, but the authored graph is also pinned in
   `src/core/policy.mjs`; divergence fails closed with `POLICY_INVALID`.
   A workflow change therefore requires coordinated changes to the JSON,
   the pin, gates, tests and documentation. Project copies of policy files
   are references, not runtime overrides of the installed harness policy.
4. **Canonical resource catalog.** `resources/manifest.json` is the
   catalog contract. Canonical resources live under `resources/core/`,
   `resources/advanced/` or `resources/experimental/`; translations live
   under `resources/i18n/`; templates live under `templates/`. Do not
   scatter instruction text through executable code. Any change under
   `resources/` requires a strict `manifest.json` version bump (CI checks
   this with `scripts/check-manifest-version.mjs`).
5. **Preview-first mutation.** File-tree mutating verbs preview by
   default and write only with `--apply`. `--yes` and `--force` are not
   supported as bypass flags. The bounded exceptions that mutate local registry
   state immediately must remain bounded, non-destructive and explicitly
   documented in `docs/cli-reference.md`.
6. **Fail-closed state.** Malformed, drifted, partial or foreign state is
   a structured error, not input to silently adopt, repair or overwrite.
   Journal recovery is explicit and never fabricates a commit marker or
   restores bytes automatically.
7. **Atomic bounded writes.** Use the existing filesystem primitives:
   complete preflight before mutation, exclusive `wx` creation, fsync'd
   staging files, atomic publication, ownership-checked cleanup, CAS where
   applicable, and `renameSyncWithRetry` for replacement renames. Do not
   introduce raw unbounded `readFileSync`/`writeFileSync` paths in core.
8. **Dependency boundary.** The core runtime uses Node built-ins only.
   This does **not** mean `package.json` has no dependencies:
   `@modelcontextprotocol/sdk` and `zod` are present for the optional MCP
   server and are imported lazily from `src/mcp/server.mjs`. Do not import
   them from core or make CLI startup depend on them. A new dependency
   needs explicit justification, lockfile review and a lazy/bounded
   integration point.
9. **Process and network boundary.** Core does not spawn processes or open
   sockets on its own initiative. The declared exceptions are narrow:
   `verify run` executes one approved literal argv with `shell:false`, the
   optional VantaDB integration spawns the enrolled verified binary, and
   the opt-in viewer binds a loopback HTTP server. Do not broaden these
   exceptions by convenience.
10. **Gate scope honesty.** Native hook gates cover edit-class tools and
    —where a host surface is wired— exec-class tools. Network, MCP calls
    and host UI actions are outside the gate.
    Never describe instructions, hooks or Markdown as a sandbox.

## Changing the CLI surface

The CLI surface drifted repeatedly because the registration sequence was
tribal knowledge. Follow all steps; skipping one leaves a partially
registered verb or stale documentation.

1. **Confirm the verb does not already exist.** Check
   `src/cli/surface.mjs`, `scopegrain --help`, and catalog aliases. Do not
   add a built-in verb for something that is a catalog command alias.
2. **Implement behavior behind the correct boundary.** Domain logic
   belongs in core/domain modules; CLI code only adapts argv/input/output.
   Handler modules under `src/cli/` must not import `src/cli.mjs` (that
   would create a cycle).
3. **Register the canonical spec** in `COMMAND_SPECS` in
   `src/cli/surface.mjs`:
   - key: exact verb (`family subcommand` or top-level command);
   - `flags`: exact per-command whitelist;
   - `pos`: exact positional count, or `-1` only for the documented 0-or-1
     positional form;
   - `usage`: the exact public usage string.
4. **Register parser flags** in `src/cli.mjs`. The global parser first
   recognizes `VALUE_FLAGS` and `BOOL_FLAGS`; only afterwards does it apply
   the per-command spec whitelist. A spec-only flag is unreachable. Never
   add `--yes` or `--force`.
5. **Update the literal dispatcher shim** in `src/cli.mjs`:

```js
'family verb': COMMAND_SPECS['family verb'],
```

   Keep the entry in the same relative order as `COMMAND_SPECS`:
   `tests/cli-modularization.test.mjs` compares the extracted shim keys
   with `Object.keys(COMMAND_SPECS)` using ordered `deepEqual`. The
   literal `COMMANDS` object is intentionally retained because
   `docs-cli-drift` scans it as the documented-surface anchor.
6. **Wire dispatch.** Existing families normally dispatch inside their
   `src/cli/<family>.mjs` handler. A new family requires a cohesive
   handler module, an import in `src/cli.mjs`, and a dispatch branch. If
   that creates a new exported `cmd*` handler, update `EXPECTED_HANDLERS`
   in `tests/cli-modularization.test.mjs`.
7. **Update help metadata.** Add a new family description in
   `FAMILY_DESCRIPTIONS` when needed. If the verb mutates, previews, has a
   special exit contract or is an exception to a general rule, update the
   help notes in `src/cli/surface.mjs` as well.
8. **Update hardcoded surface-count tests.** Search for the old count
   rather than assuming there is one occurrence. Currently the real CLI
   count is asserted in both:
   - `tests/cli-modularization.test.mjs` (`shimVerbs.length`);
   - `tests/docs-cli-drift.test.mjs` (`verbs.length`, plus the scanner
     fixture text that carries the current CLI count).

   If the change also alters MCP, API or catalog inventory, update the
   relevant assertions in `tests/docs-cli-drift.test.mjs` in the same
   change.
9. **Add behavior tests.** Cover at least the success path, malformed
   argv/input, the failure/rejection path, and dry-run versus `--apply`
   persistence for a mutation. Security-sensitive input needs a forged or
   tampered case.
10. **Update user documentation.** `docs/cli-reference.md` is the Spanish
    canonical document and `docs/en/cli-reference.md` is the English
    translation; update both when a public verb or flag changes. Update
    the owning area guide as needed. Do not hand-edit text between
    `<!-- GENERATED:name -->` markers.
11. **Regenerate generated documentation:**

```powershell
node scripts/generate-docs.mjs
node scripts/generate-docs.mjs --check
```

    The generator derives counts from `src/cli.mjs`,
    `src/cli/surface.mjs`, MCP descriptors, API routes, the resource
    manifest and host policies. It writes only marked generated blocks in
    `README.md` (Spanish primary), `README.en.md` (English), `docs/capability-map.md`,
    `docs/en/capability-map.md`, `docs/system-report.md` and
    `docs/en/system-report.md`. If the desired presentation changes,
    change `scripts/generate-docs.mjs`; never patch generated output by
    hand.
12. **Run the focused tests and then the core lane.** Report exactly what
    ran. A docs-only surface-count update is still a public-surface change
    and must not be merged with stale generated blocks.

## Test fixtures and conventions

Tests use `node:test` plus `node:assert/strict`; there is no Jest-style
framework in the core suite. Temporary projects live under `tests/.tmp`
and each test removes only directories it created.

Use the generic helpers in `tests/helpers.mjs` by default:

- `makeTempDir` + `cleanup` for isolated temporary trees. `cleanup` uses
  bounded retries because Windows scanners can transiently lock files.
- `writeFile`, `writeJson`, `readJson`, `exists` for path-safe fixture
  construction.
- `fakeIO` for in-process CLI tests; assert stdout/stderr JSON and exit
  codes separately.
- `bootstrappedMiniCtx` when a core/unit test needs a valid config and
  empty declared stores but does **not** read the projected catalog or
  host fragments.
- `bootstrappedCtx` only when the test really needs the full generated
  catalog snapshot. It copies a canonical render rather than regenerating
  hundreds of files, but it is still the heavier fixture.
- `withEnv` for environment-sensitive behavior; never let a developer's
  exported `SCOPEGRAIN_*` or `VANTADB_*` variables leak across tests.
- `trySymlink` where link behavior matters; Windows may deny symlink
  creation without privilege, so tests must tolerate creation failure
  rather than assume a fixed errno.

`tests/helpers/lifecycle-fixture.mjs` is a specialized tier, not a
duplicate of the generic helpers:

- `configuredCtx()` writes only a valid config; use it for lifecycle
  paths such as adopt/backup/restore that do not inspect generated files.
- its `bootstrappedMiniCtx()` builds a full generated plan from a minimal
  install root and returns `{ dir, ctx, plan, installRoot }`; use it for
  lifecycle, doctor, host and activation tests that compare generated
  files, and pass the returned `installRoot` to the verb under test.
- call `destroyLifecycleInstall()` from an `after()` hook in every file
  that uses that install root.
- the name collision with `bootstrappedMiniCtx` in `tests/helpers.mjs` is
  intentional but easy to misuse: the generic one is config-only, while
  the lifecycle one is a generated mini installation. Do not import both
  into one test file unless the distinction is necessary and explicit.

Behavioral changes require positive **and** negative coverage. Bug fixes
require regression evidence that would fail on the old behavior. Changes
to path validation, CAS, ownership, journal, verification execution or
host gates additionally require adversarial/tampered-input coverage.

### Windows pitfalls

- The repository path itself contains a space (`VantaDB Proyect`). Spawn
  with argv arrays and `process.execPath`; never concatenate shell
  strings. `verify run` keeps the same literal-argv boundary.
- Do not hardcode `/` or `\` in expected filesystem paths. Use
  `path.join` for construction and normalize separators explicitly when
  comparing portable output.
- Windows antivirus, indexing or backup processes can hold a destination
  open and produce transient `EPERM`/`EBUSY`/`EACCES` on rename. Use
  `renameSyncWithRetry` for replace renames; do not invent ad-hoc retry
  loops, and do not retry permanent errors.
- There is a root `.gitattributes` (`* text=auto eol=lf`, added in the
  2026-12-04 renormalization). Markdown generation preserves each
  document's dominant line ending, but an editor configured for CRLF
  can still turn a one-line change into a whole-file diff. Check
  `git diff --stat` before submitting and do not normalize unrelated
  files. Managed generated project files have their own `-text` rules;
  repository source files rely on the root `text=auto` rule.
- `.cmd`/`.bat` execution is intentionally outside the approved `verify
  run` boundary. The Windows npm/npx shim handling resolves real Node
  entrypoints without relaxing the no-shell rule; do not "fix" failures
  by enabling `shell:true`.

## Documentation expectations

- Public behavior changes update tests and documentation in the same
  change.
- `docs/*.md` is the Spanish-canonical documentation set; `docs/en/*.md`
  carries the English translations. Keep pairs semantically synchronized.
  Internal instructions and canonical catalog resources stay in English.
- Operational plans, reviews, notes and logs belong under `.scopegrain/`,
  not in product documentation.
- Numeric public-surface inventory belongs in generated blocks or must
  carry an explicit dated snapshot marker. Do not state current CLI/MCP/
  API/catalog counts in prose where the drift checker will read them as
  current claims.
- Architecture decisions with durable consequences belong in
  `docs/adr/`; mark reconstructed rationale honestly instead of inventing
  history.

## Review, cold review, slice briefs and lanes

- **Review-to-check promotion.** A review comment that repeats twice in the
  same PR becomes a deterministic check (test, lint rule or `doctor` check) in
  that PR instead of another prose reply.
- **Mandatory cold review.** Changes under `src/core/**` and at trust
  boundaries (paths, CAS, journal, verification, hooks, host adapters) need a
  reviewer with context independent from the author who reads the full diff;
  otherwise record an explicit owner waiver with its reference.
- **Slice brief.** Each slice states its goal, the exact files it may edit,
  the requirement/scenario IDs it covers and its DoD commands. The PR
  description carries this evidence (the `.github` PR template update is
  tracked separately).
- **Lane discipline.** Plans in waves/lanes, workspace areas and worktrees are
  lanes with one owner each; crossings happen by explicit handoff, never by two
  agents editing the same file. See `docs/internal/workflows.md`.

## Branch governance

`develop` is the integration branch: pull requests target it,
Dependabot targets it, and day-to-day work lands there. `main` is
meant to be the release line, but as measured on 2026-12-12 it is
frozen well behind `develop` and does not contain the `v0.1.x` tags —
see the measured counts, the `develop`→`main` promotion checklist
evidence (clean `doctor`, verified journal, fresh full suite, green
CI on the exact target SHA, branch protection contrasted in GitHub),
and the pending owner decision in
[`docs/internal/release-runbook.md` §2.5](docs/internal/release-runbook.md). Promoting
`develop` to `main`, changing the default branch, or pushing to
`main` always requires the owner's explicit authorization for that
action and target SHA; no contributor performs it on their own
initiative, and force-pushing either branch is not an accepted path.

## Review and authorization expectations

- Preserve existing user changes. Do not load or execute
  `legacy/opencode/`.
- Ask before network access, installations, destructive actions,
  publication or pushing. A local commit does not authorize a push.
- Independent review requires a separate context or an explicit owner
  waiver; identifiers in evidence are declarations, not authenticated
  identity.
- Keep changes inside the authorized workspace; never write outside the
  project root or to global host paths.
- AI-authored commits disclose generation with `Generated with [Devin]`
  and a `Co-Authored-By` trailer in the commit message.
- Keep the change scoped. Do not attach unrelated refactors, formatting
  normalization or dependency updates to a behavioral fix.
- Before importing code, text or data shapes from another project, add
  its provenance row to `NOTICE` (see "Ecosystem provenance" and the
  not-copyable boundary there); no fragment enters without a row.
