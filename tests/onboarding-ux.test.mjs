// SPDX-License-Identifier: Apache-2.0
// Tasks f37ebb5b / 0ff34a7f: progressive-disclosure and actionable outputs.
// init appends bounded nextSteps on apply; doctor appends worst-first
// nextSteps built from each non-ok check's fix; help --full makes the
// defaults visible; the quickstart ships a copyable first-task block and
// links the scripted measurement + human protocol, which explicitly states
// a human session is still required.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { run } from '../src/cli.mjs';
import {
  DOCTOR_NEXT_STEPS_MAX, doctorNextSteps, initNextSteps,
} from '../src/cli/onboarding-next-steps.mjs';
import { HELP_BUDGETS, commandHelpResult, COMMAND_SPECS } from '../src/cli/surface.mjs';
import { cleanup, fakeIO, makeTempDir, writeJson, DEFAULT_ANSWERS } from './helpers.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const lastJson = (io) => JSON.parse(io.out.stdout.at(-1));

test('initNextSteps is bounded, ordered and path-free', () => {
  const steps = initNextSteps();
  assert.ok(Array.isArray(steps) && steps.length > 0 && steps.length <= 5);
  assert.deepEqual(steps.map((s) => s.step),
    ['doctor', 'context', 'first-task', 'viewer', 'mcp-surface']);
  for (const s of steps) {
    assert.ok(typeof s.step === 'string' && s.step.length > 0);
    assert.match(s.command, /^scopegrain /);
    assert.ok(!/[A-Za-z]:\\|\/Users\/|\/home\//.test(s.command),
      `next step command leaks a path: ${s.command}`);
    assert.ok(typeof s.why === 'string' && s.why.length > 0);
  }
  // Fresh copies: mutating the result never touches the table.
  steps[0].step = 'mutated';
  assert.equal(initNextSteps()[0].step, 'doctor');
});

test('doctorNextSteps orders failures before warnings and caps the list', () => {
  assert.deepEqual(doctorNextSteps({ status: 'ready', checks: [
    { name: 'config', ok: true },
  ] }), []);
  assert.deepEqual(doctorNextSteps(null), []);
  const synthetic = [
    { name: 'w1', ok: false, severity: 'warning', fix: 'fix w1' },
    { name: 'f1', ok: false, fix: 'fix f1' },
    { name: 'ok1', ok: true },
    { name: 'w2', ok: false, severity: 'warning', fix: 'fix w2' },
    { name: 'f2', ok: false, severity: 'failure' },
  ];
  const steps = doctorNextSteps({ checks: synthetic });
  assert.deepEqual(steps.map((s) => s.check), ['f1', 'f2', 'w1', 'w2']);
  assert.deepEqual(steps.map((s) => s.severity),
    ['failure', 'failure', 'warning', 'warning']);
  assert.equal(steps[0].fix, 'fix f1');
  assert.equal(steps[1].fix, null, 'missing fix is declared, never invented');
  const many = Array.from({ length: 20 }, (_, i) => ({
    name: `w${i}`, ok: false, severity: 'warning', fix: `fix ${i}`,
  }));
  const capped = doctorNextSteps({ checks: many });
  assert.equal(capped.length, DOCTOR_NEXT_STEPS_MAX);
  assert.equal(DOCTOR_NEXT_STEPS_MAX, 8);
});

test('init --apply returns nextSteps and doctor returns actionable nextSteps', async () => {
  const dir = makeTempDir('onboarding-ux');
  try {
    writeJson(dir, 'answers.json', { ...DEFAULT_ANSWERS, hosts: ['devin'] });
    const io = fakeIO();
    assert.equal(await run(['init', '--project', dir, '--answers',
      path.join(dir, 'answers.json'), '--apply'], io), 0,
    JSON.stringify(io.out.stderr));
    const applied = lastJson(io);
    assert.equal(applied.mode, 'applied');
    assert.ok(Array.isArray(applied.nextSteps), 'applied init carries nextSteps');
    assert.deepEqual(applied.nextSteps.map((s) => s.step),
      ['doctor', 'context', 'first-task', 'viewer', 'mcp-surface']);

    // Dry-run previews never carry follow-up commands: nothing was applied.
    const previewIo = fakeIO();
    const previewDir = makeTempDir('onboarding-ux-preview');
    try {
      writeJson(previewDir, 'answers.json', { ...DEFAULT_ANSWERS, hosts: ['devin'] });
      assert.equal(await run(['init', '--project', previewDir, '--answers',
        path.join(previewDir, 'answers.json')], previewIo), 0);
      assert.equal(lastJson(previewIo).nextSteps, undefined);
    } finally { cleanup(previewDir); }

    const docIo = fakeIO();
    assert.equal(await run(['doctor', '--project', dir], docIo), 0,
      JSON.stringify(docIo.out.stderr));
    const report = lastJson(docIo);
    assert.ok(Array.isArray(report.nextSteps), 'doctor carries nextSteps');
    const nonOk = report.checks.filter((c) => c.ok === false);
    assert.equal(report.nextSteps.length, Math.min(nonOk.length, DOCTOR_NEXT_STEPS_MAX));
    for (const step of report.nextSteps) {
      assert.equal(typeof step.check, 'string');
      assert.ok(['failure', 'warning'].includes(step.severity));
      assert.ok(step.fix === null || (typeof step.fix === 'string' && step.fix.length > 0));
    }
    const severities = report.nextSteps.map((s) => s.severity);
    const firstWarning = severities.indexOf('warning');
    if (firstWarning >= 0) {
      assert.ok(severities.slice(firstWarning).every((s) => s === 'warning'),
        'failures must rank before warnings');
    }
  } finally { cleanup(dir); }
});

