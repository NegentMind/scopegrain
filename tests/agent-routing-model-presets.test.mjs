// SPDX-License-Identifier: Apache-2.0
// Model lanes in the single live routing source (tasks 359/360, decision
// 397): policy/agent-routing.json gains optional modelPresets (extends
// inheritance), agentModels and tierModels. Existing files without the
// new maps validate unchanged and resolve no lane; unknown keys, dangling
// preset references, cycles and incomplete lanes fail closed. The
// OpenCode native projection emits model/variant only for roles the
// policy declares a lane for, byte-equivalent otherwise; other hosts are
// a deliberate no-op.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createTask } from '../src/core/tasks.mjs';
import { createConfig } from '../src/core/config.mjs';
import {
  loadAgentRouting, resolveAgentRouting, resolveRoleModelLane,
} from '../src/core/agent-routing.mjs';
import { renderNativeAdapters } from '../src/hosts/native.mjs';
import {
  DEFAULT_ANSWERS, bootstrappedMiniCtx, cleanup, makeTempDir, writeJson,
} from './helpers.mjs';

const ROUTING_REL = '.scopegrain/policy/agent-routing.json';
const CFG_REL = '.scopegrain/config.json';

function writeRouting(dir, doc) {
  writeJson(dir, ROUTING_REL, { schemaVersion: 1, rules: [], ...doc });
}

function assertPolicyMalformed(fn, label) {
  assert.throws(fn, (e) => e.code === 'POLICY_MALFORMED', label);
}

test('absent or lane-free routing policy validates unchanged and resolves no lane', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    // Missing file: empty policy with empty lane maps.
    const missing = loadAgentRouting(ctx);
    assert.deepEqual(missing.modelPresets, {});
    assert.deepEqual(missing.agentModels, {});
    assert.deepEqual(missing.tierModels, {});
    const task = createTask(ctx, {
      title: 'ordinary work', contract: 'c', authorContext: 'a', scope: [],
      agentRole: 'implementer', modelTier: 'fast',
    });
    assert.equal(resolveAgentRouting(ctx, task).effectiveModelLane, null);
    assert.equal(resolveRoleModelLane(missing, 'implementer'), null);

    // Legacy shape (tier rules only, as in the shipped template).
    writeRouting(dir, {
      defaultModelTier: 'fast',
      rules: [{ id: 'model-tier-fast', match: { modelTier: 'fast' },
        requiredCapabilities: ['model-tier-fast'] }],
    });
    const policy = loadAgentRouting(ctx);
    assert.deepEqual(policy.modelPresets, {});
    assert.deepEqual(policy.agentModels, {});
    assert.equal(policy.defaultModelTier, 'fast');
    const route = resolveAgentRouting(ctx, task);
    assert.equal(route.effectiveModelTier, 'fast');
    assert.equal(route.effectiveModelLane, null,
      'no lane configuration means no lane, never an invented model');
  } finally { cleanup(dir); }
});

test('preset extends inheritance resolves ancestor < child < role override', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    writeRouting(dir, {
      modelPresets: {
        base: { model: 'acme/base-model', variant: 'low' },
        tuned: { extends: 'base', variant: 'high' },
        leaf: { extends: 'tuned', model: 'acme/leaf-model' },
      },
      agentModels: {
        implementer: { preset: 'leaf' },
        reviewer: { preset: 'tuned', model: 'acme/reviewer-model' },
      },
    });
    const policy = loadAgentRouting(ctx);
    assert.deepEqual(resolveRoleModelLane(policy, 'implementer'), {
      model: 'acme/leaf-model', variant: 'high', chain: null,
      source: 'agent', preset: 'leaf',
    }, 'model from leaf, variant inherited tuned <- base');
    assert.deepEqual(resolveRoleModelLane(policy, 'reviewer'), {
      model: 'acme/reviewer-model', variant: 'high', chain: null,
      source: 'agent', preset: 'tuned',
    }, 'inline role model overrides the preset model, variant inherited');
    assert.equal(resolveRoleModelLane(policy, 'architect'), null);

    const task = createTask(ctx, {
      title: 'routed work', contract: 'c', authorContext: 'a', scope: [],
      agentRole: 'implementer',
    });
    const route = resolveAgentRouting(ctx, task);
    assert.equal(route.effectiveModelLane.model, 'acme/leaf-model');
    assert.equal(route.effectiveModelLane.variant, 'high');
    assert.equal(route.effectiveModelLane.source, 'agent');
  } finally { cleanup(dir); }
});

