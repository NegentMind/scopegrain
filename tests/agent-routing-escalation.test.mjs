// SPDX-License-Identifier: Apache-2.0
// Model-tier routing and advisory escalation: policy matching consumes the
// declared/default tier, repeated same-error failures climb fast -> standard
// -> reasoning before the human escalation recommendation. The resolver is
// read-only and never changes authorization or lifecycle gates.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTask } from '../src/core/tasks.mjs';
import {
  loadAgentRouting, resolveAgentRouting,
} from '../src/core/agent-routing.mjs';
import {
  bootstrappedMetaCtx, cleanup, writeJson,
} from './helpers.mjs';

const failCheck = (evidence) => ({
  command: 'npm test', cwd: '.', status: 'fail', evidence,
});
const withVerification = (task, checks) => ({
  ...task,
  verification: { schemaVersion: 1, checks },
});

test('repo template routes modelTier to explicit tier capabilities', () => {
  const { dir, ctx } = bootstrappedMetaCtx();
  try {
    const policy = loadAgentRouting(ctx);
    assert.equal(policy.defaultModelTier, 'fast');
    assert.equal(policy.modelEscalation.enabled, true);
    const task = createTask(ctx, {
      title: 'ordinary implementation', contract: 'c', authorContext: 'a',
      scope: [], modelTier: 'standard', requiredCapabilities: ['declared-cap'],
    });
    const route = resolveAgentRouting(ctx, task);
    assert.equal(route.matched, true);
    assert.equal(route.ruleId, 'model-tier-standard');
    assert.equal(route.declaredModelTier, 'standard');
    assert.equal(route.effectiveModelTier, 'standard');
    assert.equal(route.modelTierFallback, 'declared');
    assert.deepEqual(route.effectiveRequiredCapabilities,
      ['model-tier-standard', 'declared-cap']);
  } finally { cleanup(dir); }
});

test('policy default supplies the input tier when the task declaration is absent', () => {
  const { dir, ctx } = bootstrappedMetaCtx();
  try {
    const task = createTask(ctx, {
      title: 'ordinary implementation', contract: 'c', authorContext: 'a',
      scope: [],
    });
    const route = resolveAgentRouting(ctx, task);
    assert.equal(route.declaredModelTier, null);
    assert.equal(route.effectiveModelTier, 'fast');
    assert.equal(route.modelTierFallback, 'policy-default');
    assert.equal(route.ruleId, 'model-tier-fast');
    assert.ok(route.effectiveRequiredCapabilities.includes('model-tier-fast'));
  } finally { cleanup(dir); }
});

test('same trailing error escalates one model tier per failure before human escalation', () => {
  const { dir, ctx } = bootstrappedMetaCtx();
  try {
    const task = createTask(ctx, {
      title: 'hard fix', contract: 'c', authorContext: 'a', scope: [],
      modelTier: 'fast',
    });
    const same = 'src/x.mjs:10 TypeError: boom';
    const one = resolveAgentRouting(ctx,
      withVerification(task, [failCheck(same)]));
    assert.equal(one.modelEscalation.consecutiveSameErrorFailures, 1);
    assert.equal(one.modelEscalation.action, 'escalate-tier');
    assert.equal(one.modelEscalation.recommendedModelTier, 'standard');
    assert.equal(one.modelEscalation.humanEscalation, false);
    assert.match(one.modelEscalation.failureFingerprint, /^[0-9a-f]{64}$/);

    const two = resolveAgentRouting(ctx,
      withVerification(task, [failCheck(same), failCheck(same)]));
    assert.equal(two.modelEscalation.consecutiveSameErrorFailures, 2);
    assert.equal(two.modelEscalation.steps, 1,
      'the failure count triggers one step; it is not a cost multiplier');
    assert.equal(two.modelEscalation.action, 'escalate-tier');
    assert.equal(two.modelEscalation.recommendedModelTier, 'standard');

    const standardTask = createTask(ctx, {
      title: 'hard fix standard', contract: 'c', authorContext: 'a', scope: [],
      modelTier: 'standard',
    });
    const standard = resolveAgentRouting(ctx,
      withVerification(standardTask, [failCheck(same)]));
    assert.equal(standard.modelEscalation.recommendedModelTier, 'reasoning');
    const reasoningTask = createTask(ctx, {
      title: 'hard fix reasoning', contract: 'c', authorContext: 'a', scope: [],
      modelTier: 'reasoning',
    });
    const reasoningOne = resolveAgentRouting(ctx,
      withVerification(reasoningTask, [failCheck(same)]));
    assert.equal(reasoningOne.modelEscalation.action, 'none',
      'the first top-tier failure does not tighten the existing owner gate');
    const reasoning = resolveAgentRouting(ctx,
      withVerification(reasoningTask, [failCheck(same), failCheck(same)]));
    assert.equal(reasoning.modelEscalation.action, 'escalate-human');
    assert.equal(reasoning.modelEscalation.recommendedModelTier, null);
    assert.equal(reasoning.modelEscalation.humanEscalation, true);
    assert.equal(reasoning.modelEscalation.humanEscalationThreshold, 2);
  } finally { cleanup(dir); }
});

