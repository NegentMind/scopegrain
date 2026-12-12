// SPDX-License-Identifier: Apache-2.0
// Independent verifier policy (task 369) over the sandbox job interface
// (task 372, sandbox.mjs / local-provider.mjs). Written contract:
// resources/core/references/verifier-policy.md (ES mirror in
// resources/i18n/es/references/verifier-policy.md).
//
// Independence model (references/fresh-judge): the verifier never reads
// the executor's narrative channel. Job stdout prose, an executor
// self-report and executor-supplied artifact flags are claims, not
// evidence. What the verifier contrasts them against is the terminal
// JobResult (status / verbatim exit code / bounds — produced by the
// provider, not the job) and the declared artifacts as observed in the
// workspace the verifier itself inspects (collectArtifactEvidence). A
// job that reports failure but produced the artifact passes; a job that
// reports success without the artifact, or with the wrong exit code,
// fails. The fresh verifier session may additionally record typed
// assessments over bounded evidence (capped diff, declared test output,
// declared commands — this module never runs a shell).
//
// Decision model: the LLM/fresh judge proposes typed checks; this
// deterministic policy disposes. Priorities are security-first and
// needs_human-high blocks every advance. FINISH is never emitted: a full
// pass only PROPOSEs REVIEW (decision PROPOSE_REVIEW, proposesReview).
// Check statuses follow the wave-gate taxonomy (pass / fail /
// not-exercised + reason): not-exercised never counts as pass, so a
// packet without declared test evidence cannot reach PROPOSE_REVIEW.
import fs from 'node:fs';
import path from 'node:path';

export const VERIFIER_POLICY_VERSION = 1;

export const VERIFIER_CHECKS = Object.freeze([
  'requirements_satisfied',
  'tests_sufficient',
  'worker_stuck',
  'meaningful_progress',
  'needs_human',
]);

export const VERIFIER_DECISIONS = Object.freeze([
  'CONTINUE',
  'STEER',
  'STOP',
  'RETRY',
  'ESCALATE',
  'PROPOSE_REVIEW',
]);

const CHECK_STATUSES = new Set(['pass', 'fail', 'not-exercised']);

/**
 * @typedef {object} VerifierCheck
 * @property {string} id - One of VERIFIER_CHECKS. For the two problem-state
 *   checks (worker_stuck, needs_human) `fail` means the problem state
 *   holds (the worker IS stuck / a human IS needed); `pass` means it does not.
 * @property {'pass'|'fail'|'not-exercised'} status
 * @property {string} code - Stable machine-readable reason for the status.
 * @property {string} reason - Human-readable mechanism behind the status.
 * @property {string[]} evidence - Evidence pointers (paths, JobResult fields).
 */

function isPlainRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function makeCheck(id, status, code, reason, evidence) {
  return { id, status, code, reason, evidence: [...evidence] };
}

/**
 * Observe declared artifacts in a workspace, presence only: no content is
 * read, so the artifact channel cannot smuggle a narrative. Paths are
 * workspace-relative; absolute paths and `..` escapes are recorded as
 * `outsideWorkspace: true` (the policy treats them as a blocking security
 * finding) and are never stat'ed outside the workspace.
 * @param {string} workspace - Absolute or relative workspace directory.
 * @param {string[]} declaredArtifacts - Declared artifact paths.
 * @returns {{path: string, present: boolean, kind?: string, outsideWorkspace?: true}[]}
 */
// Lexical escape test over the DECLARED path alone (review fix): escape
// validation must not depend on the observation source. Workspace
// collection, executor-supplied flags and absent observation all pass
// through this same check — an absolute path or a `..` climb out of the
// workspace is a blocking security finding in every mode.
function isEscapingArtifactPath(declared) {
  if (typeof declared !== 'string' || declared.includes('\0')) return true;
  if (path.isAbsolute(declared)) return true;
  const normalized = path.normalize(declared);
  return normalized === '..'
    || normalized.startsWith(`..${path.sep}`)
    || path.isAbsolute(normalized);
}

