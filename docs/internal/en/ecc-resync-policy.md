<!-- translated-from: docs/internal/ecc-resync-policy.md @ 2027-01-01 -->
# ECC re-pin/sync policy and procedure

> Internal maintenance document (task
> `7abeed09-8ddf-4653-96fc-f27e2f2978db`). Canonical Spanish text:
> [`../ecc-resync-policy.md`](../ecc-resync-policy.md); the Spanish text
> prevails if they diverge.

- **Active pin:** `provenance/ecc-pin.json` (currently
  `4adeee6732a12d1540f49a4d50a38ce8c97f9a53`, `autoUpdate: false`).
- **Tooling:** `scripts/ecc-resync.mjs` (CLI) and
  `src/core/provenance-ecc-sync.mjs` (pure logic and staging).
- **Existing operator sheet:** `provenance/ecc-resync-policy.md`.
- **Integration CHANGELOG:** `provenance/ecc-resync-changelog.md`.
- **Related records:** `resources/bundles/ecc-integration.json`,
  `resources/provenance.json`, `resources/manifest.json`,
  `docs/ecc-agents-skills-inventory.json`.

## Policy

- **No remote auto-update by default.** Updating the ECC snapshot is an
  explicit, reviewed operator action; it respects
  `decision-npm-remote-distribution` and performs no download, fetch or
  automatic host activation. The pin declares `autoUpdate: false`.
- **No network and no execution of ECC content.** The tooling only reads two
  local read-only snapshots; it never runs snapshot scripts, installers,
  hooks, MCPs or code, and imports no network or process modules.
- **SHA-pinned input.** Each sync compares two commits through full 40-hex
  pins (`--old-pin`, `--new-pin`). Equal pins are rejected; malformed pins
  fail closed. Snapshots are untrusted data and stay outside the repository
  root.
- **SHA-to-SHA diff.** The plan inventories both trees by per-file sha256
  (20,000-file limit and 1 MiB per file; symlinks are skipped and reported)
  and produces `added`, `changed` and `removed` lists.
- **Changed-only re-audit.** Before applying, added or modified paths are
  audited:
  - **Licenses (closed 558 list):** `excluida` is blocking;
    `incluida-condicionada-NOTICE` is a warning and requires an adjudicated
    NOTICE row before importing the piece.
  - **Secrets (shared 616 gate):** a matched pattern is blocking; only the
    tag and path are reported, never the value.
  - **Supply-chain and declarative boundary:** executable or sensitive
    extensions (`.js`, `.mjs`, `.ts`, `.py`, `.sh`, `.ps1`, `.exe`, `.so`,
    `.dll`, `.jar`, etc.) are blocking; a shebang in the content is blocking;
    a `.md`/`.json` piece that does not classify as declarative is blocking.
    Unresolved `{{` placeholders on changed paths are warnings.
- **Converter re-run.** The plan re-runs `convertEccSnapshot` on both the old
  and new pins and reports the converted-entry diff (`added`/`removed`/
  `changed` by `kind/id`) instead of trusting the previous result.
- **Pack bump with rollback to the previous pin.** The plan computes packs for
  both pins with `planEccPacks` (`--pack-version` new and
  `--previous-pack-version` previous) and exposes the pack diff
  (`added`/`removed`/`changed`, versions and pin). `--apply` writes
  `state/pin.json`, `state/last-sync.json` and `state/packs.json` (new pin,
  new version, previous version and pin) into the disposable target and keeps
  an exact copy of the previous state under `backup/`. `--rollback` restores
  those exact bytes and verifies the digest; in the real repository, rollback
  means reverting the reviewed commit that changed `provenance/ecc-pin.json`,
  `resources/bundles/ecc-integration.json`, `resources/provenance.json`,
  `resources/manifest.json` and the affected resources. The active pin is
  never edited without the matching catalog bytes.
