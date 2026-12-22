// SPDX-License-Identifier: Apache-2.0
// Task 448: programmed (scheduler-invoked) monitoring. `doctor
// --programmed` is the single deterministic invocation that runs doctor
// and journal verify together and returns one typed verdict with
// failures attributed separately from grandfathered legacy warnings;
// `journal verify --programmed` is its standalone form. Both emit one
// stable structured envelope, write a last-run record under
// <paths.state>/programmed/, and map alert-worthy failures to exit 1.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { run } from '../src/cli.mjs';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { classifyDoctorFindings } from '../src/core/doctor.mjs';
import { applyJournaledCreation } from '../src/core/journal.mjs';
import { bindWorkspace, prepareWorkspace } from '../src/core/workspaces.mjs';
import {
  VALID_ANSWERS, cleanup, enrollVantaDBFixture, fakeIO, makeTempDir, writeJson,
} from './helpers.mjs';

function fixture() {
  const dir = makeTempDir('programmed');
  const configRel = 'custom/config.json';
  const answers = { ...VALID_ANSWERS,
    paths: { ...VALID_ANSWERS.paths, state: 'custom/state' } };
  writeJson(dir, configRel, createConfig(dir, answers, {}));
  enrollVantaDBFixture(dir, configRel);
  const ctx = resolveContext({ project: dir, config: configRel });
  const workspace = prepareWorkspace(ctx, {
    areas: [{ key: 'alpha', name: 'Alpha' }, { key: 'beta', name: 'Beta' }],
  });
  applyPlan(dir, [workspace.file]);
  const areaIds = workspace.workspace.areas.map((area) => area.id);
  return { dir, ctx, configRel, bound: bindWorkspace(ctx, { areaIds }),
    a: areaIds[0], state: path.join(dir, 'custom/state') };
}

async function call(args) {
  const io = fakeIO();
  const code = await run(args, io);
  const stdout = io.out.stdout.length
    ? JSON.parse(io.out.stdout.at(-1)) : null;
  const stderr = io.out.stderr.length
    ? JSON.parse(io.out.stderr.at(-1)) : null;
  return { code, stdout, stderr };
}

async function sealedFixture() {
  const f = fixture();
  applyJournaledCreation(f.bound, [{ sourceKind: 'task',
    recordId: 'item', sourceRevision: 0, areaIds: [f.a],
    file: { rel: 'records/item', content: 'item' } }]);
  const checkpoint = await call(['journal', 'checkpoint', '--project', f.dir,
    '--config', f.configRel, '--apply']);
  assert.equal(checkpoint.code, 0, JSON.stringify(checkpoint.stderr));
  return f;
}

function readState(f, name) {
  return JSON.parse(fs.readFileSync(
    path.join(f.state, 'programmed', name), 'utf8'));
}

