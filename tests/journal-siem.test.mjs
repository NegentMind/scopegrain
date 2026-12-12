// SPDX-License-Identifier: Apache-2.0
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { run } from '../src/cli.mjs';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { canonicalDigest } from '../src/core/digests.mjs';
import {
  createJournalCheckpoint,
} from '../src/core/integrity/checkpoints.mjs';
import { applyJournaledCreation } from '../src/core/journal.mjs';
import {
  buildJournalAnchor, verifyJournalAnchorArtifact,
} from '../src/core/journal/anchor.mjs';
import {
  buildJournalSiemExport, verifyJournalSiemExport,
} from '../src/core/journal/siem.mjs';
import { bindWorkspace, prepareWorkspace } from '../src/core/workspaces.mjs';
import { VALID_ANSWERS, cleanup, fakeIO, makeTempDir, writeJson } from './helpers.mjs';

const SECRET_TITLE = 'TITULO-SECRETO-443';
const SECRET_BODY = 'sk_live_SECRET443do-not-export';
const SECRET_REL = 'records/titulo-secreto-443/path';
const SECRET_RECORD = 'record-secreto-443';

function fixture() {
  const dir = makeTempDir('journal-siem');
  writeJson(dir, '.scopegrain/config.json', createConfig(dir, VALID_ANSWERS, {}));
  const ctx = resolveContext({ project: dir, config: '.scopegrain/config.json' });
  const prepared = prepareWorkspace(ctx, {
    areas: [{ key: 'alpha', name: 'Alpha' }],
  });
  applyPlan(dir, [prepared.file]);
  const [area] = prepared.workspace.areas.map((item) => item.id);
  return {
    dir,
    ctx,
    area,
    bound: bindWorkspace(ctx, { areaIds: [area] }),
  };
}

function secretChange(area) {
  return {
    sourceKind: 'task', recordId: SECRET_RECORD, sourceRevision: 0,
    areaIds: [area],
    file: { rel: SECRET_REL, content: `${SECRET_TITLE}:${SECRET_BODY}` },
  };
}

function plainChange(area, recordId, rel) {
  return {
    sourceKind: 'task', recordId, sourceRevision: 0,
    areaIds: [area], file: { rel, content: `content:${rel}` },
  };
}

function sealedFixture() {
  const f = fixture();
  applyJournaledCreation(f.bound, [secretChange(f.area)]);
  createJournalCheckpoint(f.bound, { at: '2026-12-02T00:00:00.000Z' });
  return f;
}

function rawOperationIds(dir) {
  const base = path.join(dir, '.scopegrain/state/journal/operations');
  if (!fs.existsSync(base)) return [];
  return fs.readdirSync(base);
}

function tree(dir) {
  const result = {};
  function visit(abs, rel = '') {
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      const next = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        result[next] = 'directory';
        visit(path.join(abs, entry.name), next);
      } else {
        result[next] = fs.readFileSync(path.join(abs, entry.name));
      }
    }
  }
  visit(dir);
  return result;
}

async function call(args) {
  const io = fakeIO();
  const code = await run(args, io);
  const failed = code !== 0 && io.out.stderr.length > 0;
  return {
    code,
    output: failed
      ? JSON.parse(io.out.stderr.at(-1)).error
      : JSON.parse(io.out.stdout.at(-1)),
  };
}

function checkByName(result, name) {
  const check = result.checks.find((item) => item.name === name);
  assert.ok(check, `missing check ${name}`);
  return check;
}

