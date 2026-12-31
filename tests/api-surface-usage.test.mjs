// SPDX-License-Identifier: Apache-2.0
// /api/metrics mirrors `metrics --usage` when the server process received
// the surface catalog from the CLI (f1-progress-activity). The catalog is
// plain data handed over as an option: without it the section is absent
// (embedders keep the previous payload shape), and the endpoint stays
// read-only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createApiServer } from '../src/api/server.mjs';
import { createApiQueries } from '../src/api/queries.mjs';
import { surfaceCatalog } from '../src/cli/surface-catalog.mjs';
import { bootstrappedMiniCtx, cleanup } from './helpers.mjs';

const CONFIG_REL = '.scopegrain/config.json';
const CATALOG = Object.freeze({
  cli: ['metrics', 'task gate', 'view'],
  mcp: ['scopegrain_metrics'],
});

// Recursive file fingerprint: a read endpoint must not create, delete or
// rewrite a single file in the project.
function snapshotTree(root, rel = '') {
  const out = [];
  const entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    const next = rel === '' ? entry.name : `${rel}/${entry.name}`;
    if (entry.isDirectory()) {
      out.push(`${next}/`, ...snapshotTree(root, next));
      continue;
    }
    const st = fs.statSync(path.join(root, next));
    out.push(`${next}:${st.size}:${st.mtimeMs}`);
  }
  return out;
}

test('metrics with the catalog mirrors the CLI surfaceUsage shape', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const metrics = createApiQueries(ctx, { surfaceCatalog: CATALOG })
      .metrics();
    const su = metrics.surfaceUsage;
    assert.ok(su, 'surfaceUsage must be present when the catalog was passed');
    // Same top-level shape as `metrics --usage`
    // (src/core/surface-usage.mjs surfaceUsageReport).
    assert.deepEqual(Object.keys(su).sort(), [
      'cli', 'coverage', 'limits', 'mcp', 'opencode', 'reader',
      'schemaVersion', 'thresholds', 'unknown', 'window',
    ]);
    assert.equal(su.schemaVersion, 1);
    assert.equal(su.window.mode, 'all');
    assert.deepEqual(su.thresholds, { coreMinUses: 10, coreMinActiveDays: 3 });
    assert.equal(su.cli.catalogSize, CATALOG.cli.length);
    assert.equal(su.cli.usedCount, 0);
    assert.equal(su.cli.neverCount, CATALOG.cli.length);
    assert.deepEqual(su.cli.neverUsed, [...CATALOG.cli].sort());
    assert.deepEqual(su.cli.top, []);
    assert.equal(su.mcp.catalogSize, CATALOG.mcp.length);
    assert.equal(su.mcp.neverCount, CATALOG.mcp.length);
    assert.equal(su.reader.journal.status, 'unavailable');
    assert.ok(Array.isArray(su.limits) && su.limits.length > 0);
  } finally { cleanup(dir); }
});

test('metrics without the catalog keeps the previous shape', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const metrics = createApiQueries(ctx).metrics();
    assert.equal('surfaceUsage' in metrics, false);
    assert.equal(metrics.schemaVersion, 1);
  } finally { cleanup(dir); }
});

test('surfaceCatalog is the CLI/MCP name lists the view hands over',
  async () => {
    const { dir, ctx } = bootstrappedMiniCtx();
    try {
      const catalog = await surfaceCatalog(ctx);
      assert.ok(catalog.cli.includes('metrics'));
      assert.ok(catalog.cli.includes('view'));
      assert.ok(catalog.mcp.includes('scopegrain_metrics'));
      // Plain JSON data: it must survive the supervised worker boundary.
      assert.deepEqual(JSON.parse(JSON.stringify(catalog)), catalog);
    } finally { cleanup(dir); }
  });

test('GET /api/metrics serves surfaceUsage and stays read-only', async () => {
  const { dir } = bootstrappedMiniCtx();
  const before = snapshotTree(dir);
  const api = createApiServer({
    project: dir, config: CONFIG_REL, port: 0, surfaceCatalog: CATALOG,
  });
  const bound = await api.listen();
  const base = `http://${api.host}:${bound.port}`;
  try {
    const res = await fetch(`${base}/api/metrics`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.surfaceUsage.cli.catalogSize, CATALOG.cli.length);
    assert.equal(body.surfaceUsage.mcp.catalogSize, CATALOG.mcp.length);
    // The only route stays GET: every write verb is refused.
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const r = await fetch(`${base}/api/metrics`, { method });
      assert.equal(r.status, 405, `${method} must be 405`);
      assert.equal((await r.json()).error.code, 'METHOD_NOT_ALLOWED');
    }
    assert.deepEqual(snapshotTree(dir), before,
      'reading /api/metrics must not touch the project tree');
  } finally {
    await api.close();
    cleanup(dir);
  }
});

test('GET /api/metrics omits surfaceUsage without the catalog', async () => {
  const { dir } = bootstrappedMiniCtx();
  const api = createApiServer({ project: dir, config: CONFIG_REL, port: 0 });
  const bound = await api.listen();
  try {
    const res = await fetch(`http://${api.host}:${bound.port}/api/metrics`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal('surfaceUsage' in body, false);
  } finally {
    await api.close();
    cleanup(dir);
  }
});
