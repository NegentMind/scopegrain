// SPDX-License-Identifier: Apache-2.0
// Local eval promotion registry: content-addressed candidates, paired
// seeds, declared thresholds, health-gated rollback with evidence and
// fail-closed integrity over synthetic measurements. No network, no
// shell evaluator and no runtime promotion.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { run } from '../src/cli.mjs';
import {
  applyActivateCandidate, applyPromote, applyRecordCandidate, applyRollback,
  candidateSpec, comparePolicy, parsePromotionInput, prepareActivateCandidate,
  preparePromote, prepareRecordCandidate, prepareRollback, readEvalRegistry,
} from '../src/core/eval-promotion.mjs';
import {
  bootstrappedMiniCtx, cleanup, fakeIO, writeJson,
} from './helpers.mjs';

const lastJson = (io) => JSON.parse(io.out.stdout[io.out.stdout.length - 1]);
const lastError = (io) =>
  JSON.parse(io.out.stderr[io.out.stderr.length - 1]).error;
const isEvalMalformed = (e) => e.code === 'EVAL_MALFORMED';
const isInvalidState = (e) => e.code === 'INVALID_STATE';

const BASELINE_CONFIG = {
  model: 'baseline-v1', limits: { steps: 3, tools: ['read'] },
};
const CANDIDATE_CONFIG = {
  model: 'candidate-v1', limits: { steps: 3, tools: ['read'] },
};
const OTHER_CONFIG = {
  model: 'candidate-v2', limits: { steps: 3, tools: ['read'] },
};

const baselineSpec = () => candidateSpec(
  BASELINE_CONFIG, ['trace://baseline'], ['evidence://baseline']);
const candidateSpecA = () => candidateSpec(
  CANDIDATE_CONFIG, ['trace://candidate-a'], ['evidence://candidate-a']);
const candidateSpecB = () => candidateSpec(
  OTHER_CONFIG, ['trace://candidate-b'], ['evidence://candidate-b']);

function recordInput(spec, config) {
  return {
    schemaVersion: 1,
    config,
    traceRefs: spec.traceRefs,
    evidenceRefs: spec.evidenceRefs,
  };
}

function promotionInput({
  candidateId, baselineId, candidates, baseline,
  seeds = [7, 8, 9],
  policy = { minSamples: 3, minMeanDelta: 0.15, minWinRate: 0.9 },
  health = true,
  evidenceRef = 'evidence://promotion',
}) {
  const scores = { [candidateId]: {}, [baselineId]: {} };
  seeds.forEach((seed, index) => {
    scores[candidateId][String(seed)] = candidates[index];
    scores[baselineId][String(seed)] = baseline[index];
  });
  return {
    schemaVersion: 1,
    candidateId,
    baselineId,
    seeds: [...seeds],
    measurements: {
      evaluator: 'recorded-v1',
      scores,
      health: { [candidateId]: health },
    },
    policy,
    evidenceRef,
  };
}

// ---------------------------------------------------------------------------
// Pure candidate content addressing and policy thresholds
// ---------------------------------------------------------------------------

