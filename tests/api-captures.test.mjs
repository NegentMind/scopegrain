// SPDX-License-Identifier: Apache-2.0
// API captures truncation contract (705, residual of the 346 review): the
// API is the origin of the truncation signal. A capture `summary` longer
// than LIMITS.maxSummaryChars must come back CLEAN — exactly the first
// maxSummaryChars characters, no '[truncated by api]' marker and no
// ellipsis embedded in the payload — with `summaryTruncated: true` as the
// sole truncation signal. The viewer counterpart
// (viewer/src/views/CapturesView.test.tsx) pins the other half: a clean
// summary plus that flag renders exactly one visible '…'. Pinning the
// clean origin here means a future change to the internal marker format
// used by other fields (truncateString) cannot leak a second marker — or
// a literal the view must strip — into capture summaries. Response shape
// is unchanged: same record keys, no additive field.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { prepareWorkspace } from '../src/core/workspaces.mjs';
import { createCaptureStore } from '../src/core/captures.mjs';
import { createApiServer } from '../src/api/server.mjs';
import { LIMITS } from '../src/api/queries/index.mjs';
import { VALID_ANSWERS, cleanup, makeTempDir, writeJson } from './helpers.mjs';

const CONFIG_REL = '.scopegrain/config.json';
const RECORD_KEYS = [
  'capturedAt', 'category', 'kind', 'provenance', 'revision', 'subjectId',
  'summary', 'summaryTruncated', 'supersedes', 'title',
];

function fixture(summaries) {
  const dir = makeTempDir('api-captures');
  writeJson(dir, CONFIG_REL, createConfig(dir, VALID_ANSWERS, {}));
  const ctx = resolveContext({ project: dir, config: CONFIG_REL });
  const prepared = prepareWorkspace(ctx, {
    areas: [{ key: 'alpha', name: 'Alpha' }],
  });
  applyPlan(dir, [prepared.file]);
  const [areaId] = prepared.workspace.areas.map((area) => area.id);
  const store = createCaptureStore(ctx, { areaIds: [areaId], origin: 'local-cli' });
  const ids = summaries.map((summary, i) => store.create({
    category: 'decision', title: `Capture ${i}`, summary, areaIds: [areaId],
  }).record.id);
  return { dir, ids };
}

async function serve(dir) {
  const api = createApiServer({ project: dir, config: CONFIG_REL, port: 0 });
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

test('captures summary is clean at the origin; summaryTruncated is the sole signal (705)', async () => {
  const max = LIMITS.maxSummaryChars;
  const short = 'Prefer Spanish answers.';
  const exact = 'e'.repeat(max);
  const over = `${'o'.repeat(max)}tail-beyond-the-cap`;
  const { dir, ids } = fixture([short, exact, over]);
  const srv = await serve(dir);
  try {
    const res = await srv.get('/api/captures');
    assert.equal(res.status, 200);
    const byId = new Map(res.body.captures.map((c) => [c.id, c]));

    const shortCap = byId.get(ids[0]);
    assert.ok(shortCap, 'short capture is listed');
    assert.equal(shortCap.record.summary, short);
    assert.equal(shortCap.record.summaryTruncated, false);

    const exactCap = byId.get(ids[1]);
    assert.ok(exactCap, 'exact-boundary capture is listed');
    assert.equal(exactCap.record.summary, exact);
    assert.equal(exactCap.record.summaryTruncated, false);

    const overCap = byId.get(ids[2]);
    assert.ok(overCap, 'over-boundary capture is listed');
    assert.equal(overCap.record.summaryTruncated, true);
    // Clean origin: exactly the capped prefix, no embedded marker of any
    // format and no viewer ellipsis in the payload.
    assert.equal(overCap.record.summary, over.slice(0, max));
    assert.equal(overCap.record.summary.length, max);
    assert.equal(overCap.record.summary.includes('[truncated by api]'), false);
    assert.equal(overCap.record.summary.includes('…'), false);

    // Zero shape change: the record carries exactly the pre-705 keys.
    for (const cap of [shortCap, exactCap, overCap]) {
      assert.deepEqual(Object.keys(cap.record).sort(), RECORD_KEYS);
    }
  } finally {
    await srv.close();
    cleanup(dir);
  }
});
