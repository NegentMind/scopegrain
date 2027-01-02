// SPDX-License-Identifier: Apache-2.0
// API <-> viewer contract (BC-VD-005): the typed client in
// viewer/src/lib/api.ts must agree with the server route table in BOTH
// directions — every client call matches a full route pattern (subpaths
// included), uses only query keys the route permits, and uses PUT only
// where the route declares it; every served route has a client. Payload
// samples additionally pin key field names/types so a server-side rename
// (the BC-VD-004 checksPassed/checksTotal incident) fails here first.
// 480: a second pass keeps dynamically built calls countable; item-level
// payloads (tasks/goals/plans/graph) are pinned from seeded records.
// 484: real spec/report/migration artifacts (production factories) pin
// their typed-data key sets against the generic ArtifactPanel render.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROUTES, createApiServer } from '../src/api/server.mjs';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { canonicalDigest } from '../src/core/digests.mjs';
import { prepareMigrationArtifact } from '../src/core/migrations.mjs';
import { preparePlan } from '../src/core/plans.mjs';
import { createTask } from '../src/core/tasks.mjs';
import { createGoal } from '../src/core/worklog.mjs';
import { bootstrappedMiniCtx, cleanup } from './helpers.mjs';
import {
  assessment, formalFixture, outcome, seedState,
} from './methodology-fixtures.mjs';

const CONFIG_REL = '.scopegrain/config.json';

function parseClientCalls(src) {
  // Every string literal with its offset, in source order.
  const literals = [];
  for (const m of src.matchAll(/'([^'\n]*)'|`([^`]*)`/g)) {
    literals.push({ text: m[1] ?? m[2] ?? '', index: m.index });
  }
  const calls = [];
  const byIndex = new Map();
  for (const lit of literals) {
    if (!lit.text.includes('/api/')) continue;
    const [pathPart, queryPart] = lit.text.split('?');
    const pattern = pathPart.split('/').filter(Boolean).map((seg) =>
      seg.includes('${') ? ':param' : seg);
    const keys = new Set();
    if (queryPart) {
      for (const piece of queryPart.split('&')) {
        const key = piece.split('=')[0].replace(/\$\{[^}]*$/, '').trim();
        if (key) keys.add(key);
      }
    }
    const call = { pattern, keys, raw: lit.text, index: lit.index, put: false };
    calls.push(call);
    byIndex.set(lit.index, call);
  }
  // Query-only literals (`?limit=${…}`, or continuation `&offset=${…}`
  // as in graphFiles) attach to the nearest preceding path literal in
  // the same expression. An orphan query literal is a loud failure,
  // symmetric with the PUT association below — never a silent skip.
  for (const lit of literals) {
    if (!(lit.text.startsWith('?') || lit.text.startsWith('&'))
      || !lit.text.includes('=')) continue;
    let owner = null;
    for (const call of calls) {
      if (call.index < lit.index && lit.index - call.index < 400) {
        owner = call;
      }
    }
    assert.ok(owner,
      `query literal ${JSON.stringify(lit.text)} has no preceding /api/ path literal`);
    for (const piece of lit.text.slice(1).split('&')) {
      const key = piece.split('=')[0].replace(/\$\{[^}]*$/, '').trim();
      if (key) owner.keys.add(key);
    }
  }
  // PUT association: the nearest preceding path literal of each
  // `method: 'PUT'` is the PUT call site.
  for (const m of src.matchAll(/method:\s*'PUT'/g)) {
    let owner = null;
    for (const call of calls) {
      if (call.index < m.index && m.index - call.index < 400) owner = call;
    }
    assert.ok(owner, `PUT call at offset ${m.index} has no path literal`);
    owner.put = true;
  }
  return calls;
}

function segMatches(clientSeg, routeSeg) {
  if (routeSeg.startsWith(':')) return true;
  return clientSeg === routeSeg;
}

function callMatchesRoute(call, route) {
  return call.pattern.length === route.pattern.length
    && call.pattern.every((seg, i) => segMatches(seg, route.pattern[i]));
}

function loadContract() {
  const src = fs.readFileSync(
    new URL('../viewer/src/lib/api.ts', import.meta.url), 'utf8');
  return { calls: parseClientCalls(src), routes: ROUTES };
}

