// SPDX-License-Identifier: Apache-2.0
// Versioned pre-push hook (task 441, optional per contract): runs the
// fast smoke suite before a push. SMOKE_FILES mirrors the `test:smoke`
// script in package.json (kept as an explicit list because hooks run
// with argv/shell:false discipline — no npm shim is spawned, which
// matters on win32). Failure is visible and fail-closed: a spawn
// error or a failing test exits non-zero and blocks the push. The
// only bypass is git's one-off `git push --no-verify` (see
// CONTRIBUTING.md); there is no environment-variable skip.
import { spawnSync } from 'node:child_process';

const SMOKE_FILES = Object.freeze([
  'tests/cli.test.mjs',
  'tests/config.test.mjs',
  'tests/paths.test.mjs',
  'tests/tasks.test.mjs',
  'tests/plans.test.mjs',
  'tests/journal.test.mjs',
  'tests/methodology-gates.test.mjs',
  'tests/api-server.test.mjs',
  'tests/mcp.test.mjs',
  'tests/docs-cli-drift.test.mjs',
  'tests/structure.test.mjs',
  'tests/activity.test.mjs',
  'tests/mcp-stdio.test.mjs',
  'tests/mcp-http-transport.test.mjs',
  'tests/api-config-write.test.mjs',
  'tests/api-data-write.test.mjs',
  'tests/api-global-config-write.test.mjs',
  'tests/api-viewer-contract.test.mjs',
  'tests/view-reload.test.mjs',
  'tests/viewer-build.test.mjs',
]);

function failClosed(message) {
  console.error(`pre-push: ${message} (fail-closed: push blocked)`);
  process.exit(1);
}

const rootRun = spawnSync('git', ['rev-parse', '--show-toplevel'], {
  shell: false, encoding: 'utf8',
});
if (rootRun.error) failClosed(`could not run git: ${rootRun.error.message}`);
if (rootRun.status !== 0) {
  failClosed(`git rev-parse failed: ${(rootRun.stderr || '').trim() || rootRun.status}`);
}
const root = rootRun.stdout.trim();

const run = spawnSync(
  process.execPath,
  ['--test', '--test-concurrency=2', ...SMOKE_FILES],
  { cwd: root, shell: false, stdio: 'inherit' },
);
if (run.error) failClosed(`could not run the smoke suite: ${run.error.message}`);
process.exit(run.status ?? 1);
