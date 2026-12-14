---
name: Good first issue
about: Curated starter task with explicit scope, acceptance and verification
title: ""
labels: "good first issue"
---

<!--
Maintainer: fill every section before applying the `good first issue` label.
Criteria and contributor expectations live in CONTRIBUTING.md
(https://github.com/NegentMind/scopegrain/blob/develop/CONTRIBUTING.md).
An issue missing scope, acceptance or verification is not a good first issue.
-->

## Task

<!-- One paragraph: what to change and why. Link the task record or backlog item. -->

## Why this is a good first issue

<!-- Bounded files, no owner decision, no network/paid service, existing test lane, reviewable in one sitting. -->

## Scope

<!-- Exact files/directories. Anything not listed is out of scope. -->

-

## Acceptance criteria

<!-- Observable outcomes a reviewer can check, not implementation wishes. -->

- [ ]
- [ ]

## Verification

<!-- Exact argv from the repository root. State what is NOT run. -->

```powershell
node --test tests/<file>.test.mjs
```

## Guardrails

- Do not create or change issues, labels, releases or repository settings:
  those are owner actions.
- Do not add network access, dependencies or global host configuration.
- Do not load, execute or copy `legacy/opencode/`.
- Preserve existing user changes and keep the diff inside the scope above.

## Getting started

- Setup, hooks, evidence gate and first-PR walkthrough:
  [CONTRIBUTING.md](https://github.com/NegentMind/scopegrain/blob/develop/CONTRIBUTING.md)
- Ask in this issue before making a product decision or widening the scope.
