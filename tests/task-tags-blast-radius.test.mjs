// SPDX-License-Identifier: Apache-2.0
// Additive task fields: tags and structured blastRadius. These tests pin
// input validation, stored-shape strictness, CAS metadata updates, CLI verb
// acceptance, roundtrip persistence and the API/viewer data mapping.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { run } from '../src/cli.mjs';
import { createApiQueries } from '../src/api/queries/index.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import {
  createTask, getTask, prepareTask, taskFilePath,
} from '../src/core/tasks.mjs';
import { updateTaskMeta } from '../src/core/transition.mjs';
import {
  VALID_ANSWERS, cleanup, fakeIO, makeTempDir, writeJson,
} from './helpers.mjs';

function setup() {
  const dir = makeTempDir('task-tags-blast');
  const config = createConfig(dir, VALID_ANSWERS, {});
  writeJson(dir, '.scopegrain/config.json', config);
  return { dir, ctx: resolveContext({ project: dir }) };
}

const BASE = {
  title: 'T', contract: 'C', authorContext: 'a', scope: ['src/x'],
};
const BLAST_INPUT = {
  summary: 'Failure or revert affects task persistence and the viewer.',
  affectedPaths: ['src\\core\\tasks.mjs', 'viewer/src'],
  riskNote: 'Older records remain readable because both fields are additive.',
};
const BLAST_STORED = {
  ...BLAST_INPUT,
  affectedPaths: ['src/core/tasks.mjs', 'viewer/src'],
};

function lastJson(io) {
  return JSON.parse(io.out.stdout[io.out.stdout.length - 1]);
}

test('create accepts tags/blastRadius, canonicalizes paths and roundtrips through API mapping', () => {
  const { dir, ctx } = setup();
  try {
    const { task } = prepareTask(ctx, {
      ...BASE, tags: ['backend', 'viewer'], blastRadius: BLAST_INPUT,
    });
    assert.equal(task.schemaVersion, 3);
    assert.deepEqual(task.tags, ['backend', 'viewer']);
    assert.deepEqual(task.blastRadius, BLAST_STORED);

    const applied = createTask(ctx, {
      ...BASE, tags: ['backend', 'viewer'], blastRadius: BLAST_INPUT,
    });
    const stored = getTask(ctx, applied.id);
    assert.deepEqual(stored.tags, ['backend', 'viewer']);
    assert.deepEqual(stored.blastRadius, BLAST_STORED);

    const api = createApiQueries(ctx);
    const listed = api.tasks({ limit: 10, offset: 0 })
      .tasks.find((t) => t.id === applied.id);
    assert.deepEqual(listed.tags, ['backend', 'viewer']);
    assert.deepEqual(listed.blastRadius, BLAST_STORED);
    const detail = api.task(applied.id).task;
    assert.deepEqual(detail.tags, ['backend', 'viewer']);
    assert.deepEqual(detail.blastRadius, BLAST_STORED);
  } finally { cleanup(dir); }
});

test('meta CAS patch sets and clears both fields with exact history fields', () => {
  const { dir, ctx } = setup();
  try {
    const task = createTask(ctx, BASE);
    assert.equal(task.schemaVersion, 1);
    const next = updateTaskMeta(ctx, {
      id: task.id, expectedRevision: 0,
      set: { tags: ['meta'], blastRadius: BLAST_INPUT },
    });
    assert.equal(next.schemaVersion, 3);
    assert.deepEqual(next.tags, ['meta']);
    assert.deepEqual(next.blastRadius, BLAST_STORED);
    assert.ok(next.history.at(-1).fields.includes('tags'));
    assert.ok(next.history.at(-1).fields.includes('blastRadius'));

    const stored = getTask(ctx, task.id);
    assert.deepEqual(stored.tags, ['meta']);
    assert.deepEqual(stored.blastRadius, BLAST_STORED);

    const cleared = updateTaskMeta(ctx, {
      id: task.id, expectedRevision: next.revision,
      set: { tags: null, blastRadius: null },
    });
    assert.equal(cleared.tags, null);
    assert.equal(cleared.blastRadius, null);
    assert.deepEqual(getTask(ctx, task.id).tags, null);
    assert.deepEqual(getTask(ctx, task.id).blastRadius, null);
  } finally { cleanup(dir); }
});

test('tags validation: array of bounded non-empty strings or null', () => {
  const { dir, ctx } = setup();
  try {
    for (const good of [[], null, ['a', 'unicode-ñ']]) {
      const { task } = prepareTask(ctx, { ...BASE, tags: good });
      assert.deepEqual(task.tags, good);
    }
    for (const bad of [
      'backend', [1], [''], ['   '], Array(33).fill('x'), ['x'.repeat(65)],
    ]) {
      assert.throws(() => prepareTask(ctx, { ...BASE, tags: bad }),
        (e) => e.code === 'INVALID_VALUE', JSON.stringify(bad));
    }
  } finally { cleanup(dir); }
});

