// SPDX-License-Identifier: Apache-2.0
// ECC re-pin/sync rehearsal (task 7abeed09): offline SHA-to-SHA diff,
// changed-only audit, converter re-run, disposable apply and verified
// rollback to the previous pin.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  applyEccResync, auditChangedPaths, diffSnapshots, planEccResync,
  rollbackEccResync,
} from '../src/core/provenance-ecc-sync.mjs';
import { cleanup, makeTempDir, writeFile } from './helpers.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OLD_PIN = 'a'.repeat(40);
const NEW_PIN = 'b'.repeat(40);

const agentMd = (name, desc = `Agent ${name}.`) =>
  `---\nname: ${name}\ndescription: ${desc}\n---\n\n# ${name}\n\nBody.\n`;
const skillMd = (name, desc = `Skill ${name}.`) =>
  `---\nname: ${name}\ndescription: ${desc}\n---\n\n# ${name}\n\nBody.\n`;

function snapshots() {
  const dir = makeTempDir('ecc-resync');
  const oldSnapshot = path.join(dir, 'old');
  const newSnapshot = path.join(dir, 'new');
  writeFile(oldSnapshot, 'agents/alpha.md', agentMd('alpha'));
  writeFile(oldSnapshot, 'skills/beta/SKILL.md', skillMd('beta'));
  writeFile(newSnapshot, 'agents/alpha.md', agentMd('alpha', 'Updated.'));
  writeFile(newSnapshot, 'skills/beta/SKILL.md', skillMd('beta'));
  writeFile(newSnapshot, 'skills/gamma/SKILL.md', skillMd('gamma'));
  return { dir, oldSnapshot, newSnapshot };
}

test('plan diffs two pins, audits changed pieces and re-runs converter', () => {
  const { dir, oldSnapshot, newSnapshot } = snapshots();
  try {
    const diff = diffSnapshots(oldSnapshot, newSnapshot);
    assert.equal(diff.summary.added, 1);
    assert.equal(diff.summary.changed, 1);
    assert.equal(diff.summary.removed, 0);
    const plan = planEccResync({
      oldSnapshot, newSnapshot, oldPin: OLD_PIN, newPin: NEW_PIN,
    });
    assert.equal(plan.ok, true);
    assert.equal(plan.audit.findings.length, 0);
    assert.equal(plan.entries.count, 3);
    assert.deepEqual(plan.entries.diff.added, ['skill/gamma']);
    assert.throws(() => planEccResync({
      oldSnapshot, newSnapshot, oldPin: OLD_PIN, newPin: OLD_PIN,
    }), (e) => e.code === 'INVALID_VALUE');
  } finally { cleanup(dir); }
});

test('changed-only audit flags excluded license, secret-shaped and executable additions', () => {
  const { dir, oldSnapshot, newSnapshot } = snapshots();
  try {
    writeFile(newSnapshot, 'skills/secret-notes/SKILL.md',
      skillMd('secret-notes',
        `api_key = "${'sk-proj-' + 'ABCDEFGHIJKLMNOPQRSTUVWXYZ012345'}"`));
    writeFile(newSnapshot, 'skills/run/SKILL.md', skillMd('run'));
    writeFile(newSnapshot, 'skills/run/scripts/tool.py', 'print(1)\n');
    writeFile(newSnapshot, 'skills/osint-investigation/SKILL.md',
      skillMd('osint'));
    const diff = diffSnapshots(oldSnapshot, newSnapshot);
    const audit = auditChangedPaths({ newRoot: newSnapshot, diff });
    assert.equal(audit.ok, false);
    assert.ok(audit.findings.some((f) => f.code === 'ECC_EXECUTABLE_EXTENSION'
      && f.path === 'skills/run/scripts/tool.py'));
    assert.ok(audit.findings.some((f) => f.code === 'ECC_LICENSE_EXCLUDED'
      && f.path === 'skills/osint-investigation/SKILL.md'));
    assert.ok(audit.findings.some((f) => f.code === 'ECC_SECRET_PATTERN'));
  } finally { cleanup(dir); }
});

