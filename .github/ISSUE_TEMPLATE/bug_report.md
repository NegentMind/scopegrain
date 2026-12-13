---
name: Bug report
about: Report a defect with executed evidence (CONTRIBUTING.md evidence gate)
title: ""
labels: "bug"
---

<!--
If this is a vulnerability and the details would disclose an
unpatched flaw, STOP: do not post it here. Follow SECURITY.md at the
repository root instead. Only file here once the report no longer
discloses an unpatched vulnerability.

If this is a usage question rather than a defect, use Discussions
(Q&A) instead — see .github/SUPPORT.md for the channel map. Search
existing issues first: add evidence to the canonical report instead
of opening a duplicate.
-->

## Summary

<!-- What went wrong, in one or two sentences. -->

## Environment

- Scopegrain version (`node ./bin/scopegrain.mjs --version`):
- Node version (`node --version`):
- Operating system:
- Host/agent in use, if relevant (and whether a native gate hook is
  installed):

## Reproduction

Exact commands or inputs, in order:

1.
2.

Expected behavior:

Actual behavior:

## Evidence

Per CONTRIBUTING.md, claims must cite executed checks; redact secrets
and absolute local paths before pasting.

- Commands actually run and their output (or output file):
- `scopegrain doctor --project .` output, only if the failure involves
  setup, discovery or project state (redacted; omit otherwise):
- Checks not run, with the exact command a maintainer should run:
