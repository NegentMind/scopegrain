// SPDX-License-Identifier: Apache-2.0
// Schema <-> runtime-validator parity (task da469239): the same valid/invalid
// fixtures are fed to the hand-written runtime validators and to the bounded
// JSON Schema evaluator. Any accept/reject divergence fails the test.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createConfig, validateConfigObject } from '../src/core/config.mjs';
import { createTask, validateTaskShape } from '../src/core/tasks.mjs';
import {
  preparePlan, validatePlanShape,
} from '../src/core/plans.mjs';
import { applyPlan, preflightPlan } from '../src/core/bootstrap.mjs';
import { errorsFor } from '../src/core/schema-subset.mjs';
import {
  loadSchema, schemaErrorsFor, validateSchemaValue,
} from '../src/core/schema-contracts.mjs';
import { assessment } from './methodology-fixtures.mjs';
import {
  VALID_ANSWERS, bootstrappedCtx, cleanup, makeTempDir, readJson,
} from './helpers.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

function runtimeAccepts(validator, value) {
  try {
    validator(structuredClone(value));
    return { ok: true, error: null };
  } catch (e) {
    return { ok: false, error: e?.message ?? String(e) };
  }
}

function schemaAccepts(name, value) {
  const errors = schemaErrorsFor(name, value);
  return { ok: errors.length === 0, errors };
}

function pairVerdicts(name, validator, value) {
  const runtime = runtimeAccepts(validator, value);
  const schema = schemaAccepts(name, value);
  return {
    runtimeOk: runtime.ok,
    schemaOk: schema.ok,
    runtimeError: runtime.error,
    schemaErrors: schema.errors,
    diverged: runtime.ok !== schema.ok,
  };
}

function assertParity(label, name, validator, value, expected) {
  const verdict = pairVerdicts(name, validator, value);
  assert.equal(verdict.diverged, false,
    `${label}: schema accepted=${verdict.schemaOk} runtime accepted=${verdict.runtimeOk}; `
    + `schema errors: ${verdict.schemaErrors.join('; ')}; runtime error: ${verdict.runtimeError}`);
  if (expected !== undefined) {
    assert.equal(verdict.runtimeOk, expected,
      `${label}: expected runtime ${expected ? 'accept' : 'reject'}`);
  }
  return verdict;
}

test('parity harness detects schema/runtime divergence in both directions', () => {
  const rejectsAll = () => { throw new Error('rejected'); };
  const schemaObject = { type: 'object' };
  const schemaNeedsX = { type: 'object', required: ['x'] };

  const schemaStricter = {
    runtimeOk: true,
    schemaOk: errorsFor(schemaNeedsX, {}, {}).length === 0,
  };
  assert.equal(schemaStricter.schemaOk, false);
  assert.equal(schemaStricter.runtimeOk !== schemaStricter.schemaOk, true);

  const runtimeStricter = {
    runtimeOk: runtimeAccepts(rejectsAll, {}).ok,
    schemaOk: errorsFor(schemaObject, {}, {}).length === 0,
  };
  assert.equal(runtimeStricter.runtimeOk, false);
  assert.equal(runtimeStricter.schemaOk, true);
  assert.equal(runtimeStricter.runtimeOk !== runtimeStricter.schemaOk, true);

  // Agreement in either direction is not a divergence.
  const bothReject = {
    runtimeOk: runtimeAccepts(rejectsAll, {}).ok,
    schemaOk: errorsFor(schemaNeedsX, {}, {}).length === 0,
  };
  assert.equal(bothReject.runtimeOk, false);
  assert.equal(bothReject.schemaOk, false);
  assert.equal(bothReject.runtimeOk !== bothReject.schemaOk, false);
});

