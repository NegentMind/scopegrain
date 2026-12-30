// SPDX-License-Identifier: Apache-2.0
// Static contract for the CI/release gates and prepack cost controls.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const pkg = JSON.parse(read('package.json'));

test('verify.yml is reusable and release.yml calls it before publish', () => {
  const verify = read('.github/workflows/verify.yml');
  const release = read('.github/workflows/release.yml');
  assert.match(verify, /^\s*on:\s*$/m);
  assert.match(verify, /workflow_call:/);
  assert.match(release, /uses:\s*\.\/\.github\/workflows\/verify\.yml/);
  assert.match(release, /needs:\s*gates/);
  assert.match(release, /verify-tarball\.mjs/);
  assert.match(verify, /verify-tarball\.mjs/);
});

test('release delegates the full test suite to the reused gates instead of re-running it', () => {
  const release = read('.github/workflows/release.yml');
  assert.doesNotMatch(release, /name:\s*Run complete test suite/);
  assert.doesNotMatch(release, /run:\s*npm test\s*$/m);
  // prepack no longer re-executes the suite inside pack/release.
  assert.doesNotMatch(String(pkg.scripts.prepack), /\bnpm test\b/);
  assert.equal(pkg.scripts.prepack, 'npm run build:viewer');
});

test('verify.yml covers eval, secret scan, repeat de-flake, durability and exceptions', () => {
  const verify = read('.github/workflows/verify.yml');
  assert.match(verify, /test:eval:deterministic/);
  assert.match(verify, /secret-scan\.mjs/);
  assert.match(verify, /for i in 1 2 3 4 5/);
  assert.match(verify, /test:durability/);
  assert.match(verify, /check-exceptions\.mjs/);
  assert.match(verify, /test:coverage:gate/);
});

test('lint/typecheck/docs run in one job rather than four matrix cells', () => {
  const verify = read('.github/workflows/verify.yml');
  const lintJob = verify.slice(verify.indexOf('  lint:'), verify.indexOf('  secret-scan:'));
  assert.match(lintJob, /npm run lint:core/);
  assert.match(lintJob, /npm run lint:suite/);
  assert.match(lintJob, /typecheck:core/);
  assert.match(lintJob, /generate-docs\.mjs --check/);
  const testJob = verify.slice(verify.indexOf('  test:'), verify.indexOf('  repeat:'));
  assert.doesNotMatch(testJob, /npm run lint:core/);
  assert.doesNotMatch(testJob, /npm run typecheck:core/);
  assert.doesNotMatch(testJob, /generate-docs\.mjs --check/);
});

test('test:smoke and pre-push cover the same expanded contract files', () => {
  const prePush = read('.githooks/pre-push.mjs');
  const arrayText = prePush.slice(
    prePush.indexOf('SMOKE_FILES = Object.freeze(['),
    prePush.indexOf(']);', prePush.indexOf('SMOKE_FILES = Object.freeze([')),
  );
  const hookFiles = [...arrayText.matchAll(/'([^']+)'/g)].map((m) => m[1]);
  const smokeTokens = pkg.scripts['test:smoke'].split(/\s+/)
    .filter((token) => token.startsWith('tests/'));
  assert.deepEqual(smokeTokens, hookFiles);
  for (const required of [
    'tests/mcp-stdio.test.mjs',
    'tests/mcp-http-transport.test.mjs',
    'tests/api-config-write.test.mjs',
    'tests/api-data-write.test.mjs',
    'tests/api-global-config-write.test.mjs',
    'tests/api-viewer-contract.test.mjs',
    'tests/view-reload.test.mjs',
    'tests/viewer-build.test.mjs',
  ]) {
    assert.ok(hookFiles.includes(required), `missing from smoke/pre-push: ${required}`);
  }
});

test('lint:suite covers tests, scripts and git hooks', () => {
  const config = read('eslint.config.mjs');
  assert.equal(pkg.scripts['lint:suite'], 'eslint tests scripts .githooks');
  assert.match(config, /tests\/\*\*\/\*\.mjs/);
  assert.match(config, /scripts\/\*\*\/\*\.mjs/);
  assert.match(config, /\.githooks\/\*\.mjs/);
});

test('coverage script and CI gate use include-all over all src plus functions', () => {
  assert.match(pkg.scripts['test:coverage'], /--test-coverage-include="src\/\*\*"/);
  assert.match(pkg.scripts['test:coverage'], /--test-coverage-include-all/);
  assert.equal(pkg.scripts['test:coverage:gate'], 'node scripts/coverage-gate.mjs');
  const gate = read('scripts/coverage-gate.mjs');
  assert.match(gate, /--test-coverage-include-all/);
  assert.match(gate, /--test-coverage-functions=/);
  assert.match(gate, /AREA_FLOORS/);
});

test('deterministic eval script includes the previously unrun suites and excludes golden', () => {
  const script = pkg.scripts['test:eval:deterministic'];
  for (const file of ['scenarios', 'llm-judge', 'paired-protocol', 'benchmark-mini']) {
    assert.match(script, new RegExp(`tests/eval/${file}\\.test\\.mjs`));
  }
  assert.doesNotMatch(script, /golden\.test\.mjs/);
});
