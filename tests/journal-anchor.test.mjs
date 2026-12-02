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
import { createJournalCheckpoint } from '../src/core/integrity/checkpoints.mjs';
import { applyJournaledCreation } from '../src/core/journal.mjs';
import {
  buildJournalAnchor, verifyJournalAnchorArtifact, writeJournalAnchorExport,
} from '../src/core/journal/anchor.mjs';
import { bindWorkspace, prepareWorkspace } from '../src/core/workspaces.mjs';
import { VALID_ANSWERS, cleanup, fakeIO, makeTempDir, writeJson } from './helpers.mjs';

function fixture() {
  const dir = makeTempDir('journal-anchor');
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
    integrity: path.join(dir, '.scopegrain/state/integrity'),
  };
}

function change(area, rel = 'records/item') {
  return { sourceKind: 'task', recordId: 'record-1', sourceRevision: 0,
    areaIds: [area], file: { rel, content: `content:${rel}` } };
}

function sealedFixture() {
  const f = fixture();
  applyJournaledCreation(f.bound, [change(f.area)]);
  createJournalCheckpoint(f.bound, { at: '2026-12-02T00:00:00.000Z' });
  return f;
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
  return { code, output: failed
    ? JSON.parse(io.out.stderr.at(-1)).error
    : JSON.parse(io.out.stdout.at(-1)) };
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function flipHex(hex) {
  return `${hex[0] === '0' ? '1' : '0'}${hex.slice(1)}`;
}

function flipSignature(sig) {
  return `${sig[0] === 'A' ? 'B' : 'A'}${sig.slice(1)}`;
}

function checkByName(result, name) {
  const check = result.checks.find((item) => item.name === name);
  assert.ok(check, `missing check ${name}`);
  return check;
}

test('journal export-anchor dry-run prints a well-formed artifact and writes nothing; --apply creates it', async () => {
  const f = sealedFixture();
  try {
    const before = tree(f.dir);
    const dry = await call(['journal', 'export-anchor', '--project', f.dir,
      '--config', '.scopegrain/config.json']);
    assert.equal(dry.code, 0);
    assert.equal(dry.output.mode, 'dry-run');
    assert.equal(dry.output.applied, false);
    assert.equal(dry.output.plan.verb, 'journal export-anchor');
    assert.equal(dry.output.plan.createOnly, true);
    assert.deepEqual(tree(f.dir), before);

    const artifact = dry.output.artifact;
    assert.equal(artifact.schemaVersion, 1);
    assert.equal(artifact.artifactType, 'scopegrain-journal-anchor');
    assert.equal(artifact.createdAt, artifact.checkpoint.createdAt);
    assert.equal(artifact.chainHead, artifact.checkpoint.chainHead);
    assert.equal(artifact.checkpointDigest, canonicalDigest(artifact.checkpoint));
    assert.equal(artifact.signature.alg, 'ed25519');
    assert.equal(artifact.signature.keyId, artifact.publicKey.keyId);
    assert.match(artifact.publicKey.pem, /^-----BEGIN PUBLIC KEY-----/);
    assert.equal(artifact.verification.signatureAlgorithm, 'ed25519');
    assert.ok(Array.isArray(artifact.verification.steps));

    const expectedRel = '.scopegrain/state/integrity/anchor-0-2026-12-02T00-00-00-000Z.json';
    assert.equal(dry.output.plan.path, expectedRel);
    const applied = await call(['journal', 'export-anchor', '--project', f.dir,
      '--config', '.scopegrain/config.json', '--apply']);
    assert.equal(applied.code, 0);
    assert.equal(applied.output.mode, 'applied');
    assert.equal(applied.output.applied, true);
    assert.equal(applied.output.path, expectedRel);
    assert.equal(applied.output.created, true);
    const anchorAbs = path.join(f.dir, ...expectedRel.split('/'));
    assert.deepEqual(JSON.parse(fs.readFileSync(anchorAbs, 'utf8')), artifact);

    const repeated = await call(['journal', 'export-anchor', '--project', f.dir,
      '--config', '.scopegrain/config.json', '--apply']);
    assert.equal(repeated.code, 0);
    assert.equal(repeated.output.created, false);
    assert.deepEqual(JSON.parse(fs.readFileSync(anchorAbs, 'utf8')), artifact);
  } finally {
    cleanup(f.dir);
  }
});

test('anchor verification accepts a genuine artifact and rejects digest/signature tampering', () => {
  const f = sealedFixture();
  try {
    const artifact = buildJournalAnchor(f.bound);
    const genuine = verifyJournalAnchorArtifact(artifact);
    assert.equal(genuine.ok, true);
    assert.equal(genuine.checkpointDigest, artifact.checkpointDigest);
    assert.equal(genuine.checkpointSeq, 0);
    assert.equal(genuine.keyId, artifact.publicKey.keyId);
    assert.ok(genuine.checks.every((check) => check.ok));

    const badDigest = clone(artifact);
    badDigest.checkpointDigest = flipHex(badDigest.checkpointDigest);
    const digestResult = verifyJournalAnchorArtifact(badDigest);
    assert.equal(digestResult.ok, false);
    assert.equal(checkByName(digestResult, 'checkpoint-digest').ok, false);

    const badSignature = clone(artifact);
    badSignature.signature.sig = flipSignature(badSignature.signature.sig);
    const signatureResult = verifyJournalAnchorArtifact(badSignature);
    assert.equal(signatureResult.ok, false);
    assert.equal(checkByName(signatureResult, 'signature').ok, false);

    const openDto = clone(artifact);
    openDto.extra = true;
    const shapeResult = verifyJournalAnchorArtifact(openDto);
    assert.equal(shapeResult.ok, false);
    assert.equal(checkByName(shapeResult, 'artifact-format').ok, false);
  } finally {
    cleanup(f.dir);
  }
});

test('journal verify-anchor validates a file read-only and --fail-on-error exits nonzero on tampering', async () => {
  const f = sealedFixture();
  try {
    const written = writeJournalAnchorExport(f.bound);
    const anchorAbs = path.join(f.dir, ...written.path.split('/'));
    const before = fs.readFileSync(anchorAbs);
    const genuine = await call(['journal', 'verify-anchor', anchorAbs]);
    assert.equal(genuine.code, 0);
    assert.equal(genuine.output.ok, true);
    assert.deepEqual(fs.readFileSync(anchorAbs), before);
    const projectBound = await call(['journal', 'verify-anchor', anchorAbs,
      '--project', f.dir, '--config', '.scopegrain/config.json']);
    assert.equal(projectBound.code, 0);
    assert.equal(projectBound.output.ok, true);
    assert.equal(checkByName(projectBound.output, 'local-public-key').ok, true);

    const tampered = JSON.parse(fs.readFileSync(anchorAbs, 'utf8'));
    tampered.checkpointDigest = flipHex(tampered.checkpointDigest);
    fs.writeFileSync(anchorAbs, JSON.stringify(tampered));
    const reported = await call(['journal', 'verify-anchor', anchorAbs]);
    assert.equal(reported.code, 0);
    assert.equal(reported.output.ok, false);
    const failing = await call(['journal', 'verify-anchor', anchorAbs,
      '--fail-on-error']);
    assert.equal(failing.code, 1);
    assert.equal(failing.output.code, undefined);
  } finally {
    cleanup(f.dir);
  }
});

test('journal export-anchor refuses an unsigned journal without writing', async () => {
  const f = fixture();
  try {
    applyJournaledCreation(f.bound, [change(f.area)]);
    const before = tree(f.dir);
    const result = await call(['journal', 'export-anchor', '--project', f.dir,
      '--config', '.scopegrain/config.json']);
    assert.equal(result.code, 1);
    assert.equal(result.output.code, 'JOURNAL_CHECKPOINT_MISSING');
    assert.deepEqual(tree(f.dir), before);
    const applied = await call(['journal', 'export-anchor', '--project', f.dir,
      '--config', '.scopegrain/config.json', '--apply']);
    assert.equal(applied.code, 1);
    assert.equal(applied.output.code, 'JOURNAL_CHECKPOINT_MISSING');
    assert.deepEqual(tree(f.dir), before);
  } finally {
    cleanup(f.dir);
  }
});
