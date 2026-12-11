# Fresh Judge — Shared Primitive

The common core of every fresh-context judging mechanism in Scopegrain
(independent review, independent verification, council and blind
comparison protocols). Each mechanism instantiates this primitive; none
redefines it. Stating the core once prevents the copies from drifting
apart in what "fresh", "evidence" and "verdict" mean.

## The four elements

1. **Fresh session.** The judge context did not implement, author or
   participate in the work under judgment. Freshness is declared with
   the actual author and judge context references — relabeling a role
   inside the author's context is not freshness, and a shared-context
   assessment is disclosed as degraded, never presented as independent.
2. **Bounded evidence.** The judge receives a bounded packet: the
   artifact (diff, plan, task record), the declared verifiable
   contract, and the verification evidence the author cites. The
   author's narrative is a claim, not proof; the packet is spot-verified
   against the artifact itself, not re-derived wholesale.
3. **Typed verdict per check.** The verdict is reported per contract
   check — pass, fail or not-exercised, with evidence (path, line,
   command) — plus findings with severity and a concrete failure
   mechanism. There is no "approved with doubts" state: an unresolved
   doubt is a finding or an explicit verification gap.
4. **External deterministic decision.** The judge proposes; harness
   policy disposes. The verdict is a gate input recorded by the
   workflow — the decision to iterate, accept, merge or escalate is
   taken outside the judge context by the declared policy (orchestrator,
   lead or owner waiver), never by the judge itself. A waiver is an
   explicit owner decision with its own fields, not a judge output.

## Limits

- A judge verdict is an attestation of evidence seen, not authenticated
  identity, not proof that all host actions were observed, and not a
  sandbox or isolation guarantee.
- Freshness of context does not create authority: the judge cannot
  approve its own participation, implement fixes, or authorize merge,
  push or publication on the strength of a verdict.
- Bounded evidence bounds the claim: surfaces the packet did not cover
  are listed as unexercised, never implied covered.

## Instantiations

- `independent-review` — the second-opinion protocol over plans, task
  files, changesets and PRs.
- Council — the multi-seat instantiation in `independent-review`.
- Future fresh-context protocols (independent verifier, blind
  comparison) reference these four elements as their shared core and
  add only their mechanism-specific sections on top.