test('candidate spec is content-addressed over canonical config and refs', () => {
  const first = candidateSpec(
    { model: 'fixed', limits: { steps: 3, tools: ['read'] } },
    [' trace://two ', 'trace://one'],
    ['evidence://two', ' evidence://one ']);
  const second = candidateSpec(
    { limits: { tools: ['read'], steps: 3 }, model: 'fixed' },
    ['trace://one', 'trace://two'],
    ['evidence://one', 'evidence://two']);
  assert.equal(first.id, second.id);
  assert.equal(first.canonicalConfig, second.canonicalConfig);
  assert.deepEqual(first.traceRefs, ['trace://one', 'trace://two']);
  assert.deepEqual(first.evidenceRefs, ['evidence://one', 'evidence://two']);
  assert.match(first.id, /^[0-9a-f]{64}$/);
  // Duplicate refs collapse after normalization.
  assert.equal(
    candidateSpec({ model: 'fixed' }, ['trace://one', ' trace://one '],
      ['evidence://one']).id,
    candidateSpec({ model: 'fixed' }, ['trace://one'], ['evidence://one']).id);
  // Any immutable reference change changes the id.
  const changedTrace = candidateSpec(
    { model: 'fixed' }, ['trace://two'], ['evidence://one']);
  const changedEvidence = candidateSpec(
    { model: 'fixed' }, ['trace://one'], ['evidence://two']);
  assert.notEqual(first.id, changedTrace.id);
  assert.notEqual(first.id, changedEvidence.id);
  // Closed bounded validation.
  assert.throws(() => candidateSpec(
    { model: 'x' }, [], ['evidence://one']), isEvalMalformed);
  assert.throws(() => candidateSpec(
    { model: 'x' }, ['   '], ['evidence://one']), isEvalMalformed);
  assert.throws(() => candidateSpec(
    undefined, ['trace://one'], ['evidence://one']), isEvalMalformed);
  assert.throws(() => candidateSpec(
    { model: 'x' }, Array.from({ length: 101 }, (_, i) => `trace://${i}`),
    ['evidence://one']), isEvalMalformed);
  assert.throws(() => candidateSpec(
    { model: 'x' }, ['t'.repeat(4097)], ['evidence://one']),
  isEvalMalformed);
  assert.throws(() => candidateSpec(
    { blob: 'x'.repeat(1024 * 1024) },
    ['trace://one'], ['evidence://one']), isEvalMalformed);
});

test('policy comparison is deterministic, all thresholds must pass and ties are not wins', () => {
  const policy = { minSamples: 3, minMeanDelta: 0.05, minWinRate: 2 / 3 };
  const samples = [
    { seed: 1, candidateScore: 0.9, baselineScore: 0.8 },
    { seed: 2, candidateScore: 0.5, baselineScore: 0.5 },
    { seed: 3, candidateScore: 0.8, baselineScore: 0.5 },
  ];
  const first = comparePolicy(policy, samples);
  const second = comparePolicy(policy, samples);
  assert.deepEqual(first, second);
  assert.equal(first.passed, true);
  assert.equal(first.sampleCount, 3);
  assert.equal(first.winRate, 2 / 3);
  assert.deepEqual(first.failures, []);

  const lowDelta = comparePolicy(
    { minSamples: 3, minMeanDelta: 0.5, minWinRate: 0 }, samples);
  assert.equal(lowDelta.passed, false);
  assert.ok(lowDelta.failures.some((f) => f.includes('mean delta')));

  const lowWin = comparePolicy(
    { minSamples: 3, minMeanDelta: 0, minWinRate: 0.9 }, samples);
  assert.equal(lowWin.passed, false);
  assert.ok(lowWin.failures.some((f) => f.includes('win rate')));

  // Insufficient samples fails the threshold instead of throwing.
  const short = comparePolicy(
    { minSamples: 5, minMeanDelta: 0, minWinRate: 0 }, samples.slice(0, 2));
  assert.equal(short.passed, false);
  assert.ok(short.failures.some((f) => f.includes('minimum sample count')));

  const tie = comparePolicy(
    { minSamples: 2, minMeanDelta: 0.01, minWinRate: 0.5 }, [
      { seed: 1, candidateScore: 0.5, baselineScore: 0.5 },
      { seed: 2, candidateScore: 0.5, baselineScore: 0.5 },
    ]);
  assert.equal(tie.passed, false);
  assert.equal(tie.winRate, 0);
  assert.equal(tie.meanDelta, 0);

  assert.throws(() => comparePolicy(policy, [
    { seed: 1, candidateScore: 0.9, baselineScore: 0.8 },
    { seed: 1, candidateScore: 0.9, baselineScore: 0.8 },
  ]), isEvalMalformed);
  assert.throws(() => comparePolicy(
    { minSamples: 0, minMeanDelta: 0, minWinRate: 0.5 }, samples),
  isEvalMalformed);
  assert.throws(() => comparePolicy(
    { minSamples: 1, minMeanDelta: 0, minWinRate: 1.5 }, samples),
  isEvalMalformed);
  assert.throws(() => comparePolicy(
    { minSamples: 1, minMeanDelta: 0, minWinRate: 0 }, []),
  isEvalMalformed);
  assert.throws(() => comparePolicy(
    { minSamples: 1, minMeanDelta: 0, minWinRate: 0 },
    [{ seed: 1, candidateScore: 2, baselineScore: 0 }]),
  isEvalMalformed);
});

