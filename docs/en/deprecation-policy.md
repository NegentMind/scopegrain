<!-- translated-from: docs/deprecation-policy.md @ 2026-12-31 -->
# Deprecation policy and surface freeze (pre-1.0)

Owner decision (2026-12-31, task `53259281`): before 1.0 the published
surface enters a **feature freeze** and removals follow a deprecation policy
with a window and evidence. This page is the short operating summary; the
decision is recorded in [ADR 0014](../adr/0014-deprecation-policy-and-feature-freeze.md)
and the per-surface compatibility detail lives in the
[product contract](../internal/en/product-contract.md#public-compatibility-and-deprecation-policy).
On conflict over compatibility promises the product contract prevails; this
page fixes the freeze, the approved window and the 1.0 exit criteria.

## Freeze scope

The freeze is of the **surface**, not of maintenance: fixes, security,
documentation, tests, behavior-preserving refactors and removals that follow
this policy are allowed. No new features are added to the published surface
without an explicit owner decision recorded in a task or ADR before
implementation. The freeze applies to every public surface:

- **CLI:** no new verbs or families are added; verbs documented in the CLI
  reference keep their invocation form, JSON output keys and exit-code
  contract. Undocumented verbs are experimental.
- **MCP:** no new tools or profiles are added. Registered `scopegrain_*`
  tools keep their name and class; removing, renaming or reclassifying a
  tool follows the deprecation procedure.
- **Local API:** no new routes are added except those needed to support an
  existing feature or a fix; the local API and viewer are not declared
  stable in the product contract and their incompatible changes are noted in
  `CHANGELOG.md`.
- **Viewer:** the 18 default views are kept and no new views are added;
  data, accessibility, language and theme fixes remain allowed. The
  GitHub/Repo view (19th) is experimental and opt-in, does not count toward
  default navigation and does not widen the promised product.
- **Resources and catalog:** no new resource kinds, packs, presets or
  templates are added; ECC content replication stays paused. Published `id`s
  in the `core` and `advanced` tiers are not removed or renamed without the
  procedure; the `experimental` tier may change without it. Any change under
  `resources/` keeps its catalog bump independent from the package.

## Exceptions

Work outside the freeze is allowed only when it is one of these exceptions,
with the same task, verification and review lifecycle:

- fixing defects and regressions;
- security, journal integrity and path containment;
- fixing documentation contradictions, links or claims;
- tests and verification hardening without widening the surface;
- support for an already declared platform or runtime;
- dependency updates for security or maintenance;
- executing a deprecation or removal planned by this policy.

An exception does not authorize smuggling in a new feature or touching
another surface; the owner may widen or reject the scope in the task.

## Deprecation procedure

### Announcement

The first deprecating release notes the change in the *Deprecated* section
of `CHANGELOG.md` and marks the surface as deprecated in its home document
(`cli-reference.md`, `capability-map.md` or the product contract), naming
the replacement, the migration and the planned removal version.

### Window, alias and compatibility

The window approved by the owner is **at least one minor release** between
announcement and removal for the stable surface: announced in one minor, it
is not removed before the next minor. The obsolete surface keeps working
during the window, with an explicit compatible alias or path where
applicable; if the output is JSON it may declare `deprecation` with the
replacement's canonical name (precedent: `report save` and
`artifact add report`, deprecated aliases of `outcome create`, ADR 0010).
The notice travels through the surface's diagnostic channel without turning
a success into a failure.

For experimental surfaces, same-release announcement is enough and there is
no minimum window. Urgent security or integrity removals may skip the
window with a simultaneous announcement. There is still no declared support
window for previous package releases (backports or LTS); fixing one awaits
an owner decision.

### Migration and removal version

The announcement includes the concrete steps to move to the replacement
(command, flag or configuration adjustment) and the planned removal
version. An alias receives no new features; its removal cannot arrive
before the announced version nor silently in a patch.

### Removal and evidence

The removing release notes the change in the *Removed* section of
`CHANGELOG.md` with the version bump the versioning policy requires; if it
affects record reading, it is additionally treated as a format change of
its `schemaVersion`. The removal task leaves evidence: linked
announcement, fulfilled window, updated tests that pinned the removed alias
or behavior, home docs and `capability-map` regenerated, and recorded
verification results.

## Experimental and optional surfaces

These surfaces exist or are declared, but they are not part of the stable
promise and do not get a deprecation window by default:

- **Hosts:** OpenCode V2 is the only supported host; `generic` is an
  optional minimal experimental adapter; the other 15 known hosts are
  experimental legacy with no support or maintenance promised (ADR 0013).
- **Viewer:** the GitHub/Repo view (19th) is experimental and enabled only
  with `experimental.viewer.repo: true`; the local API and viewer remain
  outside the contract's stability promise.
- **ECC:** replication and resync are paused; resources already imported
  into `advanced` are kept, but their content is not expanded during the
  freeze.
- **VantaDB:** optional integration frozen until that project matures; its
  opt-in verbs and tools are not expanded or promised as stable core.
- **OpenCode Console:** parked/experimental plan or module with no product
  promise; it does not enter 1.0 without measured adoption and owner
  decision.
- **Other experimental leftovers:** the catalog's `experimental` tier,
  non-core MCP profiles without real use, enterprise journal features (SIEM
  export, legal hold), owned stores without a CLI/MCP surface and the Crit
  adapter (ADR 0009).

## 1.0 exit criteria

1.0 has no decided date; the owner decides it once at least these
verifiable gates are met:

- **Frozen and documented surface:** every stable verb, tool and `id` is
  documented and the documentation drift check (`docs-cli-drift`) is green;
  no new features are open for the stable surface.
- **Deprecations in order:** every deprecated surface has an announcement,
  a fulfilled window or justified removal, a declared replacement and
  evidence in `CHANGELOG.md` and the corresponding task; no incompatible
  changes happen outside the procedure.
- **Executed evidence:** full suite green, typecheck and lint without
  failures, `doctor` without failures, `scripts/generate-docs.mjs --check`
  and `scripts/check-doc-claims.mjs` green, and npm install verified in a
  clean environment (open backlog task; not assumed done).
- **Bounded supported host:** OpenCode V2 has a real-session pilot with a
  recorded host version; any platform claim is limited to recorded evidence
  (today Windows) or widened by a new pilot.
- **Scope and documentation truth:** the 1 + optional matrix is reflected
  in docs, config and doctor; backlog tasks contradicting the focus are
  disposed; no known contradictions remain in public docs.
- **Versioning and release:** package, catalog and `schemaVersion` versions
  are coherent with the versioning policy and release runbook; the release
  candidate respects these gates.

## Hosts application

| Host or tier | Freeze | Deprecation window | Support |
| --- | --- | --- | --- |
| OpenCode V2 (`supported`) | No new projections or features outside fixes | Yes: stable surface with at least one minor release | Only supported host; evidence bounded to Windows until an off-Windows pilot |
| `generic` (`experimental`, optional) | No expansion; fixes only | No: may change or be removed in the same release with announcement | Minimal uncertified adapter |
| 15 legacy hosts (`experimental`) | No new pilots, adapters or maintenance | No: no compatibility commitment | Projections kept for compatibility; no promised support |

See [native host projections](native-hosts.md) and
[compatibility](compatibility.md) for per-host formats and limits.
