## Summary

<!-- What changed and why. Link the task/issue this PR implements. -->

## Scope

<!-- List the paths changed. Confirm the change stays inside the
     authorized scope; record anything noticed but deliberately not
     touched instead of folding it into this PR. -->

## Verification evidence

A contribution is evaluated on executed evidence (see the evidence
gate in CONTRIBUTING.md). Never claim a check passed if it did not
run.

- Commands actually run (exact argv) and their results:
  -
- Checks NOT run, with the exact command a reviewer should run:
  -

## Review discipline

- [ ] Review→check promotions are recorded per CONTRIBUTING.md
      (review → check → cold review → briefs/slices).
- [ ] Any requirement or capability touched references its stable ID
      (R/MVP/CAP) and the evidence link in `docs/capability-map.md`.
- [ ] Changes spanning lanes/areas state the handoff and the authorized
      scope; lane ownership is declarative, not a sandbox.

## Documentation

- [ ] Tests updated/added in this change where behavior changed.
- [ ] User documentation updated in this change where public behavior
      changed; generated blocks regenerated, not hand-edited.
- [ ] `git diff --stat` reviewed: no unrelated files normalized or
      reformatted (root `.gitattributes` enforces LF; see
      CONTRIBUTING.md).

## Security-sensitive areas

- [ ] This change touches trust, path, process-execution or
      host-integration boundaries, and `docs/security.md` was read
      before writing it (required by CONTRIBUTING.md). If not
      applicable, state why.
- [ ] No credentials, tokens or other secret material in the diff
      (the versioned `pre-commit` hook scans for credential-shaped
      material; a hit is fixed by removing the material, never by
      bypassing the hook).
- [ ] `legacy/opencode/` was not loaded, executed or copied.

## Authorization

- [ ] No network access, installation, publication, push or
      destructive action was performed beyond what the task authorizes.
