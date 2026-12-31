// SPDX-License-Identifier: Apache-2.0
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BASELINE_REL, STRICT_CONFIG_REL, compareStrictBaseline,
  countByFileAndCode, filterScopedDiagnostics, parseTscDiagnostics,
  patternToRegExp, resolveScopeFiles, scopeMatchers,
} from '../scripts/typecheck-strict-gate.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const readJson = (rel) => JSON.parse(
  fs.readFileSync(path.join(ROOT, rel), 'utf8'));

function listMjsFiles(dir, rel = '') {
  const abs = rel ? path.join(dir, rel) : dir;
  if (!fs.existsSync(abs)) return [];
  const out = [];
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    const childRel = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...listMjsFiles(dir, childRel));
    else if (entry.isFile() && entry.name.endsWith('.mjs')) out.push(childRel);
  }
  return out;
}

test('typecheck:core covers every src/**/*.mjs with checkJs and safe strict flags', () => {
  const config = readJson('tsconfig.core.json');
  assert.equal(config.compilerOptions.allowJs, true);
  assert.equal(config.compilerOptions.checkJs, true);
  assert.ok(Array.isArray(config.include), 'include must be an array');
  assert.ok(config.include.includes('src/**/*.mjs'),
    'tsconfig.core.json must include src/**/*.mjs as a whole tree');

  const includeMatchers = scopeMatchers(config.include);
  const excludeMatchers = scopeMatchers(config.exclude ?? []);
  const sourceFiles = listMjsFiles(ROOT, 'src');
  assert.ok(sourceFiles.length > 0, 'src must contain .mjs modules');
  for (const file of sourceFiles) {
    assert.ok(includeMatchers.some((re) => re.test(file)),
      `${file} is outside tsconfig.core.json include`);
    assert.ok(!excludeMatchers.some((re) => re.test(file)),
      `${file} is excluded from tsconfig.core.json`);
  }

  for (const flag of [
    'strictFunctionTypes', 'strictBindCallApply', 'noImplicitThis',
    'alwaysStrict', 'noImplicitReturns', 'noFallthroughCasesInSwitch',
  ]) {
    assert.equal(config.compilerOptions[flag], true,
      `tsconfig.core.json must keep ${flag} enabled`);
  }
});

test('strict typecheck scope covers the critical core modules', () => {
  const config = readJson(STRICT_CONFIG_REL);
  assert.equal(config.extends, './tsconfig.core.json');
  for (const flag of [
    'strict', 'noImplicitAny', 'strictNullChecks',
    'strictPropertyInitialization', 'useUnknownInCatchVariables',
    'noImplicitReturns', 'noFallthroughCasesInSwitch',
  ]) {
    assert.equal(config.compilerOptions[flag], true,
      `${STRICT_CONFIG_REL} must keep ${flag} enabled`);
  }
  for (const required of [
    'src/core/journal.mjs',
    'src/core/journal/**/*.mjs',
    'src/core/integrity/**/*.mjs',
    'src/core/locks.mjs',
    'src/core/transition.mjs',
    'src/core/tasks.mjs',
    'src/core/evidence.mjs',
  ]) {
    assert.ok(config.include.includes(required),
      `${STRICT_CONFIG_REL} include is missing ${required}`);
  }

  const scopeFiles = resolveScopeFiles(ROOT, config.include);
  for (const requiredFile of [
    'src/core/journal/index.mjs',
    'src/core/journal/telemetry.mjs',
    'src/core/integrity/checkpoints.mjs',
    'src/core/locks.mjs',
    'src/core/transition.mjs',
    'src/core/tasks.mjs',
    'src/core/evidence.mjs',
  ]) {
    assert.ok(scopeFiles.includes(requiredFile),
      `${requiredFile} must be inside the strict scope`);
  }
});

