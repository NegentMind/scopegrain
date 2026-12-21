// SPDX-License-Identifier: Apache-2.0
// Backlog closure dispositions: terminal discarded/cancelled triage must
// carry explicit justification and remains effective against non-ABANDON
// lifecycle movement. Non-terminal deferral stays a reversible triage note.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { transitionTask, updateTaskMeta } from '../src/core/transition.mjs';
import { getTask, taskFilePath } from '../src/core/tasks.mjs';
import { lightFixture } from './methodology-fixtures.mjs';
import { cleanup } from './helpers.mjs';

function disposition(f, value) {
  return updateTaskMeta(f.ctx, {
    id: f.task.id,
    expectedRevision: getTask(f.ctx, f.task.id).revision,
    disposition: value,
  });
}

function move(f, to) {
  return transitionTask(f.ctx, {
    id: f.task.id,
    to,
    expectedRevision: getTask(f.ctx, f.task.id).revision,
  });
}

test('discarded/cancelled dispositions require a non-empty recorded reason', () => {
  const f = lightFixture();
  try {
    const before = getTask(f.ctx, f.task.id);
    for (const kind of ['discarded', 'cancelled']) {
      for (const bad of [
        { kind },
        { kind, reason: '' },
        { kind, reason: '   ' },
      ]) {
        assert.throws(() => disposition(f, bad), (e) => {
          assert.equal(e.code, 'INVALID_VALUE');
          assert.match(e.message, /require a non-empty reason/);
          return true;
        });
      }
    }
    assert.deepEqual(getTask(f.ctx, f.task.id), before);
  } finally { cleanup(f.dir); }
});

test('justified terminal disposition permits only ABANDON until explicitly cleared', () => {
  const f = lightFixture();
  try {
    const updated = disposition(f, {
      kind: 'discarded', reason: 'scope-frozen-pre-distribution', by: 'owner',
    });
    assert.equal(updated.disposition.reason, 'scope-frozen-pre-distribution');
    assert.equal(updated.disposition.by, 'owner');
    assert.throws(() => move(f, 'ACT'), (e) => {
      assert.equal(e.code, 'DISPOSITION_BLOCKS');
      assert.match(e.message, /transition to ABANDON or clear disposition/);
      return true;
    });
    assert.equal(move(f, 'ABANDON').state, 'ABANDON');
  } finally { cleanup(f.dir); }
});

test('deferred remains non-terminal and may stay active without a reason', () => {
  const f = lightFixture();
  try {
    const updated = disposition(f, { kind: 'deferred', by: 'owner' });
    assert.equal(updated.disposition.kind, 'deferred');
    assert.equal(updated.disposition.reason, null);
    assert.equal(move(f, 'ACT').state, 'ACT');
  } finally { cleanup(f.dir); }
});

test('stored terminal disposition without justification is malformed fail-closed data', () => {
  const f = lightFixture();
  try {
    const malformed = {
      ...f.task,
      schemaVersion: 3,
      methodology: f.task.methodology ?? null,
      specId: f.task.specId ?? null,
      designId: f.task.designId ?? null,
      planKey: f.task.planKey ?? null,
      scenarioRefs: f.task.scenarioRefs ?? [],
      backlog: null, priority: null, severity: null, type: null,
      effort: null, estimate: null, source: null, relations: null,
      dependsOn: null, goalIds: null, analysis: null, steps: null,
      notes: null, skills: null, uncertainty: null,
      disposition: { kind: 'discarded', at: f.task.createdAt, by: 'owner' },
    };
    fs.writeFileSync(taskFilePath(f.ctx, f.task.id),
      JSON.stringify(malformed, null, 2) + '\n');
    assert.throws(() => getTask(f.ctx, f.task.id), (e) => {
      assert.equal(e.code, 'TASK_MALFORMED');
      assert.match(e.message, /requires a non-empty reason/);
      return true;
    });
  } finally { cleanup(f.dir); }
});

test('non-string disposition reason/by are rejected on write and on read', () => {
  const f = lightFixture();
  try {
    for (const bad of [
      { kind: 'deferred', reason: { x: 1 } },
      { kind: 'deferred', by: 42 },
    ]) {
      assert.throws(() => disposition(f, bad), (e) => {
        assert.equal(e.code, 'INVALID_VALUE');
        assert.match(e.message, /reason\?:string,by\?:string/);
        return true;
      });
    }
    const malformed = {
      ...f.task,
      schemaVersion: 3,
      methodology: f.task.methodology ?? null,
      specId: f.task.specId ?? null,
      designId: f.task.designId ?? null,
      planKey: f.task.planKey ?? null,
      scenarioRefs: f.task.scenarioRefs ?? [],
      backlog: null, priority: null, severity: null, type: null,
      effort: null, estimate: null, source: null, relations: null,
      dependsOn: null, goalIds: null, analysis: null, steps: null,
      notes: null, skills: null, uncertainty: null,
      disposition: { kind: 'deferred', at: f.task.createdAt, by: 42 },
    };
    fs.writeFileSync(taskFilePath(f.ctx, f.task.id),
      JSON.stringify(malformed, null, 2) + '\n');
    assert.throws(() => getTask(f.ctx, f.task.id), (e) => {
      assert.equal(e.code, 'TASK_MALFORMED');
      assert.match(e.message, /disposition\.by must be a string or null/);
      return true;
    });
  } finally { cleanup(f.dir); }
});
