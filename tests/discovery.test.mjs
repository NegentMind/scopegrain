// SPDX-License-Identifier: Apache-2.0
// Discovery cases (implementation contract cases 1-5 plus bounds rework).
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { inspectProject } from '../src/discovery/inspect.mjs';
import {
  loadLimits, resetPolicyCaches, validateDiscoveryScanPolicy,
  validateExtraContractPathsPolicy,
} from '../src/core/policy.mjs';
import { investigateProject } from '../src/discovery/semantic.mjs';
import { classifyRisk, parseUnifiedDiff }
  from '../src/discovery/risk-assess.mjs';
import { cmdAssess } from '../src/cli/assess.mjs';
import {
  cleanup, makeTempDir, trySymlink, writeFile, writeJson,
} from './helpers.mjs';

function pkg(dir, rel, extra = {}) {
  writeJson(dir, rel, { name: 'x', ...extra });
}

const REAL_LIMITS = new URL('../policy/operation-limits.json', import.meta.url);

// Same seam as journal-derived-gc.test.mjs: inspectProject reads
// loadLimits() with no policyDir, so the mutated canonical copy is
// substituted at the read seam.
function withLimitsOverride(mutate, fn) {
  const dir = makeTempDir('discovery-limits');
  const fixtureFile = path.join(dir, 'operation-limits.json');
  const doc = JSON.parse(fs.readFileSync(REAL_LIMITS, 'utf8'));
  mutate(doc);
  fs.writeFileSync(fixtureFile, JSON.stringify(doc));
  const open = fs.openSync;
  try {
    fs.openSync = function (file, flags, ...args) {
      return open.call(this,
        String(file).endsWith(`${path.sep}policy${path.sep}operation-limits.json`)
          ? fixtureFile : file,
        flags, ...args);
    };
    resetPolicyCaches();
    return fn();
  } finally {
    fs.openSync = open;
    resetPolicyCaches();
    cleanup(dir);
  }
}

test('node project with spaces and real scripts proposes npm commands', () => {
  const dir = makeTempDir('my proj');
  try {
    pkg(dir, 'package.json', { scripts: { test: 't', lint: 'l', build: 'b', dev: 'no' } });
    writeFile(dir, 'package-lock.json', '{}');
    const r = inspectProject(dir);
    assert.deepEqual(r.stacks.map((s) => s.name), ['node']);
    const cmds = r.commands.map((c) => c.command);
    for (const s of ['test', 'lint', 'build']) {
      assert.ok(cmds.includes(`npm run ${s}`));
    }
    assert.ok(!cmds.includes('npm run dev'));
    assert.ok(r.commands.every((c) => c.approved === false && c.source === 'package.json'));
  } finally { cleanup(dir); }
});

test('monorepo nested package reports its own cwd and pm', () => {
  const dir = makeTempDir('mono repo');
  try {
    pkg(dir, 'packages/a pp/package.json', { scripts: { test: 't' } });
    writeFile(dir, 'packages/a pp/pnpm-lock.yaml', '');
    const r = inspectProject(dir);
    assert.equal(r.commands.length, 1);
    assert.equal(r.commands[0].command, 'pnpm run test');
    assert.equal(r.commands[0].cwd, 'packages/a pp');
  } finally { cleanup(dir); }
});

test('no manifest means no stack; src alone implies nothing', () => {
  const dir = makeTempDir('empty');
  try {
    writeFile(dir, 'src/main.rs', 'fn main() {}\n');
    const r = inspectProject(dir);
    assert.deepEqual(r.stacks, []);
    assert.deepEqual(r.commands, []);
    assert.equal(r.fingerprint.length, 64);
  } finally { cleanup(dir); }
});

test('non-node stacks are recognized without invented commands', () => {
  const dir = makeTempDir('poly');
  try {
    writeFile(dir, 'Cargo.toml', '[package]\nname="x"\n');
    writeFile(dir, 'pyproject.toml', '[project]\nname="x"\n');
    writeFile(dir, 'go.mod', 'module x\n');
    writeFile(dir, 'pom.xml', '<project/>\n');
    writeFile(dir, 'composer.json', '{}');
    writeFile(dir, 'Gemfile', 'source "x"\n');
    writeFile(dir, 'app.csproj', '<Project/>\n');
    const r = inspectProject(dir);
    assert.deepEqual(r.stacks.map((s) => s.name), [
      'dotnet', 'go', 'java', 'php', 'python', 'ruby', 'rust',
    ]);
    assert.deepEqual(r.commands, []);
  } finally { cleanup(dir); }
});