test('client calls match full route patterns (subpaths included)', () => {
  const { calls, routes } = loadContract();
  assert.ok(calls.length >= 39,
    `expected the extractor to see the whole client, saw ${calls.length}`);
  assert.ok(routes.length >= 38, `route table shrank unexpectedly: ${routes.length}`);
  for (const call of calls) {
    assert.ok(routes.some((r) => callMatchesRoute(call, r)),
      `viewer calls ${call.raw} but no route pattern matches it`);
  }
});

test('client query keys are within each route\'s permitted set', () => {
  const { calls, routes } = loadContract();
  for (const call of calls) {
    const route = routes.find((r) => callMatchesRoute(call, r));
    if (!route) continue; // reported by the pattern test above
    for (const key of call.keys) {
      assert.ok(route.query.includes(key),
        `viewer sends ?${key}= to /${route.pattern.join('/')} but the route only permits ${route.query.join(', ') || '(none)'}`);
    }
  }
});

// The catalog PUT stays in the server as the opt-in write surface
// (--allow-write + per-startup token) but the viewer does not use it: the
// only write the viewer performs is the governed project-config editor
// (PUT /api/config behind --allow-config-write), declared below. This is
// the documented exception -- not a missing client.
// Task be411e22 decided: /api/plans/:key/status and /api/goals/:id stay as
// API-only read routes (documented in docs/viewer.md and docs/en/viewer.md)
// with no viewer consumer; the unused client methods were removed instead
// of keeping dead typed endpoints. This is a documented decision, not a
// missing client.
const SERVER_ONLY_ROUTES = new Set([
  'api/catalog/:kind/:id',
  'api/plans/:key/status',
  'api/goals/:id',
]);
// The viewer write surfaces: closed-body, preview-then-CAS edits of the
// project config (f3-project-settings), of the global user config
// (f3-global-settings) and of project data (f3-project-data-edit) --
// never a free-form document write.
const VIEWER_WRITE_ROUTES = new Set([
  'api/config', 'api/global-config', 'api/data',
]);

test('every served route has a client and PUT routes have a PUT client', () => {
  const { calls, routes } = loadContract();
  for (const route of routes) {
    const matched = calls.filter((c) => callMatchesRoute(c, route));
    if (SERVER_ONLY_ROUTES.has(route.pattern.join('/'))) continue;
    assert.ok(matched.length > 0,
      `server route /${route.pattern.join('/')} has no viewer client`);
    if (route.put) {
      if (VIEWER_WRITE_ROUTES.has(route.pattern.join('/'))) {
        assert.ok(matched.some((c) => c.put),
          `PUT-capable route /${route.pattern.join('/')} has no PUT client call`);
      } else {
        assert.ok(!matched.some((c) => c.put),
          `server-only PUT route /${route.pattern.join('/')} has a viewer PUT`);
      }
    }
  }
  for (const call of calls) {
    if (!call.put) continue;
    const route = routes.find((r) => callMatchesRoute(call, r));
    assert.ok(route?.put,
      `viewer PUTs ${call.raw} but the matched route declares no PUT handler`);
    assert.ok(VIEWER_WRITE_ROUTES.has(route.pattern.join('/')),
      `viewer PUTs ${call.raw}, outside the governed config editor`);
  }
  // Hard invariant of the viewer: the only PUTs are the config, global
  // config and data editors.
  assert.deepEqual(
    [...new Set(calls.filter((c) => c.put).map((c) => c.raw))],
    ['/api/config', '/api/global-config', '/api/data']);
});

async function serve(dir) {
  const api = createApiServer({
    project: dir, config: CONFIG_REL, port: 0,
  });
  const bound = await api.listen();
  const base = `http://${api.host}:${bound.port}`;
  return {
    get: async (rel) => {
      const res = await fetch(`${base}${rel}`);
      return { status: res.status, body: await res.json() };
    },
    close: () => api.close(),
  };
}