test('apply stages the new pin in a disposable target and rollback restores prior bytes', () => {
  const { dir, oldSnapshot, newSnapshot } = snapshots();
  try {
    const target = path.join(dir, 'target');
    const applied = applyEccResync({
      oldSnapshot, newSnapshot, oldPin: OLD_PIN, newPin: NEW_PIN, targetDir: target,
    });
    assert.equal(applied.applied, true);
    assert.equal(applied.plan.ok, true);
    const pinAfter = JSON.parse(fs.readFileSync(
      path.join(target, 'state', 'pin.json'), 'utf8'));
    assert.equal(pinAfter.active, NEW_PIN);
    assert.equal(pinAfter.rollback, OLD_PIN);
    assert.ok(fs.existsSync(path.join(target, 'state', 'last-sync.json')));
    assert.equal(applied.backupDigest, applied.beforeDigest);

    const rolled = rollbackEccResync({ targetDir: target });
    assert.equal(rolled.ok, true);
    assert.equal(rolled.restoredDigest, applied.beforeDigest);
    const pinRestored = JSON.parse(fs.readFileSync(
      path.join(target, 'state', 'pin.json'), 'utf8'));
    assert.equal(pinRestored.active, OLD_PIN);
    assert.equal(fs.existsSync(path.join(target, 'state', 'last-sync.json')),
      false);
  } finally { cleanup(dir); }
});

test('apply refuses audit blockers without writing the new pin', () => {
  const { dir, oldSnapshot, newSnapshot } = snapshots();
  try {
    writeFile(newSnapshot, 'skills/run/scripts/tool.py', 'print(1)\n');
    const target = path.join(dir, 'target');
    const result = applyEccResync({
      oldSnapshot, newSnapshot, oldPin: OLD_PIN, newPin: NEW_PIN, targetDir: target,
    });
    assert.equal(result.applied, false);
    assert.equal(result.reason, 'audit-blockers');
    assert.equal(fs.existsSync(path.join(target, 'state', 'pin.json')), false);
  } finally { cleanup(dir); }
});

test('CLI rehearsal performs sync and verified rollback on a fixture', () => {
  const result = spawnSync(process.execPath, [
    path.join(ROOT, 'scripts', 'ecc-resync.mjs'), '--rehearse', '--json',
  ], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.mode, 'rehearsal');
  assert.equal(report.ok, true);
  assert.equal(report.applied, true);
  assert.equal(report.rollback.ok, true);
  assert.equal(report.restoredPin, OLD_PIN);
  assert.equal(report.targetKept, false);
  assert.equal(report.packsRestored, true);
  assert.equal(report.stagedPackVersion, '0.1.1');
});

test('plan diffs the pack bump and rollback restores the prior pack state', () => {
  const { dir, oldSnapshot, newSnapshot } = snapshots();
  try {
    const plan = planEccResync({
      oldSnapshot, newSnapshot, oldPin: OLD_PIN, newPin: NEW_PIN,
      packVersion: '0.1.1', previousPackVersion: '0.1.0',
    });
    assert.equal(plan.packs.old.version, '0.1.0');
    assert.equal(plan.packs.new.version, '0.1.1');
    assert.equal(plan.packs.new.source.pinnedSha, NEW_PIN);
    assert.equal(plan.packs.old.source.pinnedSha, OLD_PIN);
    assert.deepEqual(plan.packs.diff.added, []);
    assert.deepEqual(plan.packs.diff.removed, []);
    assert.deepEqual(plan.packs.diff.changed, ['ecc-agent', 'ecc-skill']);
    assert.equal(plan.packs.diff.fromVersion, '0.1.0');
    assert.equal(plan.packs.diff.toVersion, '0.1.1');

    const target = path.join(dir, 'target');
    const applied = applyEccResync({
      oldSnapshot, newSnapshot, oldPin: OLD_PIN, newPin: NEW_PIN,
      targetDir: target, packVersion: '0.1.1', previousPackVersion: '0.1.0',
    });
    assert.equal(applied.applied, true);
    const packsDoc = JSON.parse(fs.readFileSync(
      path.join(target, 'state', 'packs.json'), 'utf8'));
    assert.equal(packsDoc.pin, NEW_PIN);
    assert.equal(packsDoc.version, '0.1.1');
    assert.equal(packsDoc.previous.pin, OLD_PIN);
    assert.equal(packsDoc.previous.version, '0.1.0');
    assert.equal(packsDoc.packs.length, 2);

    const rolled = rollbackEccResync({ targetDir: target });
    assert.equal(rolled.ok, true);
    assert.equal(rolled.restoredPin, OLD_PIN);
    assert.equal(fs.existsSync(path.join(target, 'state', 'packs.json')), false);
  } finally { cleanup(dir); }
});