test('malformed, non-object and oversized manifests warn', () => {
  const dir = makeTempDir('bad');
  try {
    writeFile(dir, 'package.json', '{ not json');
    writeFile(dir, 'nullproj/package.json', 'null');
    writeFile(dir, 'arrproj/package.json', '["a"]');
    writeFile(dir, 'big/Cargo.toml', `# ${'x'.repeat(140 * 1024)}`);
    const r = inspectProject(dir);
    const codes = r.warnings.map((w) => w.code);
    assert.ok(codes.includes('MALFORMED_JSON'));
    assert.ok(codes.includes('MANIFEST_TOO_LARGE'));
    assert.equal(codes.filter((c) => c === 'INVALID_MANIFEST').length, 2);
    assert.deepEqual(r.commands, []);
  } finally { cleanup(dir); }
});

test('secrets, node_modules, legacy and hidden dirs are skipped', () => {
  const dir = makeTempDir('guard');
  try {
    writeJson(dir, 'node_modules/pkg/package.json', { name: 'p' });
    writeJson(dir, 'graphify-out/cache/package.json', { name: 'generated' });
    writeJson(dir, 'legacy/old/package.json', { name: 'o' });
    writeJson(dir, '.scopegrain/state/package.json', { name: 's' });
    writeJson(dir, '.scopegrain/state/package.json', { name: 'n' });
    writeFile(dir, '.env', 'SECRET=1\n');
    writeJson(dir, '.hidden/package.json', { name: 'h' });
    pkg(dir, 'real/package.json', { scripts: { test: 't' } });
    writeFile(dir, 'real/package-lock.json', '{}');
    const r = inspectProject(dir);
    const manifests = r.evidence.filter((e) => e.type === 'manifest')
      .map((e) => e.path);
    assert.deepEqual(manifests, ['real/package.json']);
  } finally { cleanup(dir); }
});

test('symlinked directories are never followed', (t) => {
  const dir = makeTempDir('guard-link');
  try {
    const target = makeTempDir('guard-target');
    try {
      writeJson(target, 'package.json', { name: 't' });
      try {
        fs.symlinkSync(target, path.join(dir, 'linked'), 'junction');
      } catch (e) {
        if (['EPERM', 'EACCES', 'ENOTSUP', 'ENOSYS'].includes(e.code)) {
          t.skip(`symlink creation unavailable: ${e.code}`);
          return;
        }
        throw e;
      }
      const r = inspectProject(dir);
      assert.ok(!r.evidence.some((e) => e.path.startsWith('linked')));
    } finally { cleanup(target); }
  } finally { cleanup(dir); }
});

test('fingerprint is deterministic, path-independent, lockfile-sensitive', () => {
  const a = makeTempDir('fp-a');
  const b = makeTempDir('fp-b');
  try {
    const pkgObj = { name: 'x', scripts: { test: 't' } };
    writeJson(a, 'package.json', pkgObj);
    writeJson(b, 'package.json', pkgObj);
    const fa = inspectProject(a).fingerprint;
    assert.equal(fa, inspectProject(b).fingerprint);
    assert.equal(inspectProject(a).fingerprint, fa);
    // Same-size lockfile addition changes the fingerprint via presence.
    writeFile(a, 'package-lock.json', '{}');
    const fa2 = inspectProject(a).fingerprint;
    assert.notEqual(fa2, fa);
    // Swapping lockfile presence (same size) changes it again.
    fs.rmSync(path.join(a, 'package-lock.json'));
    writeFile(a, 'yarn.lock', '{}');
    const fa3 = inspectProject(a).fingerprint;
    assert.notEqual(fa3, fa2);
    // Manifest content change also changes it.
    writeJson(a, 'package.json', { ...pkgObj, version: '2.0.0' });
    assert.notEqual(inspectProject(a).fingerprint, fa3);
  } finally { cleanup(a); cleanup(b); }
});

