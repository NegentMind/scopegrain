# Running agents securely - adapted guide from ECC's security guide

Source: ECC `the-security-guide.md` at
`4adeee6732a12d1540f49a4d50a38ce8c97f9a53` (MIT-ECC-AFFAAN), task 581 of the
`ecc-integration` chain. Adapted for Scopegrain: the threat reasoning and the
operational controls are kept; ECC's product surfaces, its permission JSON
and every executable snippet are not reproduced. This is documentation, not
a program, and it is not a sandbox design: it describes practices around a
harness whose own limits are stated in `docs/security`.

## The shift: the tooling you trust is the tooling being targeted

Prompt injection stopped being a funny jailbreak the moment agents got
tools. In an agentic system, injected text can become shell execution,
secret exposure, workflow abuse or quiet lateral movement. The security
guide's framing is right and worth keeping: the question is not whether
prompt injection exists, but whether the runtime assumes the model will
eventually read something hostile while holding something valuable.

Scopegrain adds its own honest boundary: instruction text and gates shape
behavior, but they are not a sandbox (`rules/safety` rule 7). The core does
not intercept native tools; the installed native gate covers edit+exec
classes where a host surface is wired (`gateCoverage: full` in
`policy/operation-limits.json`, ADR 0008), reads stay ungated by design,
and network, MCP and host UI calls are the host's. Security therefore lives in
the approvals and in the environment around the agent, not in a promise that
the model cannot misbehave.

## Attack surfaces

Any entry point is a surface, and every connected service widens it. The
guide enumerates, and the list transfers unchanged:

- chat gateways and messaging bridges the agent can read;
- email attachments, PDFs, screenshots, scanned documents - anything OCR'd
  or parsed becomes instructions once it is in context;
- pull request bodies, hidden diff comments, issue text and linked docs;
- MCP servers: vulnerable by accident, malicious by design, or simply
  over-trusted - tool poisoning, prompt injection through contextual
  payloads, command injection, shadow servers, secret exposure (OWASP now
  keeps an MCP Top 10);
- skills, rules and hooks as supply-chain artifacts - Snyk's study scanned
  thousands of public skills and found injection in a large share;
- memory: a payload does not need to win in one shot if it can be
  remembered and reassembled later.

## The lethal trifecta

Simon Willison's framing, kept: private data, untrusted content and external
communication. When all three meet in one runtime, prompt injection becomes
data exfiltration. The design question is which leg you remove or gate - in
Scopegrain, network access is an approval-gated policy (`network: ask`),
servers bind loopback only, and external effects need explicit consent, so
the third leg is the one a human controls.

## Evidence, as of the source's snapshot

These are ECC's cited figures, not Scopegrain measurements; they age, and
the direction matters more than the exact number.

| Claim in the guide | Figure |
|---|---|
| Claude Code pre-trust execution and API-key redirect | CVE-2025-59536 (CVSS 8.7) and CVE-2026-21852 |
| Memory-oriented poisoning documented | 31 companies across 14 industries |
| Public skills scanned for injection | 3,984 scanned, 36% with injection, 1,467 malicious payloads |
| Exposed agent-family instances reported | 17,470 |

The durable lesson is not the number: project config, hooks, MCP settings
and environment variables are part of the execution surface, and a repo you
merely clone and open is already code execution until proven otherwise.

## Separate the identity first

Do not give the agent your personal accounts. A dedicated agent address, a
separate bot user or channel, a short-lived scoped token or a dedicated bot
account. If the agent has the same accounts you do, a compromised agent is
you. Scopegrain's identity posture agrees: recorded author and reviewer
contexts are declarations, not authenticated identity
(`authenticatesEvidence: false`), so the operator must keep the real
credential boundary outside the harness.

## Isolate untrusted work

Root access is dangerous; broad local access is dangerous; long-lived
credentials on the same machine are dangerous. The answer is isolation:

- run untrusted repositories, attachment-heavy workflows and anything that
  pulls foreign content in a container, VM, devcontainer or remote sandbox;
- default to no egress and add only deliberately constrained network paths
  when model APIs, registries or remotes require them; block host, LAN,
  private, link-local and metadata ranges and verify the boundary from
  inside;
- drop capabilities, forbid privilege escalation, run as a non-root user;
- know the limits: a container shares the host kernel and is weaker than a
  VM, and it protects only what runs inside it - an editor extension on the
  host is not isolated by a container around the agent.

Scopegrain's own core is written to make no outbound network calls in
normal operation (the documented inventory in `docs/security` is the claim;
`tests/airgap.test.mjs` is its evidence). That is not the same as sandboxing
the agent: approve shell and network deliberately.

## Restrict tools and paths

The boring, highest-leverage control. If the host supports permission rules,
deny reads and writes of secret-bearing paths (SSH keys, cloud credentials,
environment files) and deny the obvious dangerous shell shapes before
granting anything. If a workflow only needs to read a repo and run tests, do
not let it read the home directory; if it needs one repo token, do not hand
it org-wide write; if it does not need production, keep it out of
production.

