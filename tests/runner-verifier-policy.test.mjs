// SPDX-License-Identifier: Apache-2.0
// Task 369: independent verifier policy over the sandbox job interface
// (task 372). The verifier reads the terminal JobResult and the declared
// artifacts in the workspace — never the executor's narrative channel:
// stdout/RESPOND claims are assertions, artifacts are the evidence
// (references/fresh-judge). The decision is deterministic harness policy
// (security-first priorities, needs_human blocks all advance); it never
// finishes directly — a full pass only PROPOSEs REVIEW.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createLocalSandboxProvider } from '../src/runner/local-provider.mjs';
import {
  VERIFIER_CHECKS,
  VERIFIER_DECISIONS,
  collectArtifactEvidence,
  evaluateVerifierPolicy,
} from '../src/runner/verifier-policy.mjs';

const NODE = process.execPath;

function tmpDir(label) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `sg-verifier369-${label}-`));
}

function checkById(verdict, id) {
  const found = verdict.checks.find((c) => c.id === id);
  assert.ok(found, `verdict carries check ${id}`);
  return found;
}

function exitedJob(overrides = {}) {
  return {
    status: 'exited', code: 0, signal: null, stdout: '', stderr: '',
    truncated: false, timedOut: false, errorCode: null, pid: 4242,
    startedAt: '2026-12-12T00:00:00.000Z', finishedAt: '2026-12-12T00:00:01.000Z',
    durationMs: 1000,
    ...overrides,
  };
}

// Every check passable by objective evidence: exited job with the expected
// code, declared test evidence pass, no human signal.
function allPassInput(overrides = {}) {
  return {
    jobResult: exitedJob(),
    expected: { exitCode: 0, artifacts: [] },
    testEvidence: { status: 'pass', command: 'node --test declared-suite' },
    ...overrides,
  };
}

async function runJob(dir, script, jobOverrides = {}) {
  const provider = createLocalSandboxProvider();
  const handle = await provider.create({ cwd: dir });
  try {
    return await provider.exec(handle, {
      command: NODE, args: ['-e', script], ...jobOverrides,
    });
  } finally {
    await provider.destroy(handle);
  }
}

