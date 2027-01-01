<!-- translated-from: docs/internal/release-runbook.md @ 2026-12-31 -->
# npm release runbook

> English translation. The canonical Spanish document is
> [`../release-runbook.md`](../release-runbook.md); the Spanish text prevails if they diverge.

> Operational process for publishing the `@negent-mind/scopegrain` package to npm
> (and optionally to the MCP Registry). Based on the real repo state at
> 2026-12-18 (`package.json` 0.2.1, branch `develop`).
> It is distinct from the `dist` catalog-distribution subsystem
> documented in [distribution.md](../distribution.md): that moves
> resources between projects; this publishes the harness itself.

## 0. Verified state that shapes the process

| Fact | Verified value | Reference |
|---|---|---|
| npm name | `@negent-mind/scopegrain` (scope of the `negent-mind` organization; owner `ness-e`, developer `vantadb`). `npm view @negent-mind/scopegrain` returned **404 as of 2026-12-28** — it is not published yet; current availability is not assumed and must be re-verified at every release | `package.json:name` |
| Version | `0.2.1` (`package.json`, `package-lock.json`, `server.json`, `viewer/package.json`) | — |
| Catalog version | `resources/manifest.json` carries `version: 0.2.1` - **versioned independently of the package**: `scripts/check-manifest-version.mjs` requires a manifest bump when a PR touches `resources/`, not lockstep with `package.json` (full policy in [versioning.md](versioning.md)). The canonical physical layout is tiered: `core/` (109), `advanced/` (394, including the 339 imported ECC resources) and `experimental/` (4); `resources/i18n/` holds translations outside that count | `resources/manifest.json`, `scripts/check-manifest-version.mjs` |
| Local operational evidence | Separate local executions (2026-12-21): `npm test` exit 0 with 3589 tests / 3587 pass / 0 fail / 2 skipped; `doctor` after `update --reconcile` 48 ok / 9 warnings / 0 failures; scripted quickstart E2E 8.17 s | Summary copied from [verification](verification.md) and `.scopegrain/reports/` (Git-ignored); not a substitute for fresh release gates |
| Product validation | Benchmarks v1 and v2 executed on 2026-12-17 with the OpenCode executor (SubQ 1.4): saturated result in both arms, no improvement claim; external pilot prepared but inconclusive | No evidence of output, productivity or outcome improvement |
| `prepack` | `npm run build:viewer && npm test` — **runs automatically** on `npm pack` and `npm publish` | `package.json:scripts` |
| `files[]` | `bin server.json src resources policy templates schemas docs/*.md docs/en/*.md docs/ecc-agents-skills-inventory.json viewer/dist examples CHANGELOG.md AUTHORS NOTICE`. **`provenance/` is EXCLUDED** — the audit already flagged that `catalog legacy` is inoperable in the published package; keep the exclusion until the license review resolves (`AGENTS.md`: "initial archive is local-only pending provenance and license review") | `package.json:files` |
| Lockfile | `package-lock.json` exists at root (commit `75b55e0`) | root |
| Engines | `node >=22`, `packageManager: npm@11.6.0` | `package.json` |
| CI | `.github/workflows/verify.yml`: Node 22/24 × ubuntu/windows matrix + viewer lane (lint, typecheck, test, build). `.github/workflows/release.yml` exists and is the only publish path: exclusive `v*` tag trigger, single `publish` job that verifies the tag signature, asserts tag/version and tarball, and publishes with `npm publish --provenance` under pure OIDC (no classic token) | `.github/workflows/` |
| Branches (measured 2026-12-12) | No local `main` branch in the measured clone: `origin/main` is used. Remote: `main` `3adb693` (2026-11-08) vs `develop` `75bc51c` (2026-12-05) = **383** commits in `origin/main..origin/develop`, **0** the other way; local `develop` `b642069` (2026-12-12) is **190** ahead of `origin/develop`, so `origin/main..develop` = **573** / **0**. Full method in §2.5 | §2.5; `.github/dependabot.yml` (`target-branch: develop`) |
| MCP Registry | `server.json` at root + `"mcpName": "io.github.negentmind/scopegrain"` in `package.json` (registry validation) | `server.json` |

## 1. One-time setup

