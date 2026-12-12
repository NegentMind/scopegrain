// SPDX-License-Identifier: Apache-2.0
// Fixates the executable llm-judge eval contract (task 460):
//   - committed fixtures produce a real run with the deterministic
//     SIMULATED judge declared (never a pass against an imaginary model);
//   - a seeded defect fails exactly one typed check (localized) while the
//     separate policy decision flips to fail (fresh-judge: the judge
//     proposes per check, policy disposes);
//   - an unknown artifact type is not-exercised, never a pass;
//   - exactly one external provider is declared, consistently, between
//     the promptfoo config and the README (no phantom nightly claim).
// Run: node --test tests/eval/llm-judge.test.mjs
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

import {
  JUDGE_DECLARATION,
  decideVerdict,
  evaluateCase,
  judgeSubject,
  loadFixtureSet,
  runEval,
} from '../../eval/llm-judge/run.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
const JUDGE_DIR = path.join(REPO, 'eval', 'llm-judge');
const RUNNER = path.join(JUDGE_DIR, 'run.mjs');

function runRunnerCli(args) {
  return new Promise((resolve) => {
    execFile(process.execPath, [RUNNER, ...args],
      { cwd: REPO, windowsHide: true, encoding: 'utf8' },
      (error, stdout, stderr) => {
        resolve({
          code: error ? (Number.isInteger(error.code) ? error.code : 1) : 0,
          stdout, stderr,
        });
      });
  });
}

test('committed fixtures: real run, simulated judge declared, all pass', async () => {
  const report = await runEval();
  assert.equal(report.judge.kind, 'deterministic-simulated');
  assert.equal(report.judge.model, null,
    'simulated judge must not claim a real model');
  assert.match(report.judge.declaration, /substitutes a model/i);
  assert.match(JUDGE_DECLARATION, /never a pass against a real LLM/i);
  assert.equal(report.summary.cases, 3);
  assert.equal(report.summary.pass, 3);
  assert.equal(report.summary.fail, 0);
  assert.equal(report.summary.mismatches, 0);
  assert.equal(report.decision.verdict, 'pass');
  for (const c of report.cases) {
    assert.equal(c.decision.verdict, 'pass', `${c.id} decision`);
    assert.equal(c.matchesExpected, true, `${c.id} matches declared expected`);
    assert.ok(c.verdict.checks.length >= 4, `${c.id} has typed checks`);
    for (const check of c.verdict.checks) {
      assert.equal(check.status, 'pass', `${c.id}/${check.id}`);
      assert.ok(check.evidence, `${c.id}/${check.id} carries evidence`);
    }
  }
});

test('wave-gate taxonomy rows are present; SAST and mutation are honest not-exercised', async () => {
  const report = await runEval();
  const byId = Object.fromEntries(report.taxonomy.map((r) => [r.id, r]));
  assert.equal(byId['contract-commands'].status, 'pass');
  assert.equal(byId['syntax-parse'].status, 'pass');
  assert.equal(byId['sast'].status, 'not-exercised');
  assert.match(byId['sast'].reason, /no SAST command/i);
  assert.equal(byId['mutation-testing'].status, 'not-exercised');
  assert.match(byId['mutation-testing'].reason, /opt-in/i);
  for (const row of report.taxonomy) {
    assert.ok(['pass', 'fail', 'not-exercised'].includes(row.status), row.id);
    if (row.status === 'not-exercised') assert.ok(row.reason, `${row.id} reason`);
  }
});

test('seeded defect: missing userContext content fails only that check, decision fails', async () => {
  const set = await loadFixtureSet();
  const ctx = set.cases.find((c) => c.artifact === 'context-packet');
  const defective = structuredClone(ctx.subject);
  delete defective.userContext.content;
  const verdict = judgeSubject('context-packet', defective);
  const failed = verdict.checks.filter((c) => c.status === 'fail');
  assert.deepEqual(failed.map((c) => c.id), ['completeness.userContext']);
  assert.match(failed[0].evidence, /userContext\.content/);
  const decision = decideVerdict(verdict.checks);
  assert.equal(decision.verdict, 'fail');
  assert.match(decision.by, /outside the judge/i);
});

test('seeded defect: a workflow resource without id fails only grounding.resourceIds', async () => {
  const set = await loadFixtureSet();
  const wf = set.cases.find((c) => c.artifact === 'workflow-packet');
  const defective = structuredClone(wf.subject);
  delete defective.resources.skills[0].id;
  const verdict = judgeSubject('workflow-packet', defective);
  const failed = verdict.checks.filter((c) => c.status === 'fail');
  assert.deepEqual(failed.map((c) => c.id), ['grounding.resourceIds']);
  assert.equal(decideVerdict(verdict.checks).verdict, 'fail');
});

