# Tool-Risk Gate and Pre-Tool Hold for OpenCode (experimental)

Status: **experimental (task 370), opt-in**. This reference documents a
deterministic risk-scoring and pre-tool hold extension for the existing
OpenCode gate adapter (`src/hosts/gate-proposal.mjs`, the generated
permission/evaluate plugin and bridge). It changes nothing unless the
rendering caller explicitly opts in with `toolRisk: { minRisk }`. No host
is activated by this document, and nothing here is a sandbox: like the
552/553 gate it extends, this is non-adversarial workflow control.

## What this is and is not

- **Is**: a typed, deterministic scoring of the surface a tool call is
  about to touch (tool class, paths/resources, and any command text the
  host payload carries), a `min_risk` rule that maps the score to the
  existing gate vocabulary (`allow`/`deny`/`ask`), and a persisted,
  append-only hold queue on disk. Holds are applied *before* the tool
  executes on the covered OpenCode paths.
- **Is not**: an LLM classifier (no model runs in the hot path), a shell
  interceptor with guaranteed coverage (see §Limits), a credential
  vault, or a release service. Release in the generated OpenCode path is
  the host operator's own permission answer; the library queue API
  (`releaseRiskHold`) exists for desk tooling that consumes the same
  queue file.

## Where it applies (the covered path)

Rendering is opt-in per host surface and wired for OpenCode only:

- `renderGateArtifacts({ hosts: ['opencode'], toolRisk: { minRisk: 'high' } })`
  bakes `RISK_MIN_RISK = "high"` and the scorer source into the generated
  bridge. The generated plugin carries no risk flag: it forwards every
  edit/exec event to the bridge, where scoring only tightens the gate
  decision. Without `toolRisk`, the bridge renders disabled (`null`) and
  behaviour is the pre-370 gate. An invalid `minRisk` fails rendering.
- `permission.evaluate`: edit events as before; `bash` events are also
  forwarded for scoring when enabled. A hold tightens the host effect
  (`allow` -> `ask`, or `deny` for critical) and never weakens an
  existing host `deny`.
- `execute.before` fallback: edit tools as before, plus `bash`/`shell`
  when enabled. A non-allow bridge decision throws before the tool body
  runs — that throw *is* the hold on this surface.
- Devin/Antigravity bridges render the scorer disabled; Claude's manual
  proposal never invokes the bridge and is untouched.

## Scoring (typed, deterministic, no LLM)

`scoreToolRisk({ tool, action, resources, paths, input, command, commands })`
returns `{ level, score, reasons, tool }` with a closed level set
`low < medium < high < critical`. Same input, same output. Pattern
classes (reason codes in parentheses):

| Surface | Examples | Level floor |
|---|---|---|
| Edit-class tool, ordinary paths (`edit-class`) | `write src/feature.mjs` | low |
| Multi-surface (`multi-surface`, `mass-surface`) | 8+ paths; 25+ paths | medium; high |
| Shell class, unscorable surface (`shell-class`, `unclassified-surface`) | `ls -la`; empty payload | medium |
| Credential material paths (`credential-file`) | `credentials.json`, `api_secret.yaml` | high |
| Key material / env files (`credential-file`) | `.env.local`, `~/.ssh/id_rsa`, `*.pem` | critical |
| Recursive remove (`rm-recursive`, `rm-recursive-broad`) | `rm -r build/`; `rm -rf /`, `rm -rf ~/` | high; critical |
| Privilege escalation (`sudo`, `sudo-destructive`) | `sudo systemctl restart x`; `sudo rm …` | high; critical |
| Force-push (`force-push`, `force-push-unscoped`) | `git push --force origin feature-x`; `git push --force`, `--force … main` | high; critical |
| Exfiltration / download-exec (`credential-exfiltration`, `credential-access`, `network-upload`, `download-exec`) | `cat .env \| curl -d @- …`; `curl … \| sh` | critical; high |
| Disk / permission / power (`disk-destroy`, `permissive-mode`, `power-control`) | `dd if=…`, `chmod 777`, `shutdown` | critical; high |
| Git destructive, CI workflows, traversal (`git-destructive`, `ci-workflow`, `path-traversal`) | `git reset --hard`, `.github/workflows/*`, `src/../x` | medium |

The scorer is pattern-based by design: it raises the *floor* for
recognised surfaces and cannot prove a surface safe. Obfuscation,
indirection, or a payload shape the host does not forward can evade it
(§Limits). Unknown surfaces score `medium`, never `low`-by-default when
there is nothing to classify.

## Decision mapping (`min_risk` rule)

`riskThresholdDecision(level, minRisk)`:

- below `minRisk` -> `none`: the existing `task gate` decision stands
  untouched (552 scope check and 553 decision log included);
- at/above `minRisk` -> `hold`: the call is retained as `ask` (the host
  prompts; in `execute.before` the handler throws);
- `critical` at/above threshold -> `deny`: fail-closed immediately,
  with no release path in the generated plugin path;
- `minRisk: null` (render default) -> `none` for every level.

Timeouts stay fail-closed at every layer: bridge deadline
(`TIMEOUT_MS`), plugin deadline, and — for the persisted queue — hold
expiry. An expired hold derives `deny`, including for `critical`;
expiry never derives allow.

## Persisted hold queue

