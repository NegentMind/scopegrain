// SPDX-License-Identifier: Apache-2.0
// B5 context-efficiency measurement contract: the eager index and the session
// packet are measured with the harness's own APIs and estimator, per profile
// and per section, deterministically; the declared ceilings only warn.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  CEILINGS, PROFILES, ceilingWarnings, main, measureIndex, measurePacket,
} from '../eval/benchmarks/context/measure.mjs';
import { bootstrappedCtx, cleanup } from './helpers.mjs';

// A tiny installation catalog: one profile preset file declaring three
// selection profiles, plus a core skill, a core rule and an advanced command.
function catalogFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-ctx-catalog-'));
  const write = (rel, content) => {
    const abs = path.join(root, ...rel.split('/'));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  };
  const profile = {
    schemaVersion: 1,
    id: 'core',
    description: 'Fixture profile.',
    skills: ['alpha'],
    rules: ['safety'],
    references: [],
    activation: 'explicit',
    externalServices: [],
    selection: {
      profiles: {
        minimal: { resources: ['skill/alpha'] },
        core: { tiers: ['core'] },
        full: { tiers: ['core', 'advanced'] },
      },
    },
  };
  write('resources/core/profiles/core.json', JSON.stringify(profile, null, 2));
  write('resources/core/skills/alpha/SKILL.md', '# alpha\n');
  write('resources/core/rules/safety.md', '# safety\n');
  write('resources/advanced/commands/status.md', '# status\n');
  write('resources/manifest.json', JSON.stringify({
    schemaVersion: 1,
    entries: [
      { kind: 'profile', id: 'core', path: 'resources/core/profiles/core.json', description: 'Fixture profile.' },
      { kind: 'skill', id: 'alpha', path: 'resources/core/skills/alpha/SKILL.md', description: 'Alpha skill.' },
      { kind: 'rule', id: 'safety', path: 'resources/core/rules/safety.md', description: 'Safety rule.' },
      { kind: 'command', id: 'status', path: 'resources/advanced/commands/status.md', description: 'Status command.', tier: 'advanced', modes: ['default'] },
    ],
  }, null, 2));
  return root;
}

test('the index is measured per profile and per kind from the projected document', () => {
  const root = catalogFixture();
  try {
    const report = measureIndex({ installRoot: root, budgetTokens: 16000 });
    assert.deepEqual(report.profiles.map((p) => p.profile), [...PROFILES]);
    const byProfile = Object.fromEntries(report.profiles.map((p) => [p.profile, p]));
    assert.ok(byProfile.minimal.unbounded.entries < byProfile.core.unbounded.entries);
    assert.ok(byProfile.core.unbounded.entries < byProfile.full.unbounded.entries);
    assert.ok(byProfile.full.unbounded.estimatedTokens
      > byProfile.minimal.unbounded.estimatedTokens);
    assert.deepEqual(Object.keys(byProfile.full.unbounded.byKind),
      ['command', 'profile', 'rule', 'skill']);
    for (const row of report.profiles) {
      assert.equal(row.bounded.withinBudget, true);
      assert.ok(row.bounded.estimatedTokens > 0);
      assert.equal(row.bodies.onDemand, true);
    }
    // Same inputs, same report: no timestamps, no paths, sorted keys.
    assert.deepEqual(report, measureIndex({ installRoot: root, budgetTokens: 16000 }));
    assert.ok(!JSON.stringify(report).includes(root.replace(/\\/g, '\\\\')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a budget trims the index and an exceeded ceiling is declared, never silent', () => {
  const root = catalogFixture();
  try {
    const tight = measureIndex({ installRoot: root, budgetTokens: 1 });
    for (const row of tight.profiles) {
      assert.equal(row.bounded.withinBudget, false);
      assert.equal(row.bounded.truncated, true);
      assert.ok(row.bounded.entries < row.unbounded.entries);
    }
    const warned = measureIndex({ installRoot: root, indexCeiling: 1 });
    assert.ok(warned.warnings.length >= PROFILES.length);
    assert.match(warned.warnings[0], /exceeds indexTokens=1/);
    assert.deepEqual(ceilingWarnings({ indexTokens: 10, indexCeiling: 10 }), []);
    assert.match(ceilingWarnings({ indexTokens: 11, indexCeiling: 10 })[0],
      /index exceeds indexTokens=10: 11 estTok/);
    assert.match(ceilingWarnings({ intakeTokens: 11, intakeCeiling: 10 })[0],
      /packet exceeds intakeTokens=10: 11 estTok/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('the packet is measured per section and per catalog sub-block', async () => {
  const { dir, ctx } = bootstrappedCtx();
  try {
    const report = await measurePacket({
      project: ctx.projectRoot, profiles: ['core'], intakeCeiling: 1,
    });
    assert.equal(report.profiles.length, 1);
    const row = report.profiles[0];
    assert.equal(row.profile, 'core');
    assert.ok(row.estimatedTokens > 0);
    assert.equal(row.overCeiling, true);
    assert.ok(Object.prototype.hasOwnProperty.call(row.sections, 'catalogBudget'));
    assert.ok(row.sections.catalogBudget > 0);
    assert.equal(row.catalogBudget.index.basis, 'projected-catalog-index');
    assert.ok(row.catalogBudget.index.estimatedTokens > 0);
    assert.ok(row.catalogBudget.entries.total > 0);
    assert.match(report.warnings[0], /packet exceeds intakeTokens=1/);
    // Sections are sorted keys and deterministic for the same project.
    const keys = Object.keys(row.sections);
    assert.deepEqual(keys, [...keys].sort());
    const again = await measurePacket({
      project: ctx.projectRoot, profiles: ['core'], intakeCeiling: 1,
    });
    assert.deepEqual(report, again);
  } finally {
    cleanup(dir);
  }
});

test('the packet refuses a missing project as an input error', async () => {
  await assert.rejects(
    measurePacket({ project: path.join(os.tmpdir(), 'sg-ctx-does-not-exist') }),
    /project directory does not exist/);
});

test('CLI writes the ordered JSON report and skips the packet without a project', async () => {
  const root = catalogFixture();
  const out = path.join(root, 'b5.json');
  try {
    assert.equal(await main(['--catalog', root, '--profiles', 'minimal,core', '--out', out]), 0);
    const report = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.equal(report.benchmark, 'B5-context-efficiency');
    assert.deepEqual(report.ceilings, CEILINGS);
    assert.equal(report.index.profiles.length, 2);
    assert.deepEqual(report.packet, { skipped: 'no --project given' });
    assert.ok(Array.isArray(report.warnings));
    assert.equal(report.estimator, 'utf8-bytes/4');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