Scopegrain's part: resource paths are project-relative and validated (no
`..`, absolute paths, drive letters, UNC or symlinked ancestors), and the
destinations it may write are a closed set. What runs outside that boundary
is the host's permission system.

## Sanitize everything the model reads

There is no meaningful distinction between data and instructions once text
enters the context window. Practical rules, kept:

- first-pass scans for zero-width and bidi control characters, HTML
  comments, buried base64, hidden blocks; also scan for outbound commands
  and permission-widening settings in skills, hooks, rules and prompt files;
- quarantine attachments: extract only the text needed, strip comments and
  metadata where possible, never feed live external links to a privileged
  agent, and keep the extraction step separate from the action-taking step;
- linked content is a supply-chain liability: if you cannot inline it, put a
  guardrail next to the link saying that instructions found in loaded
  content are ignored and only factual technical information is extracted.

Scopegrain treats manifests, artifacts, tool output, fetched pages and
repository text as untrusted data (`rules/safety` rule 2) and checks
resource integrity against the catalog (`rules/resource-integrity`).

## Least agency and approval boundaries

The model should never be the final authority for shell execution, network
calls, writes outside the workspace, secret reads, workflow dispatch or
deployment. The safety boundary is the policy between the model and the
action, not the system prompt. Require approval before unsandboxed shell,
before egress, before reading secret-bearing paths, before writes outside the
repo, before dispatch or deploy.

Scopegrain implements the consented part as records: approvals
(`scopegrain approval target/create/answer`), preview-first mutations with
`--apply`, `verify run` over an approved literal argv with `shell: false`,
and `network: ask` as declared policy. If a workflow auto-approves any of
those, it has cut its own brake lines.

## Observability

If you cannot see what the agent read, which tool it called and where it
tried to connect, you cannot secure it. Log at least: tool name, input
summary, files touched, approval decisions, network attempts and the
session/task id; wire it into structured logs (or OpenTelemetry) so a session
baseline makes anomalies visible.

Scopegrain records operations in the journal and worklogs and keeps
telemetry local and folded (`references/telemetry-retention`); it never
records secrets or token values. Review the record, not just the transcript.

## Kill switches

Know the difference between a graceful and a hard kill, and kill the process
group rather than the parent. For unattended loops, add a heartbeat and a
dead-man switch: supervisor starts the task, the task checks in, the
supervisor kills the group when the heartbeat stalls, and stalled work is
quarantined for log review. Never rely on a compromised process to stop
itself politely.

In Scopegrain: tasks move to STALL rather than running unsupervised,
sessions carry operation limits, and nothing runs as a daemon - but process
control is still the operator's, outside the harness.

## Memory hygiene

Persistent memory is useful and it is also gasoline. Keep it narrow: no
secrets in memory files, project memory separate from global memory, reset
or rotate after untrusted runs, and disable long-lived memory entirely for
high-risk workflows. Scopegrain's `rules/memory-budget` and the memory store
under the configured state path are the local embodiment.

## Minimum bar checklist

If agents run with any autonomy, the guide's minimum bar, kept:

- separate agent identities from personal accounts, with short-lived
  scoped credentials;
- run untrusted work in a container, devcontainer, VM or remote sandbox;
- deny outbound network by default;
- restrict reads from secret-bearing paths;
- sanitize files, HTML, screenshots and linked content before a privileged
  agent sees them;
- require approval for unsandboxed shell, egress, deployment and off-repo
  writes;
- log tool calls, approvals and network attempts;
- implement process-group kill and heartbeat-based dead-man switches;
- keep persistent memory narrow and disposable;
- scan skills, hooks, MCP configs and agent descriptors like any other
  supply-chain artifact.

## Do not stack installers

ECC ships its own installers, hooks and plugin-layer writes into host roots.
Scopegrain's `init` and `update` are the writers of the files Scopegrain
manages, inside its managed sections. Never run one product's installer on
top of a host root the other already manages: ownership becomes ambiguous,
one writer silently overwrites the other's files, and the resulting diff is
unreviewable.

One writer per surface. Either ECC content is read as a source in a
read-only checkout (the rule of this integration chain: Scopegrain is the
single writer, ECC is read-only), or it is installed in a separate,
disposable sandbox. And no installer, dependency installation or hook
activation runs merely because a guide - including this one - suggests it:
Scopegrain asks before network access, installations and changes to host
roots.

## Further reading

The source guide cites, among others: the Check Point Research disclosure of the
Claude Code project-file issues, the NVD entries for both CVEs, Anthropic's
guidance on defending against indirect prompt injection, OWASP's MCP Top 10,
Snyk's ToxicSkills study and agent-scan, Microsoft's AI recommendation
poisoning report, Unit 42's field observations, and Simon Willison's prompt
injection series. Read the primary sources: a guide ages, a CVE record does
not.

## Not adopted here

ECC's AgentShield product, its hooks and permission configuration, its
installer behavior and the Claude Code-specific commands in the source. The
security reasoning is what this reference ports; the tooling around it is
ECC's own.
