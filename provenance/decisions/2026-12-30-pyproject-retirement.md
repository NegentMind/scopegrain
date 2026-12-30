# Decision: retire pyproject.toml metadata with no Python sources

- Date: 2026-12-30
- Tasks: `39517b89-219c-4a58-9ae7-634fa9ca0ad3` (and linked `2ff16064`)
- Status: applied to resources; inventory/docs follow-up reported to owner

## Evidence

Under `resources/` there are 0 tracked `.py` files and 0 on disk. Two
imported ECC skills still shipped Python package metadata:

1. `resources/advanced/skills/taste-application/scripts/pyproject.toml`
   declared `[project.scripts] tasteforge = "tasteforge.cli:main"` and
   setuptools `include = ["tasteforge*"]`, while `scripts/tasteforge/`
   only contained `README.md` and `fixtures/` (no `__init__.py`, no
   `cli.py`). The source archive referenced by `SOURCE.md` is not in this
   repository and its Python implementation was never imported (560(a)
   boundary: declarative resources only, no executable payload).
2. `resources/advanced/skills/skill-comply/pyproject.toml` declared
   `[tool.pytest.ini_options] testpaths = ["tests"]`, a `pyyaml>=6.0`
   dependency and a dev dependency group, while the directory contains no
   `tests/` and no Python sources at all.

## Decision

Option (b) from the task contract: retire the package metadata instead of
inventing missing Python code or attributing an unverified license to new
code. Both `pyproject.toml` files were removed. The remaining files stay as
documentation/templates of the upstream procedures; neither resource claims
to be an installable Python package.

- `taste-application/scripts/tasteforge/fixtures/`, `README.md`,
  `requirements*.txt` and `LICENSE` remain as reference material.
- `skill-comply/fixtures/` and `prompts/` remain as reference material.
- No Python source was added; the core still has no Python dependency.

## Guard

`scripts/provenance-audit.mjs` and `src/core/provenance.mjs`
(`scanPythonPackageMetadata`) report `PYPROJECT_WITHOUT_PYTHON`,
`PYPROJECT_ENTRY_POINT_MISSING` and `PYPROJECT_TESTPATH_MISSING` for any
`pyproject.toml` under `resources/` whose metadata is not backed by `.py`
sources and resolvable entry points/test paths. The provenance test suite
locks this guard.

## Follow-up outside this change's ownership

- `docs/ecc-agents-skills-inventory.json` still lists the two removed
  `pyproject.toml` files in the skills' `supportFiles` (and the import
  suite reconciles that inventory against disk). Remove those two
  `supportFiles` entries; the 132 support-file count in
  `docs/ecc-agents-skills.md` and `docs/provenance.md` becomes 130.
- `resources/advanced/skills/taste-application/scripts/tasteforge/README.md`
  was reworded to a non-installable reference template (no install command);
  its bytes are hash-pinned in the same inventory, so update the support
  file sha256 there as well.
- `.scopegrain/config.json` discovery evidence lists those two
  `pyproject.toml` paths as Python manifests; re-run discovery/init if the
  project's own discovery record must reflect the removal.

## Provenance note

The removal changes only support metadata; the catalog entry hashes for the
two skills' `SKILL.md` files are unchanged. Provenance/license records for
both resources live in `resources/provenance.json` and
`resources/bundles/ecc-integration.json` (imported from ECC @
`4adeee6732a12d1540f49a4d50a38ce8c97f9a53`, license `MIT-ECC-AFFAAN`).
