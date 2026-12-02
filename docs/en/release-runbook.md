<!-- translated-from: docs/release-runbook.md @ 2026-12-01 -->
# npm release runbook

> English translation of the canonical Spanish document
> (`../release-runbook.md`). The Spanish version prevails.

> Operational process for publishing the `scopegrain` package to npm
> (and optionally to the MCP Registry). Based on the real repo state at
> 2026-12-01 (`package.json` 0.1.1, `develop` after the roadmap).
> It is distinct from the `dist` catalog-distribution subsystem
> documented in [distribution.md](../distribution.md): that moves
> resources between projects; this publishes the harness itself.

## 0. Verified state that shapes the process

| Fact | Verified value | Reference |
|---|---|---|
| npm name | `scopegrain` (unscoped). `npm view scopegrain` returned **404 as of 2026-11-24** — it was free at that check; current availability is not assumed and must be re-verified at every release | `package.json:name` |
| Version | `0.1.1` (`package.json`, `server.json`, `viewer/package.json`) | — |
| Catalog version | `resources/manifest.json` carries `version: 0.1.9` — **versioned independently of the package**: `scripts/check-manifest-version.mjs` requires a manifest bump when a PR touches `resources/`, not lockstep with `package.json`. The canonical physical layout is tiered: `core/` (89), `advanced/` (54) and `experimental/` (1); `resources/i18n/` holds translations outside that count | `resources/manifest.json`, `scripts/check-manifest-version.mjs` |
| Local operational evidence | Separate local executions: post-roadmap Node suite `npm run test:fast` 1995/1995 pass; post-reconcile `doctor` 38 ok / 2 warnings / 0 failures; scripted quickstart E2E 8.17 s | Summary copied from local operational evidence under `.scopegrain/reports/` (Git-ignored); not reproducible from a clone and not a substitute for fresh release gates |
| Product validation | Benchmark v1 blocked with no empirical result; external pilot prepared but inconclusive | No evidence of output, productivity or outcome improvement |
| `prepack` | `npm run build:viewer && npm test` — **runs automatically** on `npm pack` and `npm publish` | `package.json:scripts` |
| `files[]` | `bin src resources policy templates schemas docs/*.md docs/en/*.md viewer/dist examples CHANGELOG.md AUTHORS NOTICE`. **`provenance/` is EXCLUDED** — the audit already flagged that `catalog legacy` is inoperable in the published package; keep the exclusion until the license review resolves (`AGENTS.md`: "initial archive is local-only pending provenance and license review") | `package.json:files` |
| Lockfile | `package-lock.json` exists at root (commit `75b55e0`) | root |
| Engines | `node >=22`, `packageManager: npm@11.6.0` | `package.json` |
| CI | `.github/workflows/verify.yml`: Node 22/24 × ubuntu/windows matrix + viewer lane (lint, typecheck, test, build). `.github/workflows/release.yml` exists and is the only publish path: exclusive `v*` tag trigger, single `publish` job with tag/version and tarball asserts before `npm publish --provenance` | `.github/workflows/` |
| MCP Registry | `server.json` at root + `"mcpName": "io.github.negentmind/scopegrain"` in `package.json` (registry validation) | `server.json` |

## 1. One-time setup

1. npm account with 2FA (*auth-and-writes* mode). For CI publishing:
   configure **Trusted Publishing** (OIDC) on npmjs.com → GitHub
   `NegentMind/scopegrain`, workflow `release.yml`, job `publish`. This
   removes long-lived tokens and enables real provenance.
   Alternative: granular access token scoped to the package (manual
   rotation; no provenance outside CI).
2. `npm login` on the maintainer machine if publishing by hand.
3. Verify the name is still free or the account has permissions:
   `npm view scopegrain` (404 = free; 200 = check `maintainers`).

## 2. Release checklist

### 2.1 Version bumps

- [ ] `package.json` → new semver version.
- [ ] `server.json` → `version` and `packages[].version` (the MCP
      registry publishes whatever this file declares).
- [ ] `viewer/package.json` → keep in sync for hygiene (it is
      `private:true`; not published but `viewer/dist` ships in the tarball).
- [ ] `resources/manifest.json` → **only** if the release touches
      `resources/` (independent versioning, see §0).
- [ ] `CHANGELOG.md` → move `Unreleased` to the new version with date.
- [ ] `docs/verification.md` → record the real suite run (date,
      exact command, count). Post-roadmap local operational evidence reported
      1995/1995 with `npm run test:fast`, but release requires a fresh serial
      `npm test` execution — **record the real figure from the output, never
      copy numbers**.
- [ ] Release commit: `chore(release): vX.Y.Z`.

### 2.2 Local gates (run on the maintainer machine)

```bash
npm test                       # full serial suite (node --test)
npm run build:viewer           # tsc --noEmit + vite build -> viewer/dist
npm pack --dry-run             # tarball inspection
```