test('editing instruction files changes the fingerprint (content, not presence)', () => {
  const a = makeTempDir('fp-instr-a');
  const b = makeTempDir('fp-instr-b');
  try {
    writeJson(a, 'package.json', { name: 'x', scripts: { test: 't' } });
    writeFile(a, 'README.md', '# one\n');
    writeFile(a, 'AGENTS.md', 'alpha\n');
    writeFile(a, 'sub/AGENTS.md', 'alpha\n');
    writeJson(b, 'package.json', { name: 'x', scripts: { test: 't' } });
    writeFile(b, 'README.md', '# one\n');
    writeFile(b, 'AGENTS.md', 'alpha\n');
    writeFile(b, 'sub/AGENTS.md', 'alpha\n');
    const fa = inspectProject(a).fingerprint;
    // Path-independent across copies: no mtime or absolute path may leak in.
    assert.equal(inspectProject(b).fingerprint, fa);
    // Same-size edits must still mark the fingerprint changed.
    writeFile(a, 'README.md', '# two\n');
    assert.notEqual(inspectProject(a).fingerprint, fa);
    writeFile(a, 'README.md', '# one\n');
    assert.equal(inspectProject(a).fingerprint, fa);
    // Nested instruction files are owner-authored: content-tracked too.
    writeFile(a, 'sub/AGENTS.md', 'omega\n');
    assert.notEqual(inspectProject(a).fingerprint, fa);
    writeFile(a, 'sub/AGENTS.md', 'alpha\n');
    assert.equal(inspectProject(a).fingerprint, fa);
    // Task 709: root AGENTS.md is content-tracked like every other
    // instruction file (init projects the planned entrypoint bytes
    // into the pinned fingerprint, closing the task-279 exclusion),
    // so a same-size edit moves the fingerprint and restoring the
    // bytes returns it.
    writeFile(a, 'AGENTS.md', 'omega\n');
    const edited = inspectProject(a);
    assert.notEqual(edited.fingerprint, fa);
    assert.ok(edited.evidence.some((e) => e.type === 'instructions'
      && e.path === 'AGENTS.md'));
    writeFile(a, 'AGENTS.md', 'alpha\n');
    assert.equal(inspectProject(a).fingerprint, fa);
    // Root CLAUDE.md is tracked the same way.
    writeFile(a, 'CLAUDE.md', 'alpha\n');
    assert.notEqual(inspectProject(a).fingerprint, fa);
    fs.rmSync(path.join(a, 'CLAUDE.md'));
    assert.equal(inspectProject(a).fingerprint, fa);
    // Removing a content-tracked README changes the fingerprint.
    fs.rmSync(path.join(a, 'README.md'));
    const r = inspectProject(a);
    assert.ok(!r.evidence.some((e) => e.path === 'README.md'));
    assert.notEqual(r.fingerprint, fa);
  } finally { cleanup(a); cleanup(b); }
});

test('projected root entrypoints fingerprint absent files by planned content (709)', () => {
  const dir = makeTempDir('fp-projected');
  try {
    writeJson(dir, 'package.json', { name: 'x', scripts: { test: 't' } });
    const planned = {
      'AGENTS.md': '# planned agents\n',
      'CLAUDE.md': '# planned claude\n',
    };
    const projectedScan = inspectProject(dir,
      { projectedInstructions: planned });
    for (const rel of ['AGENTS.md', 'CLAUDE.md']) {
      assert.ok(projectedScan.evidence.some((e) => e.type === 'instructions'
        && e.path === rel), `${rel} projected as evidence`);
    }
    // Writing the planned bytes makes the plain post-init scan
    // reproduce the projected fingerprint exactly.
    writeFile(dir, 'AGENTS.md', planned['AGENTS.md']);
    writeFile(dir, 'CLAUDE.md', planned['CLAUDE.md']);
    assert.equal(inspectProject(dir).fingerprint,
      projectedScan.fingerprint);
    // Disk wins over projection: an on-disk entrypoint fingerprints
    // by its disk bytes whether or not a projection is supplied.
    writeFile(dir, 'AGENTS.md', '# different on disk\n');
    assert.equal(
      inspectProject(dir, { projectedInstructions: planned }).fingerprint,
      inspectProject(dir).fingerprint);
    assert.notEqual(inspectProject(dir).fingerprint,
      projectedScan.fingerprint);
    // Oversized projection follows the same cap and part shape as a
    // disk read: size/null part plus INSTRUCTIONS_TOO_LARGE, equal to
    // the fingerprint of the same oversized file on disk.
    const big = `# ${'x'.repeat(140 * 1024)}`;
    fs.rmSync(path.join(dir, 'CLAUDE.md'));
    const bigProjected = inspectProject(dir,
      { projectedInstructions: { 'CLAUDE.md': big } });
    assert.ok(bigProjected.warnings.some((w) => w.code === 'INSTRUCTIONS_TOO_LARGE'
      && w.path === 'CLAUDE.md'));
    writeFile(dir, 'CLAUDE.md', big);
    assert.equal(inspectProject(dir).fingerprint, bigProjected.fingerprint);
  } finally { cleanup(dir); }
});

