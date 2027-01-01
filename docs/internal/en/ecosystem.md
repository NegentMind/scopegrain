<!-- translated-from: docs/internal/ecosystem.md @ 2026-12-29 -->
# Installed global stack (orchestration ecosystem)

> English translation. The canonical Spanish document is
> [`../ecosystem.md`](../ecosystem.md); the Spanish text prevails if they diverge.

This document versions, at the level of components and declared
versions, the **user-global stack** with which Scopegrain is operated
in the inventoried installation: the OpenCode host, its plugins, the
MCP servers declared in its global configuration, and the local
pieces that accompany it. It is the public, reproducible part of
knowledge that until now lived only in unversioned local research
notes (the ecosystem report, research tasks 430 and 433, cited by
name because that material is not part of the public repository).

The inventory used is a dated snapshot —**inventory measured as of
2026-12-12**—, not a promise of current state: the floating pieces
flagged below may have resolved to a different version since that
date. This document contains no configuration values, secrets, URLs
with credentials, or absolute user paths; everything machine-local is
described by its shape (`~/.config/...`, per-machine generated paths)
and is regenerated on each machine.

## 1. Scope and limits

- **What it covers:** global components, declared pins and floaters,
  the configuration layers that exist today, a summarized
  global↔project synchronization procedure, and rollback.
- **What it does not cover:** the contents of any real
  configuration, provider or MCP server values, a PATH dump, or the
  literal outputs of the inventory commands. All of that stays out of
  the repository by design (see §7).
- **Reproducing from scratch:** this document plus a sanitized
  template (never the raw global file) reproduce the pinned stack;
  secrets are injected from the environment or a manager at bootstrap
  time, never from git. One local piece is deliberately left out of
  that reproduction until its provenance is pinned (§2.4).
- None of this is installed by Scopegrain: no harness command reads
  or writes the host's global configuration. Synchronization is a
  manual operator procedure (§5), not an effect of `init`,
  `update`, or host activation (which is always project-local; see
  [native host projections](../../en/native-hosts.md) and
  [product lifecycle](../../en/lifecycle.md)).

## 2. Pinned inventory

Versions declared in the inventoried installation (inventory measured
as of 2026-12-12). "Declared" is what the configuration or package
says; the *resolved* version of a floating piece is only the one from
that date.

### 2.1 Host and runtime

| Piece | Declared in the inventory |
| --- | --- |
| OpenCode (host) | v2.3.2, kept by owner decision; no upgrade in this installation |
| `@opencode/cli` global | 2.3.2 (same line as the host) |
| `opencode-ai` global | 1.18.32, a latent V1 line on the same machine; not the host in use, and it shares the binary name — a risk already recorded in the report |
| Node / npm / bun | Node v26.8.1; npm 11.6.0; bun 1.3.14 (the repository requires Node >=22) |
| Scopegrain global | 0.2.0 as a link to the local repository checkout, not as an installed copy |

The real bun binary (not the npm shim) and the user's local binaries
directory belong in the persisted **user** PATH: processes already
running keep the PATH they were born with, so a terminal or background
service opened before the change was persisted does not see it until
restarted (divergence D8, §4).

### 2.2 OpenCode plugins

Read by name, declared version, and origin; no values.

