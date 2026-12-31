// SPDX-License-Identifier: Apache-2.0
// Wave task af0c75cb: derived task Markdown is an explicitly marked snapshot
// (generatedAt/sourceRevision + snapshotState/snapshotRevision), regenerated
// safely on create/transition/meta when the file already exists, and never a
// second source of truth for state/revision.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { run } from '../src/cli.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { createTask, getTask } from '../src/core/tasks.mjs';
import { transitionTask, updateTaskMeta } from '../src/core/transition.mjs';
import {
  renderTaskDoc, taskDocMatches, taskDocPath, writeTaskDoc,
} from '../src/core/taskdoc.mjs';
import {
  DEFAULT_ANSWERS, bootstrappedMiniCtx, cleanup, fakeIO, writeJson,
} from './helpers.mjs';

function mini() {
  return bootstrappedMiniCtx({ ...DEFAULT_ANSWERS, methodology: 'manual' });
}

function taskDoc(ctx, id) {
  return fs.readFileSync(taskDocPath(ctx, id), 'utf8');
}

test('renderTaskDoc marks the markdown as a snapshot and removes live state fields', () => {
  const { dir, ctx } = mini();
  try {
    const task = {
      schemaVersion: 3, id: '11111111-2222-4333-8444-555555555555',
      title: 'Snapshot task', slug: 'snapshot-task', state: 'ACT',
      revision: 4, priority: null,
      contract: 'c', authorContext: 'a', scope: [], dependsOn: null,
      relations: {}, goalIds: null, steps: null, analysis: null,
      notes: null, history: [], createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:01.000Z', backlog: null,
      disposition: null, type: null, severity: null, effort: null,
      estimate: null, source: null, planKey: null, allowedTools: null,
      requiredCapabilities: null, agentRole: null, expectedOutputs: null,
      sideEffects: null, executionType: null, outputContract: null,
      reviewRubric: null, fallback: null, contextInheritance: null,
      modelTier: null, directives: null, sharedContext: null,
      dataClassification: null, budget: null, tags: null, blastRadius: null,
      methodology: null, specId: null, designId: null, scenarioRefs: [],
      verification: null, review: null, consecutiveStalls: undefined,
    };
    const en = renderTaskDoc(task, 'en',
      { generatedAt: '2026-01-02T03:04:05.000Z' });
    assert.match(en, /^snapshotState: ACT$/m);
    assert.match(en, /^snapshotRevision: 4$/m);
    assert.match(en, /^sourceRevision: 4$/m);
    assert.match(en, /^generatedAt: "2026-01-02T03:04:05.000Z"$/m);
    assert.doesNotMatch(en, /^state: /m);
    assert.doesNotMatch(en, /^revision: /m);
    assert.match(en, /only source of truth/);
    const es = renderTaskDoc(task, 'es',
      { generatedAt: '2026-01-02T03:04:05.000Z' });
    assert.match(es, /^snapshotState: ACT$/m);
    assert.match(es, /unica fuente de verdad/);
  } finally { cleanup(dir); }
});

test('writeTaskDoc keeps generatedAt stable across identical writes', () => {
  const { dir, ctx } = mini();
  try {
    const task = createTask(ctx, {
      title: 'Idempotent snapshot', contract: 'C', authorContext: 'a',
      scope: [],
    });
    const first = writeTaskDoc(ctx, task.id);
    assert.equal(first.changed, true);
    const firstText = taskDoc(ctx, task.id);
    const generatedAt = /^generatedAt: "([^"]+)"$/m.exec(firstText)?.[1];
    assert.ok(generatedAt);
    const second = writeTaskDoc(ctx, task.id);
    assert.equal(second.changed, false);
    assert.equal(taskDoc(ctx, task.id), firstText);
  } finally { cleanup(dir); }
});

test('transition and meta regenerate an existing derived document, never creating a new one', () => {
  const { dir, ctx } = mini();
  try {
    const withoutDoc = createTask(ctx, {
      title: 'No doc yet', contract: 'C', authorContext: 'a', scope: [],
    });
    const docAbs = taskDocPath(ctx, withoutDoc.id);
    assert.equal(fs.existsSync(docAbs), false);
    const movedNoDoc = transitionTask(ctx, {
      id: withoutDoc.id, to: 'ACT', expectedRevision: 0,
    });
    assert.equal(movedNoDoc.state, 'ACT');
    assert.equal(fs.existsSync(docAbs), false);

    const task = createTask(ctx, {
      title: 'Derived snapshot', contract: 'C', authorContext: 'a', scope: [],
    });
    writeTaskDoc(ctx, task.id);
    const createdDoc = taskDoc(ctx, task.id);
    assert.match(createdDoc, /^snapshotState: PLAN$/m);
    assert.match(createdDoc, /^sourceRevision: 0$/m);

    const moved = transitionTask(ctx, {
      id: task.id, to: 'ACT', expectedRevision: 0,
    });
    assert.equal(moved.state, 'ACT');
    const afterMove = taskDoc(ctx, task.id);
    assert.match(afterMove, /^snapshotState: ACT$/m);
    assert.match(afterMove, /^snapshotRevision: 1$/m);
    assert.match(afterMove, /^sourceRevision: 1$/m);
    // The JSON record remains authoritative and equals the marked snapshot.
    const stored = getTask(ctx, task.id);
    assert.equal(stored.state, 'ACT');
    assert.equal(stored.revision, 1);
    assert.equal(taskDocMatches(afterMove, stored, ctx.config.locale), true);
    assert.equal(taskDocMatches(createdDoc, stored, ctx.config.locale), false);

    const noted = updateTaskMeta(ctx, {
      id: task.id, expectedRevision: 1, addNote: 'meta updated snapshot',
    });
    assert.equal(noted.revision, 2);
    const afterMeta = taskDoc(ctx, task.id);
    assert.match(afterMeta, /^sourceRevision: 2$/m);
    assert.match(afterMeta, /meta updated snapshot/);
    assert.equal(taskDocMatches(afterMeta, getTask(ctx, task.id),
      ctx.config.locale), true);
  } finally { cleanup(dir); }
});

test('CLI task create emits a snapshot-marked document; stale snapshot is explicitly detectable', async () => {
  const { dir, ctx } = mini();
  try {
    const input = writeJson(dir, 'inputs/task.json', {
      title: 'CLI snapshot task', contract: 'C', authorContext: 'a', scope: [],
    });
    const io = fakeIO();
    assert.equal(await run(['task', 'create', '--project', dir,
      '--input', input, '--apply'], io), 0);
    const created = JSON.parse(io.out.stdout[0]);
    const id = created.task.id;
    const md = taskDoc(ctx, id);
    assert.match(md, /^snapshotState: PLAN$/m);
    assert.match(md, /^sourceRevision: 0$/m);
    assert.match(md, /^generatedAt: "/m);
    const stale = md.replace('snapshotState: PLAN', 'snapshotState: REVIEW');
    fs.writeFileSync(taskDocPath(ctx, id), stale);
    assert.equal(taskDocMatches(stale, getTask(ctx, id), ctx.config.locale),
      false);
    const regenerated = await run(['task', 'doc', '--project', dir,
      id, '--apply'], fakeIO());
    assert.equal(regenerated, 0);
    assert.equal(taskDocMatches(taskDoc(ctx, id), getTask(ctx, id),
      ctx.config.locale), true);
    assert.match(taskDoc(ctx, id), /^snapshotState: PLAN$/m);
  } finally { cleanup(dir); }
});
