// SPDX-License-Identifier: Apache-2.0
// Activate the versioned git hooks for this clone (task 441):
// sets core.hooksPath=.githooks via argv-spawned git (shell:false, so
// it works identically on win32) and marks the hook shims executable
// where the platform tracks an exec bit. Idempotent.
//
// Wired as the package.json `prepare` script (`--from-prepare`): a
// plain `npm ci`/`npm install` (without --ignore-scripts) activates
// the hooks automatically. Outside a git worktree (e.g. installing
// from a tarball) --from-prepare warns loudly on stderr and exits 0
// WITHOUT claiming activation — hooks are impossible there and the
// install must not pretend otherwise. Run directly, the same
// situation is a hard failure. If core.hooksPath is already set to a
// DIFFERENT directory this script refuses to overwrite it (visible
// failure): unset or merge it manually first.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HOOKS_PATH = '.githooks';
const HOOK_FILES = ['pre-commit', 'pre-push', 'post-commit'];
const fromPrepare = process.argv.includes('--from-prepare');
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(scriptDir, '..');

function fail(message) {
  console.error(`hooks install: ${message}`);
  process.exit(1);
}

function git(args) {
  const r = spawnSync('git', args, {
    cwd: root, shell: false, encoding: 'utf8',
  });
  if (r.error) fail(`could not run git: ${r.error.message}`);
  return r;
}

if (!fs.existsSync(path.join(scriptDir, 'pre-commit'))) {
  fail(`expected hook shims next to this script in ${scriptDir}`);
}

const top = git(['rev-parse', '--show-toplevel']);
if (top.status !== 0) {
  const detail = (top.stderr || '').trim() || `exit ${top.status}`;
  if (fromPrepare) {
    console.error(`hooks install: WARNING not a git worktree (${detail}); versioned hooks NOT activated. Clone the repository and run: node .githooks/install.mjs`);
    process.exit(0);
  }
  fail(`not a git worktree (${detail}); run this inside a clone, or activate manually with: git config core.hooksPath ${HOOKS_PATH}`);
}

const currentRun = git(['config', '--get', 'core.hooksPath']);
const current = currentRun.status === 0 ? currentRun.stdout.trim() : '';
if (current !== '' && current !== HOOKS_PATH
    && path.resolve(root, current) !== path.resolve(root, HOOKS_PATH)) {
  fail(`core.hooksPath is already set to '${current}'; refusing to overwrite it. Unset it (git config --unset core.hooksPath) or merge manually, then rerun.`);
}

for (const name of HOOK_FILES) {
  try {
    fs.chmodSync(path.join(scriptDir, name), 0o755);
  } catch (e) {
    if (process.platform === 'win32') {
      // No exec-bit semantics on win32 filesystems; Git for Windows
      // runs hook shims through its bundled sh regardless.
      console.error(`hooks install: note: could not chmod ${name} (${e.code || e.message}); Git for Windows runs hooks regardless`);
    } else {
      fail(`could not mark ${name} executable: ${e.message}`);
    }
  }
}

const set = git(['config', 'core.hooksPath', HOOKS_PATH]);
if (set.status !== 0) {
  fail(`git config core.hooksPath failed: ${(set.stderr || '').trim() || set.status}`);
}
const verifyRun = git(['config', '--get', 'core.hooksPath']);
const verify = verifyRun.status === 0 ? verifyRun.stdout.trim() : '';
if (verify !== HOOKS_PATH) {
  fail(`verification failed: core.hooksPath reads '${verify || '(unset)'}' after setting it`);
}
console.log(`hooks install: core.hooksPath=${HOOKS_PATH} (versioned hooks active for this clone)`);
