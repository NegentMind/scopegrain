// SPDX-License-Identifier: Apache-2.0
// Product wave (owner decisions 2026-12-31):
// - workspace areas are optional: enrollment no longer invents a project
//   area, a zero-area workspace binds a zero-area scope, and journaled
//   operations carry empty areaIds only for that zero-area scope.
// - experimental opt-ins are closed config flags (experimental.viewer.repo)
//   exposed read-only to the viewer.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { createConfig, validateConfigObject } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { applyJournaledCreation } from '../src/core/journal.mjs';
import { validateUpdateChange } from '../src/core/record-history.mjs';
import {
  authorizeScope, bindWorkspace, prepareWorkspace, validateWorkspace,
} from '../src/core/workspaces.mjs';
import { createApiQueries } from '../src/api/queries.mjs';
import { run } from '../src/cli.mjs';
import {
  VALID_ANSWERS, cleanup, fakeIO, makeTempDir, writeJson,
} from './helpers.mjs';

function fixture(extra = {}) {
  const dir = makeTempDir('product-areas');
  const config = { ...createConfig(dir, VALID_ANSWERS, {}), ...extra };
  writeJson(dir, '.scopegrain/config.json', config);
  return { dir, ctx: resolveContext({ project: dir, config: '.scopegrain/config.json' }) };
}

function scope(workspace, areaIds) {
  return {
    workspaceId: workspace.workspaceId,
    projectId: workspace.projectId,
    repositoryId: workspace.repositoryId,
    areaIds,
  };
}

async function cli(args) {
  const io = fakeIO();
  const code = await run(args, io);
  return { code, body: JSON.parse((code ? io.out.stderr : io.out.stdout).at(-1)) };
}

test('enrollment and preparation default to zero areas; areas stay opt-in', async () => {
  const { dir, ctx } = fixture();
  try {
    const preview = prepareWorkspace(ctx);
    assert.deepEqual(preview.workspace.areas, []);
    assert.equal(validateWorkspace(preview.workspace), preview.workspace);
    assert.equal(applyPlan(dir, [preview.file]).created, 1);
    const bound = bindWorkspace(ctx, { areaIds: [] });
    assert.deepEqual(bound.areaIds, []);
    assert.deepEqual(
      authorizeScope(bound, scope(preview.workspace, [])).areaIds, []);
    // Empty requests never widen a binding that carries area grants.
    assert.throws(
      () => authorizeScope(bindWorkspace(ctx, { areaIds: [] }),
        scope(preview.workspace, ['00000000-0000-0000-0000-000000000000'])),
      (e) => e.code === 'SCOPE_DENIED');
    // CLI without --input writes the same area-less descriptor.
    const out = await cli(['workspace', 'show', '--project', dir]);
    assert.equal(out.code, 0);
    assert.deepEqual(out.body.areas, []);
  } finally { cleanup(dir); }
});

test('explicit empty areas input is accepted; a zero-area workspace rejects non-empty grants', () => {
  const { dir, ctx } = fixture();
  try {
    const prepared = prepareWorkspace(ctx, { areas: [] });
    assert.deepEqual(prepared.workspace.areas, []);
    applyPlan(dir, [prepared.file]);
    assert.throws(
      () => bindWorkspace(ctx, { areaIds: ['00000000-0000-0000-0000-000000000000'] }),
      (e) => e.code === 'SCOPE_DENIED');
  } finally { cleanup(dir); }
});

test('journal creation accepts empty areaIds only under a zero-area binding', () => {
  const { dir, ctx } = fixture();
  try {
    const prepared = prepareWorkspace(ctx);
    applyPlan(dir, [prepared.file]);
    const bound = bindWorkspace(ctx, { areaIds: [] });
    const change = {
      sourceKind: 'task', recordId: 'empty-area-record', sourceRevision: 0,
      areaIds: [], file: { rel: 'records/empty-area.json', content: '{"ok":true}\n' },
    };
    // The update validator accepts empty areaIds for the same scope.
    validateUpdateChange({
      ...change, sourceRevision: 0, previousHash: 'a'.repeat(64),
    });
    const result = applyJournaledCreation(bound, [change]);
    assert.equal(result.status, 'committed');
    assert.equal(result.journalState, 'confirmed');
    assert.ok(fs.existsSync(path.join(dir, 'records', 'empty-area.json')));
  } finally { cleanup(dir); }
});

test('experimental config is closed, opt-in and exposed read-only to the viewer', () => {
  const { dir, ctx } = fixture();
  try {
    const base = createConfig(dir, VALID_ANSWERS, {});
    assert.equal(base.experimental, undefined);
    assert.doesNotThrow(() => validateConfigObject({
      ...structuredClone(base), experimental: { viewer: { repo: true } },
    }));
    assert.throws(() => validateConfigObject({
      ...structuredClone(base), experimental: { viewer: { repo: 'yes' } },
    }), (e) => e.code === 'INVALID_VALUE');
    assert.throws(() => validateConfigObject({
      ...structuredClone(base), experimental: { viewer: { other: true } },
    }), (e) => e.code === 'UNKNOWN_KEY');
    assert.throws(() => validateConfigObject({
      ...structuredClone(base), experimental: { other: {} },
    }), (e) => e.code === 'UNKNOWN_KEY');
    const mine = fixture({ experimental: { viewer: { repo: true } } });
    try {
      const summary = createApiQueries(mine.ctx).workspace();
      assert.deepEqual(summary.project.experimental,
        { viewer: { repo: true } });
      assert.deepEqual(createApiQueries(ctx).workspace().project.experimental,
        { viewer: { repo: false } });
    } finally { cleanup(mine.dir); }
  } finally { cleanup(dir); }
});
