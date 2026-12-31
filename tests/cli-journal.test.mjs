// SPDX-License-Identifier: Apache-2.0
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { run } from '../src/cli.mjs';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { applyJournaledCreation, getJournalOperation } from '../src/core/journal.mjs';
import { loadLimits } from '../src/core/policy.mjs';
import { bindWorkspace, prepareWorkspace } from '../src/core/workspaces.mjs';
import { VALID_ANSWERS, cleanup, enrollVantaDBFixture, fakeIO, makeTempDir, writeJson } from './helpers.mjs';

function fixture() {
  const dir = makeTempDir('cli-journal');
  const configRel = 'custom/config.json';
  const answers = { ...VALID_ANSWERS,
    paths: { ...VALID_ANSWERS.paths, state: 'custom/state' } };
  writeJson(dir, configRel, createConfig(dir, answers, {}));
  enrollVantaDBFixture(dir, configRel);
  const ctx = resolveContext({ project: dir, config: configRel });
  const workspace = prepareWorkspace(ctx, {
    areas: [{ key: 'alpha', name: 'Alpha' }, { key: 'beta', name: 'Beta' }],
  });
  applyPlan(dir, [workspace.file]);
  const areaIds = workspace.workspace.areas.map((area) => area.id);
  return { dir, ctx, configRel, bound: bindWorkspace(ctx, { areaIds }),
    a: areaIds[0], journal: path.join(dir, 'custom/state/journal') };
}

function change(f, name) {
  return { sourceKind: 'task', recordId: name, sourceRevision: 0,
    areaIds: [f.a], file: { rel: `records/${name}`, content: name } };
}

function makeOperation(f, prepared) {
  const rename = fs.renameSync;
  const open = fs.openSync;
  try {
    if (prepared) {
      const destination = path.join(f.dir, 'records/item');
      fs.openSync = function (file, flags, ...args) {
        // applyPlan stages via an exclusive `<dest>.*` temp; both paths fail.
        if ((file === destination
            || String(file).startsWith(`${destination}.`))
            && flags === 'wx') {
          throw new Error('fixture source failure');
        }
        return open.call(this, file, flags, ...args);
      };
    } else {
      fs.renameSync = function (from, to, ...args) {
        if (to === path.join(f.journal, 'head.json')
            && JSON.parse(fs.readFileSync(from)).activeOperation === null) {
          throw new Error('fixture head cleanup failure');
        }
        return rename.call(this, from, to, ...args);
      };
    }
    return applyJournaledCreation(f.bound, [change(f, 'item')]);
  } finally { fs.renameSync = rename; fs.openSync = open; }
}

async function call(args) {
  const io = fakeIO();
  const code = await run(args, io);
  return { code, output: code === 0 ? JSON.parse(io.out.stdout.at(-1))
    : JSON.parse(io.out.stderr.at(-1)).error };
}
// Bare invocations assert the missing --project contract: run them from
// a cwd outside any project tree so autodetection finds no marker.
async function outsideProject(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-noproj-'));
  const prev = process.cwd();
  process.chdir(dir);
  try { return await fn(); }
  finally {
    process.chdir(prev);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function tree(dir) {
  const result = {};
  function visit(abs, rel = '') {
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      const next = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) { result[next] = 'directory'; visit(path.join(abs, entry.name), next); }
      else result[next] = fs.readFileSync(path.join(abs, entry.name));
    }
  }
  visit(dir);
  return result;
}