test('apply refuses a mismatched target pin and a second sync rolls back to the previous pin', () => {
  const { dir, oldSnapshot, newSnapshot } = snapshots();
  const target = path.join(dir, 'target');
  const PIN_C = 'c'.repeat(40);
  try {
    applyEccResync({
      oldSnapshot, newSnapshot, oldPin: OLD_PIN, newPin: NEW_PIN,
      targetDir: target,
    });
    const beforeConflict = fs.readFileSync(
      path.join(target, 'state', 'pin.json'), 'utf8');
    assert.throws(() => applyEccResync({
      oldSnapshot, newSnapshot, oldPin: OLD_PIN, newPin: PIN_C,
      targetDir: target,
    }), (e) => e.code === 'CONFLICT');
    assert.equal(fs.readFileSync(
      path.join(target, 'state', 'pin.json'), 'utf8'), beforeConflict);

    const second = applyEccResync({
      oldSnapshot, newSnapshot, oldPin: NEW_PIN, newPin: PIN_C,
      targetDir: target,
    });
    assert.equal(second.applied, true);
    const pinC = JSON.parse(fs.readFileSync(
      path.join(target, 'state', 'pin.json'), 'utf8'));
    assert.equal(pinC.active, PIN_C);
    assert.equal(pinC.rollback, NEW_PIN);

    const rolled = rollbackEccResync({ targetDir: target });
    assert.equal(rolled.ok, true);
    assert.equal(rolled.restoredPin, NEW_PIN);
  } finally { cleanup(dir); }
});

test('CLI plan, apply and rollback work end-to-end on explicit snapshots', () => {
  const { dir, oldSnapshot, newSnapshot } = snapshots();
  const script = path.join(ROOT, 'scripts', 'ecc-resync.mjs');
  const target = path.join(dir, 'target');
  const base = [
    '--old-snapshot', oldSnapshot, '--new-snapshot', newSnapshot,
    '--old-pin', OLD_PIN, '--new-pin', NEW_PIN,
  ];
  try {
    const planRes = spawnSync(process.execPath, [script, ...base, '--json'],
      { encoding: 'utf8' });
    assert.equal(planRes.status, 0, planRes.stderr);
    const plan = JSON.parse(planRes.stdout);
    assert.equal(plan.ok, true);
    assert.equal(plan.packs.diff.toVersion, '0.1.0');

    const applyRes = spawnSync(process.execPath, [
      script, ...base, '--target', target, '--apply',
      '--pack-version', '0.1.1', '--previous-pack-version', '0.1.0', '--json',
    ], { encoding: 'utf8' });
    assert.equal(applyRes.status, 0, applyRes.stderr);
    const applied = JSON.parse(applyRes.stdout);
    assert.equal(applied.applied, true);
    assert.equal(applied.plan.packs.diff.toVersion, '0.1.1');
    assert.equal(JSON.parse(fs.readFileSync(
      path.join(target, 'state', 'pin.json'), 'utf8')).active, NEW_PIN);

    const rollbackRes = spawnSync(process.execPath, [
      script, '--rollback', '--target', target, '--json',
    ], { encoding: 'utf8' });
    assert.equal(rollbackRes.status, 0, rollbackRes.stderr);
    const rolled = JSON.parse(rollbackRes.stdout);
    assert.equal(rolled.ok, true);
    assert.equal(rolled.restoredPin, OLD_PIN);
  } finally { cleanup(dir); }
});