test('promotion input validates explicit paired seeds, measurements, policy and health', () => {
  const baselineId = baselineSpec().id;
  const candidateId = candidateSpecA().id;
  const valid = promotionInput({
    candidateId,
    baselineId,
    candidates: [0.9, 0.8, 0.7],
    baseline: [0.6, 0.7, 0.5],
    evidenceRef: ' evidence://promotion-1 ',
  });
  const parsed = parsePromotionInput(valid);
  assert.equal(parsed.evidenceRef, 'evidence://promotion-1');
  assert.deepEqual(parsed.samples.map((s) => s.seed), [7, 8, 9]);
  assert.equal(parsed.comparison.passed, true);
  assert.equal(parsed.healthEvidence.assertedHealthy, true);
  assert.match(parsed.healthEvidence.sha256, /^[0-9a-f]{64}$/);
  // Paired samples follow the explicit seed order, not score key order.
  const reordered = parsePromotionInput({ ...valid, seeds: [9, 7, 8] });
  assert.deepEqual(reordered.samples.map((s) => s.seed), [9, 7, 8]);
  assert.equal(reordered.comparison.passed, true);
  assert.throws(() => parsePromotionInput({
    ...valid,
    measurements: {
      ...valid.measurements,
      health: { [candidateId]: 'yes' },
    },
  }), isEvalMalformed);

  const mutate = (fn) => {
    const copy = structuredClone(valid);
    fn(copy);
    assert.throws(() => parsePromotionInput(copy), isEvalMalformed);
  };
  mutate((d) => { d.extra = true; });
  mutate((d) => { d.schemaVersion = 2; });
  mutate((d) => { d.candidateId = 'abc'; });
  mutate((d) => { d.baselineId = d.candidateId; });
  mutate((d) => { d.seeds = [7, 7, 8]; });
  mutate((d) => { d.seeds = []; });
  mutate((d) => { d.seeds = ['7', 8, 9]; });
  mutate((d) => { d.seeds = Array.from({ length: 10001 }, (_, i) => i); });
  mutate((d) => { delete d.measurements.scores[baselineId]['8']; });
  mutate((d) => { d.measurements.evaluator = 'shell-v1'; });
  mutate((d) => {
    d.measurements.health = {
      [d.candidateId]: true, [d.baselineId]: true,
    };
  });
  mutate((d) => { d.measurements.health = { [d.baselineId]: true }; });
  mutate((d) => { d.measurements.scores[candidateId]['7'] = 1.5; });
  mutate((d) => { d.policy.minSamples = 0; });
  mutate((d) => { d.policy.minWinRate = 1.2; });
  mutate((d) => { d.evidenceRef = '   '; });
});

// ---------------------------------------------------------------------------
// CLI workflow: record, activate, promote, reject, health rollback, rollback
// ---------------------------------------------------------------------------

async function cliRecord(dir, name, spec, config) {
  const rel = `eval-inputs/${name}.json`;
  writeJson(dir, rel, recordInput(spec, config));
  const io = fakeIO();
  assert.equal(await run([
    'eval', 'record', '--project', dir,
    '--input', path.join(dir, ...rel.split('/')), '--apply',
  ], io), 0, JSON.stringify(io.out.stderr));
  const result = lastJson(io);
  assert.equal(result.mode, 'applied');
  assert.equal(result.applied, true);
  assert.equal(result.candidate.id, spec.id);
  return result;
}

