// SPDX-License-Identifier: Apache-2.0
// Read-only API exposure of typed migration artifacts. The artifact payload
// is contract-valid fixture data; this test covers exposure, not creation.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { prepareMigrationArtifact } from '../src/core/migrations.mjs';
import { prepareWorkspace } from '../src/core/workspaces.mjs';
import { createApiServer } from '../src/api/server.mjs';
import { assessment } from './methodology-fixtures.mjs';
import {
  VALID_ANSWERS, cleanup, makeTempDir, writeJson,
} from './helpers.mjs';

const CONFIG_REL = '.scopegrain/config.json';
const sha256Hex = (value) =>
  crypto.createHash('sha256').update(String(value), 'utf8').digest('hex');

function fixture() {
  const dir = makeTempDir('migration-api');
  writeJson(dir, CONFIG_REL, createConfig(dir, VALID_ANSWERS, {}));
  const ctx = resolveContext({ project: dir, config: CONFIG_REL });
  const workspace = prepareWorkspace(ctx, {
    areas: [{ key: 'alpha', name: 'Alpha' }],
  });
  applyPlan(dir, [workspace.file]);
  const migration = prepareMigrationArtifact(ctx, {
    title: 'Bind legacy formal task',
    references: ['src/core'],
    operation: 'bind-formal-task',
    task: {
      id: '11111111-1111-4111-8111-111111111111',
      title: 'Legacy unbound formal task',
      contract: 'Bind the reviewed pair exactly once.',
      authorContext: 'legacy-author-context',
      scope: ['src/core'],
      createdAt: '2026-01-01T00:00:00.000Z',
      observedRevision: 0,
    },
    binding: {
      specId: '22222222-2222-4222-8222-222222222222',
      specDigest: sha256Hex('spec'),
      designId: '33333333-3333-4333-8333-333333333333',
      designDigest: sha256Hex('design'),
      planKey: null,
      scenarioRefs: [{ requirementId: 'R1', scenarioId: 'S1' }],
    },
    methodology: {
      change: 'replace',
      before: assessment({ uncertainty: 'unresolved', preferredRoute: 'sdd' }),
      after: assessment({ uncertainty: 'resolved', preferredRoute: 'sdd' }),
    },
    areaIds: [workspace.workspace.areas[0].id],
    reason: 'API exposure fixture.',
  });
  applyPlan(dir, [migration.file]);
  return { dir, ctx, migration };
}

async function serve(f) {
  const api = createApiServer({
    project: f.dir, config: CONFIG_REL, port: 0,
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

test('API exposes migration artifacts through the generic read-only artifact routes', async () => {
  const f = fixture();
  const srv = await serve(f);
  try {
    const listed = await srv.get('/api/artifacts?kind=migration');
    assert.equal(listed.status, 200);
    assert.equal(listed.body.artifacts.length, 1);
    assert.equal(listed.body.artifacts[0].id, f.migration.artifact.id);
    assert.equal(listed.body.artifacts[0].kind, 'migration');
    assert.equal(listed.body.artifacts[0].data.operation, 'bind-formal-task');

    const one = await srv.get(
      `/api/artifacts/migration/${f.migration.artifact.id}`);
    assert.equal(one.status, 200);
    assert.equal(one.body.artifact.id, f.migration.artifact.id);
    assert.equal(one.body.artifact.data.migrationKey,
      f.migration.artifact.data.migrationKey);

    const overview = await srv.get('/api/workspace');
    assert.equal(overview.status, 200);
    assert.equal(overview.body.counts.artifacts.migration, 1);
  } finally {
    await srv.close();
    cleanup(f.dir);
  }
});