test('oversized instruction file fingerprints by size with a warning', () => {
  const dir = makeTempDir('instr-big');
  try {
    writeFile(dir, 'README.md', `# ${'x'.repeat(140 * 1024)}`);
    const r = inspectProject(dir);
    assert.ok(r.warnings.some((w) => w.code === 'INSTRUCTIONS_TOO_LARGE'
      && w.path === 'README.md'));
    assert.ok(r.evidence.some((e) => e.type === 'instructions'
      && e.path === 'README.md'));
    fs.appendFileSync(path.join(dir, 'README.md'), 'y');
    assert.notEqual(inspectProject(dir).fingerprint, r.fingerprint);
  } finally { cleanup(dir); }
});

test('unreadable instruction file warns and fingerprints without content', () => {
  const dir = makeTempDir('instr-unreadable');
  try {
    writeFile(dir, 'package.json', '{"name":"x"}');
    writeFile(dir, 'README.md', '# hello\n');
    const readable = inspectProject(dir).fingerprint;
    const orig = fs.openSync;
    fs.openSync = (p, f) => {
      if (String(p).endsWith('README.md')) {
        const e = new Error('denied'); e.code = 'EACCES'; throw e;
      }
      return orig(p, f);
    };
    try {
      const r = inspectProject(dir);
      assert.ok(r.warnings.some((w) => w.code === 'INSTRUCTIONS_UNREADABLE'
        && w.path === 'README.md'));
      assert.ok(r.evidence.some((e) => e.type === 'instructions'
        && e.path === 'README.md'));
      assert.notEqual(r.fingerprint, readable);
    } finally {
      fs.openSync = orig;
    }
  } finally { cleanup(dir); }
});

test('declared packageManager wins with a conflict warning', () => {
  const dir = makeTempDir('pm');
  try {
    writeJson(dir, 'package.json', {
      name: 'x', packageManager: 'pnpm@9.0.0', scripts: { test: 't' },
    });
    writeFile(dir, 'package-lock.json', '{}');
    const r = inspectProject(dir);
    assert.equal(r.commands[0].command, 'pnpm run test');
    assert.ok(r.warnings.some((w) => w.code === 'CONTRADICTORY_PM'));
  } finally { cleanup(dir); }
});

test('ambiguous or absent pm signals produce command:null and warnings', () => {
  const dir = makeTempDir('pm2');
  try {
    writeJson(dir, 'multi/package.json', { name: 'm', scripts: { test: 't' } });
    writeFile(dir, 'multi/package-lock.json', '{}');
    writeFile(dir, 'multi/yarn.lock', '');
    writeJson(dir, 'none/package.json', { name: 'n', scripts: { test: 't' } });
    writeJson(dir, 'weird/package.json', {
      name: 'w', packageManager: 'custompm@1', scripts: { test: 't' },
    });
    const r = inspectProject(dir);
    const codes = r.warnings.map((w) => w.code);
    assert.ok(codes.includes('CONTRADICTORY_PM'));
    assert.ok(codes.includes('PACKAGE_MANAGER_UNCONFIRMED'));
    assert.ok(codes.includes('UNKNOWN_PACKAGE_MANAGER'));
    assert.ok(r.commands.length > 0);
    assert.ok(r.commands.every((c) => c.command === null));
  } finally { cleanup(dir); }
});