test('journal checkpoint previews without writing; --apply seals the head', async () => {
  const f = fixture();
  try {
    applyJournaledCreation(f.bound, [change(f, 'item')]);
    const before = tree(f.dir);
    const dry = await call(['journal', 'checkpoint', '--project', f.dir,
      '--config', f.configRel]);
    assert.equal(dry.code, 0);
    assert.equal(dry.output.mode, 'dry-run');
    assert.equal(dry.output.applied, false);
    assert.equal(dry.output.plan.verb, 'journal checkpoint');
    assert.ok(Number.isSafeInteger(dry.output.plan.pendingOperations));
    // No checkpoint line and no signing pair: the preview is read-only.
    assert.deepEqual(tree(f.dir), before);

    const applied = await call(['journal', 'checkpoint', '--project', f.dir,
      '--config', f.configRel, '--apply']);
    assert.equal(applied.code, 0);
    assert.equal(applied.output.checkpointSeq, 0);
    assert.ok(Number.isSafeInteger(applied.output.headSequence));
    assert.match(applied.output.signature, /^[A-Za-z0-9+/=]+$/);
    const sealed = path.join(f.journal, 'checkpoints.jsonl');
    assert.ok(fs.existsSync(sealed));
    assert.equal(fs.readFileSync(sealed, 'utf8').trim().split('\n').length, 1);
    assert.ok(fs.existsSync(
      path.join(f.dir, 'custom/state/integrity/journal-ed25519.key')));
  } finally { cleanup(f.dir); }
});

test('journal help lists exactly the authored grouped usages', async () => {
  const result = await call(['--help', '--full']);
  assert.equal(result.code, 0);
  const usages = result.output.commands.map((command) => command.command);
  assert.ok(usages.includes('journal list --project PATH [--config REL] [--since-sequence N] [--limit N]'));
  assert.ok(usages.includes('journal show OPERATION --project PATH [--config REL]'));
  assert.ok(usages.includes('journal recover OPERATION --project PATH [--config REL] --input FILE [--apply]'));
});

test('journal list pages unacknowledged events within the bound', async () => {
  const f = fixture();
  try {
    const ops = [applyJournaledCreation(f.bound, [change(f, 'item-a')]),
      applyJournaledCreation(f.bound, [change(f, 'item-b')])];
    const eventIds = ops.flatMap((op) => op.eventIds);
    const listed = await call(['journal', 'list', '--project', f.dir,
      '--config', f.configRel]);
    assert.equal(listed.code, 0);
    assert.equal(listed.output.items.length, eventIds.length);
    assert.deepEqual(listed.output.items.map((i) => i.event.eventId).sort(),
      eventIds.sort());
    assert.equal(listed.output.nextAfterSequence, null);
    // --limit truncates the page and exposes the continuation cursor.
    const paged = await call(['journal', 'list', '--project', f.dir,
      '--config', f.configRel, '--limit', '1']);
    assert.equal(paged.code, 0);
    assert.equal(paged.output.items.length, 1);
    const cursor = paged.output.nextAfterSequence;
    assert.ok(Number.isSafeInteger(cursor));
    const rest = await call(['journal', 'list', '--project', f.dir,
      '--config', f.configRel, '--since-sequence', String(cursor)]);
    assert.equal(rest.code, 0);
    assert.equal(rest.output.items.length, eventIds.length - 1);
    assert.equal(rest.output.nextAfterSequence, null);
    // Non-decimal cursors and limits fail at the CLI boundary
    // (INVALID_ARGS); a well-formed value rejected by the journal domain
    // still reports INVALID_JOURNAL_INPUT.
    for (const bad of [['--since-sequence', 'x'], ['--since-sequence', '-1'],
        ['--limit', 'NaN']]) {
      const rejected = await call(['journal', 'list', '--project', f.dir,
        '--config', f.configRel, ...bad]);
      assert.equal(rejected.code, 2);
      assert.equal(rejected.output.code, 'INVALID_ARGS');
    }
    const rejected = await call(['journal', 'list', '--project', f.dir,
      '--config', f.configRel, '--limit', '0']);
    assert.equal(rejected.code, 1);
    assert.equal(rejected.output.code, 'INVALID_JOURNAL_INPUT');
  } finally { cleanup(f.dir); }
});