export function collectArtifactEvidence(workspace, declaredArtifacts) {
  if (typeof workspace !== 'string' || workspace.trim() === '') {
    throw new TypeError('verifier workspace must be a non-empty string');
  }
  if (!Array.isArray(declaredArtifacts)) {
    throw new TypeError('declared artifacts must be an array of paths');
  }
  const root = path.resolve(workspace);
  return declaredArtifacts.map((declared) => {
    if (isEscapingArtifactPath(declared)) {
      return { path: String(declared), present: false, outsideWorkspace: true };
    }
    const abs = path.resolve(root, declared);
    const rel = path.relative(root, abs);
    const outside = rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel);
    if (outside) {
      return { path: declared, present: false, outsideWorkspace: true };
    }
    try {
      const stat = fs.statSync(abs);
      return {
        path: declared,
        present: true,
        kind: stat.isFile() ? 'file' : stat.isDirectory() ? 'directory' : 'other',
      };
    } catch {
      return { path: declared, present: false };
    }
  });
}

function normalizeAssessments(assessments) {
  if (assessments === undefined || assessments === null) return {};
  if (!isPlainRecord(assessments)) {
    throw new TypeError('verifier assessments must be an object keyed by check id');
  }
  const out = {};
  for (const [id, status] of Object.entries(assessments)) {
    if (!CHECK_STATUSES.has(status)) {
      throw new TypeError(
        `invalid assessment status for ${id}: ${String(status)} (expected pass|fail|not-exercised)`,
      );
    }
    out[id] = status;
  }
  return out;
}

function normalizeAttempts(attempts) {
  const attempt = attempts?.attempt ?? 1;
  const maxAttempts = attempts?.maxAttempts ?? 3;
  if (!Number.isInteger(attempt) || attempt < 1
    || !Number.isInteger(maxAttempts) || maxAttempts < 1) {
    throw new TypeError('verifier attempts must be positive integers (attempt, maxAttempts)');
  }
  return { attempt, maxAttempts, remaining: attempt < maxAttempts };
}

/**
 * Evaluate the deterministic verifier policy over one bounded evidence
 * packet. Pure: no filesystem writes, no shell, no model calls. The only
 * I/O is presence-stat'ing declared artifacts when `workspace` is given.
 *
 * @param {object} input
 * @param {object} [input.jobResult] - Terminal JobResult (sandbox.mjs).
 * @param {object} [input.expected] - Job output contract: `exitCode`
 *   (default 0, compared verbatim), `artifacts` (declared paths),
 *   `verbatimStdout`, `maxDurationMs`, `maxOutputBytes`,
 *   `requireCompleteOutput`.
 * @param {string[]} [input.declaredArtifacts] - Alias of expected.artifacts
 *   (merged, order preserved).
 * @param {string} [input.workspace] - When set, the verifier collects
 *   artifact evidence itself and ignores executor-supplied flags.
 * @param {{path: string, present: boolean}[]} [input.artifactEvidence] -
 *   Verifier-supplied artifact observations (used only without workspace).
 * @param {{status: string, command?: string, exitCode?: number}} [input.testEvidence] -
 *   Declared-test evidence from outside this module (no free shell here).
 * @param {Object<string, 'pass'|'fail'|'not-exercised'>} [input.assessments] -
 *   Fresh verifier session's typed assessments over bounded evidence.
 * @param {boolean|'high'|'low'} [input.needsHuman] - Human-gate signal;
 *   true/'high' fails needs_human and ESCALATEs above everything else.
 * @param {{attempt?: number, maxAttempts?: number}} [input.attempts]
 * @param {string[]} [input.securityFlags] - Declared security findings.
 * @returns {{decision: string, proposesReview: boolean, decisionReason: string,
 *   checks: VerifierCheck[], findings: object[], evidence: object}}
 */
