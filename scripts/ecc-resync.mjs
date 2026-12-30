// SPDX-License-Identifier: Apache-2.0
// Offline ECC re-pin/sync rehearsal and planning tool. Never touches the
// network, never auto-updates the pin, never executes snapshot content.
//   node scripts/ecc-resync.mjs --rehearse [--json]
//   node scripts/ecc-resync.mjs --old-snapshot DIR --new-snapshot DIR \
//     --old-pin SHA --new-pin SHA [--target DIR --apply] [--json]
//   node scripts/ecc-resync.mjs --rollback --target DIR [--json]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  applyEccResync, planEccResync, rollbackEccResync,
} from '../src/core/provenance-ecc-sync.mjs';

function parseArgs(argv) {
  const out = {
    mode: 'plan', json: false, rehearse: false, apply: false,
    rollback: false, target: null, oldSnapshot: null, newSnapshot: null,
    oldPin: null, newPin: null, keep: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = () => {
      const v = argv[i + 1];
      if (!v || v.startsWith('--')) {
        console.error(`ecc-resync: ${arg} requires a value`);
        process.exit(2);
      }
      i += 1;
      return v;
    };
    if (arg === '--rehearse') out.rehearse = true;
    else if (arg === '--apply') out.apply = true;
    else if (arg === '--rollback') out.rollback = true;
    else if (arg === '--json') out.json = true;
    else if (arg === '--keep') out.keep = true;
    else if (arg === '--target') out.target = value();
    else if (arg === '--old-snapshot') out.oldSnapshot = value();
    else if (arg === '--new-snapshot') out.newSnapshot = value();
    else if (arg === '--old-pin') out.oldPin = value();
    else if (arg === '--new-pin') out.newPin = value();
    else if (arg === '--help' || arg === '-h') {
      console.log('usage: ecc-resync --rehearse | --rollback --target DIR | '
        + '--old-snapshot DIR --new-snapshot DIR --old-pin SHA --new-pin SHA '
        + '[--target DIR --apply] [--json]');
      process.exit(0);
    } else {
      console.error(`ecc-resync: unknown argument '${arg}'`);
      process.exit(2);
    }
  }
  return out;
}

function writeFixture(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, ...rel.split('/'));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
  }
}

const agentMd = (name, desc = `Agent ${name}.`) =>
  `---\nname: ${name}\ndescription: ${desc}\n---\n\n# ${name}\n\nBody.\n`;
const skillMd = (name, desc = `Skill ${name}.`) =>
  `---\nname: ${name}\ndescription: ${desc}\n---\n\n# ${name}\n\nBody.\n`;

function rehearse() {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'scopegrain-ecc-resync-'));
  const oldSnapshot = path.join(work, 'old');
  const newSnapshot = path.join(work, 'new');
  const target = path.join(work, 'target');
  fs.mkdirSync(oldSnapshot, { recursive: true });
  fs.mkdirSync(newSnapshot, { recursive: true });
  writeFixture(oldSnapshot, {
    'agents/alpha.md': agentMd('alpha'),
    'skills/beta/SKILL.md': skillMd('beta'),
  });
  writeFixture(newSnapshot, {
    'agents/alpha.md': agentMd('alpha', 'Agent alpha updated.'),
    'skills/beta/SKILL.md': skillMd('beta'),
    'skills/gamma/SKILL.md': skillMd('gamma'),
  });
  const oldPin = 'a'.repeat(40);
  const newPin = 'b'.repeat(40);
  try {
    const plan = planEccResync({
      oldSnapshot, newSnapshot, oldPin, newPin,
    });
    const applied = applyEccResync({
      oldSnapshot, newSnapshot, oldPin, newPin, targetDir: target,
    });
    const rolled = rollbackEccResync({ targetDir: target });
    const statePin = JSON.parse(fs.readFileSync(
      path.join(target, 'state', 'pin.json'), 'utf8'));
    return {
      mode: 'rehearsal',
      targetKept: false,
      plan: {
        ok: plan.ok, diff: plan.diff,
        audit: { ok: plan.audit.ok, findings: plan.audit.findings.length },
        entries: plan.entries.count,
        entryDiff: plan.entries.diff,
      },
      applied: applied.applied,
      rollback: rolled,
      restoredPin: statePin.active,
      ok: plan.ok && applied.applied && rolled.ok
        && statePin.active === oldPin,
    };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

function print(report, json) {
  if (json) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  if (report.mode === 'rehearsal') {
    console.log(`ecc-resync rehearsal: ${report.ok ? 'OK' : 'FAIL'}`);
    console.log(`  diff: +${report.plan.diff.added} `
      + `~${report.plan.diff.changed} -${report.plan.diff.removed}`);
    console.log(`  audit ok=${report.plan.audit.ok} `
      + `findings=${report.plan.audit.findings}`);
    console.log(`  entries=${report.plan.entries} `
      + `applied=${report.applied} rollback=${report.rollback.ok} `
      + `restoredPin=${report.restoredPin}`);
    return;
  }
  if (report.mode === 'rollback') {
    console.log(`ecc-resync rollback: ${report.ok ? 'OK' : 'FAIL'} `
      + `digest=${report.restoredDigest}`);
    return;
  }
  if (report.mode === 'apply') {
    console.log(`ecc-resync apply: applied=${report.applied} `
      + `reason=${report.reason ?? 'ok'}`);
    if (report.plan) {
      console.log(`  diff: +${report.plan.diff.added} `
        + `~${report.plan.diff.changed} -${report.plan.diff.removed} `
        + `auditOk=${report.plan.audit.ok}`);
    }
    return;
  }
  console.log(`ecc-resync plan: ok=${report.ok} `
    + `diff: +${report.diff.added} ~${report.diff.changed} `
    + `-${report.diff.removed} entries=${report.entries.count}`);
  for (const finding of report.audit.findings) {
    console.log(`  ${finding.severity} ${finding.code} ${finding.path}: `
      + finding.message);
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.rehearse) {
    const report = rehearse();
    print(report, args.json);
    return report.ok ? 0 : 1;
  }
  if (args.rollback) {
    if (!args.target) {
      console.error('ecc-resync: --rollback requires --target DIR');
      return 2;
    }
    const report = rollbackEccResync({ targetDir: args.target });
    print(report, args.json);
    return report.ok ? 0 : 1;
  }
  for (const field of ['oldSnapshot', 'newSnapshot', 'oldPin', 'newPin']) {
    if (!args[field]) {
      console.error(`ecc-resync: missing --${
        field.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`);
      return 2;
    }
  }
  if (args.apply) {
    if (!args.target) {
      console.error('ecc-resync: --apply requires --target DIR');
      return 2;
    }
    const report = applyEccResync({
      oldSnapshot: args.oldSnapshot, newSnapshot: args.newSnapshot,
      oldPin: args.oldPin, newPin: args.newPin, targetDir: args.target,
    });
    print(report, args.json);
    return report.applied ? 0 : 1;
  }
  const report = planEccResync({
    oldSnapshot: args.oldSnapshot, newSnapshot: args.newSnapshot,
    oldPin: args.oldPin, newPin: args.newPin,
  });
  print(report, args.json);
  return report.ok ? 0 : 1;
}

process.exitCode = main();