test('CLI bounds human findings output while --json stays complete', () => {
  const { dir, oldSnapshot, newSnapshot } = snapshots();
  const script = path.join(ROOT, 'scripts', 'ecc-resync.mjs');
  const base = [
    '--old-snapshot', oldSnapshot, '--new-snapshot', newSnapshot,
    '--old-pin', OLD_PIN, '--new-pin', NEW_PIN,
  ];
  try {
    for (let i = 0; i < 25; i += 1) {
      writeFile(newSnapshot, `skills/run/scripts/tool-${i}.py`, 'print(1)\n');
    }
    const human = spawnSync(process.execPath, [script, ...base],
      { encoding: 'utf8' });
    assert.equal(human.status, 1);
    const printed = human.stdout.split(/\r?\n/)
      .filter((line) => line.startsWith('  blocker '));
    assert.equal(printed.length, 20);
    assert.match(human.stdout, /\+5 more findings/);

    const json = spawnSync(process.execPath, [script, ...base, '--json'],
      { encoding: 'utf8' });
    assert.equal(json.status, 1);
    assert.equal(JSON.parse(json.stdout).audit.findings.length, 25);
  } finally { cleanup(dir); }
});

test('CLI usage errors exit 2 and domain errors exit 1 without stack traces', () => {
  const script = path.join(ROOT, 'scripts', 'ecc-resync.mjs');
  const missing = spawnSync(process.execPath, [script], { encoding: 'utf8' });
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /missing --old-snapshot/);

  const unknown = spawnSync(process.execPath, [script, '--bogus'],
    { encoding: 'utf8' });
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /unknown argument/);

  const dir = makeTempDir('ecc-resync-cli');
  try {
    const oldSnapshot = path.join(dir, 'old');
    const newSnapshot = path.join(dir, 'new');
    writeFile(oldSnapshot, 'agents/alpha.md', agentMd('alpha'));
    writeFile(newSnapshot, 'agents/alpha.md', agentMd('alpha', 'Updated.'));
    const equal = spawnSync(process.execPath, [
      script, '--old-snapshot', oldSnapshot, '--new-snapshot', newSnapshot,
      '--old-pin', OLD_PIN, '--new-pin', OLD_PIN,
    ], { encoding: 'utf8' });
    assert.equal(equal.status, 1);
    assert.match(equal.stderr, /INVALID_VALUE/);
    assert.doesNotMatch(equal.stderr, /\n\s+at /);

    const rollback = spawnSync(process.execPath, [
      script, '--rollback', '--target', path.join(dir, 'missing'),
    ], { encoding: 'utf8' });
    assert.equal(rollback.status, 1);
    assert.match(rollback.stderr, /NOT_FOUND/);
  } finally { cleanup(dir); }
});

test('rehearsal --keep preserves the disposable fixture for inspection', () => {
  const result = spawnSync(process.execPath, [
    path.join(ROOT, 'scripts', 'ecc-resync.mjs'), '--rehearse', '--keep',
    '--json',
  ], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  try {
    assert.equal(report.ok, true);
    assert.equal(report.targetKept, true);
    assert.ok(report.workDir);
    assert.ok(fs.existsSync(path.join(report.workDir, 'target', 'state',
      'pin.json')));
  } finally {
    if (report.workDir) {
      fs.rmSync(report.workDir, { recursive: true, force: true });
    }
  }
});

test('resync tooling has no network/process imports and never executes snapshot payload', () => {
  const lib = fs.readFileSync(
    path.join(ROOT, 'src', 'core', 'provenance-ecc-sync.mjs'), 'utf8');
  const cli = fs.readFileSync(
    path.join(ROOT, 'scripts', 'ecc-resync.mjs'), 'utf8');
  for (const source of [lib, cli]) {
    assert.doesNotMatch(source,
      /from ['"]node:(?:child_process|http|https|net|tls|dns|dgram)['"]/);
    assert.doesNotMatch(source,
      /\b(?:fetch|spawn|spawnSync|execFile|execFileSync|exec|execSync)\s*\(/);
  }
  const { dir, oldSnapshot, newSnapshot } = snapshots();
  const marker = path.join(dir, 'executed-marker');
  try {
    writeFile(newSnapshot, 'skills/run/scripts/tool.py',
      `open(${JSON.stringify(marker)}, 'w').write('ran')\n`);
    const result = spawnSync(process.execPath, [
      path.join(ROOT, 'scripts', 'ecc-resync.mjs'),
      '--old-snapshot', oldSnapshot, '--new-snapshot', newSnapshot,
      '--old-pin', OLD_PIN, '--new-pin', NEW_PIN,
    ], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stdout, /ECC_EXECUTABLE_EXTENSION/);
    assert.equal(fs.existsSync(marker), false);
  } finally { cleanup(dir); }
});
