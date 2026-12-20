// SPDX-License-Identifier: Apache-2.0
// f1-pr-issues: GET /api/repo serves the read-only GitHub status. The gh
// reader is injected through createApiServer options (same channel as
// surfaceCatalog), so these tests never spawn anything; they pin the route,
// the bounded query, the 405s of every write method and the declared
// empty/error payload.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createApiServer } from '../src/api/server.mjs';
import { bootstrappedMiniCtx, cleanup } from './helpers.mjs';

const CONFIG_REL = '.scopegrain/config.json';

const STUB = {
  available: true,
  repo: { nameWithOwner: 'NegentMind/scopegrain', defaultBranch: 'develop' },
  pullRequests: [{
    number: 12, title: 'Add the repo view', state: 'OPEN', isDraft: false,
    author: 'ness-e', headRefName: 'sg/repoview', baseRefName: 'develop',
    updatedAt: '2026-12-20T10:00:00Z',
    url: 'https://github.com/NegentMind/scopegrain/pull/12',
  }],
  issues: [],
  workflowRuns: [],
  aggregate: {
    prsOpen: 1, issuesOpen: 0, runsFailing: 0, runsInProgress: 0,
    lastRun: null, limit: 30,
  },
  errors: [],
};

async function serve(t, options = {}) {
  const { dir, ctx } = bootstrappedMiniCtx();
  const api = createApiServer({
    project: dir, config: CONFIG_REL, port: 0, ...options,
  });
  const bound = await api.listen();
  const base = `http://${api.host}:${bound.port}`;
  t.after(async () => {
    await api.close();
    cleanup(dir);
  });
  return {
    ctx,
    request: async (rel, init) => {
      const res = await fetch(`${base}${rel}`, init);
      return { status: res.status, body: await res.json() };
    },
  };
}

test('GET /api/repo serves the injected reader payload', async (t) => {
  const seen = [];
  const srv = await serve(t, {
    repoStatusImpl: (ctx, options) => {
      seen.push({ projectRoot: ctx.projectRoot, options });
      return { ...STUB, aggregate: { ...STUB.aggregate, limit: options.limit } };
    },
  });
  const res = await srv.request('/api/repo');
  assert.equal(res.status, 200);
  assert.equal(res.body.repo.nameWithOwner, 'NegentMind/scopegrain');
  assert.equal(res.body.pullRequests[0].number, 12);
  assert.equal(res.body.aggregate.prsOpen, 1);
  assert.deepEqual(res.body.errors, []);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].projectRoot, srv.ctx.projectRoot);
  assert.equal(seen[0].options.limit, 30);
});

test('GET /api/repo forwards a bounded ?limit= and rejects invalid ones', async (t) => {
  const limits = [];
  const srv = await serve(t, {
    repoStatusImpl: (_ctx, options) => {
      limits.push(options.limit);
      return { ...STUB, aggregate: { ...STUB.aggregate, limit: options.limit } };
    },
  });
  const ok = await srv.request('/api/repo?limit=5');
  assert.equal(ok.status, 200);
  assert.equal(ok.body.aggregate.limit, 5);
  assert.deepEqual(limits, [5]);
  for (const bad of ['0', '101', 'abc', '-1']) {
    const res = await srv.request(`/api/repo?limit=${bad}`);
    assert.equal(res.status, 400, `limit=${bad} -> ${res.status}`);
    assert.equal(res.body.error.code, 'INVALID_QUERY');
  }
  const unknown = await srv.request('/api/repo?bogus=1');
  assert.equal(unknown.status, 400);
  assert.equal(unknown.body.error.code, 'INVALID_QUERY');
  assert.deepEqual(limits, [5]);
});

test('GET /api/repo declares gh-unavailable and section errors without failing', async (t) => {
  const srv = await serve(t, {
    repoStatusImpl: () => ({
      available: false,
      repo: null,
      pullRequests: [],
      issues: [],
      workflowRuns: [],
      aggregate: {
        prsOpen: 0, issuesOpen: 0, runsFailing: 0, runsInProgress: 0,
        lastRun: null, limit: 30,
      },
      errors: [{ code: 'GH_NOT_AVAILABLE', detail: 'the gh CLI was not found on PATH' }],
    }),
  });
  const res = await srv.request('/api/repo');
  assert.equal(res.status, 200);
  assert.equal(res.body.available, false);
  assert.equal(res.body.repo, null);
  assert.deepEqual(res.body.pullRequests, []);
  assert.equal(res.body.errors[0].code, 'GH_NOT_AVAILABLE');
});

test('every write method on /api/repo is 405 and never reaches the reader', async (t) => {
  let calls = 0;
  const srv = await serve(t, {
    repoStatusImpl: () => {
      calls += 1;
      return STUB;
    },
  });
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const res = await srv.request('/api/repo', { method });
    assert.equal(res.status, 405, `${method} -> ${res.status}`);
    assert.equal(res.body.error.code, 'METHOD_NOT_ALLOWED');
  }
  assert.equal(calls, 0);
  // The read still works after the rejected writes.
  const read = await srv.request('/api/repo');
  assert.equal(read.status, 200);
  assert.equal(calls, 1);
});