test('tier lanes apply by effective tier and lose to agent lanes', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    writeRouting(dir, {
      defaultModelTier: 'fast',
      modelPresets: {
        cheap: { model: 'acme/cheap-model' },
        deep: { model: 'acme/deep-model', variant: 'max' },
      },
      tierModels: {
        fast: { preset: 'cheap' },
        reasoning: { preset: 'deep' },
      },
      agentModels: {
        implementer: { model: 'acme/specialist-model' },
      },
    });
    const policy = loadAgentRouting(ctx);
    // Role lane wins over the default-tier lane.
    assert.equal(resolveRoleModelLane(policy, 'implementer').model,
      'acme/specialist-model');
    assert.equal(resolveRoleModelLane(policy, 'implementer').source, 'agent');
    // Other roles fall back to tierModels[defaultModelTier].
    const lead = resolveRoleModelLane(policy, 'lead');
    assert.equal(lead.model, 'acme/cheap-model');
    assert.equal(lead.source, 'tier');
    // An explicit tier argument selects that tier lane.
    const deep = resolveRoleModelLane(policy, 'lead', 'reasoning');
    assert.equal(deep.model, 'acme/deep-model');
    assert.equal(deep.variant, 'max');
    assert.equal(resolveRoleModelLane(policy, 'lead', 'standard'), null);

    const reasoningTask = createTask(ctx, {
      title: 'hard work', contract: 'c', authorContext: 'a', scope: [],
      agentRole: 'lead', modelTier: 'reasoning',
    });
    const route = resolveAgentRouting(ctx, reasoningTask);
    assert.equal(route.effectiveModelLane.model, 'acme/deep-model');
    assert.equal(route.effectiveModelLane.source, 'tier');
  } finally { cleanup(dir); }
});

test('ordered chains stay declared data and replace scalar inheritance', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    writeRouting(dir, {
      modelPresets: {
        scalar: { model: 'acme/scalar-model', variant: 'low' },
        chained: {
          extends: 'scalar',
          chain: [
            { model: 'acme/first-model', variant: 'high' },
            { model: 'acme/second-model' },
          ],
        },
      },
      agentModels: {
        implementer: { preset: 'chained' },
      },
    });
    const policy = loadAgentRouting(ctx);
    assert.deepEqual(policy.agentModels.implementer, { preset: 'chained' });
    const lane = resolveRoleModelLane(policy, 'implementer');
    assert.equal(lane.model, null,
      'a chain layer replaces the inherited scalar model/variant');
    assert.equal(lane.variant, null);
    assert.deepEqual(lane.chain, [
      { model: 'acme/first-model', variant: 'high' },
      { model: 'acme/second-model', variant: null },
    ], 'chain order and per-entry variants preserved as data');
  } finally { cleanup(dir); }
});

