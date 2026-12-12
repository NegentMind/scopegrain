# Project Constitution — Rules

> **Scope:** the single project-owned document of governing principles
> (the project constitution) from which applicable catalog rules hang:
> how a project adopts it, how principles map to rules without
> duplicating authority, how it is versioned and amended, and what
> happens when a task contradicts it.
> **Not here:** the operative content of any catalog rule (each rule
> stays sole authority for its area), question and consent mechanics
> (`human-decisions.md`), waiver mechanics (`review.md`), deviation
> options (`deviation.md`), mode proportionality (`methodology.md`).
> **Status:** Active
> **Sources:** authored for this catalog (pattern adapted; no
> third-party template text copied). Adoption and amendment decisions
> are recorded in the configured decisions path.

A project may declare its governing principles once, in one document,
instead of restating them per task. The constitution is that document.
It lives in the project's configuration directory as
`constitution.md` (by default `.scopegrain/constitution.md`),
instantiated from `templates/project-constitution.md`. Catalog rules
hang from its principles: a principle names the area; the mapped rule
supplies the operative constraints. Neither copy carries the other's
authority. The machine-readable source of truth for the version, the
principle statements and the amendment history is `constitution.json`
in the same configuration directory, written only through
`scopegrain constitution set` (semver bump coherence enforced in
code); this Markdown document is its human companion — see
"Boundary with `constitution.json`" below. On any conflict over
version or principle statements, the JSON prevails and the companion
is corrected to match it.

## Rules

### 1 — Adopt explicitly; invent nothing for a project that has none

- **Must:** adopt a constitution only by an explicit owner decision
  recorded in the configured decisions path (`→ see human-decisions.md`
  rules 2–3): copy the template, state each principle as a falsifiable
  statement with its reason, set the initial version, and record the
  adoption. Treat a project with no adopted constitution as
  unconstrained by this rule — absence is neither a violation nor
  consent to invent principles for it.
- **Must not:** fabricate principles, an adoption decision or an
  amendment on the project's behalf, or overwrite an existing
  `constitution.md` silently; propose the change and keep the prior
  version recoverable.
- **Why:** a constitution nobody adopted on purpose governs nothing;
  invented principles launder an agent's preference into project law.

### 2 — Principles govern, rules operate; map, never duplicate

- **Must:** map every applicable catalog rule to the principle(s) it
  implements (see the mapping below); cite the rule as sole authority
  for operative detail and the constitution only for the principle it
  serves (`→ see methodology.md` rule 5 for precedence when texts
  conflict: host/project instructions and runtime gates prevail, and
  the conflict is surfaced, never silently resolved).
- **Must not:** restate a rule's operative constraints inside the
  constitution, or let a principle silently override a catalog rule,
  a host instruction or a runtime gate. A principle that needs new
  operative force needs its own rule or an amendment under rule 3 —
  not prose in two places.
- **Why:** duplicated authority drifts: the copy and the rule diverge
  within one edit cycle and neither reader can tell which governs.

### 3 — Version deliberately; amend by recorded decision

- **Must:** carry a version and an amendment log in the constitution.
  A material amendment (a principle added, removed or weakened) is an
  owner decision recorded in the configured decisions path before it
  takes effect, bumps the version, and enters the log with its
  decision reference. Specifications and tasks cite the constitution
  version they were approved under; an amendment does not retroactively
  re-approve work bound to an earlier version.
- **Must not:** edit a principle in place during a task to make that
  task conform, or treat an unrecorded edit as an amendment.
- **Why:** versioning is what makes "governed by the constitution"
  checkable; an in-place edit converts governance into decoration
  (`→ see workflow.md` rule 12).

### 4 — A contradicting task stops; only the existing waiver path resumes it

- **Must:** when a task, plan or specification contradicts an adopted
  principle, stop the affected work and escalate under deviation 4
  (`→ see deviation.md` rule 4; the task goes to STALL for an
  owner/lead decision). Work resumes only via a governed amendment
  (rule 3) or an explicit, scoped, recorded owner waiver naming the
  owner, the change reference and the reason (`→ see review.md`
  rule 3) — consent bound to the reviewed inputs, never silence
  (`→ see human-decisions.md` rule 3). Preserve valid partial results.
- **Must not:** self-grant a waiver, proceed on an implied or blanket
  waiver, or reinterpret a principle loosely to dissolve the
  contradiction.
- **Why:** the constitution earns its keep exactly at this moment —
  when doing the work is easier than keeping the principle. A
  contradiction dissolved by interpretation was never governed.

### 5 — Cite the adopted version or state that none is adopted

- **Must:** specification and plan records (`commands/specify-change`,
  `commands/amend-spec`, `commands/plan-work`) cite the adopted
  constitution and version when one exists, and state "no constitution
  adopted" when none does. An amendment to a locked specification
  follows the existing amendment path and cites the constitution
  version it moves to.
- **Must not:** claim alignment with a constitution that does not
  exist, cite a version whose text was not read, or let a citation
  stand in for the contradiction check in rule 4.
- **Why:** an uncited principle cannot be checked, and a fabricated
  citation is worse than none — it manufactures compliance.

## Principle-to-rule mapping (canonical areas)

| Principle area | Governing rule (sole authority) |
|---|---|
| Proportionate work under real authority | `methodology.md` |
| Owner consent, scope and side-effect boundaries | `human-decisions.md`, `safety.md` |
| Honest evidence; nothing unexecuted claimed done | `evidence.md` |
| Recorded workflow, revisions and recovery | `workflow.md` |
| Independent review or recorded owner waiver | `review.md` |
| Divergence during execution: fix, add, unblock or stop-and-ask | `deviation.md` |
| Public contracts documented and tested as they are | `api-contract.md` |
| Resource trust, integrity and drift surfacing | `resource-integrity.md` |

A project's constitution states its own principles in its own words;
this table maps the catalog's areas so an adopting project starts from
the existing authorities instead of restating them. Advanced-tier
rules (for example `frontend-web.md`, `durability.md`) map the same
way when a project adopts them: one row per principle, one governing
rule per area.

## Boundary with `constitution.json` — one source, one companion

| Slice | Sole authority | Consumer |
|---|---|---|
| Version, principle statements, amendment history, complexity | `constitution.json` via `scopegrain constitution set` (genesis `1.0.0`/`major`; bump coherence enforced in `src/core/constitution.mjs`) | CLI `constitution show`, `GET /api/constitution` |
| Reasons per principle, principle-to-rule mapping rationale, contradiction narrative | this companion (`constitution.md`, from `templates/project-constitution.md`) | human and agent readers of the governing prose |

- **Must:** adopt both halves in the same recorded decision (rule 1):
  the companion prose and the JSON genesis. Keep the companion's
  declared version equal to the JSON `version`; citations under rule 5
  name the JSON version when `constitution.json` exists.
- **Must not:** treat a companion without `constitution.json` as
  machine-visible (`constitution show` and the API still report no
  constitution), or edit statements/version in the companion alone and
  claim the code-enforced history moved.
- **Why:** the JSON schema cannot carry reasons or mapping rationale
  (closed keys), and prose cannot enforce semver/bump coherence;
  splitting authority by slice — with JSON prevailing on the overlap —
  keeps exactly one source for the overlapping facts.
