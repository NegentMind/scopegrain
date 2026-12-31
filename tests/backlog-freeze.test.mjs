// SPDX-License-Identifier: Apache-2.0
// Task 400 backlog freeze on the CLI/MCP task surfaces: ANY write that
// sets backlog to a named value (new OR existing backlog; create in it,
// move to it, or create it) requires a bound registered-decision
// reference in the existing `source` field: a DIFFERENT task record in
// the store whose title/contract/notes mention that concrete backlog
// (by slug/id), or a file under the configured decisions path whose
// content mentions it. Self-reference never counts, and a bare
// reference without the mention is frozen like no reference at all.
// Canonical default (null/'default') is never frozen. Direct core
// callers (createTask/updateTaskMeta) stay ungated.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { run } from '../src/cli.mjs';
import { createConfig } from '../src/core/config.mjs';
import { createTask, getTask } from '../src/core/tasks.mjs';
import {
  VALID_ANSWERS, cleanup, fakeIO, makeTempDir, writeJson,
} from './helpers.mjs';

const parsed = (res) => {
  assert.notEqual(res.isError, true, res.content?.[0]?.text);
  return JSON.parse(res.content[0].text);
};
const ownError = (res, code) => {
  assert.equal(res.isError, true);
  const payload = JSON.parse(res.content[0].text).error;
  assert.equal(payload.code, code);
  return payload;
};
const lastJson = (io) => JSON.parse(io.out.stdout[io.out.stdout.length - 1]);
const errCode = (io) =>
  JSON.parse(io.out.stderr[io.out.stderr.length - 1]).error.code;

function writeDecision(dir, backlog, name = 'freeze-exception.md') {
  const rel = path.join('docs', 'agent', 'decisions', name);
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel),
    `# registered decision (fixture)\nBacklog ${backlog} approved.\n`, 'utf8');
  return name;
}