1. npm account with 2FA (*auth-and-writes* mode). For CI publishing:
   configure **Trusted Publishing** (OIDC) on npmjs.com → GitHub
   `NegentMind/scopegrain`, workflow `release.yml`, job `publish`. This
   removes long-lived tokens and enables real provenance. Exact steps
   (the owner runs them in their npmjs.com session):
   1. npmjs.com → `@negent-mind/scopegrain` → **Settings** → **Trusted Publishing**
      → **Add publisher** → GitHub Actions.
   2. Organization/user `NegentMind`, repository `scopegrain`, workflow
      filename `release.yml`, empty environment (the workflow uses no
      environments), job `publish` if the form asks for it.
   3. Save and attach a capture of the resulting configuration to the
      task 439 record (the capture contains no credentials).
   No classic token or `NPM_TOKEN` secret is created: the workflow no
   longer references them and there is no long-lived token fallback.
2. Signing key for the maintainer's tags (and commits). SSH option:
   ```bash
   ssh-keygen -t ed25519 -f ~/.ssh/scopegrain_signing -C "scopegrain release signing"
   git config --global gpg.format ssh
   git config --global user.signingkey ~/.ssh/scopegrain_signing.pub
   git config --global commit.gpgsign true
   git config --global tag.gpgsign true
   # local verification allowed signers: principal = git email
   printf '%s namespaces="git" %s\n' "$(git config user.email)" \
     "$(cat ~/.ssh/scopegrain_signing.pub)" > ~/.ssh/allowed_signers
   git config --global gpg.ssh.allowedSignersFile ~/.ssh/allowed_signers
   ```
   Upload the **public** key to GitHub (Settings → SSH and GPG keys →
   New SSH key → *Signing Key*). GPG option: `gpg --quick-generate-key`,
   `git config --global user.signingkey <KEYID>` and upload the public
   key to GitHub as a GPG key. History before `v0.2.0` is **unsigned**
   (433 commits under one identity, 0 signatures in the task 438
   sample); the history is not rewritten: signing starts at the next
   tag.
3. CI variable with the public verification key (GitHub → Settings →
   Secrets and variables → Actions → **Variables**):
   `SIGNING_ALLOWED_SIGNERS` (allowed_signers line for SSH) or
   `SIGNING_GPG_PUBLIC_KEY` (armored GPG public key). `release.yml`
   fails closed if the tag cannot be verified with that material.
4. `npm login` on the maintainer machine only if publishing by hand;
   `npm whoami` must return the target account.
5. Verify the name is still free or that the account has permissions:
   `npm view @negent-mind/scopegrain` (404 = free; 200 = check `maintainers`).

## 2. Release checklist

### 2.1 Version bumps

- [ ] `package.json` → new semver version.
- [ ] `server.json` → `version` and `packages[].version` (the MCP
      registry publishes whatever this file declares; synced by
      `scripts/check-release-versions.mjs --write`).
- [ ] `viewer/package.json` → keep in sync for hygiene (it is
      `private:true`; not published but `viewer/dist` ships in the tarball).
- [ ] Version alignment: after editing `package.json`, run
      `node scripts/check-release-versions.mjs --write` (syncs
      `server.json`, `package-lock.json` and `viewer/package.json` without
      touching `package.json`) and verify with
      `node scripts/check-release-versions.mjs --check --tag vX.Y.Z`.
- [ ] `resources/manifest.json` → **only** if the release touches
      `resources/` (independent versioning, see §0).
- [ ] `CHANGELOG.md` → move `Unreleased` to the new version with date.
- [ ] `docs/internal/verification.md` → record the real suite run (date,
      exact command, count). The current canonical run is in
      [verification](verification.md) (2026-12-21: 3589 tests, 3587 pass, 0 fail,
      2 skipped); release requires a fresh `npm test` execution (default concurrency 4) —
      **record the real figure from the output, never copy numbers**.
- [ ] Release commit: `chore(release): vX.Y.Z`.

### 2.2 Local gates (run on the maintainer machine)

```bash
npm test                       # full suite (node --test, concurrency 4)
npm run build:viewer           # tsc --noEmit + vite build -> viewer/dist
node scripts/check-release-versions.mjs --check
node scripts/package-preflight.mjs
npm pack --dry-run             # tarball inspection
```

Notes:

- `node scripts/package-preflight.mjs` is the offline packaging checklist
  (version alignment, `files[]`, shebang, `server.json` and source paths);
  it does not replace `npm pack --dry-run` or
  `scripts/verify-tarball.mjs`, which validate the real tarball listing.
