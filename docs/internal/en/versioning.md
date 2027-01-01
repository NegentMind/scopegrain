<!-- translated-from: docs/internal/versioning.md @ 2026-12-29 -->
# Versioning policy

> English translation. The canonical Spanish document is
> [`../versioning.md`](../versioning.md); the Spanish text prevails if they diverge.

Single versioning policy for the `scopegrain` repository, verified
against the real state at 2026-12-11. The operational release process
lives in [release-runbook.md](release-runbook.md) and is not duplicated
here: this document fixes **what** is versioned and **where** each
version lives; the runbook fixes **how** to publish.

## 1. Package version (release)

The package version is a release semver with a single source:
`package.json` (`version`). At every release it is mirrored, in the
same release commit, into:

- `server.json`: `version` and `packages[].version` (what the MCP
  Registry publishes).
- `viewer/package.json`: `version` (`private:true` package; kept in
  sync for hygiene even though it is not published, because
  `viewer/dist` ships in the tarball).

Verified at 2026-12-30: all three are at `0.2.1`, in sync (release
published on 2026-12-28). The
coordinated bump of the three happens only when preparing a release
(see runbook §2.1); between releases it is untouched.
`node scripts/check-release-versions.mjs --check` verifies alignment
(including `package-lock.json`) and `--write` syncs it from `package.json`
without touching `package.json`; `verify.yml` runs the check and `release.yml`
runs it with `--tag`.

## 2. Catalog version (manifest)

`resources/manifest.json` carries its own `version`, **independent** of
the package version. There is no lockstep: the package at `0.2.1` and
the catalog at `0.2.2` (verified at 2026-12-30) is correct design, not
an inconsistency.

The catalog version only rises when `resources/` content changes. The
`scripts/check-manifest-version.mjs` guard enforces this in CI: every
diff under `resources/` requires a strictly greater semver bump of
`resources/manifest.json`, and a PR touching resources without a bump
fails the verify lane. A package release that does not touch
`resources/` does not raise the catalog version.

## 3. What is versioned in git and what stays local

| Surface | Versioned in git | Reason |
|---|---|---|
| `package.json`, `server.json`, `viewer/package.json` | Yes | Package-version sources (§1) |
| `resources/**` + `resources/manifest.json` | Yes | Canonical catalog; its version follows §2 |
| `docs/*.md`, `docs/en/*.md`, `CHANGELOG.md` | Yes | Repository operational documentation, including this policy |
| `.opencode/agents/`, `.opencode/commands/`, `.opencode/skills/` | Yes | Reviewable, tracked host projection (checkable with `git ls-files .opencode/`) |
| `.scopegrain/` (config, tasks, journal, reports, state…) | **No** | Local operational state: `.gitignore` excludes `.scopegrain/` and `versioning` is `false` for all its paths in `.scopegrain/config.json`. Verified at 2026-12-11: `git ls-files .scopegrain/` returns 0 files |
| Machine-local host config (`opencode.jsonc`, `opencode.json`, `.mcp.json`, `.codex/config.toml`, `.agents/mcp_config.json`, `.devin/config.json`) | **No** | Embed absolute machine paths; regenerated per machine with `scopegrain host activate`. Excluded in `.gitignore` by contract |
| Gate-hook artifacts (`.opencode/scopegrain-gate-bridge.mjs`, `.opencode/plugins/scopegrain-gate.js`, equivalent bridges and hooks) | **No** | Embed absolute project/runtime paths; machine-local by contract, excluded in `.gitignore` |

Rule of thumb: if an artifact embeds an absolute path or is one
machine's operational state, it is not versioned; if it is reviewable
content a clone must reproduce (code, catalog, docs, host projection),
it is.

## 4. Release process

The full process — coordinated bump of §1, catalog bump only if the
release touches `resources/` (§2), local and CI gates, tag and
publish — is the one in [release-runbook.md](release-runbook.md). This
policy neither repeats nor replaces it; on conflict over *which
versions exist and where*, this document wins, and on conflict over
*how to publish*, the runbook wins.
