# Recruitment kit — Scopegrain external pilot v1

Document for candidates. This is not marketing material: Scopegrain does not
yet have external evidence; the pilot tests whether the hypothesis holds or is
refuted.

## What Scopegrain is in 5 lines

1. Scopegrain is an engineering harness for coding agents.
2. It is not an agent or a sandbox: it operates on the host and model you
   already use.
3. It provides a CLI, MCP server and local viewer for tasks, evidence and
   continuity.
4. Project state lives in `.scopegrain/`, with explicit mutations.
5. Its practical value is an open hypothesis, not a demonstrated promise.

## What the pilot measures and why

The complete design is pre-registered in
[`validation-criteria.md`](validation-criteria.md), fixed before observing
results. There are two independent studies:

- **E1 — paired benchmark:** 30 scenarios, each with and without the harness.
  The primary metric is `M14`, runner-verified success; it does not depend on
  participant opinion. The owner normally runs it because it consumes
  credentials and agent spend.
- **E2 — field pilot:** external people solve two comparable tasks, one with
  Scopegrain and one without it. Primary metrics are `M05` (human
  interventions) and `M02` (time to first `CLOSE`), measured with observer
  timestamps.

Success thresholds are in protocol §5.1. Refutation conditions are in §5.3:
for example, owner help during quickstart (`M16=true`), security or data-loss
incidents attributable to the flow (`M12`), insufficient `M05` reduction or
excessive `M02` growth. Refutation is useful evidence, not participant
failure.

## Participation requirements

- Node.js **22 or later** (`node --version`) and npm available
  (`npm --version`).
- A real bounded project, authorized for pilot use, with enough work for
  **≥ 2 weeks or ≥ 10 tasks**.
- Two comparable tasks declared **before** starting; same person, host and
  model in both arms.
- Before `init`, agree how the no-harness arm is isolated (copy or worktree);
  residual `.scopegrain/` would contaminate the baseline.
- Availability for two measurement sessions and for recording project friction
  during the agreed period.
- An observer who can count `M05` without intervening. Reading documentation
  does not count; correcting prompts, manually rerunning failed commands or
  editing harness artifacts does count.
- Explicit consent before sharing any metrics.

Protocol note: the ≥ 2 weeks or ≥ 10 tasks criterion bounds real adoption
context. The pre-registered `H2` comparison remains limited to the two
comparable tasks; turning that criterion into a validity rule would require an
amendment in §9 before seeing data.

## Time commitment

| Activity | Expected cost |
|---|---|
| Preparation and declaration of the task pair | ~15 min |
| Measured installation and quickstart (`M15`, `M16`) | variable; the target under test is < 10 min, not a guarantee |
| Two bounded work sessions | variable; declared and measured per task |
| Closeout, form and opt-in export | ~15 min |
| Longitudinal logging for ≥ 2 weeks or ≥ 10 tasks | brief notes at the end of each session |

## Installation and startup

If the owner indicates a published npm version:

```powershell
node --version
npm --version
npm install -g scopegrain@<owner-specified-version>
scopegrain --version
```

If working from a source checkout indicated by the owner:

```powershell
git clone <owner-specified-url>
cd <clone-directory>
node --version
npm --version
npm install
npm link
scopegrain --version
```

Without `npm link`, invoke `node ./bin/scopegrain.mjs` instead of
`scopegrain`. Then, from the pilot project root:

```powershell
scopegrain init --project . --defaults --install-hooks --apply
scopegrain doctor --project .
scopegrain view --project .
```

`view` serves the local viewer until you press `Ctrl+C`. `--install-hooks` is
explicit consent to install only hook-gate artifacts; it does not install MCP,
skills or global host configuration. For `M15`, the protocol measures only
`init`+`doctor`+`view`; the first task in the [quickstart](../quickstart.md)
is additional operational evidence and must not be mixed into that duration
without an amendment.

## Operational isolation of the baseline arm

The supported isolation is to work with **two separate project roots**; every
Scopegrain command accepts `--project PATH`, so there is no need to share
`.scopegrain/` or change global configuration.

1. Before the first session, create two independent copies or worktrees from
   the same starting point, for example `pilot-baseline/` and
   `pilot-harness/`. They must be outside any parent directory already
   initialized with Scopegrain: default detection walks ancestors and a parent
   `.scopegrain/` would contaminate the baseline.
2. If the starting point already contains `.scopegrain/config.json`, it cannot
   serve as the pilot baseline: use a copy from before adoption or declare the
   design invalid before measuring. Do not delete existing state to
   "manufacture" a baseline.
3. Initialize **only** `pilot-harness/`:

   ```powershell
   scopegrain init --project .\pilot-harness --defaults --install-hooks --apply
   scopegrain doctor --project .\pilot-harness
   ```

4. Verify separation before working:

   ```powershell
   Test-Path .\pilot-harness\.scopegrain\config.json   # must be True
   Test-Path .\pilot-baseline\.scopegrain\config.json  # must be False
   ```

5. During the harness arm, run commands with `--project .\pilot-harness` or
   from that root. During the baseline arm, do not use Scopegrain commands
   against that copy; not even an accidental read should turn into adoption.
6. At closeout, export telemetry only from the harness arm:

   ```powershell
   scopegrain journal export-telemetry --project .\pilot-harness
   ```

If any of these checks fail, stop the session and declare the pair as
contaminated under `validation-criteria.md` §6; do not repair it after seeing
results.

## What data is collected if you opt in

- Minimal pseudonymized identity, host, model, crossover order and the two
  tasks declared as comparable.
- Per task: `M01`–`M05`, `M10`–`M12` (state, times, transitions, reworks,
  interventions, duration, `doctor` failures and incidents).
- Consumption `M06`–`M09` only with posture `real / estimated / unavailable`;
  ACU is never converted to tokens or vice versa.
- Setup `M15`–`M16`.
- `M13`–`M14` only if benchmark E1 is run with the pre-registered runner.
- Friction notes and reviewed quotes without sensitive data; see
  [`participant-log-template.md`](participant-log-template.md).

## What is NOT collected

Do not send code, file contents, prompts, secrets, credentials, task titles,
contracts, paths or client names. A raw `.scopegrain/` dump or backup bundle is
not accepted either. The pilot has no automatic upload channel: export is
local, explicit and reviewable with `scopegrain journal export-telemetry`;
follow [`telemetry-export.md`](telemetry-export.md).

Important precision: `.scopegrain/` can locally contain titles, paths or
operational text that you or the agent record, because the product needs them
to work. The privacy rule applies to what you share: Scopegrain artifacts stay
local unless explicitly exported or integrated. You can inspect every file
under `.scopegrain/` before deciding.

## Proposed privacy terms

- Use a pseudonym (`p-____`); do not include personal or commercial data.
  Pseudonymization reduces direct identification but does not guarantee
  anonymity.
- Do not enable `vantadb sync`, `vantadb sync-memory` or `vantadb sync-persona`
  during the pilot unless separately agreed in writing: they are opt-in
  integrations and are not part of pilot telemetry.
- The agent host (Devin, Claude, Codex, etc.) has its own terms and may process
  prompts/code outside Scopegrain's control; the pilot does not collect those
  contents, but cannot limit what the host provider processes.
- The owner will use received data only for the pre-registered analysis,
  without public attribution. Before final aggregation you may withdraw your
  identifiable data; already published aggregates cannot be disaggregated but
  should not identify you.

## To accept

Reply to the owner with your pseudonym, project type (no commercial name),
planned host and model, participation window and any privacy restrictions. Do
not send data yet: first declare the design, then measure, and only at the end
export what you approve.
