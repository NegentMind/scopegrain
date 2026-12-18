# B4 · Evidence audit (read-only)

`evidence-audit.mjs` measures how much of the recorded verification evidence is
bound to an executed `verify-run` and how many task reviews are registered,
directly from `.scopegrain/tasks/*.json`. It is a measurement, not a gate: it
always exits 0 unless its input is invalid.

```text
node eval/audit/evidence-audit.mjs --project . [--json results.json] [--md REPORT.md]
```

`results.json` and `REPORT.md` in this directory are the versioned raw output
for this repository (regenerate with the command above; never edit by hand).
The last recorded run: 822 readable tasks, 1110 verification checks, 20 bound to
an executed verify-run (1.8%), 417 registered reviews vs 215 legacy, 190 tasks
without verification or review.

Limits: it reads the local registry (`.scopegrain/` does not travel with a
clone), and a bound check means the referenced verify-run resolves in the
journal with matching command/cwd/status, not that the code is correct.
