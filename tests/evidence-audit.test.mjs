// SPDX-License-Identifier: Apache-2.0
// B4 evidence audit contract: a read-only, deterministic report over a task
// registry. It counts verify-run bindings, registered vs legacy reviews and
// tasks without verification/review; it never gates and never writes to the
// audited project. Binding inspection is injected so no journal is needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  auditProject, main, renderMarkdown,
} from '../eval/audit/evidence-audit.mjs';
import { createConfig } from '../src/core/config.mjs';
import { DEFAULT_ANSWERS } from './helpers.mjs';

function fixture(tasks, { config = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-audit-'));
  if (config) {
    fs.mkdirSync(path.join(root, '.scopegrain'));
    fs.writeFileSync(path.join(root, '.scopegrain', 'config.json'),
      JSON.stringify(createConfig(root, DEFAULT_ANSWERS, {}), null, 2));
  }
  if (tasks !== null) {
    fs.mkdirSync(path.join(root, '.scopegrain', 'tasks'), { recursive: true });
    for (const [name, content] of Object.entries(tasks)) {
      fs.writeFileSync(path.join(root, '.scopegrain', 'tasks', name),
        typeof content === 'string' ? content : JSON.stringify(content, null, 2));
    }
  }
  return root;
}

const ref = { runId: 'r', commandId: 'vc000000000000', operationId: 'o', eventId: 'e', sourceHash: 'h' };

test('a project without .scopegrain yields a zero report, not an error', () => {
  const root = fixture(null);
  try {
    const report = auditProject(root);
    assert.equal(report.tasks.absent, true);
    assert.equal(report.tasks.total, 0);
    assert.equal(report.verification.checks, 0);
    assert.equal(report.review.registeredOfReviews, null);
    assert.equal(main(['--project', root, '--json', path.join(root, 'out.json')]), 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('the audit counts checks, references, reviews and empty tasks', () => {
  const root = fixture({
    'a.json': {
      id: 'a', verification: { schemaVersion: 2, checks: [
        { command: 'node t.mjs', cwd: '.', status: 'pass', verifyRun: ref },
        { command: 'node u.mjs', cwd: '.', status: 'pass' },
      ] },
      review: { schemaVersion: 1, mode: 'fresh', verdict: 'approve' },
    },
    'b.json': {
      id: 'b', verification: null,
      review: { mode: 'waived', owner: 'owner', verdict: 'approve' },
    },
    'c.json': { id: 'c', verification: { checks: [{ command: 'x' }] }, review: null },
    'd.json': '{ not json',
    'ignored.md': 'not a task record',
  });
  try {
    const report = auditProject(root);
    assert.equal(report.tasks.total, 4);
    assert.equal(report.tasks.readable, 3);
    assert.equal(report.tasks.malformed.length, 1);
    assert.equal(report.tasks.malformed[0].file, 'd.json');
    assert.equal(report.verification.tasksWithVerification, 2);
    assert.equal(report.verification.tasksWithoutVerification, 1);
    assert.equal(report.verification.checks, 3);
    assert.equal(report.verification.checksWithVerifyRun, 1);
    assert.equal(report.verification.checksWithoutVerifyRun, 2);
    // No context: the one reference is declared not attempted.
    assert.equal(report.verification.binding.notAttempted, 1);
    assert.equal(report.verification.binding.bound, 0);
    assert.equal(report.verification.boundOfReferences, 0);
    assert.equal(report.review.registered, 1);
    assert.equal(report.review.legacy, 1);
    assert.equal(report.review.tasksWithoutReview, 1);
    assert.equal(report.review.registeredOfReviews, 0.5);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('with a context, bindings resolve and invalid references are listed by code', () => {
  const root = fixture({
    'a.json': {
      id: 'a', verification: { checks: [
        { command: 'node t.mjs', cwd: '.', status: 'pass', verifyRun: ref },
        { command: 'node u.mjs', cwd: '.', status: 'pass', verifyRun: { ...ref, eventId: 'other' } },
      ] },
      review: null,
    },
  }, { config: true });
  try {
    const seen = [];
    const report = auditProject(root, {
      inspect: (ctx, check) => {
        seen.push(check.command);
        if (check.command === 'node t.mjs') {
          return { state: 'bound', ok: true, code: 'VERIFY_RUN_BOUND' };
        }
        return { state: 'invalid', ok: false, code: 'VERIFY_RUN_HASH_MISMATCH' };
      },
    });
    assert.deepEqual(seen, ['node t.mjs', 'node u.mjs']);
    assert.equal(report.context.available, true);
    assert.equal(report.verification.binding.bound, 1);
    assert.equal(report.verification.binding.invalid, 1);
    assert.equal(report.verification.boundOfChecks, 0.5);
    assert.deepEqual(report.verification.invalidReferences, [
      { taskId: 'a', checkIndex: 1, code: 'VERIFY_RUN_HASH_MISMATCH' },
    ]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('the report is deterministic and the markdown is readable', () => {
  const root = fixture({
    'b.json': { id: 'b', verification: null, review: null },
    'a.json': { id: 'a', verification: { checks: [] }, review: { schemaVersion: 1 } },
  });
  try {
    const one = auditProject(root);
    const two = auditProject(root);
    assert.deepEqual(one, two);
    assert.equal(JSON.stringify(one), JSON.stringify(two));
    const md = renderMarkdown(one);
    assert.match(md, /# B4 evidence audit/);
    assert.match(md, /Not a gate/);
    assert.match(md, /Tasks without verification \| 1/);
    // No absolute path or timestamp leaks into the report.
    assert.ok(!JSON.stringify(one).includes(root.replace(/\\/g, '\\\\')));
    assert.ok(!/\d{4}-\d{2}-\d{2}T/.test(JSON.stringify(one)));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('CLI writes both artifacts and treats a missing project as an input error', () => {
  const root = fixture({ 'a.json': { id: 'a', verification: null, review: null } });
  try {
    const jsonOut = path.join(root, 'audit.json');
    const mdOut = path.join(root, 'audit.md');
    const lines = [];
    assert.equal(main(['--project', root, '--json', jsonOut, '--md', mdOut],
      { log: (l) => lines.push(l) }), 0);
    assert.ok(fs.existsSync(jsonOut));
    assert.match(fs.readFileSync(mdOut, 'utf8'), /Task records \| 1 readable of 1/);
    assert.equal(lines.length, 0);

    const missing = path.join(root, 'does-not-exist');
    const errors = [];
    assert.equal(main(['--project', missing, '--no-resolve'],
      { log: (l) => errors.push(l) }), 2);
    assert.match(errors.join(''), /INPUT_ERROR|does not exist/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