test('help --full for init and doctor makes defaults and nextSteps visible', () => {
  for (const cmd of ['init', 'doctor']) {
    const full = commandHelpResult(cmd, { full: true });
    assert.equal(full.mode, 'full');
    assert.ok(Array.isArray(full.notes) && full.notes.length > 0, cmd);
    assert.ok(full.notes.some((n) => n.includes('nextSteps')),
      `${cmd} full help must mention nextSteps`);
    const bytes = Buffer.byteLength(JSON.stringify(full, null, 2), 'utf8');
    assert.ok(bytes / 4 <= HELP_BUDGETS.fullVerb,
      `${cmd} full help exceeds its token budget`);
  }
  const initFull = commandHelpResult('init', { full: true });
  assert.match(initFull.output.shape, /nextSteps/);
  assert.ok(initFull.notes.some((n) => n.includes('--defaults')
    && n.includes('answers')), 'init help must make --defaults answers visible');
  for (const flag of ['--defaults', '--answers', '--apply', '--install-hooks',
    '--guided', '--personal']) {
    assert.ok(initFull.flagDetails[flag], `init flag detail missing ${flag}`);
    assert.ok(!initFull.flagDetails[flag].includes('verb-specific flag'),
      `init flag ${flag} has no real detail`);
  }
  const doctorFull = commandHelpResult('doctor', { full: true });
  assert.match(doctorFull.output.shape, /nextSteps/);
  assert.ok(doctorFull.flagDetails['--programmed']
    && !doctorFull.flagDetails['--programmed'].includes('verb-specific flag'));
  assert.ok(Object.hasOwn(COMMAND_SPECS, 'init'));
});

test('quickstart ES/EN ship the copyable block and progressive disclosure', () => {
  const es = read('docs/quickstart.md');
  const en = read('docs/en/quickstart.md');
  for (const [rel, text, anchor] of [
    ['docs/quickstart.md', es, 'internal/onboarding-human-protocol.md'],
    ['docs/en/quickstart.md', en, '../internal/en/onboarding-human-protocol.md'],
  ]) {
    assert.match(text, /Antes de empezar|Before you start/, rel);
    assert.match(text, /divulgaci[oó]n progresiva|progressive disclosure/i, rel);
    assert.ok(text.includes('--tools core'), `${rel} must disclose the core MCP profile`);
    assert.ok(text.includes('nextSteps'), `${rel} must mention nextSteps`);
    assert.ok(text.includes(`(${anchor})`), `${rel} must link the human protocol`);
    assert.ok(text.includes('TASK_ID=$(scopegrain task create'), `${rel} copyable block`);
    // The copyable block removes manual UUID substitution from the happy path.
    const copyStart = text.indexOf('TASK_ID=$(scopegrain task create');
    const copyBlock = text.slice(copyStart, text.indexOf('```', copyStart));
    assert.ok(copyBlock.includes('"$TASK_ID"'));
    assert.ok(!copyBlock.includes('<UUID>'));
    // No PowerShell-only fence (check-doc-claims contract).
    assert.ok(!/```powershell/.test(text), rel);
  }
  // Onboarding ES/EN describe the visible defaults and next step.
  for (const rel of ['docs/onboarding.md', 'docs/en/onboarding.md']) {
    const text = read(rel);
    assert.match(text,
      /Divulgacion progresiva|Progressive disclosure/, rel);
    assert.ok(text.includes('nextSteps'), `${rel} must mention nextSteps`);
    assert.ok(text.includes('--tools core'), `${rel} must disclose the core MCP profile`);
    assert.ok(text.includes('`fix`'), `${rel} must tie doctor nextSteps to fix`);
  }
});

test('scripted measurement artifacts stay honest about the human limit', () => {
  const measureSrc = read('docs/internal/onboarding-measure/measure.mjs');
  assert.ok(measureSrc.includes('SCOPEGRAIN_USER_CONFIG'));
  assert.ok(measureSrc.includes('not-measured'));
  for (const label of ['before', 'after']) {
    const rel = `docs/internal/onboarding-measure/result-${label}.json`;
    const result = JSON.parse(read(rel));
    assert.equal(result.runs.length, 3, `${rel} runs`);
    for (const run of result.runs) {
      assert.equal(run.finalState, 'CLOSE', `${rel} final state`);
      assert.equal(run.finalRevision, 6, `${rel} final revision`);
    }
    assert.match(result.verdict.measurementKind, /not a human/i);
    assert.match(result.verdict.quickstartUnder10Min.human, /not-measured/);
    assert.ok(Array.isArray(result.totals.wallMs.runs)
      && result.totals.wallMs.runs.length === 3, `${rel} repetitions`);
  }
  const after = JSON.parse(read('docs/internal/onboarding-measure/result-after.json'));
  assert.equal(after.contours.initNextSteps?.count, 5);
  assert.ok(after.contours.doctorAfterInitNextSteps !== null);
  const before = JSON.parse(read('docs/internal/onboarding-measure/result-before.json'));
  assert.equal(before.contours.initNextSteps, null);
  assert.equal(before.contours.doctorAfterInitNextSteps, null);
  assert.equal(after.staticInventory.quickstartDisclosure.mentionsCoreProfile, true);
  assert.equal(before.staticInventory.quickstartDisclosure.mentionsCoreProfile, false);
});
