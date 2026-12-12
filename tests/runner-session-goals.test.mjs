// SPDX-License-Identifier: Apache-2.0
// Task 409: session goals per turn in the runner. A goal is registered
// (host-side, typed, append-only) BEFORE its turn declares the expected
// completion contract; after the turn, the 369 verifier policy disposes
// over the terminal JobResult / workspace artifacts / declared test
// evidence. The executor's claim about its own goal is recorded as a
// claim and is never evidence. Persistence lives in a caller-declared
// host directory (in project use under .scopegrain), never in sandbox
// checkpoint/restore (task 372 local provider: not supported).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createLocalSandboxProvider } from '../src/runner/local-provider.mjs';
import { SANDBOX_ERROR_CODES } from '../src/runner/sandbox.mjs';
import { evaluateVerifierPolicy } from '../src/runner/verifier-policy.mjs';
import {
  SESSION_GOAL_ERROR_CODES, SESSION_GOAL_VERSION, SessionGoalError,
  buildSessionGoalVerifierInput, evaluateSessionGoalTurn, listSessionGoalChecks,
  listSessionGoals, readSessionGoal, registerSessionGoal,
} from '../src/runner/session-goals.mjs';

function tmpRoot(label) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `sg-goals409-${label}-`));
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

// Stub session: each turn is a plain function producing a terminal
// JobResult (and, when `produce` is set, the declared artifact in the
// workspace). No real session/provider loop is involved.
function stubTurn(workspace, { produce = false } = {}) {
  if (produce) fs.writeFileSync(path.join(workspace, 'result.txt'), 'payload\n');
  return exitedJob();
}

function checkById(verdict, id) {
  const found = verdict.checks.find((c) => c.id === id);
  assert.ok(found, `verdict carries check ${id}`);
  return found;
}