test('blastRadius validation: closed typed shape, bounds and canonical paths', () => {
  const { dir, ctx } = setup();
  try {
    const minimal = prepareTask(ctx, {
      ...BASE,
      blastRadius: { summary: 'No path impact identified', affectedPaths: [] },
    });
    assert.deepEqual(minimal.task.blastRadius, {
      summary: 'No path impact identified', affectedPaths: [],
    });

    const invalidValueCases = [
      'wide',
      {},
      { affectedPaths: [] },
      { summary: 'x' },
      { summary: ' ', affectedPaths: [] },
      { summary: 'x'.repeat(513), affectedPaths: [] },
      { summary: 'x', affectedPaths: 'src/x' },
      { summary: 'x', affectedPaths: [''] },
      { summary: 'x', affectedPaths: Array(65).fill('src/x') },
      { summary: 'x', affectedPaths: [], riskNote: null },
      { summary: 'x', affectedPaths: [], riskNote: ' ' },
      { summary: 'x', affectedPaths: [], riskNote: 'x'.repeat(1025) },
    ];
    for (const bad of invalidValueCases) {
      assert.throws(() => prepareTask(ctx, { ...BASE, blastRadius: bad }),
        (e) => e.code === 'INVALID_VALUE', JSON.stringify(bad));
    }
    assert.throws(() => prepareTask(ctx, {
      ...BASE,
      blastRadius: { summary: 'x', affectedPaths: [], consumers: ['api'] },
    }), (e) => e.code === 'UNKNOWN_KEY');
    for (const p of ['../x', '/abs/x', '.git/x']) {
      assert.throws(() => prepareTask(ctx, {
        ...BASE,
        blastRadius: { summary: 'x', affectedPaths: [p] },
      }), (e) => ['INVALID_PATH', 'RESERVED_PATH'].includes(e.code));
    }
  } finally { cleanup(dir); }
});

test('stored shape is strict while pre-extension V3 records stay readable', () => {
  const { dir, ctx } = setup();
  try {
    const task = createTask(ctx, {
      ...BASE, tags: ['stored'], blastRadius: BLAST_INPUT,
    });
    const file = taskFilePath(ctx, task.id);
    const original = JSON.parse(fs.readFileSync(file, 'utf8'));

    const badTags = { ...original, tags: ['ok', 1] };
    fs.writeFileSync(file, JSON.stringify(badTags));
    assert.throws(() => getTask(ctx, task.id),
      (e) => e.code === 'TASK_MALFORMED');

    const nonCanonical = {
      ...original,
      blastRadius: { summary: 'x', affectedPaths: ['src\\x'] },
    };
    fs.writeFileSync(file, JSON.stringify(nonCanonical));
    assert.throws(() => getTask(ctx, task.id),
      (e) => e.code === 'TASK_MALFORMED');

    const preExtension = { ...original };
    delete preExtension.tags;
    delete preExtension.blastRadius;
    fs.writeFileSync(file, JSON.stringify(preExtension));
    const readable = getTask(ctx, task.id);
    assert.equal(readable.tags, undefined);
    assert.equal(readable.blastRadius, undefined);
  } finally { cleanup(dir); }
});

test('V1 stored records reject the additive V3 extension keys', () => {
  const { dir, ctx } = setup();
  try {
    const task = createTask(ctx, BASE);
    assert.equal(task.schemaVersion, 1);
    const file = taskFilePath(ctx, task.id);
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    data.tags = ['wrong-version'];
    fs.writeFileSync(file, JSON.stringify(data));
    assert.throws(() => getTask(ctx, task.id),
      (e) => e.code === 'TASK_MALFORMED');
  } finally { cleanup(dir); }
});

test('CLI task create/meta input documents accept both fields', async () => {
  const { dir } = setup();
  try {
    const createInput = writeJson(dir, '.inputs/create-task.json', {
      ...BASE, tags: ['cli'], blastRadius: BLAST_INPUT,
    });
    let io = fakeIO();
    assert.equal(await run([
      'task', 'create', '--project', dir, '--input', createInput, '--apply',
    ], io), 0);
    const created = lastJson(io);
    assert.equal(created.mode, 'applied');
    assert.deepEqual(created.task.tags, ['cli']);
    assert.deepEqual(created.task.blastRadius, BLAST_STORED);

    const metaInput = writeJson(dir, '.inputs/meta-task.json', {
      set: {
        tags: ['cli', 'meta'],
        blastRadius: {
          summary: 'Metadata-updated impact', affectedPaths: ['src/cli'],
        },
      },
    });
    io = fakeIO();
    assert.equal(await run([
      'task', 'meta', created.task.id, '--project', dir,
      '--revision', String(created.task.revision),
      '--input', metaInput, '--apply',
    ], io), 0);
    const updated = lastJson(io);
    assert.equal(updated.mode, 'applied');
    assert.deepEqual(updated.task.tags, ['cli', 'meta']);
    assert.deepEqual(updated.task.blastRadius, {
      summary: 'Metadata-updated impact', affectedPaths: ['src/cli'],
    });
  } finally { cleanup(dir); }
});