// Async twin of withLimitsOverride: cmdAssess awaits before it reads
// policy, so the fixture seam must stay installed until the promise
// settles instead of being restored when the sync prefix returns.
async function withLimitsOverrideAsync(mutate, fn) {
  const dir = makeTempDir('discovery-limits-async');
  const fixtureFile = path.join(dir, 'operation-limits.json');
  const doc = JSON.parse(fs.readFileSync(REAL_LIMITS, 'utf8'));
  mutate(doc);
  fs.writeFileSync(fixtureFile, JSON.stringify(doc));
  const open = fs.openSync;
  try {
    fs.openSync = function (file, flags, ...args) {
      return open.call(this,
        String(file).endsWith(`${path.sep}policy${path.sep}operation-limits.json`)
          ? fixtureFile : file,
        flags, ...args);
    };
    resetPolicyCaches();
    return await fn();
  } finally {
    fs.openSync = open;
    resetPolicyCaches();
    cleanup(dir);
  }
}

function manifestDiffFile(dir) {
  const file = path.join(dir, 'change.patch');
  fs.writeFileSync(file, [
    'diff --git a/resources/manifest.json b/resources/manifest.json',
    '--- a/resources/manifest.json',
    '+++ b/resources/manifest.json',
    '@@ -1,1 +1,2 @@',
    ' ctx',
    '+{}',
  ].join('\n') + '\n');
  return file;
}

// Task 708: closed additive policy lane for caller-declared contract
// paths, wired into cmdAssess. Absence keeps the historical empty
// default; a present-but-invalid value fails closed POLICY_MALFORMED
// at the loader (and again at the assess caller frontier) — a typo
// must never silently downgrade public-contract/high to medium.
test('canonical extraContractPaths declares resources/manifest.json; absent tolerated, invalid fails closed', () => {
  resetPolicyCaches();
  assert.deepEqual(loadLimits().extraContractPaths,
    ['resources/manifest.json']);
  assert.deepEqual(validateExtraContractPathsPolicy(undefined), [],
    'absent extraContractPaths yields the historical empty default');
  assert.deepEqual(
    validateExtraContractPathsPolicy(['a.json', 'b/c.json']),
    ['a.json', 'b/c.json']);
  assert.throws(() => validateExtraContractPathsPolicy('a.json'),
    (e) => e.code === 'POLICY_MALFORMED');
  const dir = makeTempDir('extraContractPaths-policy');
  const policyDir = path.join(dir, 'policy');
  fs.mkdirSync(policyDir, { recursive: true });
  const doc = JSON.parse(fs.readFileSync(REAL_LIMITS, 'utf8'));
  const write = (mut) => {
    const d = JSON.parse(JSON.stringify(doc));
    mut(d);
    fs.writeFileSync(path.join(policyDir, 'operation-limits.json'),
      JSON.stringify(d));
    resetPolicyCaches();
  };
  try {
    write((d) => { delete d.extraContractPaths; });
    assert.equal(loadLimits({ policyDir }).extraContractPaths, undefined,
      'absent extraContractPaths stays a supported legacy shape (empty default)');
    write((d) => { d.extraContractPaths = ['a/b.json', 'c.json']; });
    assert.deepEqual(loadLimits({ policyDir }).extraContractPaths,
      ['a/b.json', 'c.json']);
    write((d) => { d.extraContractPaths = []; });
    assert.deepEqual(loadLimits({ policyDir }).extraContractPaths, []);
    for (const bad of [
      'resources/manifest.json', 42, null, {}, true,
      [''], ['   '], [' a.json'], ['a.json '], [42], [null], [['a.json']],
      ['a.json', 'a.json'],
    ]) {
      write((d) => { d.extraContractPaths = bad; });
      assert.throws(() => loadLimits({ policyDir }),
        (e) => e.code === 'POLICY_MALFORMED',
        `extraContractPaths ${JSON.stringify(bad)} must fail closed`);
    }
    resetPolicyCaches();
    assert.deepEqual(loadLimits().extraContractPaths,
      ['resources/manifest.json']);
  } finally {
    resetPolicyCaches();
    cleanup(dir);
  }
});