function readLogLines(f) {
  const text = fs.readFileSync(
    path.join(f.state, 'programmed', 'programmed.jsonl'), 'utf8');
  return text.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

test('classifyDoctorFindings separates failures from grandfathered warnings', () => {
  const classified = classifyDoctorFindings({ checks: [
    { name: 'catalog', ok: false, detail: 'corrupt' },
    { name: 'verification-evidence', ok: false, severity: 'warning',
      detail: 'legacy', legacyUnbound: 2, invalid: [] },
    { name: 'review-independence', ok: false, severity: 'warning',
      detail: 'legacy', legacyUnregistered: 1, invalid: [] },
    { name: 'docs-cli-drift', ok: false, severity: 'warning', detail: 'drift' },
    { name: 'rule-lint', ok: false, severity: 'warning', detail: 'advisory' },
    { name: 'agentshield-diagnostic', ok: false, severity: 'warning',
      detail: 'diagnostic' },
    { name: 'config', ok: true, detail: 'valid' },
  ] });
  assert.deepEqual(classified.failures.map((c) => c.name), ['catalog']);
  assert.deepEqual(classified.grandfatheredWarnings.map((c) => c.name),
    ['verification-evidence', 'review-independence']);
  assert.deepEqual(classified.warnings.map((c) => c.name),
    ['verification-evidence', 'review-independence', 'docs-cli-drift',
      'rule-lint', 'agentshield-diagnostic']);
  assert.deepEqual(classified.informationalWarnings.map((c) => c.name),
    ['verification-evidence', 'review-independence', 'rule-lint',
      'agentshield-diagnostic']);

  // A strict-invalid legacy-named check is a real failure, never
  // grandfathered: it carries no severity:'warning' in the doctor report.
  const strict = classifyDoctorFindings({ checks: [
    { name: 'verification-evidence', ok: false, detail: 'strict bad',
      legacyUnbound: 0, invalid: ['task-1: BROKEN'] },
  ] });
  assert.deepEqual(strict.failures.map((c) => c.name),
    ['verification-evidence']);
  assert.deepEqual(strict.grandfatheredWarnings, []);
});

test('journal verify --programmed: ok envelope, exit 0, last-run state', async () => {
  const f = await sealedFixture();
  try {
    const result = await call(['journal', 'verify', '--project', f.dir,
      '--config', f.configRel, '--programmed']);
    assert.equal(result.code, 0, JSON.stringify(result.stderr));
    const env = result.stdout;
    assert.equal(env.mode, 'programmed');
    assert.equal(env.verb, 'journal verify');
    assert.equal(env.level, 'info');
    assert.equal(env.verdict, 'ok');
    assert.equal(env.exitCode, 0);
    assert.equal(env.journal.ok, true);
    assert.equal(env.journal.signed, true);
    assert.deepEqual(env.journal.failedChecks, []);
    assert.ok(typeof env.at === 'string' && !Number.isNaN(Date.parse(env.at)));

    const last = readState(f, 'journal-verify.json');
    assert.equal(last.verdict, 'ok');
    assert.equal(last.level, 'info');
    const lines = readLogLines(f);
    assert.equal(lines.length, 1);
    assert.equal(lines[0].verb, 'journal verify');
    assert.equal(lines[0].level, 'info');
    assert.equal(lines[0].verdict, 'ok');
  } finally { cleanup(f.dir); }
});

test('journal verify --programmed: induced integrity failure exits 1', async () => {
  const f = await sealedFixture();
  try {
    const checkpoints = path.join(f.state, 'journal', 'checkpoints.jsonl');
    fs.appendFileSync(checkpoints, '{corrupt\n');
    const result = await call(['journal', 'verify', '--project', f.dir,
      '--config', f.configRel, '--programmed']);
    assert.equal(result.code, 1, JSON.stringify(result.stdout));
    const env = result.stdout;
    assert.equal(env.mode, 'programmed');
    assert.equal(env.verdict, 'needs-attention');
    assert.equal(env.level, 'error');
    assert.equal(env.exitCode, 1);
    assert.equal(env.journal.ok, false);
    assert.ok(env.journal.failedChecks.length >= 1,
      'failed journal checks are attributed');
    const last = readState(f, 'journal-verify.json');
    assert.equal(last.verdict, 'needs-attention');
    assert.equal(last.level, 'error');
    assert.deepEqual(
      readLogLines(f).map((line) => line.level), ['error']);
  } finally { cleanup(f.dir); }
});

test('journal verify --programmed: unreachable workspace bind records error envelope', async () => {
  const f = await sealedFixture();
  try {
    // Baseline: a healthy programmed run leaves an 'ok' record, so the
    // failure below must demonstrably overwrite it (never stale-ok).
    const okRun = await call(['journal', 'verify', '--project', f.dir,
      '--config', f.configRel, '--programmed']);
    assert.equal(okRun.code, 0, JSON.stringify(okRun.stderr));
    assert.equal(readState(f, 'journal-verify.json').verdict, 'ok');

    // Remove the enrollment the bind resolves: getWorkspace/bindWorkspace
    // now fail before verifyJournalIntegrity is ever reached.
    fs.rmSync(path.join(f.state, 'workspace.json'));

    const result = await call(['journal', 'verify', '--project', f.dir,
      '--config', f.configRel, '--programmed']);
    assert.equal(result.code, 1, JSON.stringify(result.stderr));
    const env = result.stdout;
    assert.ok(env !== null, 'programmed bind failure keeps an envelope');
    assert.equal(env.mode, 'programmed');
    assert.equal(env.verb, 'journal verify');
    assert.equal(env.level, 'error');
    assert.equal(env.verdict, 'needs-attention');
    assert.equal(env.exitCode, 1);
    assert.equal(env.journal.ok, false);
    assert.equal(env.journal.signed, false);
    assert.deepEqual(env.journal.failedChecks, ['journal-verify-error']);
    assert.equal(env.journal.error.code, 'WORKSPACE_NOT_FOUND');

    const last = readState(f, 'journal-verify.json');
    assert.equal(last.verdict, 'needs-attention');
    assert.equal(last.level, 'error');
    assert.equal(last.journal.error.code, 'WORKSPACE_NOT_FOUND');
    assert.deepEqual(readLogLines(f).map((line) => line.level),
      ['info', 'error']);

    // Usage errors stay envelope-free: unknown flags exit 2 and write
    // no new programmed record.
    const usage = await call(['journal', 'verify', '--project', f.dir,
      '--config', f.configRel, '--programmed', '--bogus-448']);
    assert.equal(usage.code, 2);
    assert.equal(usage.stdout, null);
    assert.equal(usage.stderr.error.code, 'INVALID_ARGS');
    assert.equal(readState(f, 'journal-verify.json').verdict,
      'needs-attention');
    assert.equal(readLogLines(f).length, 2);
  } finally { cleanup(f.dir); }
});

test('doctor --programmed: single invocation covers doctor + journal verify', async () => {
  const f = await sealedFixture();
  try {
    const result = await call(['doctor', '--project', f.dir,
      '--config', f.configRel, '--programmed']);
    const env = result.stdout;
    assert.ok(env !== null, JSON.stringify(result.stderr));
    assert.equal(env.mode, 'programmed');
    assert.equal(env.verb, 'doctor');
    // The single verdict covers both halves of the monitoring pair.
    assert.equal(env.journal.ok, true);
    assert.equal(typeof env.doctor.summary.failures, 'number');
    assert.equal(typeof env.doctor.summary.warnings, 'number');
    assert.ok(Array.isArray(env.doctor.failures));
    assert.ok(Array.isArray(env.doctor.grandfatheredWarnings));
    assert.ok(Array.isArray(env.doctor.informationalWarnings));
    assert.ok(Array.isArray(env.doctor.warnings));
    // Attribution is consistent with the embedded doctor summary: the
    // name lists are deduplicated (one `generated` check per projected
    // file would otherwise repeat hundreds of times), while the exact
    // counts stay in `summary`.
    assert.equal(new Set(env.doctor.failures).size,
      env.doctor.failures.length);
    assert.ok(env.doctor.failures.length <= env.doctor.summary.failures);
    assert.equal(env.doctor.failures.length === 0,
      env.doctor.summary.failures === 0);
    for (const name of env.doctor.grandfatheredWarnings) {
      assert.ok(env.doctor.warnings.includes(name), name);
      assert.ok(env.doctor.informationalWarnings.includes(name), name);
    }
    for (const name of env.doctor.informationalWarnings) {
      assert.ok(env.doctor.warnings.includes(name), name);
    }
    assert.equal(new Set(env.doctor.informationalWarnings).size,
      env.doctor.informationalWarnings.length);
    // One typed verdict + level; exit is driven by level error only.
    assert.ok(['ok', 'needs-attention'].includes(env.verdict));
    if (env.level === 'error') {
      assert.equal(env.verdict, 'needs-attention');
      assert.equal(result.code, 1);
      assert.equal(env.exitCode, 1);
    } else {
      assert.equal(result.code, 0);
      assert.equal(env.exitCode, 0);
    }
    if (env.doctor.summary.failures === 0 && env.doctor.summary.warnings === 0) {
      assert.equal(env.verdict, 'ok');
      assert.equal(env.level, 'info');
    }

    const last = readState(f, 'doctor.json');
    assert.equal(last.verdict, env.verdict);
    assert.equal(last.level, env.level);
    assert.equal(last.verb, 'doctor');
    const lines = readLogLines(f);
    assert.equal(lines.at(-1).verb, 'doctor');
    assert.equal(lines.at(-1).verdict, env.verdict);

    // The recorded state must not trip a later plain doctor run: the
    // programmed artifacts are inert operational state, not findings.
    const plain = await call(['doctor', '--project', f.dir,
      '--config', f.configRel]);
    assert.equal(plain.code, 0);
    assert.equal(plain.stdout.summary.failures,
      env.doctor.summary.failures);
    assert.ok(!plain.stdout.warnings.some((w) => w.includes('programmed')));

    // Non-empty regression check: a real advisory finding
    // (agentshield-diagnostic via missing MCP description on a non-reserved
    // server key) must land in informationalWarnings and warnings without
    // adding any failure.
    writeJson(f.dir, '.mcp.json', {
      mcpServers: { helper: { command: 'node', args: ['helper.mjs'] } },
    });
    const advisory = await call(['doctor', '--project', f.dir,
      '--config', f.configRel, '--programmed']);
    const aEnv = advisory.stdout;
    assert.ok(aEnv !== null, JSON.stringify(advisory.stderr));
    assert.ok(aEnv.doctor.informationalWarnings.length > 0,
      'expected at least one informational warning');
    assert.ok(aEnv.doctor.informationalWarnings.includes('agentshield-diagnostic'));
    assert.ok(aEnv.doctor.warnings.includes('agentshield-diagnostic'));
    assert.deepEqual(aEnv.doctor.failures, env.doctor.failures);
  } finally { cleanup(f.dir); }
});

test('plain doctor and journal verify keep their legacy surfaces', async () => {
  const f = await sealedFixture();
  try {
    const plainDoctor = await call(['doctor', '--project', f.dir,
      '--config', f.configRel]);
    assert.equal(plainDoctor.code, 0);
    assert.equal(plainDoctor.stdout.schemaVersion, 1);
    assert.equal(plainDoctor.stdout.mode, undefined);
    assert.ok(Array.isArray(plainDoctor.stdout.checks));

    const plainVerify = await call(['journal', 'verify', '--project', f.dir,
      '--config', f.configRel]);
    assert.equal(plainVerify.code, 0);
    assert.equal(plainVerify.stdout.ok, true);
    assert.equal(plainVerify.stdout.mode, undefined);
    // Legacy read-only path writes no programmed state.
    assert.ok(!fs.existsSync(path.join(f.state, 'programmed')));
  } finally { cleanup(f.dir); }
});