test('CLI eval workflow records, activates, promotes, rejects and rolls back with evidence', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const base = baselineSpec();
    const cand = candidateSpecA();
    const other = candidateSpecB();
    const baseRel = 'eval-inputs/baseline.json';
    writeJson(dir, baseRel, recordInput(base, BASELINE_CONFIG));
    const dryIo = fakeIO();
    assert.equal(await run([
      'eval', 'record', '--project', dir,
      '--input', path.join(dir, ...baseRel.split('/')),
    ], dryIo), 0);
    const dry = lastJson(dryIo);
    assert.equal(dry.mode, 'dry-run');
    assert.equal(dry.applied, false);
    assert.equal(dry.candidate.id, base.id);
    assert.ok(!fs.existsSync(
      path.join(dir, '.scopegrain', 'state', 'eval', 'candidates')));

    await cliRecord(dir, 'baseline', base, BASELINE_CONFIG);
    const repeatedIo = fakeIO();
    assert.equal(await run([
      'eval', 'record', '--project', dir,
      '--input', path.join(dir, ...baseRel.split('/')), '--apply',
    ], repeatedIo), 0);
    assert.equal(lastJson(repeatedIo).alreadyRecorded, true);
    assert.equal(lastJson(repeatedIo).file.action, 'unchanged');
    await cliRecord(dir, 'candidate-a', cand, CANDIDATE_CONFIG);
    await cliRecord(dir, 'candidate-b', other, OTHER_CONFIG);

    // Initial activation previews first and refuses a second baseline.
    const actPreview = fakeIO();
    assert.equal(await run([
      'eval', 'activate', base.id, '--project', dir,
      '--evidence-ref', 'evidence://initial',
    ], actPreview), 0);
    assert.equal(lastJson(actPreview).mode, 'dry-run');
    assert.equal(lastJson(actPreview).eventType, 'initial_activation');
    const registryEmpty = fakeIO();
    assert.equal(await run(['eval', 'registry', '--project', dir],
      registryEmpty), 0);
    assert.equal(lastJson(registryEmpty).active, null);
    assert.equal(lastJson(registryEmpty).summary.candidates, 3);

    const act = fakeIO();
    assert.equal(await run([
      'eval', 'activate', base.id, '--project', dir,
      '--evidence-ref', 'evidence://initial', '--apply',
    ], act), 0);
    assert.equal(lastJson(act).mode, 'applied');
    assert.equal(lastJson(act).activeAfter, base.id);
    assert.equal(lastJson(act).auditSeq, 1);
    const actAgain = fakeIO();
    assert.equal(await run([
      'eval', 'activate', cand.id, '--project', dir,
      '--evidence-ref', 'evidence://again', '--apply',
    ], actAgain), 1);
    assert.equal(lastError(actAgain).code, 'INVALID_STATE');

    // Accepted promotion: preview changes nothing; apply flips active.
    const promoteA = promotionInput({
      candidateId: cand.id,
      baselineId: base.id,
      candidates: [0.9, 0.8, 0.7],
      baseline: [0.6, 0.7, 0.5],
      evidenceRef: 'evidence://promote-a',
    });
    const promoteARel = 'eval-inputs/promote-a.json';
    writeJson(dir, promoteARel, promoteA);
    const promotePreview = fakeIO();
    assert.equal(await run([
      'eval', 'promote', '--project', dir,
      '--input', path.join(dir, ...promoteARel.split('/')),
    ], promotePreview), 0);
    const preview = lastJson(promotePreview);
    assert.equal(preview.mode, 'dry-run');
    assert.equal(preview.promoted, true);
    assert.equal(preview.eventType, 'promoted');
    assert.equal(preview.activeAfter, cand.id);
    assert.equal(preview.auditSeq, null);
    const afterPreview = fakeIO();
    assert.equal(await run(['eval', 'registry', '--project', dir],
      afterPreview), 0);
    assert.equal(lastJson(afterPreview).active, base.id);
    assert.equal(lastJson(afterPreview).audit.length, 1);

    const promoteApply = fakeIO();
    assert.equal(await run([
      'eval', 'promote', '--project', dir,
      '--input', path.join(dir, ...promoteARel.split('/')), '--apply',
    ], promoteApply), 0);
    const promoted = lastJson(promoteApply);
    assert.equal(promoted.mode, 'applied');
    assert.equal(promoted.promoted, true);
    assert.equal(promoted.rolledBack, false);
    assert.equal(promoted.activeAfter, cand.id);
    assert.equal(promoted.auditSeq, 2);
    assert.match(promoted.healthEvidence.sha256, /^[0-9a-f]{64}$/);
    assert.equal(promoted.evaluation.comparison.passed, true);

    // Rejected promotion: persisted evaluation, active unchanged.
    const promoteB = promotionInput({
      candidateId: other.id,
      baselineId: cand.id,
      candidates: [0.6, 0.7, 0.6],
      baseline: [0.9, 0.8, 0.7],
      evidenceRef: 'evidence://promote-b',
    });
    const promoteBRel = 'eval-inputs/promote-b.json';
    writeJson(dir, promoteBRel, promoteB);
    const rejectIo = fakeIO();
    assert.equal(await run([
      'eval', 'promote', '--project', dir,
      '--input', path.join(dir, ...promoteBRel.split('/')), '--apply',
    ], rejectIo), 0);
    const rejected = lastJson(rejectIo);
    assert.equal(rejected.promoted, false);
    assert.equal(rejected.rolledBack, false);
    assert.equal(rejected.eventType, 'promotion_rejected');
    assert.ok(rejected.failures.some((f) => f.includes('mean delta')));
    assert.ok(rejected.failures.some((f) => f.includes('win rate')));
    assert.equal(rejected.activeAfter, cand.id);
    assert.equal(rejected.healthEvidence, null);

    const registryBeforeRollback = fakeIO();
    assert.equal(await run(['eval', 'registry', '--project', dir],
      registryBeforeRollback), 0);
    const regBefore = lastJson(registryBeforeRollback);
    assert.equal(regBefore.active, cand.id);
    assert.equal(regBefore.candidates.length, 3);
    assert.equal(regBefore.audit.length, 3);
    assert.equal(regBefore.audit[2].eventType, 'promotion_rejected');
    assert.equal(regBefore.audit[2].healthEvidence, null);

    // Rollback previews, then restores the prior baseline with evidence.
    const rollbackPreview = fakeIO();
    assert.equal(await run([
      'eval', 'rollback', '--project', dir,
      '--evidence-ref', 'evidence://rollback-a',
    ], rollbackPreview), 0);
    assert.equal(lastJson(rollbackPreview).mode, 'dry-run');
    assert.equal(lastJson(rollbackPreview).activeBefore, cand.id);
    assert.equal(lastJson(rollbackPreview).active, base.id);
    const rollbackApply = fakeIO();
    assert.equal(await run([
      'eval', 'rollback', '--project', dir,
      '--evidence-ref', 'evidence://rollback-a', '--apply',
    ], rollbackApply), 0);
    const rolledBack = lastJson(rollbackApply);
    assert.equal(rolledBack.mode, 'applied');
    assert.equal(rolledBack.eventType, 'rollback');
    assert.equal(rolledBack.activeBefore, cand.id);
    assert.equal(rolledBack.active, base.id);
    assert.equal(rolledBack.restoredCandidateId, base.id);
    assert.equal(rolledBack.evidenceRef, 'evidence://rollback-a');
    assert.equal(rolledBack.auditSeq, 4);

    const registry = fakeIO();
    assert.equal(await run(['eval', 'registry', '--project', dir],
      registry), 0);
    const reg = lastJson(registry);
    assert.equal(reg.active, base.id);
    assert.equal(reg.audit.length, 4);
    assert.deepEqual(reg.audit.map((e) => e.eventType), [
      'initial_activation', 'promoted', 'promotion_rejected', 'rollback',
    ]);
    const last = reg.audit.at(-1);
    assert.equal(last.candidateId, base.id);
    assert.equal(last.priorCandidateId, cand.id);
    assert.equal(last.evidenceRef, 'evidence://rollback-a');
    assert.equal(last.evaluation, null);
    assert.equal(last.healthEvidence, null);
    // Audit chain is unbroken and every candidate record still verifies.
    assert.match(reg.audit[0].prevHash, /^0{64}$/);
    for (let i = 1; i < reg.audit.length; i += 1) {
      assert.equal(reg.audit[i].prevHash, reg.audit[i - 1].hash);
    }
    assert.deepEqual(
      reg.candidates.map((c) => c.id).sort(),
      [base.id, cand.id, other.id].sort());
  } finally {
    cleanup(dir);
  }
});

