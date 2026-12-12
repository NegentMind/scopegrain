// SPDX-License-Identifier: Apache-2.0
// H-22: docs/task-workflow.md must not present clearing a disposition as
// a way to resume a task that is already ABANDON. ABANDON is terminal:
// clearing the disposition only resumes a still-open dispositioned task
// before abandonment; once ABANDON, the work continues in a new task.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (rel) => fs.readFileSync(
  new URL(`../${rel}`, import.meta.url), 'utf8');

test('task-workflow docs state ABANDON is terminal, not resumable by clearing disposition', () => {
  const es = read('docs/task-workflow.md');
  const en = read('docs/en/task-workflow.md');
  assert.match(es, /limpiar la disposicion no la reanuda/);
  assert.match(es, /tarea nueva/);
  const enFlat = en.replace(/\s+/g, ' ');
  assert.match(enFlat, /does not resume it/);
  assert.match(enFlat, /new task/);
  // The old ambiguous advice (clear the disposition to resume "it",
  // read right after the ABANDON definition) is gone in both languages.
  assert.ok(!es.includes('reanudarla exige limpiar primero la disposicion'),
    'ES doc still suggests clearing the disposition to resume the task');
  assert.ok(!enFlat.includes(
    'resuming requires clearing the disposition first'),
    'EN doc still suggests clearing the disposition to resume the task');
});