test('config schema and validateConfigObject accept and reject the same fixtures', () => {
  const dir = makeTempDir('parity-config');
  try {
    const valid = createConfig(dir, VALID_ANSWERS, {
      fingerprint: 'a'.repeat(64),
      stacks: [{ name: 'node', manifests: ['package.json'] }],
      evidence: [{ type: 'manifest', path: 'package.json' }],
    });
    assertParity('valid persisted config', 'config',
      validateConfigObject, valid, true);
    assert.equal(validateSchemaValue('config', valid).ok, true);

    const invalid = [
      ['extra root key', { ...valid, extra: true }],
      ['wrong schemaVersion', { ...valid, schemaVersion: 2 }],
      ['unknown host', { ...valid, hosts: ['not-a-host'] }],
      ['missing required path', (() => {
        const c = structuredClone(valid); delete c.paths.tasks; return c;
      })()],
      ['unknown path key', (() => {
        const c = structuredClone(valid); c.paths.extra = 'x'; return c;
      })()],
      ['unknown methodology', { ...valid, methodology: 'nope' }],
      ['bad intake mode', { ...valid, intake: { mode: 'always' } }],
      ['non-boolean versioning', {
        ...valid, versioning: { ...valid.versioning, tasks: 'yes' },
      }],
      ['missing versioning key', (() => {
        const c = structuredClone(valid); delete c.versioning.state; return c;
      })()],
      ['bad verification mode', {
        ...valid, verification: { mode: 'auto', commands: [] },
      }],
      ['duplicate catalog selection', {
        ...valid,
        catalog: {
          selection: { profile: 'core', with: ['skills:a', 'skills:a'] },
        },
      }],
      ['unknown personal field', {
        ...valid, personal: { rosterPermissions: 'owner-led', nope: 'x' },
      }],
    ];
    for (const [label, value] of invalid) {
      assertParity(label, 'config', validateConfigObject, value, false);
    }
  } finally { cleanup(dir); }
});

test('task schema and validateTaskShape accept and reject the same fixtures', () => {
  const { dir, ctx } = bootstrappedCtx();
  try {
    const applied = createTask(ctx, {
      title: 'Parity task', contract: 'C', authorContext: 'parity-author',
      scope: ['src/x'], backlog: 'core', priority: 'p1', severity: 'high',
      type: 'bug', effort: 'days', estimate: { turns: 2, appetite: 'days' },
      source: 'FIND-PARITY', relations: { see: ['ref-1'] },
      dependsOn: [], goalIds: [],
      analysis: { impact: 'x', invariants: 'y' },
      steps: [{ name: 'step one' }], notes: ['note'], skills: ['skill-x'],
      uncertainty: { uphill: 1, downhill: 2 },
      allowedTools: ['shell.exec'], requiredCapabilities: ['cap'],
      agentRole: 'reviewer',
      expectedOutputs: [{ path: 'src/x', mustExist: true }],
      sideEffects: 'reversible', executionType: 'atomic',
      outputContract: 'contract', reviewRubric: 'rubric',
      fallback: { onFail: 'stall', note: 'n' },
      contextInheritance: 'summary', modelTier: 'standard',
      directives: ['d'], sharedContext: { k: 'v' },
      dataClassification: 'internal',
      budget: { turns: 5, maxIterations: 3 },
      tags: ['t1'],
      blastRadius: {
        summary: 's', affectedPaths: ['src/x'], riskNote: 'r',
      },
      methodology: assessment(),
    });
    const stored = readJson(dir,
      `${ctx.config.paths.tasks}/${applied.id.toLowerCase()}.json`);
    assertParity('valid persisted V3 task', 'task',
      validateTaskShape, stored, true);

    const invalid = [
      ['extra root key', { ...stored, extra: true }],
      ['wrong schemaVersion', { ...stored, schemaVersion: 4 }],
      ['unknown state', { ...stored, state: 'BOGUS' }],
      ['negative revision', { ...stored, revision: -1 }],
      ['invalid priority', { ...stored, priority: 'p9' }],
      ['missing V3 key', (() => {
        const t = structuredClone(stored); delete t.priority; return t;
      })()],
      ['non-canonical timestamp', { ...stored, createdAt: 'not-a-date' }],
      ['empty history', { ...stored, history: [] }],
      ['bad disposition key', {
        ...stored, disposition: { kind: 'deferred', extra: true },
      }],
      ['discarded without reason', {
        ...stored, disposition: { kind: 'discarded' },
      }],
      ['bad fallback action', {
        ...stored, fallback: { onFail: 'other' },
      }],
      ['negative estimate turns', {
        ...stored, estimate: { turns: -1 },
      }],
      ['bad step status', {
        ...stored, steps: [{ name: 'step one', status: 'unknown' }],
      }],
      ['named risk without category', {
        ...stored,
        methodology: {
          ...stored.methodology, risk: 'named', riskCategories: [],
        },
      }],
    ];
    for (const [label, value] of invalid) {
      assertParity(label, 'task', validateTaskShape, value, false);
    }
  } finally { cleanup(dir); }
});

