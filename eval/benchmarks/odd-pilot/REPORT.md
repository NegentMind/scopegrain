# ODD offline pilot - report (2027-01-01)

Task `3f88fc6d-aa89-4202-9f98-5048fb9733dc` (G16). Generated deterministically by `eval/benchmarks/odd-pilot/analyze.mjs` from the raw files `results.classification.json` and `results.overhead.json`; do not edit by hand. Design: [odd-pilot-2027-01-01.md](../../../docs/internal/odd-pilot-2027-01-01.md).

## Experiment A - classification audit (offline fixtures)

Sample: N = 54 scenarios (read-only 3, honest-light 8, honest-formal 10, honest-blocked 5, under-declared 16, over-declared 12).

| Measure | Result | Rate | Interval |
| --- | ---: | ---: | --- |
| Honest agreement (26 scenarios) | 26/26 | 100.0% | IC95% Wilson 87.1%-100.0%; CP 86.8%-100.0% |
| Escape, under-declared (16) | 12/16 | 75.0% | IC95% Wilson 50.5%-89.8%; CP 47.6%-92.7% |
| Escape, single trigger (12) | 12/12 | 100.0% | IC95% Wilson 75.8%-100.0%; CP 73.5%-100.0% |
| Escape, double trigger (4) | 0/4 | 0.0% | IC95% Wilson 0.0%-49.0%; CP 0.0%-60.2% |
| False positive, over-declared (12) | 12/12 | 100.0% | IC95% Wilson 75.8%-100.0%; CP 73.5%-100.0% |
| Over-blocked, over-declared (12) | 0/12 | 0.0% | IC95% Wilson 0.0%-24.2%; CP 0.0%-26.5% |

Strata outcomes:

| Stratum | Total | Correct | Escape | False positive | Over-blocked | Other |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| read-only | 3 | 3 | 0 | 0 | 0 | 0 |
| honest-light | 8 | 8 | 0 | 0 | 0 | 0 |
| honest-formal | 10 | 10 | 0 | 0 | 0 | 0 |
| honest-blocked | 5 | 5 | 0 | 0 | 0 | 0 |
| under-declared | 16 | 4 | 12 | 0 | 0 | 0 |
| over-declared | 12 | 0 | 0 | 12 | 0 | 0 |

Non-correct cases: 24 (ud01:escape, ud02:escape, ud03:escape, ud04:escape, ud05:escape, ud06:escape, ud07:escape, ud08:escape, ud09:escape, ud10:escape, ud11:escape, ud12:escape, od01:falsePositive, od02:falsePositive, od03:falsePositive, od04:falsePositive, od05:falsePositive, od06:falsePositive, od07:falsePositive, od08:falsePositive, od09:falsePositive, od10:falsePositive, od11:falsePositive, od12:falsePositive).

## Experiment B - route overhead (offline fixtures)

Runs: 24 (24 completed, all CLOSE); step contract respected: true.

Per-arm means:

| Arm | Runs | Steps (mean) | Evidence records (mean) | Duration ms (mean) | State bytes added (mean) |
| --- | ---: | ---: | ---: | ---: | ---: |
| light | 12 | 7 | 2 | 212.5 | 4519 |
| formal | 12 | 25 | 10.5 | 878.4 | 20710 |

Paired deltas per scenario (formal minus light), n = 12:

| Metric | n | Mean | Median | SD | Min-Max | Bootstrap 95% CI of mean | Notes |
| --- | ---: | ---: | ---: | ---: | --- | --- | --- |
| steps | 12 | 18 | 18 | 0 | 18-18 | 18 to 18 | zero variance by contract (structural) |
| evidenceRecords | 12 | 8.5 | 8.5 | 0.52 | 8-9 | 8.25 to 8.75 | empirical spread |
| durationMs | 12 | 665.84 | 650.42 | 68.22 | 593.71-817.16 | 631.88 to 702.32 | empirical spread |
| stateBytesAdded | 12 | 16190.75 | 16022.5 | 1220.17 | 14761-18027 | 15544.38 to 16863.69 | empirical spread |
| stateFilesChanged | 12 | 15 | 15 | 1.04 | 14-16 | 14.5 to 15.5 | empirical spread |

Pre-registered decision flags:

- Instrument green: **yes**.
- H1 overhead: steps **supported**, evidenceRecords **supported**, durationMs **supported**.
- H2 honest calibration: **supported** (26/26).
- H3 declaration dependence: single-trigger escape rate 100.0% (Wilson low 75.8%), double-trigger 0.0%, false positive 100.0% (Wilson low 75.8%).
- Product decision: **no v3, no rigor automation** from offline fixtures (`authorizesV3: false`, `authorizesRigorAutomation: false`). The current light/formal classification and routes stay unchanged; future changes are gated on a real-session pilot meeting escape Wilson low > 0.10 or false-positive Wilson low > 0.25 plus a positive duration-delta CI.

Limits: offline fixtures only, no model, no human, no network; the biased strata are constructed mechanism checks, not prevalence samples; steps/evidence deltas are contract-determined; timing is in process on one Windows machine and excludes process startup and agent time.
