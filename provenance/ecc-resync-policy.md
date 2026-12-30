# ECC re-pin/sync policy and procedure

- Task: `7abeed09-8ddf-4653-96fc-f27e2f2978db`
- Current active pin: `provenance/ecc-pin.json`
- Tooling: `scripts/ecc-resync.mjs` (`src/core/provenance-ecc-sync.mjs`)
- Integration changelog: `provenance/ecc-resync-changelog.md`

## Policy

- No remote auto-update by default. Sync is an explicit, reviewed operator
  action over two local snapshots; the tool never fetches, runs host
  activation or executes upstream content.
- Every sync is identified by two full 40-hex commit pins (old, new). A sync
  whose pins are equal is rejected.
- Changed-only re-audit before applying: license closed lists (`excluida`
  blocks, `incluida-condicionada-NOTICE` warns and still requires a NOTICE
  row), shared secret gate, executable extension/shebang/nature checks,
  unresolved `{{` placeholders (warn).
- Converter re-runs on the new snapshot before staging; the entry diff
  (added/removed/changed ids) is part of the sync report.
- Apply writes only sync state into a disposable/explicit target directory
  (`state/pin.json`, `state/last-sync.json`) and keeps the previous exact
  state under `backup/`. Rollback copies `backup/` back over `state/` and
  verifies the restored tree digest equals the backup digest.
- Pin changes to the shipped catalog require regenerating
  `resources/bundles/ecc-integration.json`, `resources/provenance.json`, updating
  `provenance/ecc-pin.json` and bumping `resources/manifest.json` version in
  one reviewed change, then passing `scripts/provenance-audit.mjs`.
- Cadence/owner: no scheduled cadence is enabled. The repository owner
  decides when to re-pin (candidate triggers: upstream release needed by an
  owner task, or security advisories affecting imported pieces). Whoever
  executes the sync records the result in the changelog below and stops on
  blockers.

## Procedure

1. Obtain two local read-only snapshots (old and new) and their commit pins
   outside the repository tree; treat their bytes as untrusted data.
2. Dry-run plan:
   `node scripts/ecc-resync.mjs --old-snapshot OLD --new-snapshot NEW --old-pin OLDSHA --new-pin NEWSHA --json`
3. Review `diff`, `audit.findings` and `entries.diff`. Stop on any blocker.
4. Rehearse in a disposable target:
   `node scripts/ecc-resync.mjs --old-snapshot OLD --new-snapshot NEW --old-pin OLDSHA --new-pin NEWSHA --target TARGET --apply`
5. Verify rollback:
   `node scripts/ecc-resync.mjs --rollback --target TARGET`
6. If accepted, regenerate catalog bundle/provenance/pin/version in a
   reviewed change, append the changelog entry, and run the provenance audit.
7. Built-in fixture rehearsal (no external snapshot):
   `node scripts/ecc-resync.mjs --rehearse`

## Rollback

- Tooling rollback: `--rollback --target TARGET` restores the exact previous
  `state/` bytes and verifies digests.
- Repository rollback: revert the reviewed commit that changed
  `provenance/ecc-pin.json`, `resources/bundles/ecc-integration.json`,
  `resources/provenance.json` and the affected resources; never edit the
  active pin in place without the corresponding catalog bytes.

## Limits

- The rehearsal fixture proves the procedure and rollback mechanics on
  synthetic snapshots only; a real upstream sync still requires the owner to
  supply the pinned snapshots and review the converter diff.
- `docs/` updates (procedure link in `docs/ecc-agents-skills.md` and
  `docs/provenance.md`) are outside this change's file ownership and are
  reported as follow-up.