test('MCP task_create/task_meta freeze named backlog without bound decision reference', async () => {
  const { z } = await import('zod');
  const { createMCPTools } = await import('../src/mcp/server.mjs');
  const { resolveContext } = await import('../src/core/context.mjs');
  const dir = makeTempDir('backlog-freeze-mcp');
  try {
    writeJson(dir, '.scopegrain/config.json',
      createConfig(dir, VALID_ANSWERS, {}));
    const ctx = resolveContext({ project: dir });
    const tools = new Map(createMCPTools(ctx, z).map((x) => [x.name, x]));
    const create = tools.get('scopegrain_task_create');
    const meta = tools.get('scopegrain_task_meta');
    const base = { title: 'T', contract: 'C', authorContext: 'a', scope: [] };

    // Deciding records in the prior store. Only title/contract/notes
    // mentions count: the `source`-only record below never satisfies.
    const noMention = createTask(ctx, {
      ...base, title: 'Unrelated record', contract: 'Nothing relevant.',
    });
    const deciderNuevo = createTask(ctx, {
      ...base, title: 'Decision',
      contract: 'Approve backlog nuevo for this fixture.',
    });
    const deciderMeta = createTask(ctx, {
      ...base, title: 'Meta decision',
      contract: 'Approve backlog meta-nuevo for this fixture.',
    });
    const deciderSelf = createTask(ctx, {
      ...base, title: 'Self decision',
      contract: 'Approve backlog self-nuevo for this fixture.',
    });
    const sourceOnly = createTask(ctx, {
      ...base, title: 'Source only record', contract: 'Plain text.',
      source: 'srconly approval note',
    });

    // Named backlog, dry-run and apply alike, without a reference: frozen.
    ownError(await create.handler({
      input: { ...base, backlog: 'nuevo' },
    }), 'BACKLOG_CREATION_FROZEN');
    ownError(await create.handler({
      input: { ...base, backlog: 'nuevo' }, apply: true,
    }), 'BACKLOG_CREATION_FROZEN');

    // Resolvable references WITHOUT mentioning the concrete backlog are
    // frozen just like no reference: unrelated task, unrelated decision
    // file, and a record mentioning it only in its own `source` field.
    ownError(await create.handler({
      input: { ...base, backlog: 'nuevo', source: noMention.slug },
      apply: true,
    }), 'BACKLOG_CREATION_FROZEN');
    const otherFile = writeDecision(dir, 'otro-backlog', 'freeze-other.md');
    ownError(await create.handler({
      input: { ...base, backlog: 'nuevo', source: otherFile }, apply: true,
    }), 'BACKLOG_CREATION_FROZEN');
    ownError(await create.handler({
      input: { ...base, backlog: 'srconly', source: sourceOnly.slug },
      apply: true,
    }), 'BACKLOG_CREATION_FROZEN');

    // Bound task reference (mention in contract) succeeds.
    const ok = parsed(await create.handler({
      input: { ...base, backlog: 'nuevo', source: deciderNuevo.slug },
      apply: true,
    }));
    assert.equal(ok.task.backlog, 'nuevo');
    assert.equal(getTask(ctx, ok.task.id).backlog, 'nuevo');

    // The backlog now EXISTS: setting it is still frozen (named backlogs
    // are read-only history on these surfaces unless bound).
    ownError(await create.handler({
      input: { ...base, title: 'T2', backlog: 'nuevo' },
    }), 'BACKLOG_CREATION_FROZEN');
    parsed(await create.handler({
      input: { ...base, title: 'T2', backlog: 'nuevo',
        source: deciderNuevo.slug },
    }));

    // Bound decision-FILE reference (content mentions the backlog) works.
    const fileRef = writeDecision(dir, 'file-nuevo', 'freeze-file-nuevo.md');
    const viaFile = parsed(await create.handler({
      input: { ...base, title: 'T4', backlog: 'file-nuevo',
        source: fileRef },
      apply: true,
    }));
    assert.equal(viaFile.task.backlog, 'file-nuevo');

    // Canonical default (no backlog) is never frozen.
    parsed(await create.handler({ input: { ...base, title: 'T3' } }));

    // Meta-moving into a named backlog: frozen without bound reference,
    // with an unmentioning reference, and (existing backlog) alike.
    const core = createTask(ctx, { ...base, title: 'Meta target' });
    ownError(await meta.handler({
      id: core.id, expectedRevision: core.revision,
      set: { backlog: 'meta-nuevo' },
    }), 'BACKLOG_CREATION_FROZEN');
    ownError(await meta.handler({
      id: core.id, expectedRevision: core.revision,
      set: { backlog: 'meta-nuevo', source: noMention.slug },
    }), 'BACKLOG_CREATION_FROZEN');
    const moved = parsed(await meta.handler({
      id: core.id, expectedRevision: core.revision, apply: true,
      set: { backlog: 'meta-nuevo', source: deciderMeta.slug },
    }));
    assert.equal(moved.task.backlog, 'meta-nuevo');

    const fresh = createTask(ctx, { ...base, title: 'Fresh target' });
    ownError(await meta.handler({
      id: fresh.id, expectedRevision: fresh.revision,
      set: { backlog: 'meta-nuevo' },
    }), 'BACKLOG_CREATION_FROZEN');
    // Even re-setting the same named backlog on its own task is a write
    // that fixes backlog to a named value: frozen without reference.
    ownError(await meta.handler({
      id: core.id, expectedRevision: moved.revision,
      set: { backlog: 'meta-nuevo' },
    }), 'BACKLOG_CREATION_FROZEN');

    // Self-reference never counts, even when the target record's own
    // contract mentions the backlog it is being moved into.
    const selfT = createTask(ctx, {
      ...base, title: 'Self target',
      contract: 'Approve backlog self-nuevo for this record.',
    });
    ownError(await meta.handler({
      id: selfT.id, expectedRevision: selfT.revision,
      set: { backlog: 'self-nuevo', source: selfT.slug },
    }), 'BACKLOG_CREATION_FROZEN');
    ownError(await meta.handler({
      id: selfT.id, expectedRevision: selfT.revision,
      set: { backlog: 'self-nuevo', source: selfT.id },
    }), 'BACKLOG_CREATION_FROZEN');
    // A different record mentioning the backlog does satisfy the guard.
    const selfMoved = parsed(await meta.handler({
      id: selfT.id, expectedRevision: selfT.revision, apply: true,
      set: { backlog: 'self-nuevo', source: deciderSelf.slug },
    }));
    assert.equal(selfMoved.task.backlog, 'self-nuevo');
  } finally { cleanup(dir); }
});