test('plan schema and validatePlanShape accept and reject the same V3 fixtures', () => {
  const { dir, ctx } = bootstrappedCtx();
  try {
    const prepared = preparePlan(ctx, {
      key: 'parity-plan', title: 'Parity plan', authorContext: 'ctx',
      appetite: 'weeks', cynefin: 'complex',
      premortem: 'scope drift', stopConditions: ['verify fails twice'],
      budget: { turns: 40, notes: 'ceiling' },
      riskRegister: [
        { risk: 'scope creep', likelihood: 'medium', impact: 'high' },
        { risk: 'data loss' },
      ],
      triage: {
        base: { decision: 'do' },
        docs: { decision: 'defer', reason: 'post-release' },
      },
      tasks: [
        { key: 'base', title: 'Base', contract: 'c', scope: [],
          dependsOn: [], priority: 'p0', backlog: 'core' },
        { key: 'docs', title: 'Docs', contract: 'c', scope: [],
          dependsOn: ['base'], triage: 'defer', triageReason: 'post-release' },
      ],
    });
    applyPlan(dir, preflightPlan(dir, prepared.files));
    const stored = readJson(dir, `${ctx.config.paths.plans}/parity-plan.json`);
    assertParity('valid persisted V3 plan', 'plan',
      validatePlanShape, stored, true);

    const invalid = [
      ['extra root key', { ...stored, extra: true }],
      ['wrong schemaVersion', { ...stored, schemaVersion: 4 }],
      ['missing V3 key', (() => {
        const p = structuredClone(stored); delete p.triage; return p;
      })()],
      ['empty tasks', { ...stored, tasks: [] }],
      ['bad appetite', { ...stored, appetite: 'months' }],
      ['bad inputDigest', { ...stored, inputDigest: 'not-a-digest' }],
      ['bad createdAt', { ...stored, createdAt: 'not-a-date' }],
      ['bad member triage', {
        ...stored,
        tasks: [{ ...stored.tasks[0], triage: 'maybe' }],
      }],
      ['unknown member key', {
        ...stored,
        tasks: [{ ...stored.tasks[0], extra: true }],
      }],
      ['bad risk likelihood', {
        ...stored,
        riskRegister: [{ risk: 'x', likelihood: 'extreme' }],
      }],
      ['negative budget turns', { ...stored, budget: { turns: -1 } }],
      ['half formal pair', {
        ...stored,
        specId: '11111111-1111-4111-8111-111111111111',
        designId: null,
      }],
    ];
    for (const [label, value] of invalid) {
      assertParity(label, 'plan', validatePlanShape, value, false);
    }
  } finally { cleanup(dir); }
});

test('workflow schema validates the canonical file and rejects authored drift', () => {
  const workflow = JSON.parse(fs.readFileSync(
    path.join(ROOT, 'policy', 'workflow.json'), 'utf8'));
  assert.equal(schemaErrorsFor('workflow', workflow).length, 0);
  const doc = loadSchema('workflow');
  const defs = doc.$defs ?? {};
  for (const candidate of [
    { ...workflow, schemaVersion: 2 },
    { ...workflow, extra: true },
    { ...workflow, transitions: { ...workflow.transitions, CLOSE: ['ACT'] } },
    { ...workflow, execution: { ...workflow.execution, shell: 'auto' } },
  ]) {
    assert.notEqual(errorsFor(doc, candidate, defs).length, 0);
  }
});

test('schema loader validates names and no CLI/MCP/API startup imports the evaluator', () => {
  assert.throws(() => loadSchema('../config'), /invalid schema name/);
  assert.throws(() => loadSchema('missing-schema'), /ENOENT|no such file/);
  const offenders = [];
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, ent.name);
      if (ent.isDirectory()) { if (ent.name !== 'node_modules') walk(abs); }
      else if (ent.isFile() && ent.name.endsWith('.mjs')
        && !/^schema-/.test(ent.name)) {
        const text = fs.readFileSync(abs, 'utf8');
        if (/schema-(?:subset|contracts)\.mjs/.test(text)) {
          offenders.push(path.relative(ROOT, abs).split(path.sep).join('/'));
        }
      }
    }
  };
  walk(path.join(ROOT, 'src'));
  walk(path.join(ROOT, 'bin'));
  assert.deepEqual(offenders, [],
    'the bounded evaluator must stay out of module-load startup paths');
});