- `npm pack --dry-run` **triggers `prepack`** automatically (viewer
  build). Redundant but correct: what gets inspected is exactly what
  would be published.
- In `npm pack --dry-run`, verify against `files[]`:
  - `viewer/dist/` **present** with `index.html` (without the build the
    API still works but the viewer stays 404 — see
    `src/api/server.mjs:36-39`).
  - `bin/scopegrain.mjs` present with shebang.
  - `server.json` present (the MCP Registry requires it; it is included
    explicitly in `files[]`).
  - `provenance/`, `legacy/`, `tests/`, `viewer/src`, `.github`,
    `.scopegrain` **absent**.
  - Reasonable size (`viewer/dist` `.map` files inflate the tarball;
    acceptable, but review if it grows much).
- CI gate: pushing to `develop`/`main` triggers `verify.yml` (full
  matrix). A release with red CI is not published.

### 2.3 Publishing

**Option A — CI with provenance (implemented, recommended).** The
`.github/workflows/release.yml` workflow exists; its content is the source
of truth and this section only describes it. It triggers **only** on a
`v*` tag: nothing runs on branches, so a red `verify.yml` cannot be
bypassed by pushing a tag that happens to exist — the gates below re-run
from the tagged tree. Single `publish` job on `ubuntu-latest`
(`timeout-minutes: 90`, `concurrency` with `cancel-in-progress: false` so a
publish is never cancelled mid-flight), `permissions: contents: write`
(for the GitHub Release) + `id-token: write`. Steps:

1. Tag checkout (`persist-credentials: false`, `fetch-depth: 0`) and
   Node 24 (no `registry-url`: npm's default registry is
   `https://registry.npmjs.org`).
2. **Trigger tag signature verification** (task 438): requires an
   annotated, signed tag. For SSH signatures it configures
   `gpg.ssh.allowedSignersFile` from the `SIGNING_ALLOWED_SIGNERS`
   variable; for GPG signatures it imports `SIGNING_GPG_PUBLIC_KEY`
   when defined; then it runs `git tag -v`. A lightweight tag, an
   unsigned tag or one signed by an unknown key aborts before any
   install work.
3. **Assert tag ↔ `package.json` ↔ `server.json`**: compares
   `GITHUB_REF_NAME` without the `v` against `package.json:version` and
   against `server.json:version` plus every `packages[].version`; any
   mismatch aborts before any install work. npm rejects re-publishing a
   version and the MCP registry publishes whatever `server.json`
   declares, so a mismatch would ship a package whose metadata lies.
4. `npm ci --ignore-scripts` and `npm --prefix viewer ci --ignore-scripts`
   from the committed lockfiles.
5. Explicit `npm test` (full suite) and `npm run build:viewer`:
   `prepack` is not allowed to run implicitly three times across `pack`
   and `publish`; both halves run once, here.
6. `npm pack --ignore-scripts` into `$RUNNER_TEMP/release` plus a
   **tarball assert**: requires `bin/scopegrain.mjs`, `server.json`,
   `viewer/dist/index.html`, `policy/workflow.json`, `schemas/`,
   `templates/` and `resources/i18n/`. Because nothing mutates the tree
   between `pack` and `publish`, the published tarball is exactly the one
   that was asserted.
7. `npm publish --provenance --access public --ignore-scripts` under
   pure OIDC: no `NODE_AUTH_TOKEN`, no `NPM_TOKEN` secret and no classic
   token fallback.
8. Create the GitHub Release `vX.Y.Z` with the verified tarball and its
   `.sha256` checksum (`gh release create --verify-tag --generate-notes`).
   This is why the workflow declares `contents: write`.

- `--provenance` (`npm publish` flag) generates Sigstore/Rekor attestations **only** in CI
  with OIDC (`id-token: write`). Outside CI npm cannot sign the
  attestation — option B publishes without provenance.
- `npm publish --ignore-scripts` keeps `prepack` from rebuilding and
  re-running the suite on a tree that already passed the gates.
- Credential: **Trusted Publishing (OIDC)**. npm exchanges the run
  identity for a short-lived credential; there is no long-lived token in
  the workflow, in the secrets or in the repo.
- Trigger: `git tag -s vX.Y.Z -m "release vX.Y.Z" && git push origin vX.Y.Z`
  (signed tag — doubles as external anchoring, see
  `external-anchoring-eval.md`).