test('cmdAssess classifies resources/manifest.json public-contract/high via canonical policy', async () => {
  const dir = makeTempDir('assess-contract-paths');
  try {
    const r = await cmdAssess({ '--input': manifestDiffFile(dir) });
    assert.equal(r.risk, 'high');
    assert.ok(r.reasons.some((x) => x.signal === 'public-contract'
      && x.path === 'resources/manifest.json'));
    assert.equal(r.discrepancy, null);
  } finally { cleanup(dir); }
});

test('cmdAssess without extraContractPaths key stays medium (generic project)', async () => {
  const dir = makeTempDir('assess-no-contract-paths');
  try {
    const file = manifestDiffFile(dir);
    await withLimitsOverrideAsync(
      (d) => { delete d.extraContractPaths; },
      async () => {
        const r = await cmdAssess({ '--input': file });
        assert.equal(r.risk, 'medium');
        assert.ok(!r.reasons.some((x) => x.signal === 'public-contract'));
      });
  } finally { cleanup(dir); }
});

test('cmdAssess with malformed extraContractPaths fails POLICY_MALFORMED, never medium', async () => {
  const dir = makeTempDir('assess-bad-contract-paths');
  try {
    const file = manifestDiffFile(dir);
    for (const bad of [
      'resources/manifest.json', ['resources/manifest.json', 'resources/manifest.json'],
      [''], [42], null,
    ]) {
      await withLimitsOverrideAsync(
        (d) => { d.extraContractPaths = bad; },
        async () => {
          await assert.rejects(cmdAssess({ '--input': file }),
            (e) => e.code === 'POLICY_MALFORMED',
            `extraContractPaths ${JSON.stringify(bad)} must fail closed at assess`);
        });
    }
  } finally { cleanup(dir); }
});

test('depth limit warns as partial, entries budget truncates', () => {
  withLimitsOverride((d) => { d.discoveryScan = { maxDepth: 4, maxEntries: 1000 }; }, () => {
    const dir = makeTempDir('deep');
    try {
      writeJson(dir, 'a/b/c/d/e/package.json', { name: 'deep' });
      const r = inspectProject(dir);
      assert.ok(r.warnings.some((w) => w.code === 'SCAN_PARTIAL_DEPTH'));
      assert.ok(!r.evidence.some((e2) => e2.path.includes('e/package.json')));
      const flat = makeTempDir('many');
      try {
        for (let i = 0; i < 1005; i++) writeFile(flat, `f${String(i).padStart(4, '0')}.txt`, 'x');
        const r2 = inspectProject(flat);
        assert.ok(r2.warnings.some((w) => w.code === 'SCAN_TRUNCATED'));
      } finally { cleanup(flat); }
    } finally { cleanup(dir); }
  });
});

test('global entry budget never exceeds 1000; queued dirs stay unvisited', () => {
  withLimitsOverride((d) => { d.discoveryScan = { maxDepth: 4, maxEntries: 1000 }; }, () => {
    const dir = makeTempDir('over-budget');
    try {
      for (let i = 0; i < 1100; i++) {
        writeFile(dir, `f${String(i).padStart(4, '0')}.csproj`, '<Project/>\n');
      }
      const r = inspectProject(dir);
      assert.ok(r.evidence.length <= 1000);
      assert.ok(r.warnings.some((w) => w.code === 'SCAN_TRUNCATED'));
    } finally { cleanup(dir); }
  });
});