test('a different trailing error resets the consecutive same-error count', () => {
  const { dir, ctx } = bootstrappedMetaCtx();
  try {
    const task = createTask(ctx, {
      title: 'hard fix', contract: 'c', authorContext: 'a', scope: [],
      modelTier: 'fast',
    });
    const checks = [
      failCheck('src/a.mjs:1 first error'),
      failCheck('src/a.mjs:1 first error'),
      failCheck('src/b.mjs:2 different error'),
    ];
    const route = resolveAgentRouting(ctx, withVerification(task, checks));
    assert.equal(route.modelEscalation.consecutiveSameErrorFailures, 1);
    assert.equal(route.modelEscalation.recommendedModelTier, 'standard');
    // A passing trailing check means there is no active failure ladder.
    const passing = withVerification(task, [
      failCheck('src/a.mjs:1 first error'),
      { command: 'npm test', cwd: '.', status: 'pass', evidence: 'ok' },
    ]);
    assert.equal(resolveAgentRouting(ctx, passing)
      .modelEscalation.consecutiveSameErrorFailures, 0);
  } finally { cleanup(dir); }
});

test('sameErrorFailuresPerStep=N is policy-controlled and caller evidence is explicit', () => {
  const { dir, ctx } = bootstrappedMetaCtx();
  try {
    writeJson(dir, '.scopegrain/policy/agent-routing.json', {
      schemaVersion: 1,
      defaultModelTier: 'fast',
      modelEscalation: { enabled: true, sameErrorFailuresPerStep: 2 },
      rules: [],
    });
    const task = createTask(ctx, {
      title: 'hard fix', contract: 'c', authorContext: 'a', scope: [],
    });
    const one = resolveAgentRouting(ctx, task, { sameErrorFailures: 1 });
    assert.equal(one.modelEscalation.action, 'none');
    assert.equal(one.modelEscalation.evidenceBasis,
      'caller-provided same-error failure count');
    const two = resolveAgentRouting(ctx, task, { sameErrorFailures: 2 });
    assert.equal(two.modelEscalation.action, 'escalate-tier');
    assert.equal(two.modelEscalation.recommendedModelTier, 'standard');
    const standardTask = { ...task, modelTier: 'standard' };
    const atStandard = resolveAgentRouting(ctx, standardTask,
      { sameErrorFailures: 2 });
    assert.equal(atStandard.modelEscalation.recommendedModelTier, 'reasoning');
    const reasoningTask = { ...task, modelTier: 'reasoning' };
    const atReasoning = resolveAgentRouting(ctx, reasoningTask,
      { sameErrorFailures: 2 });
    assert.equal(atReasoning.modelEscalation.action, 'escalate-human');
    assert.throws(() => resolveAgentRouting(ctx, task, { bogus: 1 }),
      (e) => e.code === 'INVALID_ARGS');
  } finally { cleanup(dir); }
});

test('modelTier policy shape fails closed on unknown values', () => {
  const { dir, ctx } = bootstrappedMetaCtx();
  try {
    writeJson(dir, '.scopegrain/policy/agent-routing.json', {
      schemaVersion: 1,
      rules: [{ id: 'bad', match: { modelTier: 'frontier' },
        requiredCapabilities: ['x'] }],
    });
    const task = createTask(ctx, {
      title: 'x', contract: 'c', authorContext: 'a', scope: [],
    });
    assert.throws(() => resolveAgentRouting(ctx, task),
      (e) => e.code === 'POLICY_MALFORMED');
  } finally { cleanup(dir); }
});