test('strict baseline lists every scoped critical file and well-formed counts', () => {
  const strictConfig = readJson(STRICT_CONFIG_REL);
  const baseline = readJson(BASELINE_REL);
  assert.equal(baseline.schemaVersion, 1);
  assert.equal(baseline.config, STRICT_CONFIG_REL);
  assert.ok(baseline.files && typeof baseline.files === 'object');

  const scopeFiles = resolveScopeFiles(ROOT, strictConfig.include);
  for (const file of scopeFiles) {
    assert.ok(Object.hasOwn(baseline.files, file),
      `${file} is missing from ${BASELINE_REL}; run `
      + '`node scripts/typecheck-strict-gate.mjs --update` and review the debt');
    for (const [code, count] of Object.entries(baseline.files[file])) {
      assert.match(code, /^TS\d+$/, `invalid TS code ${code} in ${BASELINE_REL}`);
      assert.ok(Number.isSafeInteger(count) && count >= 0,
        `invalid count for ${file} ${code} in ${BASELINE_REL}`);
    }
  }
});

test('npm typecheck scripts keep the coverage gate wired', () => {
  const pkg = readJson('package.json');
  assert.ok(pkg.scripts['typecheck:core'].includes('tsc -p tsconfig.core.json'));
  assert.ok(pkg.scripts['typecheck:core']
    .includes('scripts/typecheck-strict-gate.mjs'));
  assert.equal(pkg.scripts['typecheck:strict'],
    'node scripts/typecheck-strict-gate.mjs');
});

test('strict gate helpers filter target diagnostics and detect regressions', () => {
  const include = ['src/core/journal/**/*.mjs', 'src/core/locks.mjs'];
  const matchers = scopeMatchers(include);
  assert.ok(matchers.some((re) => re.test('src/core/locks.mjs')));
  assert.ok(matchers.some((re) => re.test('src/core/journal/index.mjs')));
  assert.ok(matchers.some((re) => re.test('src/core/journal/a/b.mjs')));
  assert.ok(!matchers.some((re) => re.test('src/core/journalx.mjs')));
  assert.equal(patternToRegExp('src/**/*.mjs').test('src/cli.mjs'), true);

  const parsed = parseTscDiagnostics([
    'src/core/locks.mjs(10,2): error TS7006: Parameter x implicitly any.',
    'src/core/other.mjs(1,1): error TS2339: nope.',
    '  continuation line ignored',
    'error TS5083: Cannot read file.',
  ].join('\n'));
  assert.equal(parsed.diagnostics.length, 2);
  assert.equal(parsed.diagnostics[0].code, 'TS7006');
  assert.equal(parsed.diagnostics[1].file, 'src/core/other.mjs');
  assert.deepEqual(parsed.configErrors,
    ['error TS5083: Cannot read file.']);

  const scoped = filterScopedDiagnostics(parsed.diagnostics, include);
  assert.deepEqual(scoped.map((d) => d.file), ['src/core/locks.mjs']);
  const current = countByFileAndCode(scoped);
  assert.deepEqual(current, { 'src/core/locks.mjs': { TS7006: 1 } });

  const baseline = { files: {
    'src/core/locks.mjs': { TS7006: 2 },
    'src/core/journal/index.mjs': {},
  } };
  const clean = compareStrictBaseline({
    scopeFiles: ['src/core/locks.mjs', 'src/core/journal/index.mjs'],
    current, baseline,
  });
  assert.equal(clean.regressions.length, 0);
  assert.deepEqual(clean.missingScope, []);
  assert.equal(clean.improvements.length, 1);

  const regressed = compareStrictBaseline({
    scopeFiles: ['src/core/locks.mjs', 'src/core/journal/index.mjs',
      'src/core/journal/new.mjs'],
    current: {
      'src/core/locks.mjs': { TS7006: 1, TS2339: 1 },
      'src/core/journal/index.mjs': { TS2339: 1 },
    },
    baseline,
  });
  assert.deepEqual(regressed.missingScope, ['src/core/journal/new.mjs']);
  assert.ok(regressed.regressions.some((r) =>
    r.file === 'src/core/locks.mjs' && r.code === 'TS2339'
    && r.reason === 'new-error-code'));
  assert.ok(regressed.regressions.some((r) =>
    r.file === 'src/core/journal/index.mjs' && r.code === 'TS2339'
    && r.reason === 'new-error-code'));
});