Holds are appended *before* the ask/deny decision is emitted, to
`<paths.state>/gate-holds.jsonl` — one JSON line per transition
(`held` / `released` / `expired`), effective entry = last line per id:

- closed schema: `schemaVersion`, `kind`, `id`, `at`, `actor`, `host`,
  `tool`, `level`, `reasons`, `paths`, `status`, `expiresAt`,
  `holdDigest`, `releaseDigest`;
- **actor on every line** (e.g. `opencode:ses_…` when raised by the
  bridge, `desk:operator` when released at the desk); only credential
  *digests* are stored — never the token or credential plaintext;
- TTL by level (medium 30 min, high 15 min, critical 5 min);
- crash safety: the record is on disk before the decision returns, so
  killing the holding process leaves a `held` record behind and a fresh
  reader still derives `ask`/`deny` — never `allow`. A crash can delay
  a release; it can never manufacture one;
- if the queue append itself fails, the bridge denies fail-closed: a
  hold that cannot be persisted is not released into execution.

This file is deliberately **not** the 553 gate-decision log.
`gate-decisions.jsonl` (hash-chained, read via
`memory list --log gate-decisions`) keeps recording every `task gate`
outcome the bridge evaluates; the hold queue records risk holds and
their releases. The two audit trails compose: strictest decision wins
(gate `deny`/`error` > risk `deny` > risk `ask` > gate `ask`/`allow`).

### Release credential separation (nominal, delegated)

Release is modelled as requiring a credential (`desk`/`answer`) other
than the token that raised the hold — but the mechanism is nominal,
not desk authentication. `releaseRiskHold({ id, actor, credential })`
only checks that sha256(`credential`) differs from the stored
`holdDigest` (`RISK_HOLD_CREDENTIAL_NOT_SEPARATE`): any other non-empty
string satisfies it, the actor is self-declared, and nothing
authenticates who presents a credential at the desk. It also rejects
expired holds (`RISK_HOLD_EXPIRED`, appending the `expired`
transition) and records the releasing actor append-only. Under the
declared non-adversarial model (workflow control, not a sandbox) this
separation is a guardrail against accidental self-release, not a
security boundary against a hostile process; hardening it into real
desk authentication would be a separate task.

In the generated OpenCode path `releaseRiskHold` is never called: the
"credential" is the operator answering the host permission prompt for
an `ask`, delegating the separation to the host, and no `released`
line is appended to the queue — the hold stays `held` until expiry
even after the host executes. A critical score denies outright (no
prompt to answer, and a risk `deny` also wins over a gate `ask`). In
the `execute.before` fallback the plugin sends no `sessionID`, so the
bridge raises the hold with the predictable host token (`opencode`);
its digest is stored, but predictability is another reason this seam
must not be read as authentication.

## Relationship to the closed 552/553/643/644 semantics

Nothing here weakens them: illegible stdin still denies without a gate
evaluation (643); every extracted path is still evaluated inside the
shared bridge deadline (643); the declared no-path degradation stays
action-only (552); recording failures stay visible without inverting
decisions (644). The scorer only ever *tightens*: `allow` -> `ask` at
threshold, and `ask` -> `deny` for a critical surface. When the
opt-in is off, generated artifacts render disabled and all covered
suites behave as before.

## Limits — what this does NOT cover

- **Host forwarding is the coverage boundary.** The scorer sees only
  what the OpenCode payload carries (`tool`, `resources`, `input`,
  `command`). The real 2.3.2 `permission.evaluate` event shape for
  `bash` surfaces (which fields carry the command) is **not verified**
  against a live host session in this task; tests fabricate events and
  drive the real generated plugin+bridge. Shell execution through
  surfaces that do not forward a command is not intercepted.
- **MCP tools, network calls and host UI actions are not intercepted**,
  exactly as with the base gate. The scorer's exfiltration patterns
  only fire when the command/path surface reaches the bridge.
- **Patterns are evadable.** Encoding, aliases, scripts already on disk,
  and multi-step indirection can route around a deterministic pattern
  list. This gate is workflow control, not a sandbox and not a DLP
  system; do not read a `low` score as proof of safety.
- **Other hosts are not wired.** Devin/Antigravity bridges render the
  scorer disabled; Claude/Codex proposals are unchanged. A future
  host surface needs its own forwarding verified before enabling.
- **Critical means deny.** In the generated path there is deliberately
  no desk release for a critical score; unblocking such a call is a
  human decision outside the tool call (fix the command/path, then
  retry), not an in-band approval.
- **Bridge appends are unlocked.** The one-shot generated bridge does a
  single append per hold (library appends take the verified lock);
  heavily concurrent holds from parallel bridge processes share the
  file without lock discipline — lines are whole writes, but ordering
  under true concurrency is best-effort. The 553 decision log remains
  the lock-disciplined audit trail.
- **Paths are stored capped** (64 paths, 1024 chars each, control
  characters stripped) and reasons are codes only; command text itself
  is never written to the queue.

## Reproduction

```
node --test tests/gate-risk-hold.test.mjs
node --test tests/gate-channel.test.mjs tests/gate-path.test.mjs tests/gate-bridge-hardening.test.mjs tests/gate-decisions.test.mjs
```

The first suite covers scoring by class, the threshold mapping, queue
persistence/credential separation/expiry, a killed holding process
(hold survives, still derives `ask`), default-off rendering, and the
generated plugin+bridge applying the hold before tool execution.