test('goals409: stub multi-turn session continues until the goal is verified, never FINISH', () => {
  const root = tmpRoot('multi');
  const workspace = path.join(root, 'ws');
  const storeDir = path.join(root, '.scopegrain', 'session-goals');
  fs.mkdirSync(workspace, { recursive: true });
  try {
    const identity = { sessionId: 'sess-1', taskId: 'task-409' };

    // Turn 1: goal registered before the turn; stub produces nothing.
    const goal1 = registerSessionGoal(storeDir, {
      ...identity, turn: 1, actor: 'host-lead',
      statement: 'produce result.txt',
      expected: { exitCode: 0, artifacts: ['result.txt'] },
      evidencePointers: ['artifact:result.txt'],
      recordedAt: '2026-12-12T00:00:00.000Z',
    });
    assert.equal(goal1.version, SESSION_GOAL_VERSION);
    assert.equal(goal1.goalVersion, 1);
    assert.equal(goal1.kind, 'session_goal');
    const verdict1 = evaluateSessionGoalTurn({
      storeDir, ...identity, turn: 1, actor: 'verifier',
      jobResult: stubTurn(workspace, { produce: false }),
      workspace,
      testEvidence: { status: 'pass', command: 'node --test declared-suite' },
    });
    assert.equal(checkById(verdict1, 'requirements_satisfied').code, 'artifact_missing');
    assert.equal(verdict1.decision, 'STEER');
    assert.notEqual(verdict1.decision, 'FINISH');

    // Turn 2: the next step is derived from turn 1's RESULT (STEER named
    // the missing artifact); the verifier reads turn 2's registered goal.
    const goal2 = registerSessionGoal(storeDir, {
      ...identity, turn: 2, actor: 'host-lead',
      statement: 'produce result.txt (steered from turn 1 verdict)',
      expected: { exitCode: 0, artifacts: ['result.txt'] },
    });
    assert.equal(goal2.goalVersion, 2);
    assert.deepEqual(
      readSessionGoal(storeDir, { ...identity, turn: 2 }).statement,
      goal2.statement,
    );
    const verdict2 = evaluateSessionGoalTurn({
      storeDir, ...identity, turn: 2, actor: 'verifier',
      jobResult: stubTurn(workspace, { produce: true }),
      workspace,
      testEvidence: { status: 'pass', command: 'node --test declared-suite' },
    });
    assert.equal(verdict2.decision, 'PROPOSE_REVIEW');
    assert.equal(verdict2.proposesReview, true);
    assert.notEqual(verdict2.decision, 'FINISH');
    assert.equal(verdict2.policyVersion, 1);

    // No turn is taken as good without a recorded check: both checks are
    // on disk in the host-side store, readable after the fact.
    const checks = listSessionGoalChecks(storeDir, identity);
    assert.deepEqual(
      checks.map((c) => [c.turn, c.checkVersion, c.decision, c.goalVersion]),
      [[1, 1, 'STEER', 1], [2, 2, 'PROPOSE_REVIEW', 2]],
    );
    assert.deepEqual(
      listSessionGoals(storeDir, identity).map((g) => g.goalVersion),
      [1, 2],
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('goals409: blocked turn escalates (needs_human) and exhausted turn budget stops', () => {
  const root = tmpRoot('blocked-budget');
  const workspace = path.join(root, 'ws');
  const storeDir = path.join(root, 'store');
  fs.mkdirSync(workspace, { recursive: true });
  fs.writeFileSync(path.join(workspace, 'result.txt'), 'payload\n');
  try {
    const identity = { sessionId: 'sess-1', taskId: 'task-409' };
    registerSessionGoal(storeDir, {
      ...identity, turn: 1, actor: 'host-lead', statement: 'produce result.txt',
      expected: { exitCode: 0, artifacts: ['result.txt'] },
    });
    // Blocked: complete evidence but a human gate owns the next step.
    const blocked = evaluateSessionGoalTurn({
      storeDir, ...identity, turn: 1, actor: 'verifier',
      jobResult: stubTurn(workspace, { produce: true }),
      workspace,
      testEvidence: { status: 'pass', command: 'node --test declared-suite' },
      needsHuman: 'high',
    });
    assert.equal(blocked.decision, 'ESCALATE');

    // Budget exhausted: hard turn cap reached with the goal unmet -> the
    // 369 matrix disposes STOP (bounded remediation), not another retry.
    const identity2 = { sessionId: 'sess-2', taskId: 'task-409' };
    registerSessionGoal(storeDir, {
      ...identity2, turn: 1, actor: 'host-lead', statement: 'produce result.txt',
      expected: { exitCode: 0, artifacts: ['result.txt'] },
    });
    registerSessionGoal(storeDir, {
      ...identity2, turn: 2, actor: 'host-lead', statement: 'produce result.txt',
      expected: { exitCode: 0, artifacts: ['result.txt'] },
    });
    const emptyWorkspace = path.join(root, 'ws-empty');
    fs.mkdirSync(emptyWorkspace, { recursive: true });
    const exhausted = evaluateSessionGoalTurn({
      storeDir, ...identity2, turn: 2, actor: 'verifier',
      jobResult: stubTurn(workspace, { produce: false }),
      workspace: emptyWorkspace,
      testEvidence: { status: 'pass', command: 'node --test declared-suite' },
      maxTurns: 2,
    });
    assert.equal(exhausted.decision, 'STOP');
    assert.deepEqual(exhausted.evidence.attempts, { attempt: 2, maxAttempts: 2 });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('goals409: executor claim of fulfilled without artifacts does not count', () => {
  const root = tmpRoot('claim');
  const workspace = path.join(root, 'ws');
  const storeDir = path.join(root, 'store');
  fs.mkdirSync(workspace, { recursive: true });
  try {
    const identity = { sessionId: 'sess-1', taskId: 'task-409' };
    const goal = registerSessionGoal(storeDir, {
      ...identity, turn: 1, actor: 'executor',
      statement: 'produce result.txt',
      expected: { exitCode: 0, artifacts: ['result.txt'] },
      executorClaim: 'fulfilled',
    });
    assert.equal(goal.executorClaim, 'fulfilled');
    const verdict = evaluateSessionGoalTurn({
      storeDir, ...identity, turn: 1, actor: 'verifier',
      jobResult: stubTurn(workspace, { produce: false }),
      workspace,
      testEvidence: { status: 'pass', command: 'node --test declared-suite' },
      jobNarrative: 'SUCCESS: goal fulfilled',
    });
    // The claim is recorded, never consulted: the 369 matrix still rules.
    assert.equal(checkById(verdict, 'requirements_satisfied').status, 'fail');
    assert.equal(checkById(verdict, 'requirements_satisfied').code, 'artifact_missing');
    assert.equal(verdict.decision, 'STEER');
    assert.equal(verdict.evidence.narrativeConsidered, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('goals409: turn without a registered goal keeps the prior 369 behavior intact', () => {
  const root = tmpRoot('no-goal');
  const storeDir = path.join(root, 'store');
  try {
    const packet = {
      jobResult: exitedJob(),
      expected: { exitCode: 0, artifacts: [] },
      testEvidence: { status: 'pass', command: 'node --test declared-suite' },
      attempts: { attempt: 1, maxAttempts: 3 },
    };
    const direct = evaluateVerifierPolicy(packet);
    const viaGoalHelper = evaluateSessionGoalTurn({
      storeDir, sessionId: 'sess-1', taskId: 'task-409', turn: 1, actor: 'verifier',
      ...packet,
    });
    assert.deepEqual(viaGoalHelper, direct);
    // The check is still recorded (goalVersion null), even without a goal.
    const checks = listSessionGoalChecks(storeDir, { sessionId: 'sess-1', taskId: 'task-409' });
    assert.equal(checks.length, 1);
    assert.equal(checks[0].goalVersion, null);
    assert.equal(checks[0].decision, direct.decision);
    // Reading a goal that was never registered is null, not an error.
    assert.equal(
      readSessionGoal(storeDir, { sessionId: 'sess-1', taskId: 'task-409', turn: 1 }),
      null,
    );
    assert.equal(
      readSessionGoal(path.join(root, 'missing-store'), { sessionId: 's', taskId: 't' }),
      null,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('goals409: goals of another session/task never leak into this identity', () => {
  const root = tmpRoot('isolation');
  const storeDir = path.join(root, 'store');
  try {
    registerSessionGoal(storeDir, {
      sessionId: 'sess-A', taskId: 'task-1', turn: 1, actor: 'host',
      statement: 'goal A1', expected: { artifacts: ['a.txt'] },
    });
    registerSessionGoal(storeDir, {
      sessionId: 'sess-B', taskId: 'task-1', turn: 1, actor: 'host',
      statement: 'goal B1', expected: { artifacts: ['b.txt'] },
    });
    registerSessionGoal(storeDir, {
      sessionId: 'sess-A', taskId: 'task-2', turn: 1, actor: 'host',
      statement: 'goal A2', expected: { artifacts: ['c.txt'] },
    });
    assert.equal(
      readSessionGoal(storeDir, { sessionId: 'sess-A', taskId: 'task-1', turn: 1 }).statement,
      'goal A1',
    );
    assert.deepEqual(
      listSessionGoals(storeDir, { sessionId: 'sess-A', taskId: 'task-1' })
        .map((g) => g.statement),
      ['goal A1'],
    );
    assert.deepEqual(
      listSessionGoals(storeDir, { sessionId: 'sess-B', taskId: 'task-2' }),
      [],
    );
    assert.equal(
      readSessionGoal(storeDir, { sessionId: 'sess-B', taskId: 'task-2', turn: 1 }),
      null,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('goals409: sandbox checkpoint frontier stays typed; goal persistence does not depend on it', async () => {
  const root = tmpRoot('frontier');
  const workspace = path.join(root, 'ws');
  const storeDir = path.join(root, 'store');
  fs.mkdirSync(workspace, { recursive: true });
  const provider = createLocalSandboxProvider();
  const handle = await provider.create({ cwd: workspace });
  try {
    for (const op of ['pause', 'checkpoint', 'restore']) {
      await assert.rejects(
        provider[op](handle),
        (e) => e.code === SANDBOX_ERROR_CODES.OPERATION_NOT_SUPPORTED,
        `${op} surfaces SANDBOX_OPERATION_NOT_SUPPORTED on the local provider`,
      );
    }
    // Task 416 moved sync out of the lifecycle frontier: it is now the
    // declared host-side seed-diff return, still typed when undeclared.
    await assert.rejects(
      provider.sync(handle, {}),
      (e) => e.code === SANDBOX_ERROR_CODES.SYNC_INVALID_SPEC,
      'sync without a declared direction surfaces SANDBOX_SYNC_INVALID_SPEC',
    );
    // Goals persist and read back host-side with no provider lifecycle.
    registerSessionGoal(storeDir, {
      sessionId: 'sess-1', taskId: 'task-409', turn: 1, actor: 'host',
      statement: 'produce result.txt', expected: { artifacts: ['result.txt'] },
    });
    assert.equal(
      readSessionGoal(storeDir, { sessionId: 'sess-1', taskId: 'task-409', turn: 1 }).turn,
      1,
    );
  } finally {
    await provider.destroy(handle);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('goals409: typed goal shape rejects out-of-order turns and volatile content fields', () => {
  const root = tmpRoot('validation');
  const storeDir = path.join(root, 'store');
  try {
    const base = {
      sessionId: 'sess-1', taskId: 'task-409', actor: 'host',
      statement: 'produce result.txt', expected: { artifacts: ['result.txt'] },
    };
    registerSessionGoal(storeDir, { ...base, turn: 2 });
    assert.throws(
      () => registerSessionGoal(storeDir, { ...base, turn: 1 }),
      (e) => e instanceof SessionGoalError
        && e.code === SESSION_GOAL_ERROR_CODES.TURN_OUT_OF_ORDER,
    );
    assert.throws(
      () => registerSessionGoal(storeDir, { ...base, turn: 2 }),
      (e) => e.code === SESSION_GOAL_ERROR_CODES.TURN_OUT_OF_ORDER,
    );
    // Volatile executor content (stdout/narrative) cannot be registered
    // as if it were a goal or evidence: unknown keys reject typed.
    assert.throws(
      () => registerSessionGoal(storeDir, { ...base, turn: 3, stdout: 'done!' }),
      (e) => e.code === SESSION_GOAL_ERROR_CODES.INVALID_GOAL,
    );
    assert.throws(
      () => registerSessionGoal(storeDir, { ...base, turn: 3, executorClaim: 'kinda' }),
      (e) => e.code === SESSION_GOAL_ERROR_CODES.INVALID_GOAL,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('goals409: builder feeds the predeclared goal contract to 369 and drops claim fields', () => {
  const root = tmpRoot('builder');
  const storeDir = path.join(root, 'store');
  try {
    const goal = registerSessionGoal(storeDir, {
      sessionId: 'sess-1', taskId: 'task-409', turn: 1, actor: 'executor',
      statement: 'produce result.txt',
      expected: { exitCode: 0, artifacts: ['result.txt'] },
      executorClaim: 'fulfilled',
    });
    const built = buildSessionGoalVerifierInput({
      goal,
      jobResult: exitedJob(),
      expected: { exitCode: 9, artifacts: ['caller.txt'] },
      testEvidence: { status: 'pass', command: 'node --test declared-suite' },
    });
    // Predeclared goal wins over the caller's ad-hoc expected contract.
    assert.deepEqual(built.expected, { exitCode: 0, artifacts: ['result.txt'] });
    assert.ok(!('executorClaim' in built));
    assert.ok(!('statement' in built));
    assert.ok(!('sessionGoal' in built));

    const noGoal = buildSessionGoalVerifierInput({
      goal: null,
      jobResult: exitedJob(),
      expected: { exitCode: 9 },
    });
    assert.deepEqual(noGoal.expected, { exitCode: 9 });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('goals409: corrupt store line fails typed instead of being silently dropped', () => {
  const root = tmpRoot('corrupt');
  const storeDir = path.join(root, 'store');
  try {
    registerSessionGoal(storeDir, {
      sessionId: 'sess-1', taskId: 'task-409', turn: 1, actor: 'host',
      statement: 'produce result.txt', expected: { artifacts: ['result.txt'] },
    });
    const file = fs.readdirSync(storeDir).find((f) => f.endsWith('.jsonl'));
    assert.ok(file, 'store holds one jsonl log');
    fs.appendFileSync(path.join(storeDir, file), 'not-json\n');
    assert.throws(
      () => readSessionGoal(storeDir, { sessionId: 'sess-1', taskId: 'task-409' }),
      (e) => e instanceof SessionGoalError
        && e.code === SESSION_GOAL_ERROR_CODES.STORE_CORRUPT,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('goals409: reference (EN+ES) declares the session-goals extension and sandbox frontier', () => {
  const en = fs.readFileSync(
    path.join('resources/core/references/verifier-policy.md'), 'utf8',
  );
  const es = fs.readFileSync(
    path.join('resources/i18n/es/references/verifier-policy.md'), 'utf8',
  );
  for (const token of [
    'session-goals.mjs', 'SANDBOX_OPERATION_NOT_SUPPORTED', 'executorClaim',
  ]) {
    assert.ok(en.includes(token), `EN reference names ${token}`);
    assert.ok(es.includes(token), `ES reference names ${token}`);
  }
});