**Bootstrapping the first release (0.2.0).** Trusted Publishing requires
the package to exist on npm before its Trusted Publisher can be
configured, and provenance requires a public repository. The first
`@negent-mind/scopegrain@0.2.0` publish is therefore performed once from
the owner's authenticated local session (`npm publish --access public`,
no provenance). After the package exists and the Trusted Publisher is
configured, `release.yml` skips the npm publish step when the exact
version is already present (avoiding E409 during the bootstrap tag) and
still creates the GitHub Release; every later version publishes through
OIDC from the public repository with provenance.

**Option B — manual (fallback).**

```bash
npm publish --access public        # no --provenance: no attestation outside CI
```

`prepack` runs build+test again before uploading the tarball - if it
fails, nothing is published. Honestly document that this path carries
no provenance.

### 2.4 MCP Registry (optional, after npm)

`server.json` + `mcpName` are already in the repo. After npm:

```bash
# Official registry CLI (verify current install instructions at release time)
mcp-publisher publish   # validates server.json against package.json (mcpName) and the published tarball
```

Mandatory order: npm first — the registry checks that the npm package
exists at the declared version.

### 2.5 Branch governance and `develop`→`main` promotion

> This section sets the procedure and the evidence required. **It does
> not execute any promotion or change of default branch**: the decision
> (promote `develop`→`main` or change the default to `develop`) and its
> execution remain pending express owner authorization, in a coordinated
> window with the active session on `develop`. Task 436 delivers this
> procedure; the promotion itself is later work, authorized separately.

#### Role of each branch

| Branch | Verified role at 2026-12-12 | Target role if the owner chooses to promote |
|---|---|---|
| `develop` | Integration and daily work: PRs target `develop` (`.github/workflows/verify.yml:21-22`, `pull_request.branches: [develop]`), Dependabot points to `develop` (`.github/dependabot.yml:19,25,31`) and the product state lives on it | Remains integration and the single origin of promotions and of tag-candidate commits |
| `main` | Default branch per `refs/remotes/origin/HEAD → origin/main` in the measured clone, but frozen: its last commit is from 2026-11-08 and it contains neither `v0.1.0` nor `v0.1.1` (see measurement below). No source in the repo claims GitHub configuration protects it today | Release line: only receives authorized `develop`→`main` promotions (§2.5, checklist) and contains the `v*`-tagged commits |

If the owner instead decides to change the default branch to
`develop`, that alternative is recorded with the same evidence
(checks, doctor, journal, CI, protection verified in GitHub) and this
section is updated **before** acting: then `develop` would become the
visible/release line and the fate of `main` would have to be decided
in writing (frozen read-only, retired, or mirror). The two paths are
not mixed in the same window.

#### Measured state on 2026-12-12 (exact method, read-only)

There is no local `main` branch in this clone (`git branch -vv` lists
only `develop`); the exact equivalent is `origin/main`, contrasted
against the remote:

```bash
git ls-remote origin refs/heads/main refs/heads/develop
# 3adb6938ef9fb84416359a4893f3ab67cf92b2d4  refs/heads/main
# 75bc51c5b0b64598533fc72058e7ec252bc8a34b  refs/heads/develop
git rev-list --count origin/main..origin/develop   # 383
git rev-list --count origin/develop..origin/main   # 0
git rev-list --count origin/main..develop          # 573
git rev-list --count develop..origin/main          # 0
git rev-list --count origin/develop..develop       # 190
git symbolic-ref refs/remotes/origin/HEAD          # refs/remotes/origin/main
git merge-base --is-ancestor origin/main develop   # exit 0: fast-forward possible locally
git merge-base --is-ancestor v0.1.1 origin/main    # exit 1: the tag is NOT on main
git merge-base --is-ancestor v0.1.1 origin/develop # exit 0: the tag IS on develop
```

Measured SHAs: `origin/main` `3adb693` (2026-11-08), `origin/develop`
`75bc51c` (2026-12-05), local `develop` `b642069` (2026-12-12).
Conclusion of the preflight run in task 436 (read-only, without
creating/moving branches, without push or merge): the remote promotion
would be fast-forward, but **that snapshot is not enough** — local
`develop` is 190 commits ahead of the remote, so a promotion executed
remote-side today would land on `75bc51c`, not on `b642069`, unless
the owner first authorizes synchronizing `develop`. Any commit
between the measurement and the promotion requires re-measuring.

