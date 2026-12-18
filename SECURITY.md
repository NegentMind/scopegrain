# Security Policy

Scopegrain is a local-first engineering harness. Its trust model — what
the code guarantees locally, and what it explicitly does **not**
guarantee (it is not a sandbox, it does not authenticate evidence, and
native host tools outside the wired edit/exec gate are not intercepted) — is
documented in [`docs/security.md`](docs/security.md) (canonical, in
Spanish) and [`docs/en/security.md`](docs/en/security.md). This file
only covers how to report a vulnerability in this repository. Nothing
here promises a hosted or managed security service: Scopegrain runs
locally, and any GitHub scanning or alerting features are
repository-owner opt-ins, not a monitoring service provided by the
harness.

## Supported versions

The project is pre-1.0. Security fixes land on the development branch
(`develop`) and ship in the next release; there is no separate
backport or support-window guarantee. The current release line is the
`0.1.x` series declared in `package.json` (see `CHANGELOG.md`).

## Reporting a vulnerability

The private channel is **security@negentmind.com** (owner decision,
2026-12-18). Send vulnerability reports there, not to a public issue.
Best-effort acknowledgement target: 5 business days; this is a
pre-1.0 project with a single maintainer, so it is an honest target,
not a contractual SLA. If GitHub Private Vulnerability Reporting is
enabled later, it will be added here as an alternative channel.

**Do not open a public issue containing vulnerability details, exploit
code, or credentials**, and do not publish details elsewhere either. A
public bug report (see `.github/ISSUE_TEMPLATE/bug_report.md`) is
appropriate only once the issue no longer discloses an unpatched
vulnerability.

A useful report includes:

- affected component (core, CLI verb, MCP server, viewer, integration,
  or workflow) and the Scopegrain version;
- the exact commands or inputs that reproduce the problem, with
  executed output as evidence (redact secrets and absolute local paths
  first);
- the impact you observed or demonstrated, not only a theoretical
  weakness;
- whether a fix or workaround is known to you.

## Scope

In scope for private reporting:

- the harness core, CLI, MCP server and viewer shipped by this
  repository;
- the VantaDB optional integration boundaries (enrollment, spawn,
  egress screening);
- the repository delivery pipeline (`.github/workflows/`, release
  publishing) insofar as a flaw there affects consumers of the
  product.

Out of scope:

- host tools, shells, MCP servers and other software outside this
  repository: Scopegrain's gate covers edit-class and —where a hook
  surface is wired— exec-class tools (see `docs/security.md`); flaws in
  those tools belong to their vendors;
- vulnerabilities in third-party dependencies with an upstream fix:
  report upstream, or let Dependabot propose the update;
- the `legacy/` archive: it is not part of the distributed product
  and is kept outside the active circuit; never republish its
  contents publicly — raise any concern about it privately through
  the channel above once enabled;
- findings that affect only a reporter's own machine-local
  configuration (generated host fragments, local hooks) with no
  product flaw: describe them as a normal bug instead.

## Coordinated disclosure

Please give maintainers a reasonable opportunity to ship a fix before
public disclosure, and coordinate the disclosure date and any credit
with the reporter once a fix exists; neither side assumes a fixed
embargo period that has not been agreed. There is no bug bounty.

## What this policy does not promise

- No response-time or resolution SLA (pending the owner decision
  noted above).
- No bug bounty or paid reward.
- No external monitoring of your installation: detection and
  reporting are local to each user's machine, per `docs/security.md`.