test('lane policy shape fails closed on unknown keys, references and cycles', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const cases = [
      ['unknown root key', { bogus: true }],
      ['unknown preset key', { modelPresets: { a: { model: 'acme/m', bogus: 1 } } }],
      ['unknown agent entry key', { agentModels: { implementer: { model: 'acme/m', bogus: 1 } } }],
      ['unknown chain entry key', { agentModels: { implementer: { chain: [{ model: 'acme/m', bogus: 1 }] } } }],
      ['model and chain together', { agentModels: { implementer: { model: 'acme/m', chain: [{ model: 'acme/n' }] } } }],
      ['empty agent entry', { agentModels: { implementer: {} } }],
      ['variant-only entry without a preset', { agentModels: { implementer: { variant: 'high' } } }],
      ['unknown preset reference', { agentModels: { implementer: { preset: 'nope' } } }],
      ['unknown extends target', { modelPresets: { a: { extends: 'nope', model: 'acme/m' } } }],
      ['extends cycle', { modelPresets: {
        a: { extends: 'b', model: 'acme/m' },
        b: { extends: 'a', variant: 'high' },
      } }],
      ['unknown tier key', { tierModels: { frontier: { model: 'acme/m' } } }],
      ['unsafe model id', { agentModels: { implementer: { model: 'acme/$ARGUMENTS' } } }],
      ['variant on a chain lane', {
        modelPresets: { c: { chain: [{ model: 'acme/m' }] } },
        agentModels: { implementer: { preset: 'c', variant: 'high' } },
      }],
    ];
    for (const [label, doc] of cases) {
      writeRouting(dir, doc);
      assertPolicyMalformed(() => loadAgentRouting(ctx), label);
    }
    // A partial (variant-only) preset is a legal composition unit until
    // an agent/tier entry tries to complete a lane from it.
    writeRouting(dir, {
      modelPresets: { onlyvariant: { variant: 'high' } },
    });
    const ok = loadAgentRouting(ctx);
    assert.deepEqual(ok.modelPresets, { onlyvariant: { variant: 'high' } });
    writeRouting(dir, {
      modelPresets: { onlyvariant: { variant: 'high' } },
      agentModels: { implementer: { preset: 'onlyvariant' } },
    });
    assertPolicyMalformed(() => loadAgentRouting(ctx),
      'agent lane completing to no model fails closed');
  } finally { cleanup(dir); }
});

function opencodeCfg(hosts = ['opencode']) {
  return createConfig(makeTempDir('x'), { ...DEFAULT_ANSWERS, hosts }, {});
}

function agentFile(files, host, role, root = '.opencode/agents') {
  const rel = files.find((f) => f.rel.includes(`/integrations/native/${host}/`)
    && f.rel.includes(`/${root}/`)
    && f.rel.endsWith(`/scopegrain-${role}.md`));
  assert.ok(rel, `expected ${host} agent bridge for ${role}`);
  return rel.content.toString('utf8');
}

test('opencode adapter emits declared lanes and stays byte-identical without them', () => {
  const emptyRoot = makeTempDir('lane-empty');
  const bare = renderNativeAdapters(opencodeCfg(),
    { configRel: CFG_REL, projectRoot: emptyRoot });
  const bareText = agentFile(bare.files, 'opencode', 'implementer');
  assert.ok(!bareText.split(/^---$/m)[1].includes('\nmodel:'),
    'no routing policy declares no model');

  // An explicitly empty routing policy renders byte-identically.
  const injectedEmpty = renderNativeAdapters(opencodeCfg(), {
    configRel: CFG_REL, projectRoot: emptyRoot,
    agentRouting: {
      schemaVersion: 1, rules: [], source: null, defaultModelTier: null,
      modelPresets: {}, agentModels: {}, tierModels: {},
    },
  });
  assert.equal(agentFile(injectedEmpty.files, 'opencode', 'implementer'),
    bareText);
  assert.equal(agentFile(injectedEmpty.files, 'opencode', 'reviewer'),
    agentFile(bare.files, 'opencode', 'reviewer'));

  // Declared lanes: scalar via preset inheritance, chain via first entry.
  const laneRoot = makeTempDir('lane-project');
  try {
    writeRouting(laneRoot, {
      modelPresets: {
        base: { model: 'acme/base-model', variant: 'low' },
        tuned: { extends: 'base', variant: 'high' },
      },
      agentModels: {
        implementer: { preset: 'tuned' },
        reviewer: {
          chain: [
            { model: 'acme/first-model', variant: 'high' },
            { model: 'acme/second-model' },
          ],
        },
      },
    });
    const withLanes = renderNativeAdapters(opencodeCfg(),
      { configRel: CFG_REL, projectRoot: laneRoot });
    const impl = agentFile(withLanes.files, 'opencode', 'implementer');
    const implHead = impl.split(/^---$/m)[1];
    assert.ok(implHead.includes('model: "acme/base-model"'), implHead);
    assert.ok(implHead.includes('variant: "high"'), implHead);
    assert.ok(implHead.includes('mode: subagent'),
      'host variant frontmatter intact alongside the lane');

    const rev = agentFile(withLanes.files, 'opencode', 'reviewer');
    const revHead = rev.split(/^---$/m)[1];
    assert.ok(revHead.includes('model: "acme/first-model"'), revHead);
    assert.ok(revHead.includes('variant: "high"'), revHead);
    assert.ok(!rev.includes('acme/second-model'),
      'fallback chain entries are data only, never emitted');

    // Roles without a declared lane keep the byte-identical bridge.
    assert.equal(agentFile(withLanes.files, 'opencode', 'lead'),
      agentFile(bare.files, 'opencode', 'lead'));

    // modelSelection stays host-policy in the activation plan.
    for (const e of withLanes.activationPlan.entries) {
      assert.equal(e.modelSelection, 'host-policy');
    }
  } finally { cleanup(laneRoot); cleanup(emptyRoot); }
});