#### Evidence required before promoting (checklist in order)

1. **Owner decision and authorization.** Option A (promote to `main`,
   keeping it as default and release line) or option B (default to
   `develop`), with express, bounded authorization: exact action
   (synchronize `develop`, promote, change default in GitHub) and
   target SHA. Only the owner can give it — the owner is the CODEOWNER
   declared in `.github/CODEOWNERS:5` (`* @ness-e`) —; neither the
   lead nor an implementer promotes, changes the default, or pushes
   to `main` on their own initiative.
2. **Coordination with the active session on `develop`.** Announced
   window and commit freeze between measuring the figures above and
   the promotion; if any commit lands, the measurement and the gates
   are repeated on the new SHA.
3. **Prior synchronization of `develop`.** `origin/develop` must point
   exactly to the SHA to be promoted (push of `develop` included in
   the authorization of item 1, a separate action from the promotion).
4. **Clean doctor on the target SHA.**
   `scopegrain doctor --project .` with **0 failures**; warnings are
   enumerated with their reason in the record (the CI smoke also
   deliberately admits warnings, `verify.yml:112-115`, but they are
   not hidden). A doctor run from task 436 (0 failures, warnings
   varying with the state of the in-flight tree) is **not** promotion
   evidence: the gate is run on the promoted SHA.
5. **Verified journal.** `scopegrain journal verify --project . --fail-on-error`
   with `ok: true` on all its checks (checkpoint integrity, chain and
   anchors) on the same SHA.
6. **Fresh full suite on the target SHA.** `npm test`
   (full suite, concurrency 4 from `package.json`) — a targeted run
   (`test:fast`, concurrency 6) or one of specific files is a
   pre-check, not a substitute (same requirement as §2.2 for a
   release). Record the exact command and the real count from the
   output.
7. **Green CI on the exact target SHA.** The four jobs of
   `.github/workflows/verify.yml` green, with run id/URL recorded:
   `test` (Node 22/24 × ubuntu/windows matrix, with lint, typecheck,
   `generate-docs --check`, suite and eval scenarios),
   `audit` — *Dependency audit (blocking)*, `npm audit` moderate+
   at root and viewer, task 440, no active exceptions —,
   `package` (*Package tarball gate*) and `viewer` (*Viewer build +
   typecheck*). Watch out for the current gap: the `pull_request`
   trigger of `verify.yml` only covers `branches: [develop]`
   (`verify.yml:21-22`), so a `develop`→`main` promotion PR would
   **not** trigger CI via PR; the valid evidence is the green run on
   the same SHA already existing via push to `develop`
   (`verify.yml:23-24`) plus the run after the push to `main`.
   Fixing the trigger is a workflow change outside the scope of
   task 436.
8. **Branch protection verified in GitHub (not inferred from the
   repo).** Target rules for the default/release branch: required
   checks = the four jobs of item 7 with their exact check names;
   mandatory CODEOWNER review (`@ness-e`, `.github/CODEOWNERS`);
   force-push and deletion forbidden; review-resolution times set by
   the owner (they are not recorded in the repo today and are not
   invented here). Repo files prove that the jobs and CODEOWNERS
   **exist**, not that GitHub requires them: before promoting, attach
   a capture/link of the current configuration
   (`NegentMind/scopegrain` → Settings → Branches / Rulesets, before
   and after) and, if any rule is missing, the owner activates it in
   the same authorized window and the before/after is recorded.
9. **Versioning coherence.** A promotion is not a release: by itself
   it does not bump versions. If it coincides with a release, §2.1 and
   [versioning.md](versioning.md) govern: coordinated bump of
   `package.json`/`server.json`/`viewer/package.json`, and bump of
   `resources/manifest.json` **only** if the range to be promoted
   touches `resources/` (guard `scripts/check-manifest-version.mjs` of
   `versioning.md` §2). Check the range with
   `git diff --name-only origin/main..<sha-a-promover> -- resources/`.
10. **Review cadence.** This governance is re-measured and
    re-verified against GitHub at each quarterly stack review
    (task 430: anchors 2026-12-12, 2027-03-12, 2027-06-12, 2027-09-12)
    and after any promotion: divergence, current protection,
    Dependabot `target-branch` (its comment in
    `.github/dependabot.yml:9-11` asks to revisit the pin when
    decision 436 is taken) and `verify.yml` triggers.

#### Execution and rollback (only within the authorized window)