test('journal show and both recovery previews are read-only with custom state/config', async () => {
  for (const isPrepared of [true, false]) {
    const f = fixture();
    try {
      const r = makeOperation(f, isPrepared);
      const input = path.join(f.dir, 'input.json');
      const action = isPrepared ? 'abandon-prepared' : 'finalize-committed';
      fs.writeFileSync(input, JSON.stringify({ action, reason: 'local operator',
        expectedIntentDigest: getJournalOperation(f.bound, r.operationId).intentDigest }));
      const before = tree(f.dir);
      const show = await call(['journal', 'show', r.operationId, '--project', f.dir,
        '--config', f.configRel]);
      assert.equal(show.code, 0);
      assert.equal(show.output.intent.operationId, r.operationId);
      assert.equal(show.output.recovery, null);
      const preview = await call(['journal', 'recover', r.operationId, '--project', f.dir,
        '--config', f.configRel, '--input', input]);
      assert.equal(preview.code, 0);
      assert.equal(preview.output.mode, 'dry-run');
      assert.equal(preview.output.action, action);
      assert.equal(preview.output.recovery, null);
      assert.deepEqual(tree(f.dir), before);
    } finally { cleanup(f.dir); }
  }
});

test('journal recover apply creates receipt and unlocks later writes', async () => {
  for (const isPrepared of [true, false]) {
    const f = fixture();
    try {
      const r = makeOperation(f, isPrepared);
      const input = path.join(f.dir, 'input.json');
      const action = isPrepared ? 'abandon-prepared' : 'finalize-committed';
      fs.writeFileSync(input, JSON.stringify({ action, reason: 'local operator',
        expectedIntentDigest: getJournalOperation(f.bound, r.operationId).intentDigest }));
      const result = await call(['journal', 'recover', r.operationId, '--project', f.dir,
        '--config', f.configRel, '--input', input, '--apply']);
      assert.equal(result.code, 0);
      assert.equal(result.output.mode, 'applied');
      assert.equal(result.output.state, isPrepared ? 'abandoned' : 'committed');
      const receipt = path.join(f.journal, 'operations', r.operationId, 'recovery.json');
      assert.equal(JSON.parse(fs.readFileSync(receipt)).action, action);
      assert.equal(applyJournaledCreation(f.bound, [change(f, 'next')]).status, 'committed');
      assert.equal(fs.existsSync(path.join(f.dir, '.scopegrain')), false);
    } finally { cleanup(f.dir); }
  }
});

test('journal commands reject missing flags, extra args and invalid bounded JSON safely', async () => {
  const f = fixture();
  try {
    const r = makeOperation(f, false);
    const input = path.join(f.dir, 'input.json');
    const expectedIntentDigest = getJournalOperation(f.bound, r.operationId).intentDigest;
    fs.writeFileSync(input, JSON.stringify({ action: 'finalize-committed',
      expectedIntentDigest, reason: 'ok', extra: true }));
    const before = tree(f.dir);
    const bare = await outsideProject(() =>
      call(['journal', 'show', r.operationId]));
    assert.equal(bare.code, 2);
    for (const [args, expected] of [
      [['journal', 'recover', r.operationId, '--project', f.dir, '--config', f.configRel], 2],
      [['journal', 'show', r.operationId, 'extra', '--project', f.dir, '--config', f.configRel], 2],
      [['journal', 'show', r.operationId, '--project', f.dir, '--config', f.configRel, '--apply'], 2],
      [['journal', 'recover', r.operationId, '--project', f.dir, '--config', f.configRel,
        '--input', input, '--force'], 2],
      [['journal', 'recover', r.operationId, '--project', f.dir, '--config', f.configRel,
        '--input', input, '--apply'], 1],
    ]) {
      assert.equal((await call(args)).code, expected);
    }
    assert.deepEqual(tree(f.dir), before);
    fs.writeFileSync(input, '{bad');
    const malformed = await call(['journal', 'recover', r.operationId, '--project', f.dir,
      '--config', f.configRel, '--input', input, '--apply']);
    assert.equal(malformed.output.code, 'MALFORMED_JSON');
    fs.writeFileSync(input, 'x'.repeat(loadLimits().maxDocumentBytes + 1));
    const oversized = await call(['journal', 'recover', r.operationId, '--project', f.dir,
      '--config', f.configRel, '--input', input, '--apply']);
    assert.equal(oversized.output.code, 'INPUT_TOO_LARGE');
    assert.equal(fs.existsSync(path.join(f.journal, 'operations', r.operationId, 'recovery.json')), false);
  } finally { cleanup(f.dir); }
});