test('tier lane reaches every opencode role without an agent lane', () => {
  const laneRoot = makeTempDir('lane-tier');
  try {
    writeRouting(laneRoot, {
      defaultModelTier: 'fast',
      tierModels: { fast: { model: 'acme/cheap-model', variant: 'low' } },
      agentModels: { implementer: { model: 'acme/specialist-model' } },
    });
    const { files } = renderNativeAdapters(opencodeCfg(),
      { configRel: CFG_REL, projectRoot: laneRoot });
    const leadHead = agentFile(files, 'opencode', 'lead').split(/^---$/m)[1];
    assert.ok(leadHead.includes('model: "acme/cheap-model"'), leadHead);
    assert.ok(leadHead.includes('variant: "low"'), leadHead);
    const implHead = agentFile(files, 'opencode', 'implementer')
      .split(/^---$/m)[1];
    assert.ok(implHead.includes('model: "acme/specialist-model"'), implHead);
    assert.ok(!implHead.includes('\nvariant:'),
      'agent lane without variant emits no variant line');
  } finally { cleanup(laneRoot); }
});

test('hosts without a model field are a no-op for declared lanes', () => {
  const laneRoot = makeTempDir('lane-hosts');
  try {
    writeRouting(laneRoot, {
      agentModels: { implementer: { model: 'acme/opencode-only-model' } },
    });
    const claudeWith = renderNativeAdapters(opencodeCfg(['claude']), {
      configRel: CFG_REL, agentRouting: loadAgentRouting({
        projectRoot: laneRoot, configDir: '.scopegrain',
      }),
    });
    const claudeBare = renderNativeAdapters(opencodeCfg(['claude']),
      { configRel: CFG_REL });
    assert.equal(
      agentFile(claudeWith.files, 'claude', 'implementer', '.claude/agents'),
      agentFile(claudeBare.files, 'claude', 'implementer', '.claude/agents'),
      'claude projection ignores lanes byte-for-byte');
    assert.ok(!agentFile(claudeWith.files, 'claude', 'implementer',
      '.claude/agents').includes('acme/opencode-only-model'));
  } finally { cleanup(laneRoot); }
});

test('adapter fails closed on lanes the policy resolver rejects', () => {
  assertPolicyMalformed(() => renderNativeAdapters(opencodeCfg(), {
    configRel: CFG_REL, projectRoot: makeTempDir('x'),
    agentRouting: { agentModels: { implementer: { preset: 'nope' } } },
  }), 'unknown preset reference');
  assertPolicyMalformed(() => renderNativeAdapters(opencodeCfg(), {
    configRel: CFG_REL, projectRoot: makeTempDir('x'),
    agentRouting: { agentModels: { implementer: { model: 'acme/!`whoami`' } } },
  }), 'unsafe model literal');
});

test('bootstrapped template policy carries no lanes (init stays model-free)', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const template = JSON.parse(fs.readFileSync(
      path.join(process.cwd(), 'policy', 'agent-routing.json'), 'utf8'));
    assert.equal(template.modelPresets, undefined);
    assert.equal(template.agentModels, undefined);
    assert.equal(template.tierModels, undefined);
    cleanup(dir);
    void ctx;
  } catch (e) {
    cleanup(dir);
    throw e;
  }
});
