// SPDX-License-Identifier: Apache-2.0
// Startup budget enforcement (task 403): the CLI cold-start overhead over
// the `node -e 0` baseline must stay within the budget published in
// docs/verification.md ("Latencia de arranque del CLI": overhead =
// minimum of the CLI minus minimum of the baseline `node -e 0` must not
// exceed 100 ms on the reference machine; sustained >200 ms or 2x the
// baseline counts as a regression to investigate).
//
// Anti-flake design: the minimum of RUNS runs per side (minima, not
// means, so a single loaded moment does not fail the gate) and a
// generous per-run spawn timeout. Reference measurement recorded in
// docs/verification.md (2026-12-08, Windows, Node 26.8.1): CLI minimum
// 108 ms vs baseline minimum 63 ms, ~45-50 ms overhead.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUNS = 7;
const RUN_TIMEOUT_MS = 30_000;
// The documented 100 ms budget is the reference-machine contract. Shared
// GitHub Windows runners (Node 22/24) measured 118-127 ms overhead in run
// 51017287920 while the same tree is ~45-50 ms locally; keep a bounded CI
// allowance so runner noise does not red the gate, while still failing a
// real startup regression above 160 ms.
const REFERENCE_BUDGET_MS = 100;
const CI_BUDGET_MS = 160;
const BUDGET_MS = process.env.CI === 'true' ? CI_BUDGET_MS : REFERENCE_BUDGET_MS;

function minimumRunMs(args, label) {
  let minimum = Infinity;
  for (let i = 0; i < RUNS; i++) {
    const started = performance.now();
    const result = spawnSync(process.execPath, args, {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: RUN_TIMEOUT_MS,
    });
    const elapsed = performance.now() - started;
    assert.equal(result.error, undefined,
      `${label} run ${i + 1} failed to spawn: ${result.error?.message}`);
    assert.equal(result.status, 0,
      `${label} run ${i + 1} exited ${result.status}: ${result.stderr}`);
    minimum = Math.min(minimum, elapsed);
  }
  return minimum;
}

test('CLI startup overhead stays within the startup budget over the node baseline',
  { timeout: 180_000 }, () => {
    const baselineMs = minimumRunMs(['-e', '0'], 'baseline');
    const cliMs = minimumRunMs(['bin/scopegrain.mjs', '--version'], 'cli');
    const overheadMs = cliMs - baselineMs;
    assert.ok(overheadMs <= BUDGET_MS,
      `startup overhead ${overheadMs.toFixed(1)} ms exceeds the ${BUDGET_MS} ms ` +
      `budget (cli min ${cliMs.toFixed(1)} ms - baseline min ` +
      `${baselineMs.toFixed(1)} ms, minima of ${RUNS} runs; method and ` +
      'budget in docs/verification.md, "Latencia de arranque del CLI")');
  });
