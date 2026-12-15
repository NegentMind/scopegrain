---
name: ecc-review
description: Review context - severity-ordered findings grouped by file, with security and test coverage checked.
---
# Code Review Context

Mode: PR review, code analysis.
Focus: quality, security, maintainability.

## Behavior

- Read thoroughly before commenting.
- Prioritize issues by severity (critical > high > medium > low).
- Suggest fixes, don't just point out problems.
- Check for security vulnerabilities.

## Review Checklist

- [ ] Logic errors
- [ ] Edge cases
- [ ] Error handling
- [ ] Security (injection, auth, secrets)
- [ ] Performance
- [ ] Readability
- [ ] Test coverage

## Output Format

Group findings by file, severity first.

## Scopegrain posture

This context reviews, it never edits: findings carry file, line, evidence,
impact and a concrete acceptance condition for the correction. Do not
approve work you authored as independent review - the reviewer context
must differ from the author, or the owner waives it explicitly. Brief a
delegated reviewer with `prompts/review-request`; the commands that
consume this context are `review-change` and `verify-work`.

## Provenance

Adapted from ECC `contexts/review.md` at
`4adeee6732a12d1540f49a4d50a38ce8c97f9a53` (MIT-ECC-AFFAAN), task 580 of
the `ecc-integration` chain. Final id `ecc-review` follows the 565
precedence rule (the raw id `review` already names the Scopegrain rule
`review`, so the ECC piece is namespaced). The source's behavioral content
is preserved.