test('expected mismatch is detected by the harness, not by the judge', async () => {
  const set = await loadFixtureSet();
  const ctx = set.cases.find((c) => c.artifact === 'task-suggest');
  const tampered = structuredClone(ctx);
  tampered.expected.checks['honesty.suggestiveNote'] = 'fail';
  tampered.expected.decision = 'fail';
  const result = evaluateCase(tampered, tampered.subject);
  assert.equal(result.decision.verdict, 'pass', 'judge/policy still pass the subject');
  assert.equal(result.matchesExpected, false);
  assert.ok(result.mismatches.some((m) => m.includes('honesty.suggestiveNote')));
});

test('unknown artifact type is not-exercised and never passes', () => {
  const verdict = judgeSubject('nope-artifact', { anything: true });
  assert.equal(verdict.checks.length, 1);
  assert.equal(verdict.checks[0].status, 'not-exercised');
  assert.equal(decideVerdict(verdict.checks).verdict, 'not-exercised');
});

test('invalid fixture set is rejected: expected must declare every judge check', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'llm-judge-'));
  try {
    fs.writeFileSync(path.join(tmp, 'subject.json'),
      JSON.stringify({ schemaVersion: 1 }));
    fs.writeFileSync(path.join(tmp, 'expected.json'), JSON.stringify({
      schemaVersion: 1,
      cases: [{
        id: 'broken', artifact: 'context-packet', subjectFile: 'subject.json',
        expected: { checks: { 'completeness.instructions': 'pass' }, decision: 'pass' },
      }],
    }));
    await assert.rejects(() => loadFixtureSet(tmp),
      (e) => e.code === 'FIXTURE_INVALID' && /expected checks/.test(e.message));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('CLI: documented command exits 0 with a consumable JSON report', async () => {
  const res = await runRunnerCli([]);
  assert.equal(res.code, 0, res.stderr);
  const report = JSON.parse(res.stdout);
  assert.equal(report.summary.cases, 3);
  assert.equal(report.decision.verdict, 'pass');
});

test('CLI: a defective fixture exits 1 and localizes the failing check', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'llm-judge-'));
  try {
    const set = await loadFixtureSet();
    const ctx = set.cases.find((c) => c.artifact === 'context-packet');
    const defective = structuredClone(ctx.subject);
    delete defective.userContext.content;
    const verdict = judgeSubject('context-packet', defective);
    const checks = Object.fromEntries(
      verdict.checks.map((c) => [c.id, c.status]));
    fs.writeFileSync(path.join(tmp, 'subject.json'), JSON.stringify(defective));
    fs.writeFileSync(path.join(tmp, 'expected.json'), JSON.stringify({
      schemaVersion: 1,
      cases: [{
        id: 'ctx-defective', artifact: 'context-packet',
        subjectFile: 'subject.json',
        expected: { checks, decision: 'fail' },
      }],
    }));
    const res = await runRunnerCli(['--fixtures', tmp]);
    assert.equal(res.code, 1, res.stdout);
    const report = JSON.parse(res.stdout);
    assert.equal(report.cases[0].decision.verdict, 'fail');
    assert.deepEqual(
      report.cases[0].verdict.checks.filter((c) => c.status === 'fail').map((c) => c.id),
      ['completeness.userContext']);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('single declared provider, consistent between promptfoo config and README; no nightly', async () => {
  const config = fs.readFileSync(path.join(JUDGE_DIR, 'promptfooconfig.yaml'), 'utf8');
  const readme = fs.readFileSync(path.join(JUDGE_DIR, 'README.md'), 'utf8');
  const providerIds = [...config.matchAll(/-\s*id:\s*(\S+)/g)].map((m) => m[1]);
  assert.deepEqual(providerIds, ['anthropic:claude-sonnet-4-5']);
  assert.ok(readme.includes('anthropic:claude-sonnet-4-5'),
    'README declares the same single provider');
  assert.ok(!readme.includes('OPENAI_API_KEY'), 'no second phantom provider');
  assert.ok(!config.includes('OPENAI_API_KEY'), 'config pins one provider only');
  assert.ok(readme.includes('node eval/llm-judge/run.mjs'),
    'README documents the executable local command');
  assert.match(readme, /no existe workflow nightly/i,
    'phantom nightly removed and declared');
  assert.match(readme, /deterministic-simulated|juez simulado determinista/i,
    'simulated judge declared in the README');
});