test('payload samples pin the field names the viewer renders', async () => {
  const { dir } = bootstrappedMiniCtx();
  const srv = await serve(dir);
  try {
    const health = await srv.get('/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.body.status, 'ok');
    assert.equal(typeof health.body.schemaVersion, 'number');

    const workspace = await srv.get('/api/workspace');
    assert.equal(workspace.status, 200);
    for (const key of ['tasks', 'plans', 'captures', 'journalOperations']) {
      assert.ok(key in workspace.body.counts, `workspace counts missing ${key}`);
    }

    const metrics = await srv.get('/api/metrics');
    assert.equal(metrics.status, 200);
    // BC-VD-004 regression guard: the viewer reads
    // verification.checksPassed/checksTotal; a rename back to
    // passed/checks must fail here.
    assert.equal(typeof metrics.body.verification.checksPassed, 'number');
    assert.equal(typeof metrics.body.verification.checksTotal, 'number');
    assert.ok(!('passed' in metrics.body.verification),
      'legacy metrics field "passed" reappeared');
    assert.ok(!('checks' in metrics.body.verification),
      'legacy metrics field "checks" reappeared');
    // Nested outcomes shape the Outcomes section dereferences: a rename
    // here (intervenciones, estTok, ...) must fail this contract.
    const oc = metrics.body.outcomes;
    assert.equal(typeof oc.count, 'number');
    assert.equal(typeof oc.byTerminalState, 'object');
    for (const k of ['full', 'partial', 'unavailable']) {
      assert.equal(typeof oc.coverage[k], 'number', `outcomes.coverage.${k}`);
    }
    assert.equal(typeof oc.transiciones.total, 'number');
    assert.ok('media' in oc.transiciones);
    assert.equal(typeof oc.reworks.total, 'number');
    assert.ok('tasa' in oc.reworks);
    assert.ok('p50' in oc.duracionMs && 'p99' in oc.duracionMs);
    assert.ok('total' in oc.estTok && 'p50' in oc.estTok);
    assert.equal(typeof oc.intervenciones.total, 'number');
    assert.ok('realTotal' in oc.tokens && 'realCoverage' in oc.tokens);
    assert.equal(typeof oc.skillOutcomeCoverage.entries, 'number');

    // Local retention signals (dd8f1293): the viewer panel dereferences
    // these sections; empty state and privacy flags stay explicit.
    const rs = metrics.body.retentionSignals;
    assert.equal(rs.schemaVersion, 1);
    assert.equal(rs.privacy.localOnly, true);
    assert.equal(rs.privacy.externalTelemetry, false);
    assert.equal(rs.privacy.automaticUpload, false);
    for (const section of ['conversion', 'repeatedTeams', 'hosts', 'defaultCost']) {
      assert.equal(typeof rs[section], 'object', `retentionSignals.${section}`);
      assert.ok(['ok', 'empty'].includes(rs[section].status),
        `retentionSignals.${section}.status`);
      assert.ok(Array.isArray(rs[section].limits));
    }
    assert.ok(Array.isArray(rs.hosts.recorded));
    assert.ok(Array.isArray(rs.limits));

    const tasks = await srv.get('/api/tasks');
    assert.equal(tasks.status, 200);
    assert.ok(Array.isArray(tasks.body.tasks));
    assert.ok(Array.isArray(tasks.body.malformed));
    assert.equal(typeof tasks.body.truncated, 'boolean');
    // TaskList.total is part of the typed client contract (be411e22).
    assert.equal(typeof tasks.body.total, 'number');

    const memory = await srv.get('/api/memory?log=lessons');
    assert.equal(memory.status, 200);
    assert.ok(Array.isArray(memory.body.entries));
    assert.equal(typeof memory.body.truncated, 'boolean');
    assert.equal(typeof memory.body.tail, 'number');

    const verify = await srv.get('/api/verify');
    assert.equal(verify.status, 200);
    assert.ok(Array.isArray(verify.body.commands));
    assert.ok(Array.isArray(verify.body.malformed));

    const graph = await srv.get('/api/graph/files');
    assert.equal(graph.status, 200);
    assert.ok(Array.isArray(graph.body.tasks));
    assert.ok(Array.isArray(graph.body.malformed));
    assert.equal(typeof graph.body.truncated, 'boolean');
    assert.ok(graph.body.worklogTail !== null
      && typeof graph.body.worklogTail === 'object'
      && 'progress' in graph.body.worklogTail
      && 'activity' in graph.body.worklogTail);

    // Literal-segment sibling of /api/tasks/:id — pinning the dispatch
    // itself, since a pattern-level match would also satisfy :id.
    const suggest = await srv.get('/api/tasks/link-suggest');
    assert.equal(suggest.status, 200);
    assert.ok(Array.isArray(suggest.body.suggestions));
    assert.equal(typeof suggest.body.tasksTotal, 'number');
  } finally {
    await srv.close();
    cleanup(dir);
  }
});

// --- 480 (1): second pass over the client -------------------------------
// The literal extractor above only sees ' and ` literals, so a future
// dynamically built call (double quotes, URLSearchParams, a `?${k}=`
// dynamic key, a pathFor/base+'/'+id builder, or fetch outside api.ts)
// would escape it silently. The block below makes such a call fail
// loudly instead: every request<> call site in the api block must be
// accounted for by exactly one extracted /api/ literal, fetch( is
// confined to the single request() helper, and no other viewer source
// may fetch at all. Residual accepted risk (480 point 3): renaming a
// route path param (:id -> :name) does not change any URL and stays
// invisible here; the HTTP detail tests cover the dispatch itself.
test('480: every request<> call site is counted by the literal extractor', () => {
  const srcPath = fileURLToPath(
    new URL('../viewer/src/lib/api.ts', import.meta.url));
  const src = fs.readFileSync(srcPath, 'utf8');
  const { calls } = loadContract();
  const apiStart = src.indexOf('export const api');
  assert.ok(apiStart > 0, 'api block not found in viewer/src/lib/api.ts');
  const block = src.slice(apiStart);
  const requestSites = (block.match(/request</g) || []).length;
  assert.equal(requestSites, calls.length,
    `request<> call sites (${requestSites}) != extracted /api/ literals `
    + `(${calls.length}): a dynamically built call is escaping the extractor`);
  assert.equal((src.match(/URLSearchParams/g) || []).length, 0,
    'URLSearchParams in api.ts would build query keys the extractor cannot see');
  assert.equal((src.match(/"[^"\n]*\/api\//g) || []).length, 0,
    'double-quoted /api/ literal in api.ts escapes the extractor');
  assert.equal((src.match(/fetch\(/g) || []).length, 1,
    'fetch( must stay confined to the single request() helper in api.ts');
  assert.equal((block.match(/\+\s*'\/'|\+\s*"\/"/g) || []).length, 0,
    "path-builder concatenation (+ '/') in the api block escapes the extractor");
  // Dynamic query keys (`?${k}=`): the key before '=' must be static in
  // every extracted literal, path literals and query-only continuations.
  for (const call of calls) {
    if (!call.raw.includes('?')) continue;
    for (const piece of call.raw.split('?')[1].split('&')) {
      const key = piece.split('=')[0];
      assert.ok(!key.includes('${'),
        `dynamic query key in ${call.raw} cannot be pinned by the contract`);
    }
  }
  // fetch( outside lib/api.ts is forbidden anywhere in viewer/src.
  const srcRoot = fileURLToPath(new URL('../viewer/src', import.meta.url));
  const offenders = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (!/\.(ts|tsx)$/.test(e.name) || p === srcPath) continue;
      const text = fs.readFileSync(p, 'utf8');
      if (/\bfetch\s*\(/.test(text)) {
        offenders.push(path.relative(srcRoot, p));
      }
    }
  };
  walk(srcRoot);
  assert.deepEqual(offenders, [],
    `fetch( outside lib/api.ts would escape the contract: ${offenders.join(', ')}`);
});

// --- 480 (2): item-level payloads ---------------------------------------
test('480: seeded task/goal/plan/graph items pin their key fields', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  const goal = createGoal(ctx, { title: 'Contract goal' });
  const task = createTask(ctx, {
    title: 'Contract task', contract: 'Pin item-level fields',
    authorContext: 'contract-fixture', scope: ['src/a'],
    goalIds: [goal.id],
  });
  const prepared = preparePlan(ctx, {
    key: 'contract-plan', title: 'Contract plan',
    authorContext: 'contract-fixture',
    tasks: [{ key: 't1', title: 'Plan task one', contract: 'C1' }],
  });
  applyPlan(dir, prepared.files);
  const srv = await serve(dir);
  try {
    const tasks = await srv.get('/api/tasks');
    assert.equal(tasks.status, 200);
    const taskItem = tasks.body.tasks.find((t) => t.id === task.id);
    assert.ok(taskItem, 'seeded task must be listed');
    assert.equal(taskItem.title, 'Contract task');
    assert.equal(taskItem.titleTruncated, false);
    assert.equal(typeof taskItem.state, 'string');
    assert.equal(typeof taskItem.revision, 'number');
    assert.equal(taskItem.scopeCount, 1);
    assert.ok(taskItem.verificationStatus === null
      || taskItem.verificationStatus === 'pass'
      || taskItem.verificationStatus === 'fail');
    assert.deepEqual(taskItem.goalIds, [goal.id]);
    assert.ok(Array.isArray(taskItem.dependsOn));
    assert.equal(typeof taskItem.createdAt, 'string');
    assert.equal(typeof taskItem.updatedAt, 'string');

    const goals = await srv.get('/api/goals');
    assert.equal(goals.status, 200);
    const goalItem = goals.body.goals.find((g) => g.id === goal.id);
    assert.ok(goalItem, 'seeded goal must be listed');
    assert.equal(goalItem.title, 'Contract goal');
    assert.equal(typeof goalItem.status, 'string');
    assert.equal(goalItem.taskCount, 1);
    assert.equal(goalItem.tasksDone, 0);
    assert.equal(goalItem.tasks[0].id, task.id);
    assert.equal(goalItem.tasks[0].title, 'Contract task');
    assert.equal(typeof goalItem.tasks[0].state, 'string');

    const plans = await srv.get('/api/plans');
    assert.equal(plans.status, 200);
    const planItem = plans.body.plans.find((p) => p.key === 'contract-plan');
    assert.ok(planItem, 'seeded plan must be listed');
    assert.equal(planItem.title, 'Contract plan');
    assert.equal(planItem.taskCount, 1);
    assert.equal(typeof planItem.done, 'number');
    assert.equal(typeof planItem.total, 'number');
    assert.ok(Array.isArray(planItem.readiness));
    assert.equal(planItem.readiness[0].key, 't1');
    assert.equal(typeof planItem.readiness[0].status, 'string');
    assert.ok(Array.isArray(planItem.readiness[0].blockedBy));

    const graph = await srv.get('/api/graph/files');
    assert.equal(graph.status, 200);
    const node = graph.body.tasks.find((t) => t.id === task.id);
    assert.ok(node, 'seeded task must appear as a graph node');
    assert.equal(node.title, 'Contract task');
    assert.equal(typeof node.state, 'string');
    assert.equal(node.planKey, null);
    assert.deepEqual(node.goalIds, [goal.id]);
    assert.equal(node.scope[0].region, 'src/a');
    assert.ok(Array.isArray(node.files));
    assert.equal(typeof node.filesTruncated, 'boolean');
    const graphGoal = graph.body.goals.find((g) => g.id === goal.id);
    assert.ok(graphGoal, 'seeded goal must appear in the graph');
    assert.equal(graphGoal.title, 'Contract goal');
    assert.equal(typeof graphGoal.status, 'string');
    assert.ok(graphGoal.linkedPlanKeys === null
      || Array.isArray(graphGoal.linkedPlanKeys));
    const graphPlan = graph.body.plans.find((p) => p.key === 'contract-plan');
    assert.ok(graphPlan, 'seeded plan must appear in the graph');
    assert.equal(graphPlan.title, 'Contract plan');
    assert.equal(graphPlan.members.length, 1);
    assert.equal(graphPlan.members[0].key, 't1');
    assert.equal(typeof graphPlan.members[0].id, 'string');
  } finally {
    await srv.close();
    cleanup(dir);
  }
});

// --- 484: real typed artifacts pin their data key sets -------------------
// Spec/report/migration are the server-emitted kinds whose `data` is
// non-null (src/core/artifacts.mjs V2_KINDS + specification/outcome/
// migration validators). ArtifactPanel renders `data` generically —
// one row per top-level key, nested values as JSON — so pinning the
// exact key sets here makes any server-side key rename/add/remove
// fail beside the BC-VD-005 route contract, with production data.
const sortedKeys = (obj) => Object.keys(obj).sort();

test('484: real spec/report/migration data keys match the generic panel', async () => {
  const f = formalFixture({ mini: true });
  // Production spec (prepareSpecification inside formalFixture).
  const specPrep = f.spec;
  // Production migration (prepareMigrationArtifact static factory).
  const migPrep = prepareMigrationArtifact(f.ctx, {
    title: 'Contract migration',
    references: ['src/a'],
    operation: 'bind-formal-task',
    task: {
      id: f.task.id, title: f.task.title, contract: f.task.contract,
      authorContext: f.task.authorContext, scope: f.task.scope,
      createdAt: f.task.createdAt, observedRevision: f.task.revision,
    },
    binding: {
      specId: f.spec.artifact.id,
      specDigest: canonicalDigest(f.spec.artifact),
      designId: f.design.artifact.id,
      designDigest: canonicalDigest(f.design.artifact),
      planKey: null,
      scenarioRefs: [{ requirementId: 'R1', scenarioId: 'S1' }],
    },
    methodology: {
      change: 'replace',
      before: assessment({ uncertainty: 'unresolved', preferredRoute: 'sdd' }),
      after: assessment({ uncertainty: 'resolved', preferredRoute: 'sdd' }),
    },
    areaIds: ['44444444-4444-4444-8444-444444444444'],
    reason: 'contract fixture migration',
  });
  applyPlan(f.dir, [migPrep.file]);
  // Production report (prepareOutcomeEvidence over a REVIEW task).
  const reviewed = seedState(f, f.task, 'REVIEW');
  const reportPrep = outcome(f, reviewed);
  const srv = await serve(f.dir);
  try {
    const spec = await srv.get(`/api/artifacts/spec/${specPrep.artifact.id}`);
    assert.equal(spec.status, 200);
    assert.equal(spec.body.artifact.kind, 'spec');
    assert.equal(spec.body.artifact.schemaVersion, 2);
    assert.deepEqual(sortedKeys(spec.body.artifact.data), [
      'constraints', 'nonGoals', 'openQuestions', 'originalRequest',
      'outcome', 'requirements', 'schemaVersion', 'scope',
    ]);
    assert.deepEqual(sortedKeys(spec.body.artifact.data.outcome),
      ['evidencePlan', 'statement']);
    assert.deepEqual(sortedKeys(spec.body.artifact.data.requirements[0]),
      ['id', 'scenarios', 'statement']);
    assert.deepEqual(
      sortedKeys(spec.body.artifact.data.requirements[0].scenarios[0]),
      ['given', 'id', 'then', 'when']);

    const report = await srv.get(
      `/api/artifacts/report/${reportPrep.artifact.id}`);
    assert.equal(report.status, 200);
    assert.equal(report.body.artifact.kind, 'report');
    assert.equal(report.body.artifact.schemaVersion, 2);
    assert.deepEqual(sortedKeys(report.body.artifact.data), [
      'designDigest', 'planDigest', 'schemaVersion', 'specDigest',
      'specId', 'taskDigest', 'taskId', 'taskRevision', 'verificationDigest',
    ]);
    assert.equal(report.body.artifact.data.taskId, reviewed.id);

    const migration = await srv.get(
      `/api/artifacts/migration/${migPrep.artifact.id}`);
    assert.equal(migration.status, 200);
    assert.equal(migration.body.artifact.kind, 'migration');
    assert.equal(migration.body.artifact.schemaVersion, 2);
    assert.deepEqual(sortedKeys(migration.body.artifact.data), [
      'afterStaticDigest', 'areaIds', 'binding', 'methodology',
      'migrationKey', 'operation', 'reason', 'schemaVersion', 'task',
    ]);
    assert.deepEqual(sortedKeys(migration.body.artifact.data.task), [
      'authorContext', 'beforeStaticDigest', 'contract', 'createdAt',
      'id', 'observedRevision', 'scope', 'title',
    ]);
    assert.deepEqual(sortedKeys(migration.body.artifact.data.binding), [
      'designDigest', 'designId', 'planKey', 'scenarioRefs',
      'specDigest', 'specId',
    ]);
    assert.deepEqual(sortedKeys(migration.body.artifact.data.methodology),
      ['after', 'before', 'change']);
    assert.equal(migration.body.artifact.data.operation, 'bind-formal-task');
    assert.equal(migration.body.artifact.data.binding.planKey, null);
  } finally {
    await srv.close();
    cleanup(f.dir);
  }
});