test('journal legal-hold place/list/release gate compact through the CLI (task 680)', async () => {
  const f = fixture();
  try {
    const r = applyJournaledCreation(f.bound, [change(f, 'held-item')]);
    const op = r.operationId;
    const base = ['--project', f.dir, '--config', f.configRel];
    const actor = ['--owner', 'owner', '--reference', 'case-680'];

    // Help surfaces the three verbs with their exact usages.
    const help = await call(['--help', '--full']);
    assert.equal(help.code, 0);
    const usages = help.output.commands.map((c) => c.command);
    assert.ok(usages.includes('journal legal-hold place OPERATION --project PATH [--config REL] --owner TEXT --reference REF --reason TEXT [--apply]'));
    assert.ok(usages.includes('journal legal-hold list --project PATH [--config REL]'));
    assert.ok(usages.includes('journal legal-hold release OPERATION --project PATH [--config REL] --owner TEXT --reference REF --reason TEXT --expected-hold-digest HEX [--apply]'));

    // Dry-run place previews without writing the hold mark.
    const dryPlace = await call(['journal', 'legal-hold', 'place', op, ...base,
      ...actor, '--reason', 'litigation preservation']);
    assert.equal(dryPlace.code, 0);
    assert.equal(dryPlace.output.mode, 'dry-run');
    assert.equal(dryPlace.output.applied, false);
    assert.equal(dryPlace.output.plan.verb, 'journal legal-hold place');
    assert.equal(dryPlace.output.plan.operationId, op);
    assert.equal(fs.existsSync(path.join(f.journal, 'legal-holds', `${op}.json`)), false);

    // Applied place writes the mark; a second place is a typed conflict.
    const placed = await call(['journal', 'legal-hold', 'place', op, ...base,
      ...actor, '--reason', 'litigation preservation', '--apply']);
    assert.equal(placed.code, 0);
    assert.equal(placed.output.mode, 'applied');
    assert.equal(placed.output.applied, true);
    assert.equal(placed.output.operationId, op);
    assert.match(placed.output.holdDigest, /^[0-9a-f]{64}$/);
    const again = await call(['journal', 'legal-hold', 'place', op, ...base,
      ...actor, '--reason', 'again', '--apply']);
    assert.equal(again.code, 1);
    assert.equal(again.output.code, 'JOURNAL_LEGAL_HOLD_EXISTS');

    // List reflects the standing mark.
    const listed = await call(['journal', 'legal-hold', 'list', ...base]);
    assert.equal(listed.code, 0);
    assert.equal(listed.output.length, 1);
    assert.equal(listed.output[0].operationId, op);
    assert.equal(listed.output[0].holdDigest, placed.output.holdDigest);
    assert.equal(listed.output[0].record.reason, 'litigation preservation');
    assert.equal(listed.output[0].record.reference, 'case-680');

    // Compact preview reports held > 0 and applied compact leaves it intact.
    const preview = await call(['journal', 'compact', ...base]);
    assert.equal(preview.code, 0);
    assert.equal(preview.output.plan.validation, 'selection-only');
    assert.equal(preview.output.plan.held, 1);
    const compacted = await call(['journal', 'compact', ...base,
      '--retire-pending', '--reason', 'drain outbox', '--apply']);
    assert.equal(compacted.code, 0);
    assert.deepEqual(compacted.output.held, [op]);
    assert.deepEqual(compacted.output.retired, []);
    assert.deepEqual(compacted.output.archived, []);
    assert.equal(fs.existsSync(path.join(f.journal, 'archive/operations', op)), false);
    assert.ok(fs.existsSync(path.join(f.journal, 'operations', op)));

    // Dry-run release previews without lifting the hold.
    const dryRelease = await call(['journal', 'legal-hold', 'release', op, ...base,
      ...actor, '--reason', 'case closed',
      '--expected-hold-digest', placed.output.holdDigest]);
    assert.equal(dryRelease.code, 0);
    assert.equal(dryRelease.output.mode, 'dry-run');
    assert.equal(dryRelease.output.applied, false);
    assert.equal((await call(['journal', 'legal-hold', 'list', ...base])).output.length, 1);

    // Wrong digest: typed conflict, hold stands, no audit receipt.
    const wrongDigest = await call(['journal', 'legal-hold', 'release', op, ...base,
      ...actor, '--reason', 'case closed',
      '--expected-hold-digest', '0'.repeat(64), '--apply']);
    assert.equal(wrongDigest.code, 1);
    assert.equal(wrongDigest.output.code, 'JOURNAL_LEGAL_HOLD_CONFLICT');
    assert.equal((await call(['journal', 'legal-hold', 'list', ...base])).output.length, 1);
    assert.equal(fs.existsSync(path.join(f.journal, 'legal-hold-releases')), false);

    // Correct digest: audited receipt, mark lifted, compact includes the op.
    const released = await call(['journal', 'legal-hold', 'release', op, ...base,
      ...actor, '--reason', 'case closed',
      '--expected-hold-digest', placed.output.holdDigest, '--apply']);
    assert.equal(released.code, 0);
    assert.equal(released.output.mode, 'applied');
    assert.equal(released.output.applied, true);
    assert.equal(released.output.holdDigest, placed.output.holdDigest);
    assert.deepEqual((await call(['journal', 'legal-hold', 'list', ...base])).output, []);
    const receipts = fs.readdirSync(path.join(f.journal, 'legal-hold-releases'));
    assert.equal(receipts.length, 1);
    const receipt = JSON.parse(fs.readFileSync(
      path.join(f.journal, 'legal-hold-releases', receipts[0]), 'utf8'));
    assert.equal(receipt.operationId, op);
    assert.equal(receipt.holdDigest, placed.output.holdDigest);
    assert.equal(receipt.reason, 'case closed');
    const after = await call(['journal', 'compact', ...base,
      '--retire-pending', '--reason', 'drain outbox', '--apply']);
    assert.equal(after.code, 0);
    assert.deepEqual(after.output.retired, [op]);
    assert.deepEqual(after.output.held, []);
  } finally { cleanup(f.dir); }
});