test('CLI task create/meta --input freeze named backlog without bound decision reference', async () => {
  const dir = makeTempDir('backlog-freeze-cli');
  try {
    const answersFile = `${dir}-answers.json`;
    fs.writeFileSync(answersFile, JSON.stringify(VALID_ANSWERS, null, 2));
    const ioInit = fakeIO();
    assert.equal(await run(['init', '--project', dir, '--answers',
      answersFile, '--apply'], ioInit), 0);

    const writeInput = (name, doc) => {
      const f = path.join(dir, name);
      fs.writeFileSync(f, JSON.stringify(doc, null, 2), 'utf8');
      return f;
    };
    const base = {
      title: 'CliTask', contract: 'C', authorContext: 'a', scope: [],
    };

    const noRef = writeInput('in-noref.json', { ...base, backlog: 'cli-nuevo' });
    const ioNo = fakeIO();
    assert.notEqual(await run(['task', 'create', '--project', dir,
      '--input', noRef, '--apply'], ioNo), 0);
    assert.equal(errCode(ioNo), 'BACKLOG_CREATION_FROZEN');

    // A decision file not mentioning 'cli-nuevo' does not satisfy.
    const otherRef = writeDecision(dir, 'otro-cli', 'freeze-other.md');
    const otherIn = writeInput('in-other.json',
      { ...base, backlog: 'cli-nuevo', source: otherRef });
    const ioOther = fakeIO();
    assert.notEqual(await run(['task', 'create', '--project', dir,
      '--input', otherIn, '--apply'], ioOther), 0);
    assert.equal(errCode(ioOther), 'BACKLOG_CREATION_FROZEN');

    const ref = writeDecision(dir, 'cli-nuevo', 'freeze-cli-nuevo.md');
    const withRef = writeInput('in-ref.json',
      { ...base, backlog: 'cli-nuevo', source: ref });
    const ioOk = fakeIO();
    assert.equal(await run(['task', 'create', '--project', dir,
      '--input', withRef, '--apply'], ioOk), 0);
    const created = lastJson(ioOk).task ?? lastJson(ioOk);
    assert.equal(created.backlog, 'cli-nuevo');

    // Existing named backlog: creating into it is frozen without a
    // bound reference too.
    const againIn = writeInput('in-again.json', { ...base, backlog: 'cli-nuevo' });
    const ioAgain = fakeIO();
    assert.notEqual(await run(['task', 'create', '--project', dir,
      '--input', againIn, '--apply'], ioAgain), 0);
    assert.equal(errCode(ioAgain), 'BACKLOG_CREATION_FROZEN');

    // CLI meta into a named backlog: frozen without reference, frozen
    // on self-reference, allowed with a decision file mentioning the
    // concrete backlog being set.
    const metaNo = writeInput('meta-noref.json',
      { set: { backlog: 'meta-cli-nuevo' } });
    const ioMetaNo = fakeIO();
    assert.notEqual(await run(['task', 'meta', created.id,
      '--project', dir, '--input', metaNo, '--revision',
      String(created.revision), '--apply'], ioMetaNo), 0);
    assert.equal(errCode(ioMetaNo), 'BACKLOG_CREATION_FROZEN');

    const metaSelf = writeInput('meta-self.json',
      { set: { backlog: 'meta-cli-nuevo', source: created.slug } });
    const ioMetaSelf = fakeIO();
    assert.notEqual(await run(['task', 'meta', created.id,
      '--project', dir, '--input', metaSelf, '--revision',
      String(created.revision), '--apply'], ioMetaSelf), 0);
    assert.equal(errCode(ioMetaSelf), 'BACKLOG_CREATION_FROZEN');

    // Input-id edge: the meta document's own top-level `id` becomes the
    // real target over the positional (spread order in cmdTask), so the
    // guard must seed self from input.id as well — otherwise that task
    // could cite itself through a meta aimed positionally elsewhere.
    const deciderIn = writeInput('in-decider.json', {
      ...base, title: 'Decider mentions meta-cli-nuevo',
    });
    const ioDecider = fakeIO();
    assert.equal(await run(['task', 'create', '--project', dir,
      '--input', deciderIn, '--apply'], ioDecider), 0);
    const decider = lastJson(ioDecider).task ?? lastJson(ioDecider);
    const metaInputId = writeInput('meta-input-id.json', {
      id: decider.id,
      set: { backlog: 'meta-cli-nuevo', source: decider.slug },
    });
    const ioMetaInputId = fakeIO();
    assert.notEqual(await run(['task', 'meta', created.id,
      '--project', dir, '--input', metaInputId, '--revision',
      String(created.revision), '--apply'], ioMetaInputId), 0);
    assert.equal(errCode(ioMetaInputId), 'BACKLOG_CREATION_FROZEN');

    const metaRefName = writeDecision(dir, 'meta-cli-nuevo',
      'freeze-meta-cli.md');
    const metaRef = writeInput('meta-ref.json',
      { set: { backlog: 'meta-cli-nuevo', source: metaRefName } });
    const ioMetaOk = fakeIO();
    assert.equal(await run(['task', 'meta', created.id,
      '--project', dir, '--input', metaRef, '--revision',
      String(created.revision), '--apply'], ioMetaOk), 0);
    assert.equal((lastJson(ioMetaOk).task ?? lastJson(ioMetaOk)).backlog,
      'meta-cli-nuevo');
  } finally { cleanup(dir); }
});
