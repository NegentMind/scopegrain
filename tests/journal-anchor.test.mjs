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
  createJournalCheckpoint, verifyJournalIntegrity,
} from '../src/core/integrity/checkpoints.mjs';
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

// --- task 442: cross-check the local journal against an external anchor ---

function anchorRef(artifact) {
  return {
    checkpointDigest: artifact.checkpointDigest,
    checkpointSeq: artifact.checkpoint.checkpointSeq,
    chainHead: artifact.checkpoint.chainHead,
    headSequence: artifact.checkpoint.headSequence,
    keyId: artifact.publicKey.keyId,
  };
}

// Parse stdout directly: a project-bound verify-anchor over an anchor file
// outside the project legitimately emits an INPUT_OUTSIDE_PROJECT warning
// on stderr, which must not mask the stdout verdict (or its exit code).
async function runJournalStdout(args) {
  const io = fakeIO();
  const code = await run(args, io);
  return {
    code,
    output: io.out.stdout.length > 0
      ? JSON.parse(io.out.stdout.at(-1)) : null,
  };
}

test('complete rewrite with the same signing key is detected against the exported external anchor (task 442)', async () => {
  const f = sealedFixture();
  const rewritten = fixture();
  const externalDir = makeTempDir('journal-anchor-external');
  try {
    const artifact = buildJournalAnchor(f.bound);
    const ref = anchorRef(artifact);
    // Simulated external destination: a copy outside both project trees.
    const externalFile = path.join(externalDir, 'anchor.json');
    fs.writeFileSync(externalFile, `${JSON.stringify(artifact)}\n`);

    const genuine = verifyJournalIntegrity(f.bound, { externalAnchor: ref });
    assert.equal(genuine.ok, true);
    assert.equal(checkByName(genuine, 'external-anchor').ok, true);

    // Legitimate advancement beyond the anchor keeps the prefix check
    // green (unlike --expect-digest, which names the LAST checkpoint).
    applyJournaledCreation(f.bound, [{
      sourceKind: 'task', recordId: 'record-2', sourceRevision: 0,
      areaIds: [f.area],
      file: { rel: 'records/second', content: 'content:records/second' },
    }]);
    createJournalCheckpoint(f.bound, { at: '2026-12-03T00:00:00.000Z' });
    const advanced = verifyJournalIntegrity(f.bound, { externalAnchor: ref });
    assert.equal(advanced.ok, true);
    assert.equal(checkByName(advanced, 'external-anchor').ok, true);
    const lastOnly = verifyJournalIntegrity(f.bound,
      { expectDigest: ref.checkpointDigest });
    assert.equal(checkByName(lastOnly, 'expect-digest').ok, false);

    const genuineCli = await runJournalStdout(['journal', 'verify-anchor',
      externalFile, '--project', f.dir, '--config', '.scopegrain/config.json']);
    assert.equal(genuineCli.code, 0);
    assert.equal(genuineCli.output.ok, true);
    assert.equal(checkByName(genuineCli.output, 'external-anchor').ok, true);

    // Complete rewrite retaining the SAME keypair (the compromised-key
    // case): only the journal/checkpoints are replaced; the new history
    // is validly signed, so a purely local verify cannot tell.
    fs.mkdirSync(rewritten.integrity, { recursive: true });
    for (const ext of ['key', 'pub']) {
      fs.copyFileSync(
        path.join(f.integrity, `journal-ed25519.${ext}`),
        path.join(rewritten.integrity, `journal-ed25519.${ext}`));
    }
    applyJournaledCreation(rewritten.bound, [{
      sourceKind: 'task', recordId: 'record-9', sourceRevision: 0,
      areaIds: [rewritten.area],
      file: { rel: 'records/rewritten', content: 'content:records/rewritten' },
    }]);
    createJournalCheckpoint(rewritten.bound,
      { at: '2026-12-04T00:00:00.000Z' });

    const localOnly = verifyJournalIntegrity(rewritten.bound);
    assert.equal(localOnly.ok, true);
    assert.equal(localOnly.signed, true);

    const crossed = verifyJournalIntegrity(rewritten.bound,
      { externalAnchor: ref });
    assert.equal(crossed.ok, false);
    const crossCheck = checkByName(crossed, 'external-anchor');
    assert.equal(crossCheck.ok, false);
    assert.equal(crossCheck.detail.expected.checkpointDigest,
      ref.checkpointDigest);
    assert.notEqual(crossCheck.detail.actual.checkpointDigest,
      ref.checkpointDigest);

    const rewrittenCli = await runJournalStdout(['journal', 'verify-anchor',
      externalFile, '--project', rewritten.dir,
      '--config', '.scopegrain/config.json']);
    assert.equal(rewrittenCli.output.ok, false);
    // Same keypair: the public-key comparison alone passes; the failure
    // comes from the anchor cross-check.
    assert.equal(
      checkByName(rewrittenCli.output, 'local-public-key').ok, true);
    assert.equal(
      checkByName(rewrittenCli.output, 'external-anchor').ok, false);

    const failingCli = await runJournalStdout(['journal', 'verify-anchor',
      externalFile, '--project', rewritten.dir,
      '--config', '.scopegrain/config.json', '--fail-on-error']);
    assert.equal(failingCli.code, 1);
    assert.equal(failingCli.output.ok, false);
  } finally {
    cleanup(f.dir);
    cleanup(rewritten.dir);
    cleanup(externalDir);
  }
});

test('exported anchor carries digests and the public key only — no task content (task 442)', () => {
  const f = sealedFixture();
  try {
    const artifact = buildJournalAnchor(f.bound);
    assert.deepEqual(Object.keys(artifact).sort(), [
      'chainHead', 'checkpoint', 'checkpointDigest', 'createdAt',
      'publicKey', 'schemaVersion', 'signature', 'verification',
      'artifactType',
    ].sort());
    assert.deepEqual(Object.keys(artifact.checkpoint).sort(), [
      'chainHead', 'checkpointSeq', 'createdAt', 'headSequence',
      'headSha256', 'prevCheckpointDigest', 'schemaVersion',
    ].sort());
    assert.deepEqual(Object.keys(artifact.signature).sort(),
      ['alg', 'keyId', 'sig']);
    assert.deepEqual(Object.keys(artifact.publicKey).sort(),
      ['format', 'keyId', 'pem']);
    const serialized = JSON.stringify(artifact);
    assert.ok(serialized.includes('BEGIN PUBLIC KEY'));
    assert.ok(!serialized.includes('PRIVATE KEY'));
    assert.ok(!serialized.includes('records/item'));
    assert.ok(!serialized.includes('record-1'));
    assert.ok(!serialized.includes('content:'));
  } finally {
    cleanup(f.dir);
  }
});