test('unhealthy promotion rolls back to the baseline with health evidence', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const base = baselineSpec();
    const cand = candidateSpecA();
    await cliRecord(dir, 'baseline', base, BASELINE_CONFIG);
    await cliRecord(dir, 'candidate-a', cand, CANDIDATE_CONFIG);
    const act = fakeIO();
    assert.equal(await run([
      'eval', 'activate', base.id, '--project', dir,
      '--evidence-ref', 'evidence://initial', '--apply',
    ], act), 0);

    const unhealthy = promotionInput({
      candidateId: cand.id,
      baselineId: base.id,
      candidates: [0.95, 0.9, 0.85],
      baseline: [0.5, 0.4, 0.3],
      health: false,
      evidenceRef: 'evidence://unhealthy',
    });
    writeJson(dir, 'eval-inputs/unhealthy.json', unhealthy);
    const io = fakeIO();
    assert.equal(await run([
      'eval', 'promote', '--project', dir,
      '--input', path.join(dir, 'eval-inputs', 'unhealthy.json'),
      '--apply',
    ], io), 0);
    const outcome = lastJson(io);
    assert.equal(outcome.promoted, false);
    assert.equal(outcome.rolledBack, true);
    assert.equal(outcome.eventType, 'promotion_rolled_back');
    assert.equal(outcome.healthCheckStatus, 'unhealthy');
    assert.deepEqual(outcome.failures,
      ['post-promotion health check returned false']);
    assert.equal(outcome.activeAfter, base.id);
    assert.equal(outcome.healthEvidence.assertedHealthy, false);
    assert.match(outcome.healthEvidence.sha256, /^[0-9a-f]{64}$/);

    const registry = readEvalRegistry(ctx);
    assert.equal(registry.active, base.id);
    assert.equal(registry.audit.length, 2);
    const last = registry.audit.at(-1);
    assert.equal(last.eventType, 'promotion_rolled_back');
    assert.equal(last.healthCheckStatus, 'unhealthy');
    assert.equal(last.healthEvidence.assertedHealthy, false);
    assert.equal(last.healthEvidence.candidateId, cand.id);
    assert.equal(last.evaluation.comparison.passed, true);
  } finally {
    cleanup(dir);
  }
});