- **Bounded target and output.** `--target` must be a real directory
  (symlinks and files are rejected); `--apply` over an existing state requires
  its active pin to equal `--old-pin` (otherwise `CONFLICT`). Human output
  prints at most 20 findings and summarizes the rest; `--json` keeps the full
  report for review. Domain errors exit with a code and message
  (`ecc-resync: CODE: message`), without a stack trace.
- **Integration CHANGELOG.** Every accepted sync appends an entry to
  `provenance/ecc-resync-changelog.md` with old and new pin, diff summary,
  audit result, entry and pack diff, pack version, test evidence and reviewer.
- **Cadence and owner.** No automatic periodic cadence is enabled. The
  **repository owner** decides when to re-pin (candidate triggers: an upstream
  release needed by an owner task, a security advisory affecting imported
  pieces, or a periodic review of candidates) and approves the change. The
  **executor designated in an authorized task** runs the plan, rehearsal and
  reviewed change; an **independent review** checks the diff; the owner
  closes. Any blocker stops the procedure.

## Procedure

1. Confirm the task is authorized and the owner decision; obtain two local
   read-only snapshots and their commits (old and new) outside the repository.
2. Built-in rehearsal on a disposable fixture (no external snapshots):
   `node scripts/ecc-resync.mjs --rehearse` (or `--json`; `--keep` keeps the
   temporary fixture for inspection).
3. Dry-run plan (writes nothing):
   `node scripts/ecc-resync.mjs --old-snapshot OLD --new-snapshot NEW --old-pin OLDSHA --new-pin NEWSHA --json`
4. Review `diff`, `audit.findings`, `entries.diff` and `packs.diff`. Stop on
   any `blocker` (exit code 1).
5. Apply to a disposable target with the chosen pack version:
   `node scripts/ecc-resync.mjs --old-snapshot OLD --new-snapshot NEW --old-pin OLDSHA --new-pin NEWSHA --pack-version X.Y.Z --previous-pack-version X.Y.W --target TARGET --apply`
6. Verify rollback to the previous pin:
   `node scripts/ecc-resync.mjs --rollback --target TARGET --json`
   (the restored digest must equal the backup digest and `restoredPin` must be
   `OLDSHA`).
7. If the result is accepted, prepare the reviewed repository change: update
   `provenance/ecc-pin.json` (history and rollback),
   `resources/bundles/ecc-integration.json`, `resources/provenance.json`,
   `resources/manifest.json` (version bump), resources under
   `resources/advanced/`, the inventory and the CHANGELOG; when packs are
   built, use `packEccSnapshot` with the new version.
8. Verify before committing:
   `node --test tests/ecc-bundle-resync.test.mjs`,
   `node scripts/provenance-audit.mjs`,
   `npm run lint:core`, `npm run typecheck:core`,
   `node scripts/generate-docs.mjs --check`,
   `node scripts/check-doc-claims.mjs`.
9. Create the reviewed local commit on the authorized branch; `push` only
   with explicit owner authorization.

## Acceptance evidence

- `node scripts/ecc-resync.mjs --rehearse` runs a complete sync between two
  synthetic pins (`aaaa…` and `bbbb…`) on a disposable temporary fixture:
  diff `+1 ~1 -0`, audit with no findings, re-conversion to 3 entries, pack
  bump `0.1.0` → `0.1.1`, `--apply` and verified `--rollback` with the pin
  restored and `packs.json` removed.
- `tests/ecc-bundle-resync.test.mjs` covers plan/diff/changed-only audit,
  converter, pack diff and bump, apply/rollback with verified digests,
  rejection of blockers and of a mismatched target pin, CLI
  plan/apply/rollback, bounded human output, usage errors, `--keep` and the
  absence of network or process imports (without executing ECC payload).
- The rehearsal does not prove a real sync: it requires the owner to supply
  both pinned snapshots and to review the converter and pack diff.

## Limits

- The fixture rehearsal validates the procedure mechanics and rollback, not
  the quality of upstream content or a license approval.
- The tooling does not modify the real pin or catalog resources; the actual
  pin/catalog/pack bump is a separate reviewed change.
- The policy enables no network, auto-update, installation or host
  activation.
