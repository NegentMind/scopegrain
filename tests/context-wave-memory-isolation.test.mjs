// SPDX-License-Identifier: Apache-2.0
// Memory/namespace isolation wave (task 9e465b01): local worklog memory is
// isolated per project root, and the derived memory namespaces are pure
// deterministic functions of project identity — exercised WITHOUT requiring
// a VantaDB backend, enrollment or binary spawn (VantaDB is frozen/out of
// scope: namespace separation is not an authenticated ACL and the global
// memory_recall pool hazard stays documented in docs/vantadb.md).
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { canonicalDigest } from '../src/core/digests.mjs';
import { appendWorklog, readWorklog } from '../src/core/worklog.mjs';
import {
  projectL1Namespace,
} from '../src/integrations/vantadb-runtime.mjs';
import {
  projectionEventNamespace, projectionProjectHash, projectionScopeHash,
} from '../src/integrations/vantadb.mjs';
import { projectRehydration } from '../src/integrations/vantadb-rehydrate.mjs';
import { bootstrappedMiniCtx, cleanup } from './helpers.mjs';

test('local memory logs are isolated per project root (no cross-project leak)', () => {
  const a = bootstrappedMiniCtx();
  const b = bootstrappedMiniCtx();
  try {
    assert.notEqual(path.resolve(a.dir), path.resolve(b.dir));
    const taskA = crypto.randomUUID();
    const taskB = crypto.randomUUID();
    appendWorklog(a.ctx, 'progress', {
      taskId: taskA, title: 'alpha-only progress', summary: 'A',
    });
    appendWorklog(a.ctx, 'lessons', {
      topic: 'alpha', text: 'alpha-only lesson',
    });
    appendWorklog(b.ctx, 'progress', {
      taskId: taskB, title: 'beta-only progress', summary: 'B',
    });
    appendWorklog(b.ctx, 'lessons', {
      topic: 'beta', text: 'beta-only lesson',
    });

    const readA = readWorklog(a.ctx, 'progress', { tail: 10 });
    const readB = readWorklog(b.ctx, 'progress', { tail: 10 });
    assert.deepEqual(readA.entries.map((e) => e.title),
      ['alpha-only progress']);
    assert.deepEqual(readB.entries.map((e) => e.title),
      ['beta-only progress']);
    assert.equal(readWorklog(a.ctx, 'lessons', { tail: 10 })
      .entries[0].text, 'alpha-only lesson');
    assert.equal(readWorklog(b.ctx, 'lessons', { tail: 10 })
      .entries[0].text, 'beta-only lesson');

    // Physical isolation: each log lives under its own project root.
    const fileA = path.join(a.dir, '.scopegrain', 'memory', 'progress.jsonl');
    const fileB = path.join(b.dir, '.scopegrain', 'memory', 'progress.jsonl');
    assert.ok(fs.existsSync(fileA) && fs.existsSync(fileB));
    assert.ok(path.resolve(fileA).startsWith(path.resolve(a.dir)));
    assert.ok(path.resolve(fileB).startsWith(path.resolve(b.dir)));
    assert.ok(!fs.readFileSync(fileA, 'utf8').includes('beta-only'));
    assert.ok(!fs.readFileSync(fileB, 'utf8').includes('alpha-only'));
  } finally {
    cleanup(a.dir);
    cleanup(b.dir);
  }
});

test('derived project namespace is a pure identity hash with no backend required', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    // No enrollment exists in the fixture: these derivations are pure and
    // must not require VantaDB config, binary or process spawn.
    assert.equal(fs.existsSync(
      path.join(dir, '.scopegrain', 'vantadb.json')), false);

    const identity = {
      workspaceId: '11111111-1111-4111-8111-111111111111',
      projectId: '22222222-2222-4222-8222-222222222222',
      repositoryId: '33333333-3333-4333-8333-333333333333',
      areaIds: ['44444444-4444-4444-8444-444444444444'],
    };
    // The namespace is pinned to the same core canonical digest contract:
    // project identity only, area fragmentation intentionally excluded.
    const expectedHash = canonicalDigest({
      kind: 'scopegrain.project',
      workspaceId: identity.workspaceId,
      projectId: identity.projectId,
      repositoryId: identity.repositoryId,
    });
    assert.equal(projectionProjectHash(identity), expectedHash);
    const namespace = projectL1Namespace(identity);
    assert.equal(namespace, `l1/sg-${expectedHash.slice(0, 16)}`);
    assert.match(namespace, /^l1\/sg-[0-9a-f]{16}$/);
    // The raw identity ids never leak into the namespace name.
    assert.ok(!namespace.includes(identity.workspaceId));
    assert.ok(!namespace.includes(identity.projectId));
    assert.ok(!namespace.includes(identity.repositoryId));

    // Any identity component change isolates the namespace; key insertion
    // order and area fragmentation do not.
    for (const key of ['workspaceId', 'projectId', 'repositoryId']) {
      const other = { ...identity, [key]: crypto.randomUUID() };
      assert.notEqual(projectL1Namespace(other), namespace, key);
    }
    const reordered = {
      repositoryId: identity.repositoryId,
      projectId: identity.projectId,
      workspaceId: identity.workspaceId,
    };
    assert.equal(projectL1Namespace(reordered), namespace);
    assert.equal(projectL1Namespace({ ...identity, areaIds: [] }), namespace);
    assert.equal(projectionProjectHash({ ...identity, areaIds: ['x'] }),
      expectedHash);

    // Hostile identity text is hashed, never interpolated into a path-like
    // namespace: the shape stays bounded/hex even with slashes and dots.
    const hostile = projectL1Namespace({
      ...identity, projectId: '../../escape/other-project',
    });
    assert.match(hostile, /^l1\/sg-[0-9a-f]{16}$/);
    assert.notEqual(hostile, namespace);

    // Formal-scope namespaces are a different hash domain and remain
    // area-sensitive; order-insensitivity holds for the area id set.
    const event = { ...identity };
    const scopeHash = projectionScopeHash(event);
    assert.match(scopeHash, /^[0-9a-f]{64}$/);
    assert.notEqual(scopeHash, expectedHash,
      'project and formal scope digests must live in disjoint domains');
    assert.equal(projectionEventNamespace(event), `sg-formal-v1-${scopeHash}`);
    assert.equal(projectionScopeHash({
      ...event, areaIds: [...event.areaIds].reverse(),
    }), scopeHash);
    assert.notEqual(projectionScopeHash({ ...event, areaIds: [] }), scopeHash);

    // Optionality: without enrollment the rehydration path degrades to a
    // declared marker instead of spawning anything.
    const rehydration = await projectRehydration({ ctx });
    assert.deepEqual(rehydration, { enrolled: false, recall: null });
  } finally { cleanup(dir); }
});