test('promotion and rollback preconditions fail closed with core API', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const base = baselineSpec();
    const cand = candidateSpecA();
    const activateInput = recordInput(base, BASELINE_CONFIG);
    applyRecordCandidate(ctx, activateInput);
    applyRecordCandidate(ctx, recordInput(cand, CANDIDATE_CONFIG));
    assert.throws(() => applyRollback(ctx, 'evidence://early'),
      isInvalidState);
    assert.throws(() => applyPromote(ctx, promotionInput({
      candidateId: cand.id,
      baselineId: base.id,
      candidates: [0.9, 0.9, 0.9],
      baseline: [0.1, 0.1, 0.1],
    })), (e) => e.code === 'INVALID_STATE');
    applyActivateCandidate(ctx, base.id, 'evidence://initial');
    // The initial baseline has no prior candidate to restore.
    assert.throws(() => prepareRollback(ctx, 'evidence://none'),
      isInvalidState);
    // Promote once, then a baseline that is no longer active is refused.
    const other = candidateSpecB();
    applyRecordCandidate(ctx, recordInput(other, OTHER_CONFIG));
    applyPromote(ctx, promotionInput({
      candidateId: cand.id,
      baselineId: base.id,
      candidates: [0.9, 0.9, 0.9],
      baseline: [0.1, 0.1, 0.1],
    }));
    assert.throws(() => preparePromote(ctx, promotionInput({
      candidateId: base.id,
      baselineId: other.id,
      candidates: [0.9, 0.9, 0.9],
      baseline: [0.1, 0.1, 0.1],
    })), isInvalidState);
    // Candidate ids must be registered anywhere in the flow.
    const missing = candidateSpec(
      { model: 'missing-v1' }, ['trace://missing'], ['evidence://missing']);
    assert.throws(() => preparePromote(ctx, promotionInput({
      candidateId: missing.id,
      baselineId: cand.id,
      candidates: [0.9, 0.9, 0.9],
      baseline: [0.1, 0.1, 0.1],
    })), (e) => e.code === 'NOT_FOUND');
    assert.throws(() => prepareActivateCandidate(ctx, 'f'.repeat(64),
      'evidence://missing'), (e) => e.code === 'NOT_FOUND');
    assert.throws(() => prepareRecordCandidate(ctx, {
      ...activateInput, extra: true,
    }), isEvalMalformed);
    assert.throws(() => candidateSpec(
      BASELINE_CONFIG, [], []), isEvalMalformed);
    assert.throws(() => applyRollback(ctx, ''), isEvalMalformed);
  } finally {
    cleanup(dir);
  }
});

