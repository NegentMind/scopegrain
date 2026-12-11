// SPDX-License-Identifier: Apache-2.0
// API <-> viewer contract (BC-VD-005): the typed client in
// viewer/src/lib/api.ts must agree with the server route table in BOTH
// directions — every client call matches a full route pattern (subpaths
// included), uses only query keys the route permits, and uses PUT only
// where the route declares it; every served route has a client. Payload
// samples additionally pin key field names/types so a server-side rename
// (the BC-VD-004 checksPassed/checksTotal incident) fails here first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ROUTES, createApiServer } from '../src/api/server.mjs';
import { bootstrappedMiniCtx, cleanup } from './helpers.mjs';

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

test('every served route has a client and PUT routes have a PUT client', () => {
  const { calls, routes } = loadContract();
  for (const route of routes) {
    const matched = calls.filter((c) => callMatchesRoute(c, route));
    assert.ok(matched.length > 0,
      `server route /${route.pattern.join('/')} has no viewer client`);
    if (route.put) {
      assert.ok(matched.some((c) => c.put),
        `PUT-capable route /${route.pattern.join('/')} has no PUT client call`);
    }
  }
  for (const call of calls) {
    if (!call.put) continue;
    const route = routes.find((r) => callMatchesRoute(call, r));
    assert.ok(route?.put,
      `viewer PUTs ${call.raw} but the matched route declares no PUT handler`);
  }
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

    const tasks = await srv.get('/api/tasks');
    assert.equal(tasks.status, 200);
    assert.ok(Array.isArray(tasks.body.tasks));
    assert.ok(Array.isArray(tasks.body.malformed));
    assert.equal(typeof tasks.body.truncated, 'boolean');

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