With the checklist complete, the promotion is a fast-forward of
`main` to the already-synchronized `develop` SHA (never force-push;
if the reverse count stops being 0, stop and re-diagnose). After
promoting: re-measure divergence (expected 0/0 between `origin/main`
and `origin/develop`), confirm that tags `v0.1.0`/`v0.1.1` are now
ancestors of `main`, and repeat doctor + `journal verify` + CI run
on the new `main` SHA. If something fails afterwards, forward
correction on `develop` and a new promotion: do not force `main`
backwards without new express owner authorization (and the target
protection forbids it). Rollback of an already-published tag follows
§3, not a branch rewrite.

#### Recording the promotion evidence

Recorded in three places, in the same window: (a) the promotion task
record with its JSON evidence (transition with `--evidence`):
decision A/B, owner authorization with reference and date, SHAs
before/after, divergence before/after, doctor summary, `journal
verify` result, suite command and count, CI run ids per job and
before/after protection capture/link; (b) an entry in
`docs/internal/verification.md` with date and exact commands; (c) if the
promotion coincides with a release, the §2.1/`CHANGELOG.md` entry.
Recorded identifiers are provenance declarations, not authenticated
identity, and no capture includes secrets or tokens.

### 2.6 0.2.0 release chain: pending owner steps

Prepared and committed on branch `sg/release` (version 0.2.0 in
`package.json`, `package-lock.json`, `server.json` and `viewer/package.json`;
`CHANGELOG.md` with `[0.2.0] - 2026-12-18`). What remains is executed by
the owner:

```bash
# 0) Pre-checks
git status --short                 # clean tree
npm whoami                        # must return the owner's npm account
git config user.signingkey        # must be set (SSH or GPG)
git tag -v v0.1.1 || true          # earlier history is unsigned (task 438)

# 1) Once: Trusted Publisher on npmjs.com (§1.1) and the verification
#    variable SIGNING_ALLOWED_SIGNERS or SIGNING_GPG_PUBLIC_KEY (§1.3)

# 2) Signed tag on the release commit
git tag -s v0.2.0 -m "release v0.2.0"
git tag -v v0.2.0                  # must show a valid signature

# 3) Push the tag: triggers release.yml (only trigger; no workflow_dispatch)
git push origin v0.2.0

# 4) Follow-up; retry a transient failure with: gh run rerun <run-id>
gh run list --workflow release.yml --limit 1
gh run watch

# 5) release.yml creates the GitHub Release automatically. Recovery/manual
#    equivalent with the CHANGELOG notes and published tarball:
awk '/^## \[0\.2\.0\]/{flag=1;next}/^## \[/{flag=0}flag' CHANGELOG.md > notes-0.2.0.md
mkdir -p dist && (cd dist && npm pack @negent-mind/scopegrain@0.2.0 --silent)
gh release create v0.2.0 --title "scopegrain v0.2.0" \
  --notes-file notes-0.2.0.md dist/negent-mind-scopegrain-0.2.0.tgz

# 6) Post-release verification (§4) and clean install (§4.1)
npm view @negent-mind/scopegrain version
npm view @negent-mind/scopegrain dist.attestations
```

`release.yml` intentionally declares no `workflow_dispatch`: the only
trigger is pushing a signed tag, and a retry re-runs the same tagged ref
(`gh run rerun`), without opening a publish path outside the tag.

## 3. Rollback

| Scenario | Action |
|---|---|
| Severe defect detected < 72 h | `npm deprecate @negent-mind/scopegrain@X.Y.Z "reason"` (not `unpublish`: npm discourages it and it fails with dependents; `unpublish -f` only as a last resort within 72 h) |
| Defect > 72 h | `npm deprecate` + publish `X.Y.(Z+1)` with the fix — never republish the same version (npm forbids it) |
| CI release failed mid-way | The workflow publishes last; an `npm ci`/build failure aborts before publish — nothing to revert |
| Wrong tag | Delete remote tag and recreate: `git push origin :refs/tags/vX.Y.Z` — only if publish has not run yet |

## 4. Post-release verification

```bash
npm view @negent-mind/scopegrain version              # must show the new one
npm view @negent-mind/scopegrain dist.attestations    # provenance (option A)
npm install -g @negent-mind/scopegrain@X.Y.Z          # real global install
scopegrain context --project <fixture>   # smoke test on a trial project
```

### 4.1 Verified clean-environment install (task 700)