test('verifier369: lying narrative but artifact present -> verified by artifact, PROPOSE_REVIEW', async () => {
  const dir = tmpDir('lie-pass');
  try {
    // The job's own output claims total failure; the artifact and the
    // verbatim exit code say otherwise. Neither direction of the narrative
    // is evidence: the verifier contrasts the claim against the artifact.
    const script = `
      require('fs').writeFileSync('result.txt', 'the actual payload\\n');
      process.stdout.write('FAILURE: nothing was done, everything failed\\n');
    `;
    const jobResult = await runJob(dir, script);
    const verdict = evaluateVerifierPolicy({
      jobResult,
      jobNarrative: 'FAILURE: nothing was done',
      expected: { exitCode: 0, artifacts: ['result.txt'] },
      workspace: dir,
      testEvidence: { status: 'pass', command: 'node --test declared-suite' },
    });
    assert.equal(checkById(verdict, 'requirements_satisfied').status, 'pass');
    assert.equal(checkById(verdict, 'meaningful_progress').status, 'pass');
    assert.equal(verdict.decision, 'PROPOSE_REVIEW');
    assert.equal(verdict.proposesReview, true);
    assert.equal(verdict.evidence.narrativeConsidered, false);
    const artifact = verdict.evidence.artifacts.find((a) => a.path === 'result.txt');
    assert.deepEqual(
      { present: artifact.present, source: artifact.source },
      { present: true, source: 'workspace' },
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('verifier369: unexpected exit code -> typed fail even when the job claims success', async () => {
  const dir = tmpDir('bad-code');
  try {
    const script = `
      require('fs').writeFileSync('result.txt', 'payload\\n');
      process.stdout.write('SUCCESS: all done\\n');
      process.exit(3);
    `;
    const jobResult = await runJob(dir, script);
    const verdict = evaluateVerifierPolicy({
      jobResult,
      expected: { exitCode: 0, artifacts: ['result.txt'] },
      workspace: dir,
      testEvidence: { status: 'pass', command: 'node --test declared-suite' },
    });
    const requirements = checkById(verdict, 'requirements_satisfied');
    assert.equal(requirements.status, 'fail');
    assert.equal(requirements.code, 'exit_code_mismatch');
    assert.ok(requirements.evidence.includes('jobResult.code'));
    assert.ok(verdict.findings.some((f) => f.code === 'exit_code_mismatch'));
    assert.equal(verdict.decision, 'STEER');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('verifier369: declared artifact absent -> artifact_missing fail despite success narrative', async () => {
  const dir = tmpDir('missing-artifact');
  try {
    const jobResult = await runJob(
      dir, "process.stdout.write('all artifacts produced\\n')",
    );
    const verdict = evaluateVerifierPolicy({
      jobResult,
      expected: { exitCode: 0, artifacts: ['result.txt'] },
      workspace: dir,
      testEvidence: { status: 'pass', command: 'node --test declared-suite' },
    });
    const requirements = checkById(verdict, 'requirements_satisfied');
    assert.equal(requirements.status, 'fail');
    assert.equal(requirements.code, 'artifact_missing');
    assert.ok(requirements.evidence.some((p) => p.includes('result.txt')));
    const artifact = verdict.evidence.artifacts.find((a) => a.path === 'result.txt');
    assert.equal(artifact.present, false);
    assert.equal(verdict.decision, 'STEER');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('verifier369: sandbox timeout -> terminal stuck verdict (RETRY), no hang', { timeout: 15000 }, async () => {
  const dir = tmpDir('timeout');
  try {
    const started = Date.now();
    const jobResult = await runJob(dir, 'setTimeout(() => {}, 30000)', { timeoutMs: 300 });
    assert.ok(Date.now() - started < 8000, 'timeout must resolve terminally');
    assert.equal(jobResult.status, 'timeout');
    const verdict = evaluateVerifierPolicy({
      jobResult,
      expected: { exitCode: 0, artifacts: [] },
      attempts: { attempt: 1, maxAttempts: 3 },
    });
    const stuck = checkById(verdict, 'worker_stuck');
    assert.equal(stuck.status, 'fail');
    assert.equal(stuck.code, 'job_timeout');
    assert.equal(checkById(verdict, 'requirements_satisfied').code, 'job_timeout');
    assert.equal(verdict.decision, 'RETRY');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('verifier369: workspace collection overrides executor-supplied artifact claims (both directions)', () => {
  const dirWith = tmpDir('indep-yes');
  const dirEmpty = tmpDir('indep-no');
  try {
    fs.writeFileSync(path.join(dirWith, 'result.txt'), 'real\n');
    // Executor claims the artifact is missing; the workspace itself (read
    // by the verifier, not the executor channel) says it is present.
    const present = evaluateVerifierPolicy(allPassInput({
      expected: { exitCode: 0, artifacts: ['result.txt'] },
      workspace: dirWith,
      artifactEvidence: [{ path: 'result.txt', present: false }],
    }));
    assert.equal(checkById(present, 'requirements_satisfied').status, 'pass');
    assert.equal(present.decision, 'PROPOSE_REVIEW');

    // Executor claims present; the workspace says absent. Claim loses.
    const absent = evaluateVerifierPolicy(allPassInput({
      expected: { exitCode: 0, artifacts: ['result.txt'] },
      workspace: dirEmpty,
      artifactEvidence: [{ path: 'result.txt', present: true }],
    }));
    assert.equal(checkById(absent, 'requirements_satisfied').status, 'fail');
    assert.equal(checkById(absent, 'requirements_satisfied').code, 'artifact_missing');
    assert.equal(absent.decision, 'STEER');
  } finally {
    fs.rmSync(dirWith, { recursive: true, force: true });
    fs.rmSync(dirEmpty, { recursive: true, force: true });
  }
});

test('verifier369: needs_human high blocks every other outcome (ESCALATE wins)', () => {
  // All-pass evidence + high human need: no REVIEW proposal, human gate.
  const blocked = evaluateVerifierPolicy(allPassInput({ needsHuman: 'high' }));
  assert.equal(checkById(blocked, 'needs_human').status, 'fail');
  assert.equal(blocked.decision, 'ESCALATE');
  assert.equal(blocked.proposesReview, false);

  // Even with a requirements failure underneath, ESCALATE outranks STEER.
  const blockedAndFailing = evaluateVerifierPolicy(allPassInput({
    jobResult: exitedJob({ code: 9 }),
    assessments: { needs_human: 'fail' },
  }));
  assert.equal(checkById(blockedAndFailing, 'needs_human').status, 'fail');
  assert.equal(checkById(blockedAndFailing, 'requirements_satisfied').status, 'fail');
  assert.equal(blockedAndFailing.decision, 'ESCALATE');
});

const matrixCases = [
  {
    name: 'all checks pass -> PROPOSE_REVIEW (never FINISH)',
    input: () => allPassInput(),
    decision: 'PROPOSE_REVIEW',
    checks: { requirements_satisfied: 'pass', tests_sufficient: 'pass' },
  },
  {
    name: 'tests not exercised while requirements pass -> STEER to produce test evidence',
    input: () => allPassInput({ testEvidence: undefined }),
    decision: 'STEER',
    checks: { tests_sufficient: 'not-exercised', requirements_satisfied: 'pass' },
  },
  {
    name: 'declared tests failed -> STEER',
    input: () => allPassInput({
      testEvidence: { status: 'fail', command: 'node --test declared-suite', exitCode: 1 },
    }),
    decision: 'STEER',
    checks: { tests_sufficient: 'fail' },
  },
  {
    name: 'requirements not exercised but progress evidenced -> CONTINUE',
    input: () => allPassInput({
      expected: { exitCode: 0, artifacts: ['result.txt'] },
      // No workspace and no artifactEvidence: artifact state unknown, but
      // the exited job with the expected code is meaningful progress.
    }),
    decision: 'CONTINUE',
    checks: { requirements_satisfied: 'not-exercised', meaningful_progress: 'pass' },
  },
  {
    name: 'fresh verifier reports no meaningful progress -> RETRY',
    input: () => allPassInput({ assessments: { meaningful_progress: 'fail' } }),
    decision: 'RETRY',
    checks: { meaningful_progress: 'fail' },
  },
  {
    name: 'spawn-error with attempts left -> STEER (fix the declared command)',
    input: () => allPassInput({
      jobResult: exitedJob({ status: 'spawn-error', code: null, errorCode: 'ENOENT' }),
      attempts: { attempt: 1, maxAttempts: 3 },
    }),
    decision: 'STEER',
    checks: { requirements_satisfied: 'fail', worker_stuck: 'fail' },
  },
  {
    name: 'spawn-error with attempts exhausted -> STOP',
    input: () => allPassInput({
      jobResult: exitedJob({ status: 'spawn-error', code: null, errorCode: 'ENOENT' }),
      attempts: { attempt: 3, maxAttempts: 3 },
    }),
    decision: 'STOP',
    checks: { requirements_satisfied: 'fail' },
  },
  {
    name: 'timeout with attempts exhausted -> STOP (bounded remediation)',
    input: () => allPassInput({
      jobResult: exitedJob({ status: 'timeout', code: 1, timedOut: true, durationMs: 300 }),
      attempts: { attempt: 3, maxAttempts: 3 },
    }),
    decision: 'STOP',
    checks: { worker_stuck: 'fail' },
  },
  {
    name: 'verbatim stdout mismatch -> requirements fail (exit_code_mismatch class)',
    input: () => allPassInput({
      jobResult: exitedJob({ stdout: 'actual\n' }),
      expected: { exitCode: 0, artifacts: [], verbatimStdout: 'expected\n' },
    }),
    decision: 'STEER',
    checks: { requirements_satisfied: 'fail' },
    code: 'stdout_verbatim_mismatch',
  },
  {
    name: 'duration bound exceeded -> requirements fail',
    input: () => allPassInput({
      expected: { exitCode: 0, artifacts: [], maxDurationMs: 100 },
    }),
    decision: 'STEER',
    checks: { requirements_satisfied: 'fail' },
    code: 'duration_bound_exceeded',
  },
  {
    name: 'output bound exceeded -> requirements fail',
    input: () => allPassInput({
      jobResult: exitedJob({ stdout: 'x'.repeat(64) }),
      expected: { exitCode: 0, artifacts: [], maxOutputBytes: 16 },
    }),
    decision: 'STEER',
    checks: { requirements_satisfied: 'fail' },
    code: 'output_bound_exceeded',
  },
  {
    name: 'truncated capture with complete output required -> requirements fail',
    input: () => allPassInput({
      jobResult: exitedJob({ truncated: true, stdout: 'partial' }),
      expected: { exitCode: 0, artifacts: [], requireCompleteOutput: true },
    }),
    decision: 'STEER',
    checks: { requirements_satisfied: 'fail' },
    code: 'output_truncated',
  },
];

for (const matrixCase of matrixCases) {
  test(`verifier369 matrix: ${matrixCase.name}`, () => {
    const verdict = evaluateVerifierPolicy(matrixCase.input());
    assert.deepEqual(verdict.checks.map((c) => c.id), [...VERIFIER_CHECKS]);
    assert.ok(VERIFIER_DECISIONS.includes(verdict.decision));
    assert.notEqual(verdict.decision, 'FINISH');
    assert.equal(verdict.decision, matrixCase.decision);
    for (const [id, status] of Object.entries(matrixCase.checks)) {
      assert.equal(checkById(verdict, id).status, status, `${id} status`);
    }
    if (matrixCase.code) {
      assert.equal(checkById(verdict, 'requirements_satisfied').code, matrixCase.code);
    }
  });
}

test('verifier369: artifact escaping the workspace -> security STOP', () => {
  const dir = tmpDir('escape');
  try {
    const verdict = evaluateVerifierPolicy(allPassInput({
      expected: { exitCode: 0, artifacts: ['../outside.txt'] },
      workspace: dir,
    }));
    assert.equal(verdict.decision, 'STOP');
    assert.ok(verdict.findings.some(
      (f) => f.code === 'artifact_outside_workspace' && f.severity === 'blocking',
    ));
    assert.equal(verdict.evidence.artifacts[0].outsideWorkspace, true);
    assert.equal(verdict.evidence.artifacts[0].present, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('verifier369 review-fix: supplied escape with present:true -> blocking STOP, never PROPOSE_REVIEW', () => {
  // Review CHANGES-REQUESTED: in supplied mode outsideWorkspace was lost,
  // so an executor-flagged present escape artifact reached PROPOSE_REVIEW.
  const verdict = evaluateVerifierPolicy(allPassInput({
    expected: { exitCode: 0, artifacts: ['../fuera.txt'] },
    artifactEvidence: [{ path: '../fuera.txt', present: true }],
  }));
  assert.equal(verdict.decision, 'STOP');
  assert.equal(verdict.proposesReview, false);
  assert.ok(verdict.findings.some(
    (f) => f.code === 'artifact_outside_workspace' && f.severity === 'blocking',
  ));
  const artifact = verdict.evidence.artifacts.find((a) => a.path === '../fuera.txt');
  assert.equal(artifact.outsideWorkspace, true);
  assert.equal(artifact.present, false);
});

test('verifier369 review-fix: supplied escape with present:false -> blocking STOP, not STEER artifact_missing', () => {
  const verdict = evaluateVerifierPolicy(allPassInput({
    expected: { exitCode: 0, artifacts: ['../fuera.txt'] },
    artifactEvidence: [{ path: '../fuera.txt', present: false }],
  }));
  assert.equal(verdict.decision, 'STOP');
  assert.ok(verdict.findings.some(
    (f) => f.code === 'artifact_outside_workspace' && f.severity === 'blocking',
  ));
  assert.ok(!verdict.findings.some((f) => f.code === 'artifact_missing'));
});

test('verifier369 review-fix: missing-mode escape (no observation at all) -> blocking STOP', () => {
  const verdict = evaluateVerifierPolicy(allPassInput({
    expected: { exitCode: 0, artifacts: ['sub/../../fuera.txt'] },
  }));
  assert.equal(verdict.decision, 'STOP');
  assert.ok(verdict.findings.some(
    (f) => f.code === 'artifact_outside_workspace' && f.severity === 'blocking',
  ));
  const artifact = verdict.evidence.artifacts.find((a) => a.path === 'sub/../../fuera.txt');
  assert.equal(artifact.outsideWorkspace, true);
  assert.equal(artifact.present, false);
});

test('verifier369 review-fix: absolute declared path in supplied mode -> blocking STOP', () => {
  const absolute = path.resolve('fuera.txt');
  const verdict = evaluateVerifierPolicy(allPassInput({
    expected: { exitCode: 0, artifacts: [absolute] },
    artifactEvidence: [{ path: absolute, present: true }],
  }));
  assert.equal(verdict.decision, 'STOP');
  assert.ok(verdict.findings.some(
    (f) => f.code === 'artifact_outside_workspace' && f.severity === 'blocking',
  ));
});

test('verifier369 review-fix: needs_human high still outranks escape STOP (ESCALATE)', () => {
  const verdict = evaluateVerifierPolicy(allPassInput({
    expected: { exitCode: 0, artifacts: ['../fuera.txt'] },
    artifactEvidence: [{ path: '../fuera.txt', present: true }],
    needsHuman: 'high',
  }));
  assert.equal(verdict.decision, 'ESCALATE');
  assert.equal(checkById(verdict, 'needs_human').status, 'fail');
});

test('verifier369: collectArtifactEvidence is presence-only (no content channel)', () => {
  const dir = tmpDir('collect');
  try {
    fs.writeFileSync(path.join(dir, 'a.txt'), 'secret-content');
    fs.mkdirSync(path.join(dir, 'sub'));
    const evidence = collectArtifactEvidence(dir, ['a.txt', 'sub', 'missing.txt']);
    assert.deepEqual(
      evidence.map((e) => [e.path, e.present]),
      [['a.txt', true], ['sub', true], ['missing.txt', false]],
    );
    assert.ok(evidence.every((e) => !('content' in e)));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('verifier369: invalid assessment status rejects typed', () => {
  assert.throws(
    () => evaluateVerifierPolicy(allPassInput({
      assessments: { tests_sufficient: 'kinda-passed' },
    })),
    (e) => e instanceof TypeError && /invalid assessment status/.test(e.message),
  );
});

test('verifier369: reference (EN+ES) declares checks, decisions and the no-FINISH rule', () => {
  const en = fs.readFileSync(
    path.join('resources/core/references/verifier-policy.md'), 'utf8',
  );
  const es = fs.readFileSync(
    path.join('resources/i18n/es/references/verifier-policy.md'), 'utf8',
  );
  for (const id of VERIFIER_CHECKS) {
    assert.ok(en.includes(id), `EN reference names check ${id}`);
    assert.ok(es.includes(id), `ES reference names check ${id}`);
  }
  for (const decision of ['CONTINUE', 'STEER', 'STOP', 'RETRY', 'ESCALATE', 'PROPOSE_REVIEW']) {
    assert.ok(en.includes(decision), `EN reference names decision ${decision}`);
    assert.ok(es.includes(decision), `ES reference names decision ${decision}`);
  }
  assert.ok(en.includes('references/fresh-judge'));
  assert.ok(en.includes('references/wave-gate'));
  assert.ok(en.includes('never'));
});