// ---------------------------------------------------------------------------
// Integrity, tamper detection and malformed stores
// ---------------------------------------------------------------------------

test('tampered candidate, active pointer or audit chain fails closed', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const base = baselineSpec();
    const cand = candidateSpecA();
    await cliRecord(dir, 'baseline', base, BASELINE_CONFIG);
    await cliRecord(dir, 'candidate-a', cand, CANDIDATE_CONFIG);
    const act = fakeIO();
    assert.equal(await run([
      'eval', 'activate', base.id, '--project', dir,
      '--evidence-ref', 'evidence://initial', '--apply',
    ], act), 0);
    const promote = promotionInput({
      candidateId: cand.id,
      baselineId: base.id,
      candidates: [0.9, 0.8, 0.7],
      baseline: [0.6, 0.7, 0.5],
    });
    writeJson(dir, 'eval-inputs/promote.json', promote);
    const io = fakeIO();
    assert.equal(await run([
      'eval', 'promote', '--project', dir,
      '--input', path.join(dir, 'eval-inputs', 'promote.json'), '--apply',
    ], io), 0);
    assert.equal(readEvalRegistry(ctx).active, cand.id);

    const stateDir = path.join(dir, '.scopegrain', 'state', 'eval');
    const candidateFile = path.join(
      stateDir, 'candidates', `${base.id}.json`);
    const activeFile = path.join(stateDir, 'active.json');
    const auditFile = path.join(stateDir, 'audit.jsonl');
    const originalCandidate = fs.readFileSync(candidateFile, 'utf8');
    const originalActive = fs.readFileSync(activeFile, 'utf8');
    const originalAudit = fs.readFileSync(auditFile, 'utf8');

    // Tampered candidate reference breaks the content address.
    const tamperedCandidate = JSON.parse(originalCandidate);
    tamperedCandidate.traceRefs = ['trace://tampered'];
    fs.writeFileSync(candidateFile, `${JSON.stringify(tamperedCandidate)}\n`);
    assert.throws(() => readEvalRegistry(ctx), isEvalMalformed);
    const cliTampered = fakeIO();
    assert.equal(await run(['eval', 'registry', '--project', dir],
      cliTampered), 1);
    assert.equal(lastError(cliTampered).code, 'EVAL_MALFORMED');
    fs.writeFileSync(candidateFile, originalCandidate);

    // Tampered audit line breaks the hash chain.
    const lines = originalAudit.trimEnd().split('\n');
    const tamperedEntry = JSON.parse(lines[1]);
    tamperedEntry.evidenceRef = 'evidence://tampered';
    lines[1] = JSON.stringify(tamperedEntry);
    fs.writeFileSync(auditFile, `${lines.join('\n')}\n`);
    assert.throws(() => readEvalRegistry(ctx), isEvalMalformed);
    fs.writeFileSync(auditFile, originalAudit);

    // Unterminated audit tail and a mismatched active pointer fail closed.
    fs.writeFileSync(auditFile, originalAudit.trimEnd());
    assert.throws(() => readEvalRegistry(ctx), isEvalMalformed);
    fs.writeFileSync(auditFile, originalAudit);
    const tamperedActive = JSON.parse(originalActive);
    tamperedActive.candidateId = 'f'.repeat(64);
    fs.writeFileSync(activeFile,
      `${JSON.stringify(tamperedActive, null, 2)}\n`);
    assert.throws(() => readEvalRegistry(ctx), isEvalMalformed);
    fs.writeFileSync(activeFile, originalActive);

    // Restored bytes verify again.
    assert.equal(readEvalRegistry(ctx).active, cand.id);
  } finally {
    cleanup(dir);
  }
});

test('example promotion document parses under the closed contract', () => {
  const example = JSON.parse(fs.readFileSync(
    new URL('../eval/promotion-example.json', import.meta.url), 'utf8'));
  const parsed = parsePromotionInput(example);
  assert.equal(parsed.comparison.passed, true);
  assert.equal(parsed.samples.length, example.seeds.length);
});