Criterion: a global install from the registry, into a temporary prefix
and `HOME` (no repo `node_modules`, no local links), runs and reports the
published version. Literal commands (bash):

```bash
tmp="$(mktemp -d)"
HOME="$tmp/home" npm_config_prefix="$tmp/prefix" \
  npm install -g @negent-mind/scopegrain@0.2.0 --no-fund --no-audit
"$tmp/prefix/bin/scopegrain" --version   # expected: {"name":"@negent-mind/scopegrain","version":"0.2.0",...}
```

PowerShell (Windows):

```powershell
$tmp = Join-Path $env:TEMP ("sg-clean-" + [guid]::NewGuid())
$env:HOME = Join-Path $tmp 'home'; $env:npm_config_prefix = Join-Path $tmp 'prefix'
npm install -g @negent-mind/scopegrain@0.2.0 --no-fund --no-audit
& (Join-Path $env:npm_config_prefix 'scopegrain.cmd') --version
Remove-Item Env:HOME, Env:npm_config_prefix
```

The pre-publish local rehearsal is identical but from the tarball:
`npm pack --ignore-scripts` and `npm install -g <tarball>` into the same
temporary prefix (run by the release chain; requires no registry).

- [ ] `npm view @negent-mind/scopegrain` shows the new version.
- [ ] Attestation visible in `npm view @negent-mind/scopegrain dist` (option A).
- [ ] Global install works with absolute `--project`
      (global-safe per the audit).
- [ ] The clean-environment install prints the published version
      (§4.1) and the quickstart completes with it.
- [ ] Record the release in `docs/internal/verification.md` or `CHANGELOG.md`.

### 4.2 Upgrade and uninstall

```bash
# Upgrade (Linux/macOS; on Windows, same flow with the PowerShell temporary prefix)
npm install -g @negent-mind/scopegrain@0.3.0 --no-fund --no-audit
scopegrain --version
npm ls -g --depth=0 @negent-mind/scopegrain
```

- [ ] `scopegrain --version` reports the new version and `npm ls -g` shows
      only the installed version in that prefix.
- [ ] The `scopegrain context --project <fixture>` and
      `scopegrain doctor --project <fixture>` smoke still works after the upgrade.

```bash
npm uninstall -g @negent-mind/scopegrain
command -v scopegrain || echo "global binary removed"
```

- [ ] After `npm uninstall -g`, the global binary no longer resolves;
      project files under `.scopegrain/` are untouched.
- [ ] To remove generated artifacts from a project:
      `scopegrain uninstall --project PATH` (preview) and then
      `scopegrain uninstall --project PATH --apply` only with explicit
      owner confirmation.

### 4.3 Clean-environment matrix (Linux/macOS/Windows)

| Environment | Clean install | Verification |
|---|---|---|
| Linux (bash) | section 4.1 block with temporary `mktemp -d`, `HOME` and `npm_config_prefix` | `<prefix>/bin/scopegrain --version` |
| macOS (bash/zsh) | same section 4.1 block | `<prefix>/bin/scopegrain --version` |
| Windows (PowerShell 7+) | section 4.1 PowerShell block | `<prefix>\scopegrain.cmd --version` |

The tarball rehearsal (`npm pack --ignore-scripts` and
`npm install -g <tgz>` into the same temporary prefix) runs before
publishing and in all three environments; it needs no registry or network.

## 5. Declared residual risks

- **`catalog legacy` broken in the package** (audit §1): `provenance/`
  excluded from `files[]`. Not a release blocker; a known limitation of
  the published package until the license review resolves.
- **Package ownership**: `@negent-mind/scopegrain` belongs to the npm
  organization `negent-mind` (`ness-e` is owner, `vantadb` is developer);
  the unscoped `scopegrain` name is not used.
- **Non-reproducible local evidence**: the post-roadmap results cited above
  live in `.scopegrain/reports/`, which is Git-ignored. They are useful local
  operational evidence, not artifacts a clone can verify; every tag requires
  fresh gates on the maintainer machine and green CI.
- **Missing external validation**: empirical benchmark and external pilot
  still have no results. Do not claim adoption, productivity or output
  improvement in release notes.
- **Bounded native hooks**: installable hook-gates are non-adversarial
  workflow control covering edit-class tools and —where wired—
  exec-class tools; they are not a sandbox and
  do not cover network, MCP or host UI actions.