test('journal export-siem dry-run emits minimized JSONL audit records, writes nothing, and re-verifies via verify-anchor', async () => {
  const f = sealedFixture();
  const external = makeTempDir('journal-siem-external');
  try {
    const before = tree(f.dir);
    const dry = await call(['journal', 'export-siem', '--project', f.dir,
      '--config', '.scopegrain/config.json']);
    assert.equal(dry.code, 0);
    assert.equal(dry.output.mode, 'dry-run');
    assert.equal(dry.output.applied, false);
    assert.equal(dry.output.plan.verb, 'journal export-siem');
    assert.equal(dry.output.plan.createOnly, true);
    assert.equal(dry.output.plan.format, 'jsonl');
    assert.match(dry.output.plan.path, /\.jsonl$/);
    assert.deepEqual(tree(f.dir), before);

    const artifact = dry.output.artifact;
    assert.equal(artifact.schemaVersion, 1);
    assert.equal(artifact.artifactType, 'scopegrain-journal-siem');
    assert.equal(artifact.format, 'jsonl');
    assert.equal(typeof dry.output.plan.bytes, 'number');

    const lines = dry.output.content.trimEnd().split('\n').map((l) => JSON.parse(l));
    const header = lines[0];
    assert.equal(header.recordType, 'header');
    assert.equal(header.contentDigest, artifact.contentDigest);

    // Anchor identity in the header matches the exported anchor artifact.
    const anchor = buildJournalAnchor(f.bound);
    assert.equal(header.anchor.checkpointDigest, anchor.checkpointDigest);
    assert.equal(header.anchor.chainHead, anchor.chainHead);
    assert.equal(header.anchor.checkpointSeq, anchor.checkpoint.checkpointSeq);
    assert.equal(header.anchor.keyId, anchor.publicKey.keyId);
    assert.equal(verifyJournalAnchorArtifact(header.anchorArtifact).ok, true);
    assert.deepEqual(header.anchorArtifact, anchor);

    // Independent re-verification: extract the embedded anchor artifact and
    // run the existing `journal verify-anchor` CLI over it.
    const anchorFile = path.join(external, 'anchor.json');
    fs.writeFileSync(anchorFile, `${JSON.stringify(header.anchorArtifact)}\n`);
    const io = fakeIO();
    const verifyCode = await run(['journal', 'verify-anchor', anchorFile], io);
    assert.equal(verifyCode, 0);
    assert.equal(JSON.parse(io.out.stdout.at(-1)).ok, true);

    const events = lines.filter((l) => l.recordType === 'journal-event');
    assert.equal(events.length, 1);
    assert.deepEqual(Object.keys(events[0]).sort(), [
      'actor', 'at', 'operation', 'operationKey', 'recordType', 'result',
      'schemaVersion', 'sequence', 'sourceKind', 'sourceRevision', 'state',
    ].sort());
    assert.equal(events[0].sequence, 1);
    assert.equal(events[0].operation, 'create');
    assert.match(events[0].operationKey, /^operation-[0-9a-f]{32}$/);
    assert.equal(events[0].actor, null);
    assert.equal(events[0].result, 'sealed');
    assert.equal(events[0].state, 'committed');

    const checkpoints = lines.filter((l) => l.recordType === 'checkpoint');
    assert.equal(checkpoints.length >= 1, true);
    const last = checkpoints.at(-1);
    assert.equal(last.checkpointDigest, anchor.checkpointDigest);
    assert.equal(last.chainHead, anchor.chainHead);
    assert.equal(last.actor, anchor.publicKey.keyId);
    assert.equal(last.result, 'verified');

    // Content digest binds the semantic model (format-independent).
    assert.equal(
      canonicalDigest({
        schemaVersion: 1,
        artifactType: 'scopegrain-journal-siem',
        range: artifact.range,
        anchor: artifact.anchor,
        verification: artifact.verification,
        records: artifact.records,
      }),
      artifact.contentDigest);

    // Offline verifier accepts the genuine export.
    const verified = verifyJournalSiemExport(dry.output.content);
    assert.equal(verified.ok, true);
    assert.equal(verified.contentDigest, artifact.contentDigest);

    // Minimization: secrets, titles, paths, record ids and raw operation
    // UUIDs seeded in the fixture never reach the SIEM export.
    const content = dry.output.content;
    for (const forbidden of [SECRET_TITLE, SECRET_BODY, SECRET_REL,
      SECRET_RECORD, 'records/titulo-secreto-443']) {
      assert.ok(!content.includes(forbidden), `export leaked ${forbidden}`);
    }
    for (const rawId of rawOperationIds(f.dir)) {
      assert.ok(!content.includes(rawId), `export leaked raw operationId ${rawId}`);
    }
  } finally {
    cleanup(f.dir);
    cleanup(external);
  }
});

test('journal export-siem paginates by inclusive sequence range', async () => {
  const f = sealedFixture();
  try {
    applyJournaledCreation(f.bound, [
      plainChange(f.area, 'record-2', 'records/second'),
    ]);
    createJournalCheckpoint(f.bound, { at: '2026-12-03T00:00:00.000Z' });
    const model = buildJournalSiemExport(f.bound, { fromSequence: 2, toSequence: 2 });
    assert.deepEqual(model.range, { fromSequence: 2, toSequence: 2 });
    const sequences = model.records
      .filter((r) => r.recordType === 'journal-event').map((r) => r.sequence);
    assert.deepEqual(sequences, [2]);
    const checkpointSeqs = model.records
      .filter((r) => r.recordType === 'checkpoint').map((r) => r.sequence);
    // Every checkpoint whose headSequence falls in range (the auto-seal
    // and the explicit checkpoint both seal sequence 2), and none outside.
    assert.ok(checkpointSeqs.length >= 1);
    assert.ok(checkpointSeqs.every((s) => s === 2));
    // Anchor in the header is always the latest checkpoint, range or not.
    assert.equal(model.anchor.headSequence, 2);
  } finally {
    cleanup(f.dir);
  }
});