test('shipped discoveryScan policy is 8/5000, fallback defaults 4/1000; absent tolerated, invalid fails closed', () => {
  resetPolicyCaches();
  assert.deepEqual(loadLimits().discoveryScan, { maxDepth: 8, maxEntries: 5000 });
  assert.deepEqual(validateDiscoveryScanPolicy(undefined),
    { maxDepth: 4, maxEntries: 1000 });
  const dir = makeTempDir('discoveryScan-policy');
  const policyDir = path.join(dir, 'policy');
  fs.mkdirSync(policyDir, { recursive: true });
  const doc = JSON.parse(fs.readFileSync(REAL_LIMITS, 'utf8'));
  const write = (mut) => {
    const d = JSON.parse(JSON.stringify(doc));
    mut(d);
    fs.writeFileSync(path.join(policyDir, 'operation-limits.json'),
      JSON.stringify(d));
    resetPolicyCaches();
  };
  try {
    write((d) => { delete d.discoveryScan; });
    assert.equal(loadLimits({ policyDir }).discoveryScan, undefined,
      'absent discoveryScan stays a supported legacy shape (defaults apply)');
    write((d) => { d.discoveryScan = { maxDepth: 2, maxEntries: 50 }; });
    assert.deepEqual(loadLimits({ policyDir }).discoveryScan,
      { maxDepth: 2, maxEntries: 50 });
    for (const bad of [
      { maxDepth: 0 }, { maxDepth: -1 }, { maxDepth: 1.5 },
      { maxDepth: '4' }, { maxDepth: null }, { maxDepth: true },
      { maxEntries: 0 }, { maxEntries: -5 }, { maxEntries: 1000.5 },
      { maxEntries: '1000' }, { unknownKey: 1 }, [], 'garbage', null,
    ]) {
      write((d) => { d.discoveryScan = bad; });
      assert.throws(() => loadLimits({ policyDir }),
        (e) => e.code === 'POLICY_MALFORMED',
        `discoveryScan ${JSON.stringify(bad)} must fail closed`);
    }
    resetPolicyCaches();
    assert.deepEqual(loadLimits().discoveryScan, { maxDepth: 8, maxEntries: 5000 });
  } finally {
    resetPolicyCaches();
    cleanup(dir);
  }
});

test('inspectProject honors discoveryScan maxDepth and maxEntries from policy', () => {
  const dir = makeTempDir('scan-limits');
  try {
    writeJson(dir, 'a/package.json', { name: 'a' });
    writeJson(dir, 'a/b/package.json', { name: 'b' });
    withLimitsOverride(
      (d) => { d.discoveryScan = { maxDepth: 1, maxEntries: 1000 }; },
      () => {
        const r = inspectProject(dir);
        assert.ok(r.evidence.some((e) => e.path === 'a/package.json'));
        assert.ok(!r.evidence.some((e) => e.path === 'a/b/package.json'));
        assert.ok(r.warnings.some((w) => w.code === 'SCAN_PARTIAL_DEPTH'));
      });
    const flat = makeTempDir('scan-limits-flat');
    try {
      for (let i = 0; i < 5; i++) {
        writeFile(flat, `f${i}.csproj`, '<Project/>\n');
      }
      withLimitsOverride(
        (d) => { d.discoveryScan = { maxDepth: 4, maxEntries: 3 }; },
        () => {
          const r = inspectProject(flat);
          assert.ok(r.evidence.length <= 3);
          assert.ok(r.warnings.some((w) => w.code === 'SCAN_TRUNCATED'));
        });
      // An invalid block refuses typed before any scan result is produced.
      withLimitsOverride(
        (d) => { d.discoveryScan = { maxDepth: 0 }; },
        () => {
          assert.throws(() => inspectProject(flat),
            (e) => e.code === 'POLICY_MALFORMED');
        });
    } finally { cleanup(flat); }
  } finally { cleanup(dir); }
});

test('readDirBounded: exact max is not truncated, one more is', async () => {
  const { readDirBounded } = await import('../src/core/fsx.mjs');
  const dir = makeTempDir('bounded-dir');
  try {
    for (let i = 0; i < 5; i++) writeFile(dir, `f${i}.txt`, 'x');
    assert.equal(readDirBounded(dir, 5).truncated, false);
    assert.equal(readDirBounded(dir, 5).entries.length, 5);
    const limited = readDirBounded(dir, 4);
    assert.equal(limited.entries.length, 4);
    assert.equal(limited.truncated, true);
  } finally { cleanup(dir); }
});

test('unreadable directory produces a warning, not a crash', () => {
  const dir = makeTempDir('unread');
  try {
    writeFile(dir, 'blocked/x.txt', 'x');
    const orig = fs.opendirSync;
    fs.opendirSync = (p, o) => {
      if (String(p).endsWith('blocked')) {
        const e = new Error('denied'); e.code = 'EACCES'; throw e;
      }
      return orig(p, o);
    };
    try {
      const r = inspectProject(dir);
      assert.ok(r.warnings.some((w) => w.code === 'DIR_UNREADABLE'));
    } finally {
      fs.opendirSync = orig;
    }
  } finally { cleanup(dir); }
});

