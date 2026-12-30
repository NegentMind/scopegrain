# Resource provenance, hashes, licenses and SBOM controls

- Task: `2ff16064-e2c3-4e31-8732-917845320dfc`
- Scope: canonical `resources/` catalog and optional bundles (no network,
  no execution at audit time)
- Related records: `provenance/evidence/2026-11-17-provenance-audit.md`,
  `docs/provenance.md`, `docs/ecc-agents-skills-inventory.json`,
  `provenance/ecc-pin.json`, `resources/provenance.json`,
  `resources/bundles/ecc-integration.json`

## Control inventory

| Control | Artifact | Enforcement |
| --- | --- | --- |
| Per-entry origin/owner/license | `resources/provenance.json` | `auditResourceProvenance` requires every manifest entry to have `origin`, `owner`, `license`, `path`, `sha256`, `bundle` |
| Primary-file hash pin | `resources/provenance.json` `entries[].sha256` | Audit recomputes sha256 of every entry file; divergence is `PROVENANCE_HASH_MISMATCH` |
| Manifest/provenance consistency | manifest `entries[]` vs `resources/provenance.json` | Missing/extra entry, path mismatch and manifest sha mismatch fail |
| Optional bundle manifest | `resources/bundles/<id>.json` | Bundle id, source pin (40-hex), license, entry list and sha256 validated at catalog load and audit |
| Imported support-file hashes | `resources/bundles/ecc-integration.json` `entries[].supportFiles[]` | Audit hashes every support file; undeclared files inside imported skill dirs are `BUNDLE_UNDECLARED_FILE` |
| Active upstream pin | `provenance/ecc-pin.json` | Audit compares `active` with `ecc-integration` bundle `source.pinnedSha` (`ECC_PIN_MISMATCH`) |
| License truth | bundle `license` / `source.license`, per-entry `license` | Audit requires non-empty license; bundle source license must equal bundle license; imported ECC pieces carry `MIT-ECC-AFFAAN`, base in-repo entries `Apache-2.0`, third-party derived `discernment-nudge` `Apache-2.0` with its license file |
| Tamper detection | all the above hashes | Any byte change in a catalog file or ECC support file fails the audit until metadata is intentionally regenerated and reviewed |
| Python packaging guard | `src/core/provenance.mjs:scanPythonPackageMetadata` | `pyproject.toml` under `resources/` without `.py` sources or with missing entry points/testpaths fails (`PYPROJECT_WITHOUT_PYTHON`, `PYPROJECT_ENTRY_POINT_MISSING`, `PYPROJECT_TESTPATH_MISSING`) |
| Inventory/SBOM projection | `resources/provenance.json` (base + bundle assignment), `resources/bundles/ecc-integration.json` (bundle SBOM: entries + support files + source pin/license) | Same files consumed by the audit; no external SBOM tool or network needed |
| Attestation boundary | `resources/provenance.json` `policy` | Declared provenance and hashes are attestations, not authenticated identity or a sandbox; owner attestation for legacy-derived base resources remains in `docs/provenance.md` §6 |

## Running the audit

```text
node scripts/provenance-audit.mjs
node scripts/provenance-audit.mjs --json
```

Exit code 0 means no findings; 1 means findings. The script is read-only and
safe for CI (`audit:ci` or a dedicated integrity lane). A CI workflow edit is
outside this change's file ownership; add `node scripts/provenance-audit.mjs`
to the repository verify workflow as a follow-up.

## Updating provenance

Any intentional content change under `resources/` changes a pinned sha256.
Regenerate `resources/provenance.json`, `resources/bundles/ecc-integration.json` and
bump `resources/manifest.json` version in the same reviewed change, then run
the audit. Never hand-edit a hash to bless an unreviewed byte change.

## Limitations

- Audit verifies integrity against the committed metadata, not the trust of
  the committer; cryptographic signing/Sigstore/in-toto attestations are
  proportional follow-ups only if distribution adds a signing authority.
- `docs/` and `.github/` are not owned by this change; doc updates and CI
  wiring are reported as needed changes.