test('journal export-siem --format cef renders the documented CEF mapping with the same contentDigest', async () => {
  const f = sealedFixture();
  try {
    const jsonl = await call(['journal', 'export-siem', '--project', f.dir,
      '--config', '.scopegrain/config.json', '--format', 'jsonl']);
    const cef = await call(['journal', 'export-siem', '--project', f.dir,
      '--config', '.scopegrain/config.json', '--format', 'cef']);
    assert.equal(cef.code, 0);
    assert.equal(cef.output.plan.format, 'cef');
    assert.match(cef.output.plan.path, /\.cef$/);
    assert.equal(cef.output.artifact.contentDigest, jsonl.output.artifact.contentDigest);
    const lines = cef.output.content.trimEnd().split('\n');
    for (const line of lines) {
      assert.match(line, /^CEF:0\|Scopegrain\|journal\|1\|/);
    }
    assert.match(lines[0], /export-header/);
    assert.match(lines[0], new RegExp(`contentDigest=${cef.output.artifact.contentDigest}`));
    const eventLine = lines.find((l) => l.includes('|journal-event|'));
    assert.ok(eventLine);
    assert.match(eventLine, /sequence=1/);
    assert.match(eventLine, /result=sealed/);
    assert.match(eventLine, /actor=undeclared/);
    const checkpointLine = lines.find((l) => l.includes('|journal-checkpoint|'));
    assert.ok(checkpointLine);
    assert.match(checkpointLine, /result=verified/);
    assert.ok(!cef.output.content.includes(SECRET_BODY));
    assert.ok(!cef.output.content.includes(SECRET_REL));
  } finally {
    cleanup(f.dir);
  }
});

test('journal export-siem --apply is create-only; identical re-export is a noop and tampering conflicts', async () => {
  const f = sealedFixture();
  try {
    const args = ['journal', 'export-siem', '--project', f.dir,
      '--config', '.scopegrain/config.json'];
    const applied = await call([...args, '--apply']);
    assert.equal(applied.code, 0);
    assert.equal(applied.output.mode, 'applied');
    assert.equal(applied.output.created, true);
    const abs = path.join(f.dir, ...applied.output.path.split('/'));
    const onDisk = fs.readFileSync(abs, 'utf8');
    assert.equal(onDisk, applied.output.content);

    const repeated = await call([...args, '--apply']);
    assert.equal(repeated.code, 0);
    assert.equal(repeated.output.created, false);
    assert.equal(fs.readFileSync(abs, 'utf8'), onDisk);

    fs.writeFileSync(abs, `${onDisk}tampered\n`);
    const conflict = await call([...args, '--apply']);
    assert.equal(conflict.code, 1);
    assert.equal(conflict.output.code, 'CONFLICT');
    assert.equal(fs.readFileSync(abs, 'utf8'), `${onDisk}tampered\n`);
  } finally {
    cleanup(f.dir);
  }
});

test('journal export-siem refuses an unsigned journal and invalid ranges without writing', async () => {
  const f = fixture();
  try {
    applyJournaledCreation(f.bound, [plainChange(f.area, 'record-1', 'records/item')]);
    const before = tree(f.dir);
    const unsigned = await call(['journal', 'export-siem', '--project', f.dir,
      '--config', '.scopegrain/config.json']);
    assert.equal(unsigned.code, 1);
    assert.equal(unsigned.output.code, 'JOURNAL_CHECKPOINT_MISSING');
    assert.deepEqual(tree(f.dir), before);
  } finally {
    cleanup(f.dir);
  }
  const g = sealedFixture();
  try {
    const inverted = await call(['journal', 'export-siem', '--project', g.dir,
      '--config', '.scopegrain/config.json',
      '--from-sequence', '5', '--to-sequence', '2']);
    assert.equal(inverted.code, 1);
    assert.equal(inverted.output.code, 'INVALID_JOURNAL_INPUT');
    const badFormat = await call(['journal', 'export-siem', '--project', g.dir,
      '--config', '.scopegrain/config.json', '--format', 'xml']);
    assert.equal(badFormat.code, 1);
    assert.equal(badFormat.output.code, 'INVALID_JOURNAL_INPUT');
  } finally {
    cleanup(g.dir);
  }
});

test('verifyJournalSiemExport rejects tampered records, open record shapes and anchor drift', async () => {
  const f = sealedFixture();
  try {
    const dry = await call(['journal', 'export-siem', '--project', f.dir,
      '--config', '.scopegrain/config.json']);
    const lines = dry.output.content.trimEnd().split('\n').map((l) => JSON.parse(l));

    const tamperedRecord = lines.map((l) => ({ ...l }));
    const idx = tamperedRecord.findIndex((l) => l.recordType === 'journal-event');
    tamperedRecord[idx].operation = 'update';
    const tamperedResult = verifyJournalSiemExport(
      `${tamperedRecord.map((l) => JSON.stringify(l)).join('\n')}\n`);
    assert.equal(tamperedResult.ok, false);
    assert.equal(checkByName(tamperedResult, 'content-digest').ok, false);

    const openRecord = lines.map((l) => ({ ...l }));
    openRecord[idx].title = SECRET_TITLE;
    const openResult = verifyJournalSiemExport(
      `${openRecord.map((l) => JSON.stringify(l)).join('\n')}\n`);
    assert.equal(openResult.ok, false);
    assert.equal(checkByName(openResult, 'records-schema').ok, false);

    const drifted = lines.map((l) => ({ ...l }));
    drifted[0] = {
      ...drifted[0],
      anchor: { ...drifted[0].anchor, chainHead: '0'.repeat(64) },
    };
    const driftResult = verifyJournalSiemExport(
      `${drifted.map((l) => JSON.stringify(l)).join('\n')}\n`);
    assert.equal(driftResult.ok, false);
    assert.equal(checkByName(driftResult, 'anchor-artifact').ok, false);
  } finally {
    cleanup(f.dir);
  }
});
