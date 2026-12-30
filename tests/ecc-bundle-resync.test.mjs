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
});
