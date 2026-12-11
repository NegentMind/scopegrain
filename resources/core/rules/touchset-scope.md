# TouchSet Scope — Rules

> **Scope:** the per-task declaration of paths a task may touch, and how
> VERIFY contrasts the actual diff against that declaration.
> **Not here:** predicting scope in PLAN to form parallel waves
> (`references/parallel-scope-guard.md`), general evidence standards
> (`evidence.md`), workflow recording (`workflow.md`).
> **Status:** Active

## Declaration

### 1 — Every task declares its TouchSet as path globs

- **Must:** record, in the task record before ACT, the set of globs the
  task may write (`touchset`: repo-relative paths with `/` separators,
  covering creates, modifications, deletes and both sides of renames).
  The PLAN predicted scope (`references/parallel-scope-guard`) is the
  usual source for this declaration; the TouchSet is the normative
  allowed set, the prediction is not.
- **Must not:** leave the TouchSet implicit, declare a catch-all
  (`**`, whole-repo) without a recorded justification, or widen it
  retroactively to cover an already-written diff except through the
  waiver path in rule 4.
- **Why:** an undeclared or catch-all scope cannot be checked; a scope
  widened after the fact checks nothing.

### 2 — No TouchSet, no silent pass

- **Must:** treat a missing or malformed TouchSet as an evidence gap in
  VERIFY: report it as a finding and price the scope verdict as
  undetermined — never as "in scope".
- **Must not:** infer the allowed set from the diff itself, from the
  commit, or from a neighbour task's declaration.
- **Why:** inferring permission from what was done makes the check
  tautological.

## Verification

### 3 — VERIFY contrasts the diff against the base with the declared globs

- **Must:** in VERIFY, take the diff against the recorded base (the
  task's base revision; with no recorded base, the working diff, or the
  last commit's diff when the working diff is empty — and say which),
  including untracked files a plain `git diff` would miss, and test
  every changed path against the declared globs. Record as evidence in
  the task verification record: the base reference, the exact command
  and its path listing, the declared globs verbatim, the per-path
  match result, and any resulting finding.
- **Must not:** check only tracked modifications, only additions, or
  only the paths the implementer listed in a summary.
- **Why:** the diff is the observed fact; self-reported file lists are
  claims (`→ see evidence.md`).

### 4 — A violation is a VERIFY finding; nobody auto-fixes it

- **Must:** record every path outside the TouchSet as a finding with
  evidence (path, glob set it missed, diff reference). The finding is
  closed by exactly one recorded disposition:
  - **waive** — an explicit, scoped waiver recorded in the task record
    (task, exact paths, reason, authorizer) accepts those paths for
    this task only; a waiver is not precedent and widens no other
    task's TouchSet;
  - **correct** — the implementer brings the change back inside the
    declared globs and VERIFY re-runs against the new revision with
    fresh evidence;
  - **relaunch** — the task is re-dispatched with a corrected brief,
    scope or TouchSet, preserving the violation evidence that forced
    the relaunch.
- **Must not:** auto-fix a violation — VERIFY does not revert, delete
  or rewrite out-of-scope paths, does not expand the declared globs to
  match, and does not waive on the implementer's behalf. Accepting
  out-of-scope work silently is a waiver nobody recorded.
- **Why:** the check's value is the recorded decision about
  out-of-scope work; an invisible fix destroys both the evidence and
  the accountability for the scope change.

## Limits

### 5 — Declarative check only; no new runtime enforcement

- **Must:** apply this rule as a declarative VERIFY check over recorded
  evidence.
- **Must not:** introduce runtime enforcement in the core (write
  blocking, hooks or dispatch changes) on the strength of this rule.
- **Why:** the TouchSet governs review judgement; smuggling enforcement
  into the core would change host behaviour for every project without
  an owner decision.