| Plugin | State in the inventory |
| --- | --- |
| Ensemble | Pinned: `@hueyexe/opencode-ensemble@0.21.5`. Its local dashboard runs on loopback (port 4747 in this installation, configurable; port zero disables it) |
| Telemetry | `opencode-telemetry@0.3.4` installed globally via npm and enabled by a machine-local entry pointing at that global `node_modules` (it shows as local in the plugin list); its database is local to the machine |
| Quota | **Floating:** spec with no version; resolved 6.2.1 in the inventory. A later fresh installation resolved a different version: the float is demonstrated, not hypothesized |
| Crit | Local plugin (directory copied under the user's global `plugins/`), no version declared in config; separate binary, v0.25.1, in the user's local binaries directory |
| Ecosystem loop | Local plugin (single autodetected file), no version declared |

Installation note: the V2-line plugin configurator fails on Windows
when invoking npm without a shell, so the telemetry entry ended up as
a generated path to that machine's global npm root. That path is
**not** portable: each machine generates it from its own
`$HOME`/global root (§5, step 4).

### 2.3 Declared MCP servers

Name, type, enabled state, and version declared in the command only.
URLs, environments, headers, and secrets are not reproduced.

| MCP server | Type / enabled in the inventory | Declared version |
| --- | --- | --- |
| `playwright` | local / yes | `@latest` (**floats**; the installed global package was `@playwright/mcp@0.0.76`, which is not what the config asks for) |
| `chrome-devtools` | local / yes | `@latest` (**floats**) |
| `metasearch` | local / yes | No version declared |
| `websearch` | local / yes | No version in the command (in-perimeter global package: `open-websearch@2.1.11`) |
| `argus` | local / yes | No version declared |
| `notion` | remote / yes | Not applicable in local config |
| `todoist` | remote / yes | Not applicable in local config |
| `github` | remote / no | Not applicable in local config |

A server declaring `@latest` means its effective version is whatever
each download resolves to: the inventory pins the *declaration*, not
the served version.

### 2.4 Unversioned local pieces

Three autodetected files under the user's global `plugins/` declare
no version in the configuration: the Crit directory, the subagent
reporter, and the loop. The origin and usage recipe are known for
Crit and for the reporter (for the reporter: opt-in enable and output
environment variables, silent without them, when launching the host
in standalone mode). The **provenance and version of the local loop
are not pinned** in the inventory: it appears in neither the initial
installation table nor with an origin in its header. Until captured
in its own task, the §5 bootstrap must not depend on that file.

## 3. What is pinned and what floats

- **Pinned (reproducible):** OpenCode and `@opencode/cli` on the
  2.3.2 line by decision; Ensemble at 0.21.5; telemetry at 0.3.4 as a
  global package (its config entry is machine-local, see §2.2).
- **Floating (watch):** quota with no pin in the spec; the
  `playwright` and `chrome-devtools` MCPs at `@latest`. No
  synchronization moves a pin: moving one follows the review process
  (§8) with a compatibility matrix and an owner decision, in a
  separate task.
- **Local, unversioned:** Crit (separate 0.25.1 binary), the subagent
  reporter, and the loop; reproduced by copying from their origin,
  not by declared version.

## 4. Configuration layers (summary)

The layers that exist today and how they relate (evidence details in
research task 433, not reproduced here):

- **L0 · User-global runtime:** global packages/binaries and the
  persisted user PATH. This is where the §2.1 pins live.
- **L1 · Host user-global:** the OpenCode global configuration, its
  autodetected plugins directory, and its local database. The raw
  file is **not committable**: by key name it contains provider
  values and MCP keys capable of carrying secrets, plus user paths.
  Only a sanitized template may rise to the repository (§5).
- **L1b · Scopegrain user-global:** optional user-level onboarding
  defaults declared by the harness code. In the inventoried machine
  this layer was not instantiated.
- **L2 · Project:** project configuration (hosts, locale,
  methodology, verification, versioning). Project configuration takes
  precedence over user defaults.
- **L3 · Catalog snapshot:** generated copy of the repository's
  canonical manifest. It declares no version of its own: its
  freshness is proven by hash and check, not by numeric equality with
  the manifest.
- **L4 · Projections:** generated copies in the project and in host
  roots. Versioned ones travel in git; machine-local ones are
  gitignored by doctrine and regenerated per machine (see
  [lifecycle](../../en/lifecycle.md)).
- **L5 · Ecosystem backup:** dated copy of the host global
  configuration from before the stack installation, kept outside the
  repository. It is the pre-install baseline, **not** a snapshot of
  current state.

Divergences recorded by research task 433, summarized:

- **D1:** no synchronization mechanism exists in either direction
  between the global layer and the project layers; all current sync
  is manual.
- **D2:** within the global layer, pinned, floating (quota and the
  two `@latest` MCPs), and by-construction machine-local pieces
  (telemetry path, unversioned local plugins) coexist.
- **D3:** the L5 backup alone does not reproduce the current stack:
  it lacks exactly the initial-installation delta (pinned Ensemble,
  telemetry, Crit, subagent reporter, permission rule).
- **D4:** the L3 snapshot is synchronized by hash, with no legible
  pin: the version lives only in the canonical manifest.
- **D5:** project discovery went stale in unadopted *suggestions*
  (detected commands not incorporated); not a validity divergence.
- **D6:** project diagnostics may sit at `needs-attention` with zero
  failures due to inherited task-corpus debt; it does not belong to
  the global layer.
- **D7:** one on-disk projected references file has no catalog entry;
  a minor disk↔snapshot divergence.
- **D8:** the persisted user PATH may differ from the one inherited by
  the current process (terminals and services opened before the
  change).

## 5. Synchronization procedure (summary)

Prescribed by research task 433; only the fixed order and the
permanent rules appear here. No step writes by itself: every write
remains a manually authorized act, step by step.

1. **Dry inventory of both layers.** Project: catalog check,
   diagnostics, and a dry-run reconciliation, without applying.
   Global: sanitized reading (names, types, declared versions) and
   the host plugin list.
2. **Backup first, on two independent planes:** project state via the
   harness backup mechanism (with its restore drill), and the global
   layer as a dated copy **outside** the repository, including
   configuration, CLI, and the full plugins directory.
3. **Project only through harness commands:** reconciliation rewrites
   only diverged generated files; configuration and manual-merge
   destinations always stay in conflict. New host destinations are
   born only from an explicit per-host activation.
4. **Global only from a sanitized template + delta.** The versionable
   template contains only: plugin specs **with pins**, MCP servers by
   name/type/enabled/command without secrets, the shape of the
   permission rule, and the list of local files to copy from their
   origin. It never contains provider values, sensitive MCP keys,
   URLs with credentials, the session database, or absolute user or
   checkout paths. On the target machine, the machine-local parts are
   **generated**: the global npm telemetry path, copies of the local
   plugins from their origins, user PATH entries, and the worktree-rule
   pattern under that `$HOME`. Secrets are injected from the
   environment or a manager at that moment, never from git.
5. **Cross verification:** host plugin list against the pinned
   inventory, host version on the decided line, diagnostics and
   catalog check with no failures, and a dry-run reconciliation with
   no conflicts. Restarting the host service only by owner decision:
   it inherits its launcher's environment.
6. **Rollback on two planes** (§6).

Permanent rules:

- **The raw global file never descends to the repository:** it would
  carry secrets and user paths. Only a reviewed sanitized template
  may rise to the repository.
- **Nothing ascends from the repository to the global layer without a
  decision:** host activation is project-local by design, and a
  global bootstrap is an authorized manual act, not a side effect of
  updating the project.
- **No synchronization moves a pin:** syncing reproduces what is
  pinned; improving it is the §8 process.

## 6. Rollback

On two planes, always from the step-2 backup and never inside the
repository:

- **Global:** restore the host configuration files from the dated
  copy and restart the service only by owner decision. To undo the
  installation piece by piece: remove the added local plugin files
  (Crit directory, subagent reporter), uninstall the global telemetry
  package and remove its plugins entry, and remove the Ensemble entry
  from the plugins list (or uninstall the plugin). The pre-install
  backup reproduces the baseline, not the stack: the delta (§4, D3)
  is what must be removed or re-applied by hand.
- **Project:** revert the versioned projections with git and/or
  restore the backup bundle into a clean directory (create-only
  creation). Project operational state does not travel in git:
  without a bundle, its rollback beyond regeneration is what the
  snapshot update itself provides.

## 7. What stays in local research only

Deliberately outside this document and the repository: literal
inventory outputs (plugin lists, per-layer counts, backup sizes),
the contents and values of the global configuration (providers,
sensitive MCP keys, URLs), the full user PATH dump, smoke transcripts
(ephemeral test team, trivial session for telemetry, sample review
with Crit), the upgrade compatibility matrix, and any absolute path
of the inventoried machine. The sanitized template as a file is also
not versioned by this task: this document fixes its allowed contents
(§5, step 4); creating it is a derivative with its own contract. The
local loop's origin (§2.4) remains to be captured on that same path.

## 8. Review cadence

Stack review is quarterly (first run as of 2026-12-12; the owner sets
the day within the quarter). Each run records an inventory diff
against the previous one and leaves evidence even when the outcome is
"no pins moved". Out-of-calendar review is triggered by: a security
advisory on any piece, a verified compatibility requirement (a
declared minimum version from a piece to be adopted), an upstream
end-of-support announcement, or any floater changing its resolved
version between inventories. A newer version merely existing moves no
pin by itself. See also [compatibility and official
sources](../../en/compatibility.md) and [security and trust
model](../../en/security.md) for the limits this stack does not exceed: the
host remains the executor, Scopegrain executes no models or agents,
and the native gates cover the edit class and —where wired— the exec class.