test('journal legal-hold verbs fail typed without effects on bad targets (task 680)', async () => {
  const f = fixture();
  try {
    const r = applyJournaledCreation(f.bound, [change(f, 'free-item')]);
    const op = r.operationId;
    const missing = crypto.randomUUID();
    const base = ['--project', f.dir, '--config', f.configRel];
    const actor = ['--owner', 'owner', '--reference', 'case-680',
      '--reason', 'preservation'];
    const before = tree(f.dir);

    const placeMissing = await call(['journal', 'legal-hold', 'place', missing,
      ...base, ...actor, '--apply']);
    assert.equal(placeMissing.code, 1);
    assert.equal(placeMissing.output.code, 'JOURNAL_NOT_FOUND');

    const releaseFree = await call(['journal', 'legal-hold', 'release', op,
      ...base, ...actor, '--expected-hold-digest', '0'.repeat(64), '--apply']);
    assert.equal(releaseFree.code, 1);
    assert.equal(releaseFree.output.code, 'JOURNAL_LEGAL_HOLD_NOT_FOUND');

    const noOwner = await call(['journal', 'legal-hold', 'place', op, ...base,
      '--reference', 'case-680', '--reason', 'preservation', '--apply']);
    assert.equal(noOwner.code, 2);
    assert.equal(noOwner.output.code, 'INVALID_ARGS');

    const badDigest = await call(['journal', 'legal-hold', 'release', op, ...base,
      ...actor, '--expected-hold-digest', 'not-a-digest', '--apply']);
    assert.equal(badDigest.code, 1);
    assert.equal(badDigest.output.code, 'INVALID_JOURNAL_INPUT');

    assert.deepEqual(tree(f.dir), before);
    assert.deepEqual((await call(['journal', 'legal-hold', 'list', ...base])).output, []);
  } finally { cleanup(f.dir); }
});