test('unreadable manifest produces a warning, not a crash', () => {
  const dir = makeTempDir('unread-m');
  try {
    writeFile(dir, 'Cargo.toml', '[package]\nname="x"\n');
    const orig = fs.openSync;
    fs.openSync = (p, f) => {
      if (String(p).endsWith('Cargo.toml')) {
        const e = new Error('denied'); e.code = 'EACCES'; throw e;
      }
      return orig(p, f);
    };
    try {
      const r = inspectProject(dir);
      assert.ok(r.warnings.some((w) => w.code === 'MANIFEST_UNREADABLE'));
    } finally {
      fs.openSync = orig;
    }
  } finally { cleanup(dir); }
});

// --- risk classification: lockfiles ---------------------------------------

// Minimal unified diff for one file: one context line keeps the declared
// hunk counts honest (an overstated hunk is treated as malformed).
function fileDiff(rel, added = ['x']) {
  return [
    `diff --git a/${rel} b/${rel}`,
    `--- a/${rel}`, `+++ b/${rel}`,
    `@@ -1,1 +1,${added.length + 1} @@`,
    ' ctx',
    ...added.map((a) => `+${a}`),
  ].join('\n');
}

test('lockfile-only diff is supply-chain evidence, not an empty tier', () => {
  for (const rel of ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock',
    'Cargo.lock', 'go.sum', 'poetry.lock', 'Pipfile.lock']) {
    const r = classifyRisk(parseUnifiedDiff(fileDiff(rel)));
    assert.ok(r.reasons.some((x) => x.signal === 'supply-chain'
      && x.path === rel), `${rel} must carry supply-chain evidence`);
    // A resolved dependency graph is not a public-contract change, and
    // routine lockfile churn must not be inflated to HIGH.
    assert.ok(!r.reasons.some((x) => x.signal === 'public-contract'), rel);
    assert.equal(r.risk, 'medium', rel);
  }
  // The manifest itself stays the public-contract signal.
  const pkg = classifyRisk(parseUnifiedDiff(fileDiff('package.json')));
  assert.equal(pkg.risk, 'high');
  assert.ok(pkg.reasons.some((x) => x.signal === 'public-contract'));
});

// --- semantic investigation: go and monorepo member roots -----------------

test('go.mod declares the built-in go test runner', () => {
  const dir = makeTempDir('go-proj');
  try {
    writeFile(dir, 'go.mod', 'module example.com/x\n\ngo 1.22\n');
    const inv = investigateProject(dir);
    assert.ok(inv.stacks.some((s) => s.name === 'go'));
    const fw = inv.test.frameworks.find((f) => f.name === 'go-test');
    assert.ok(fw && fw.evidence.includes('go.mod'));
    assert.ok(!inv.unknowns.some(
      (u) => u.code === 'INVESTIGATION_NO_TEST_FRAMEWORK'));
  } finally { cleanup(dir); }
});

test('monorepo member roots are probed for test and CI configs', () => {
  const dir = makeTempDir('mono-member');
  try {
    writeJson(dir, 'package.json', {
      name: 'root', workspaces: ['packages/*'],
    });
    writeJson(dir, 'packages/web/package.json', { name: 'web' });
    writeFile(dir, 'packages/web/vitest.config.ts', 'export default {}\n');
    writeFile(dir, 'packages/web/.gitlab-ci.yml', 'stages: []\n');
    const inv = investigateProject(dir);
    const fw = inv.test.frameworks.find((f) => f.name === 'vitest');
    assert.ok(fw && fw.evidence.includes('packages/web/vitest.config.ts'));
    assert.ok(inv.ci.providers.some((p) => p.name === 'gitlab-ci'
      && p.path === 'packages/web/.gitlab-ci.yml'));
    // The false negatives the root-only probes produced must be gone.
    const codes = inv.unknowns.map((u) => u.code);
    assert.ok(!codes.includes('INVESTIGATION_NO_TEST_FRAMEWORK'));
    assert.ok(!codes.includes('INVESTIGATION_NO_CI'));
  } finally { cleanup(dir); }
});