Notes:

- `npm pack --dry-run` **triggers `prepack`** automatically (build +
  test again). Redundant but correct: what gets inspected is exactly
  what would be published.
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
publish is never cancelled mid-flight), `permissions: contents: read` +
`id-token: write`. Steps:

1. Tag checkout (`persist-credentials: false`, `fetch-depth: 0`) and
   Node 24 with `registry-url: 'https://registry.npmjs.org'`.
2. **Assert tag ↔ `package.json` ↔ `server.json`**: compares
   `GITHUB_REF_NAME` without the `v` against `package.json:version` and
   against `server.json:version` plus every `packages[].version`; any
   mismatch aborts before any install work. npm rejects re-publishing a
   version and the MCP registry publishes whatever `server.json`
   declares, so a mismatch would ship a package whose metadata lies.
3. `npm ci --ignore-scripts` and `npm --prefix viewer ci --ignore-scripts`
   from the committed lockfiles.
4. Explicit `npm test` (full suite) and `npm run build:viewer`:
   `prepack` is not allowed to run implicitly three times across `pack`
   and `publish`; both halves run once, here.
5. `npm pack --ignore-scripts` into `$RUNNER_TEMP/release` plus a
   **tarball assert**: requires `bin/scopegrain.mjs`, `server.json`,
   `viewer/dist/index.html`, `policy/workflow.json`, `schemas/`,
   `templates/` and `resources/i18n/`. Because nothing mutates the tree
   between `pack` and `publish`, the published tarball is exactly the one
   that was asserted.
6. `npm publish --provenance --access public --ignore-scripts`.

- `--provenance` (`npm publish` flag) generates Sigstore/Rekor attestations **only** in CI
  with OIDC (`id-token: write`). Outside CI npm cannot sign the
  attestation — option B publishes without provenance.
- `npm publish --ignore-scripts` keeps `prepack` from rebuilding and
  re-running the suite on a tree that already passed the gates.
- Credential: the workflow carries `NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}`
  as a classic-token *fallback*. With **Trusted Publishing** (OIDC)
  configured it is unnecessary: deleting that `env` entry and the
  `registry-url` from the `setup-node` step leaves pure OIDC publishing.
- Trigger: `git tag -s vX.Y.Z -m "release vX.Y.Z" && git push origin vX.Y.Z`
  (signed tag — doubles as external anchoring, see
  `external-anchoring-eval.md`).

**Option B — manual (fallback).**

```bash
npm publish --access public        # no --provenance: no attestation outside CI
```

`prepack` runs build+test again before uploading the tarball — if it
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

## 3. Rollback

| Scenario | Action |
|---|---|
| Severe defect detected < 72 h | `npm deprecate scopegrain@X.Y.Z "reason"` (not `unpublish`: npm discourages it and it fails with dependents; `unpublish -f` only as a last resort within 72 h) |
| Defect > 72 h | `npm deprecate` + publish `X.Y.(Z+1)` with the fix — never republish the same version (npm forbids it) |
| CI release failed mid-way | The workflow publishes last; an `npm ci`/build failure aborts before publish — nothing to revert |
| Wrong tag | Delete remote tag and recreate: `git push origin :refs/tags/vX.Y.Z` — only if publish has not run yet |

## 4. Post-release verification

```bash
npm view scopegrain version              # must show the new one
npm view scopegrain dist.attestations    # provenance (option A)
npm install -g scopegrain@X.Y.Z          # real global install
scopegrain context --project <fixture>   # smoke test on a trial project
```

- [ ] `npm view scopegrain` shows the new version.
- [ ] Attestation visible in `npm view scopegrain dist` (option A).
- [ ] Global install works with absolute `--project`
      (global-safe per the audit).
- [ ] Record the release in `docs/verification.md` or `CHANGELOG.md`.

## 5. Declared residual risks

- **`catalog legacy` broken in the package** (audit §1): `provenance/`
  excluded from `files[]`. Not a release blocker; a known limitation of
  the published package until the license review resolves.
- **Name squatting**: if `npm view scopegrain` stops returning 404, the
  fallback is the `@negentmind/scopegrain` scope — requires updating
  `mcpName`, `server.json`, bin and docs.
- **Non-reproducible local evidence**: the post-roadmap results cited above
  live in `.scopegrain/reports/`, which is Git-ignored. They are useful local
  operational evidence, not artifacts a clone can verify; every tag requires
  fresh gates on the maintainer machine and green CI.
- **Missing external validation**: empirical benchmark and external pilot
  still have no results. Do not claim adoption, productivity or output
  improvement in release notes.
- **Bounded native hooks**: installable hook-gates are non-adversarial
  workflow control limited to edit-class tools; they are not a sandbox and
  do not cover shell, network, MCP or host UI actions.