export function evaluateVerifierPolicy(input) {
  if (!isPlainRecord(input)) {
    throw new TypeError('verifier policy input must be an evidence packet object');
  }
  const expected = input.expected ?? {};
  if (!isPlainRecord(expected)) {
    throw new TypeError('verifier expected contract must be an object');
  }
  const expectedExitCode = expected.exitCode ?? 0;
  if (!Number.isInteger(expectedExitCode)) {
    throw new TypeError('expected exitCode must be an integer');
  }
  const declaredArtifacts = [
    ...(expected.artifacts ?? []),
    ...(input.declaredArtifacts ?? []),
  ].filter((p, i, all) => all.indexOf(p) === i);
  const assessments = normalizeAssessments(input.assessments);
  const attempts = normalizeAttempts(input.attempts);
  const jobResult = isPlainRecord(input.jobResult) ? input.jobResult : null;

  const findings = [];
  const addFinding = (check, code, severity, pointer, message) => {
    findings.push({ check, code, severity, pointer, message });
  };

  // --- artifact evidence (independence: workspace observation wins) ----
  let artifacts;
  let artifactSource;
  if (typeof input.workspace === 'string' && input.workspace.trim() !== '') {
    artifacts = collectArtifactEvidence(input.workspace, declaredArtifacts)
      .map((a) => ({ ...a, source: 'workspace' }));
    artifactSource = 'workspace';
  } else if (Array.isArray(input.artifactEvidence)) {
    const byPath = new Map(
      input.artifactEvidence
        .filter((a) => isPlainRecord(a) && typeof a.path === 'string')
        .map((a) => [a.path, { path: a.path, present: a.present === true, source: 'supplied' }]),
    );
    artifacts = declaredArtifacts.map(
      (p) => byPath.get(p) ?? { path: p, present: false, source: 'missing' },
    );
    artifactSource = 'supplied';
  } else {
    artifacts = declaredArtifacts.map(
      (p) => ({ path: p, present: false, source: 'missing' }),
    );
    artifactSource = 'missing';
  }
  // Escape marking is source-independent (review fix): whatever the
  // observation mode, a declared path that escapes the workspace is
  // forced absent + outsideWorkspace here, so the blocking security
  // finding below fires in workspace, supplied and missing modes alike
  // (previously only workspace collection could mark it, and a supplied
  // escape could reach PROPOSE_REVIEW). Presence policy is untouched:
  // only OBSERVED absence fails requirements (see missingArtifacts).
  for (const artifact of artifacts) {
    if (isEscapingArtifactPath(artifact.path)) {
      artifact.outsideWorkspace = true;
      artifact.present = false;
    }
  }
  const artifactEvidenceMissing = declaredArtifacts.length > 0
    && artifactSource === 'missing';
  // An artifact with no verifier observation (source 'missing') is
  // unexercised evidence, never an objective absence: only observed
  // absence (workspace stat or supplied observation) can fail here.
  const missingArtifacts = artifacts.filter(
    (a) => !a.present && !a.outsideWorkspace && a.source !== 'missing',
  );
  const outsideArtifacts = artifacts.filter((a) => a.outsideWorkspace);
  for (const a of outsideArtifacts) {
    addFinding(
      'requirements_satisfied', 'artifact_outside_workspace', 'blocking',
      `artifact:${a.path}`,
      `declared artifact escapes the workspace: ${a.path}`,
    );
  }
  for (const flag of (Array.isArray(input.securityFlags) ? input.securityFlags : [])) {
    addFinding(
      'requirements_satisfied', 'security_flag_declared', 'blocking',
      `securityFlag:${String(flag)}`,
      `declared security finding in the evidence packet: ${String(flag)}`,
    );
  }
  const hasSecurityFinding = findings.some((f) => f.severity === 'blocking');

  // --- requirements_satisfied: objective job contract first ------------
  const objectiveFailures = []; // {code, reason, evidence, message}
  if (jobResult === null) {
    objectiveFailures.push({
      code: 'no-terminal-job-result',
      reason: 'no terminal JobResult in the evidence packet',
      evidence: ['jobResult'],
      message: 'no terminal job result was supplied for verification',
    });
  } else if (jobResult.status === 'timeout') {
    objectiveFailures.push({
      code: 'job_timeout',
      reason: 'the sandbox job timed out before completing its contract',
      evidence: ['jobResult.status'],
      message: 'job timed out (sandbox killed the process tree)',
    });
  } else if (jobResult.status === 'spawn-error') {
    objectiveFailures.push({
      code: 'spawn_error',
      reason: `the declared job could not spawn (${jobResult.errorCode ?? 'unknown'})`,
      evidence: ['jobResult.errorCode'],
      message: `job spawn failed: ${jobResult.errorCode ?? 'unknown error'}`,
    });
  } else if (jobResult.status !== 'exited') {
    objectiveFailures.push({
      code: 'invalid_job_status',
      reason: `unexpected terminal job status: ${String(jobResult.status)}`,
      evidence: ['jobResult.status'],
      message: `unexpected job status: ${String(jobResult.status)}`,
    });
  } else {
    if (jobResult.code !== expectedExitCode) {
      objectiveFailures.push({
        code: 'exit_code_mismatch',
        reason: `exit code ${String(jobResult.code)} does not match the expected verbatim code ${expectedExitCode}`,
        evidence: ['jobResult.code'],
        message: `expected exit code ${expectedExitCode}, job exited ${String(jobResult.code)}`,
      });
    }
    if (expected.verbatimStdout !== undefined
      && jobResult.stdout !== expected.verbatimStdout) {
      objectiveFailures.push({
        code: 'stdout_verbatim_mismatch',
        reason: 'stdout does not match the declared verbatim output',
        evidence: ['jobResult.stdout'],
        message: 'stdout mismatches the declared verbatim output',
      });
    }
    if (expected.maxDurationMs !== undefined
      && typeof jobResult.durationMs === 'number'
      && jobResult.durationMs > expected.maxDurationMs) {
      objectiveFailures.push({
        code: 'duration_bound_exceeded',
        reason: `duration ${jobResult.durationMs}ms exceeds the declared bound ${expected.maxDurationMs}ms`,
        evidence: ['jobResult.durationMs'],
        message: `job duration ${jobResult.durationMs}ms exceeds bound ${expected.maxDurationMs}ms`,
      });
    }
    if (expected.maxOutputBytes !== undefined) {
      const bytes = Buffer.byteLength(jobResult.stdout ?? '', 'utf8')
        + Buffer.byteLength(jobResult.stderr ?? '', 'utf8');
      if (bytes > expected.maxOutputBytes) {
        objectiveFailures.push({
          code: 'output_bound_exceeded',
          reason: `captured output ${bytes} bytes exceeds the declared bound ${expected.maxOutputBytes}`,
          evidence: ['jobResult.stdout', 'jobResult.stderr'],
          message: `captured output ${bytes} bytes exceeds bound ${expected.maxOutputBytes}`,
        });
      }
    }
    if (expected.requireCompleteOutput === true && jobResult.truncated === true) {
      objectiveFailures.push({
        code: 'output_truncated',
        reason: 'capture was truncated; complete output was required by the contract',
        evidence: ['jobResult.truncated'],
        message: 'job output capture truncated while complete output was required',
      });
    }
  }
  for (const a of missingArtifacts) {
    objectiveFailures.push({
      code: 'artifact_missing',
      reason: `declared artifact is absent from the workspace: ${a.path}`,
      evidence: [`artifact:${a.path}`],
      message: `declared artifact missing: ${a.path}`,
    });
  }

  let requirementsCheck;
  if (objectiveFailures.length > 0 && jobResult !== null) {
    const first = objectiveFailures[0];
    requirementsCheck = makeCheck(
      'requirements_satisfied', 'fail', first.code, first.reason, first.evidence,
    );
    for (const failure of objectiveFailures) {
      addFinding(
        'requirements_satisfied', failure.code, 'major',
        failure.evidence[0], failure.message,
      );
    }
  } else if (jobResult === null) {
    requirementsCheck = assessments.requirements_satisfied === 'fail'
      ? makeCheck(
        'requirements_satisfied', 'fail', 'verifier_assessment_fail',
        'the fresh verifier assessed requirements as failed over bounded evidence',
        ['assessments.requirements_satisfied'],
      )
      : makeCheck(
        'requirements_satisfied', 'not-exercised', 'no-terminal-job-result',
        'no terminal JobResult in the evidence packet; requirements cannot be exercised',
        ['jobResult'],
      );
    if (requirementsCheck.status === 'fail') {
      addFinding(
        'requirements_satisfied', 'verifier_assessment_fail', 'major',
        'assessments.requirements_satisfied',
        'fresh verifier assessed requirements as failed',
      );
    }
  } else if (artifactEvidenceMissing) {
    requirementsCheck = makeCheck(
      'requirements_satisfied', 'not-exercised', 'artifact-evidence-missing',
      'declared artifacts have no verifier-observed presence evidence',
      ['artifactEvidence'],
    );
  } else if (assessments.requirements_satisfied === 'fail') {
    requirementsCheck = makeCheck(
      'requirements_satisfied', 'fail', 'verifier_assessment_fail',
      'the fresh verifier assessed requirements as failed over bounded evidence',
      ['assessments.requirements_satisfied'],
    );
    addFinding(
      'requirements_satisfied', 'verifier_assessment_fail', 'major',
      'assessments.requirements_satisfied',
      'fresh verifier assessed requirements as failed',
    );
  } else {
    requirementsCheck = makeCheck(
      'requirements_satisfied', 'pass', 'objective-evidence',
      'terminal JobResult matches the declared output contract and every declared artifact is present; job narrative was not consulted',
      ['jobResult.code', ...artifacts.map((a) => `artifact:${a.path}`)],
    );
  }

  // --- tests_sufficient: declared evidence only, never a free shell ----
  let testsCheck;
  if (isPlainRecord(input.testEvidence)) {
    const pointer = typeof input.testEvidence.command === 'string'
      ? `testEvidence:${input.testEvidence.command}`
      : 'testEvidence';
    if (input.testEvidence.status === 'pass') {
      testsCheck = makeCheck(
        'tests_sufficient', 'pass', 'declared-tests-pass',
        'declared test evidence reports pass', [pointer],
      );
    } else if (input.testEvidence.status === 'fail') {
      testsCheck = makeCheck(
        'tests_sufficient', 'fail', 'declared-tests-fail',
        'declared test evidence reports failure', [pointer],
      );
      addFinding(
        'tests_sufficient', 'declared-tests-fail', 'major', pointer,
        'declared test evidence reports failure',
      );
    } else {
      testsCheck = makeCheck(
        'tests_sufficient', 'not-exercised', 'test-evidence-not-exercised',
        'declared test evidence carries no pass/fail outcome', [pointer],
      );
    }
  } else if (assessments.tests_sufficient !== undefined) {
    const status = assessments.tests_sufficient;
    testsCheck = makeCheck(
      'tests_sufficient', status,
      status === 'pass' ? 'verifier-assessment-pass' : status === 'fail' ? 'verifier_assessment_fail' : 'verifier-assessment-not-exercised',
      status === 'pass'
        ? 'the fresh verifier assessed the declared tests as sufficient'
        : status === 'fail'
          ? 'the fresh verifier assessed the declared tests as insufficient'
          : 'the fresh verifier did not exercise test sufficiency',
      ['assessments.tests_sufficient'],
    );
    if (status === 'fail') {
      addFinding(
        'tests_sufficient', 'verifier_assessment_fail', 'major',
        'assessments.tests_sufficient',
        'fresh verifier assessed tests as insufficient',
      );
    }
  } else {
    testsCheck = makeCheck(
      'tests_sufficient', 'not-exercised', 'no-declared-test-evidence',
      'no declared test evidence in the packet; absence never counts as pass',
      ['testEvidence'],
    );
  }

  // --- worker_stuck: pass means NOT stuck -------------------------------
  let workerCheck;
  if (jobResult?.status === 'timeout') {
    workerCheck = makeCheck(
      'worker_stuck', 'fail', 'job_timeout',
      'the job never terminated inside its time bound; the sandbox had to kill it',
      ['jobResult.status'],
    );
  } else if (jobResult?.status === 'spawn-error') {
    workerCheck = makeCheck(
      'worker_stuck', 'fail', 'spawn_error',
      `the worker never started (${jobResult.errorCode ?? 'unknown spawn failure'})`,
      ['jobResult.errorCode'],
    );
  } else if (assessments.worker_stuck === 'fail') {
    workerCheck = makeCheck(
      'worker_stuck', 'fail', 'verifier_assessment_stuck',
      'the fresh verifier assessed the worker as stuck over bounded evidence',
      ['assessments.worker_stuck'],
    );
  } else if (jobResult?.status === 'exited') {
    workerCheck = makeCheck(
      'worker_stuck', 'pass', 'terminated',
      'the job terminated on its own inside its bound',
      ['jobResult.status'],
    );
  } else if (assessments.worker_stuck !== undefined) {
    workerCheck = makeCheck(
      'worker_stuck', assessments.worker_stuck,
      assessments.worker_stuck === 'pass' ? 'verifier-assessment-pass' : 'verifier-assessment-not-exercised',
      assessments.worker_stuck === 'pass'
        ? 'the fresh verifier assessed the worker as not stuck'
        : 'the fresh verifier did not exercise worker progress',
      ['assessments.worker_stuck'],
    );
  } else {
    workerCheck = makeCheck(
      'worker_stuck', 'not-exercised', 'no-terminal-job-result',
      'no terminal JobResult; worker progress cannot be exercised',
      ['jobResult'],
    );
  }
  if (workerCheck.status === 'fail') {
    addFinding(
      'worker_stuck', workerCheck.code, 'major',
      workerCheck.evidence[0], workerCheck.reason,
    );
  }

  // --- meaningful_progress ----------------------------------------------
  const progressSignals = [];
  if (artifacts.some((a) => a.present)) progressSignals.push('artifact present');
  if (jobResult?.status === 'exited' && jobResult.code === expectedExitCode) {
    progressSignals.push('expected exit code');
  }
  if (isPlainRecord(input.testEvidence) && input.testEvidence.status === 'pass') {
    progressSignals.push('declared tests pass');
  }
  let progressCheck;
  if (assessments.meaningful_progress === 'fail') {
    progressCheck = makeCheck(
      'meaningful_progress', 'fail', 'verifier_assessment_fail',
      'the fresh verifier assessed progress as not meaningful',
      ['assessments.meaningful_progress'],
    );
  } else if (progressSignals.length > 0) {
    progressCheck = makeCheck(
      'meaningful_progress', 'pass', 'progress-evidence',
      `progress is evidenced by: ${progressSignals.join(', ')}`,
      [
        ...artifacts.filter((a) => a.present).map((a) => `artifact:${a.path}`),
        ...(jobResult?.status === 'exited' ? ['jobResult.code'] : []),
      ],
    );
  } else if (jobResult !== null) {
    progressCheck = makeCheck(
      'meaningful_progress', 'fail', 'no-progress-evidence',
      'no artifact present, no expected exit code and no passing declared tests',
      ['jobResult'],
    );
  } else if (assessments.meaningful_progress !== undefined) {
    progressCheck = makeCheck(
      'meaningful_progress', assessments.meaningful_progress,
      assessments.meaningful_progress === 'pass' ? 'verifier-assessment-pass' : 'verifier-assessment-not-exercised',
      assessments.meaningful_progress === 'pass'
        ? 'the fresh verifier assessed progress as meaningful'
        : 'the fresh verifier did not exercise progress',
      ['assessments.meaningful_progress'],
    );
  } else {
    progressCheck = makeCheck(
      'meaningful_progress', 'not-exercised', 'no-progress-evidence',
      'no progress evidence in the packet',
      ['jobResult'],
    );
  }
  if (progressCheck.status === 'fail') {
    addFinding(
      'meaningful_progress', progressCheck.code, 'major',
      progressCheck.evidence[0], progressCheck.reason,
    );
  }

  // --- needs_human: pass means no human is needed ------------------------
  const humanSignal = input.needsHuman === true
    || input.needsHuman === 'high'
    || assessments.needs_human === 'fail';
  let humanCheck;
  if (humanSignal) {
    humanCheck = makeCheck(
      'needs_human', 'fail', 'human-needed',
      'a human decision is required; this blocks every advance',
      [assessments.needs_human === 'fail'
        ? 'assessments.needs_human'
        : 'needsHuman'],
    );
    addFinding(
      'needs_human', 'human-needed', 'blocking',
      humanCheck.evidence[0], 'human gate required before any advance',
    );
  } else {
    humanCheck = makeCheck(
      'needs_human', 'pass', 'no-human-signal',
      'no human-gate signal in the bounded evidence packet',
      ['needsHuman'],
    );
  }

  const checks = [
    requirementsCheck, testsCheck, workerCheck, progressCheck, humanCheck,
  ];

  // --- deterministic decision (security/human first, bounded retries) --
  const bounded = (whenLeft, whenExhausted) => (
    attempts.remaining ? whenLeft : whenExhausted
  );
  let decision;
  let decisionReason;
  if (humanCheck.status === 'fail') {
    decision = 'ESCALATE';
    decisionReason = 'needs_human high: only the human gate may advance this work';
  } else if (hasSecurityFinding) {
    decision = 'STOP';
    decisionReason = 'blocking security finding in the bounded evidence (security-first stop)';
  } else if (jobResult?.status === 'spawn-error') {
    decision = bounded('STEER', 'STOP');
    decisionReason = attempts.remaining
      ? 'spawn-error: steer the executor to the declared command that actually exists'
      : 'spawn-error with attempts exhausted: stop (bounded remediation)';
  } else if (workerCheck.status === 'fail') {
    decision = bounded('RETRY', 'STOP');
    decisionReason = attempts.remaining
      ? 'worker stuck/timeout with attempts remaining: retry the bounded job'
      : 'worker stuck with attempts exhausted: stop (bounded remediation)';
  } else if (requirementsCheck.status === 'fail') {
    decision = bounded('STEER', 'STOP');
    decisionReason = attempts.remaining
      ? `requirements failed (${requirementsCheck.code}): steer the executor to the named evidence pointer`
      : 'requirements failed with attempts exhausted: stop (bounded remediation)';
  } else if (testsCheck.status === 'fail') {
    decision = bounded('STEER', 'STOP');
    decisionReason = attempts.remaining
      ? 'declared tests failed: steer the executor to the failing declared evidence'
      : 'declared tests failed with attempts exhausted: stop';
  } else if (requirementsCheck.status === 'pass' && testsCheck.status === 'not-exercised') {
    decision = bounded('STEER', 'STOP');
    decisionReason = attempts.remaining
      ? 'requirements pass but tests were not exercised: steer to produce the declared test evidence (not-exercised never counts as pass)'
      : 'tests not exercised with attempts exhausted: stop';
  } else if (progressCheck.status === 'fail') {
    decision = bounded('RETRY', 'STOP');
    decisionReason = attempts.remaining
      ? 'no meaningful progress evidenced: retry the bounded step'
      : 'no meaningful progress with attempts exhausted: stop';
  } else if (requirementsCheck.status === 'not-exercised') {
    decision = 'CONTINUE';
    decisionReason = 'partial progress evidenced and the final contract is not yet exercised: continue unchanged';
  } else if (requirementsCheck.status === 'pass'
    && testsCheck.status === 'pass'
    && workerCheck.status === 'pass'
    && progressCheck.status === 'pass'
    && humanCheck.status === 'pass') {
    decision = 'PROPOSE_REVIEW';
    decisionReason = 'every check passes on objective evidence: propose REVIEW (FINISH is never emitted directly)';
  } else {
    decision = bounded('STEER', 'STOP');
    decisionReason = 'evidence packet is incomplete for a pass verdict: steer to complete it';
  }

  return {
    policyVersion: VERIFIER_POLICY_VERSION,
    decision,
    proposesReview: decision === 'PROPOSE_REVIEW',
    decisionReason,
    checks,
    findings,
    evidence: {
      jobStatus: jobResult?.status ?? null,
      exitCode: jobResult?.code ?? null,
      expectedExitCode,
      timedOut: jobResult?.timedOut === true,
      truncated: jobResult?.truncated === true,
      durationMs: jobResult?.durationMs ?? null,
      artifacts,
      // The executor narrative channel (stdout prose, jobNarrative) is a
      // claim: recorded as present/absent, never consulted by any check.
      narrativeConsidered: false,
      narrativePresent: typeof input.jobNarrative === 'string'
        || typeof jobResult?.stdout === 'string',
      attempts: { attempt: attempts.attempt, maxAttempts: attempts.maxAttempts },
    },
  };
}
