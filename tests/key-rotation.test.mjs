// SPDX-License-Identifier: Apache-2.0
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { canonicalJSON } from '../src/core/digests.mjs';
import {
  createJournalCheckpoint, journalSigningPublicKey,
  prepareJournalKeyRotation, rotateJournalSigningKey, verifyJournalIntegrity,
} from '../src/core/integrity/checkpoints.mjs';
import { applyJournaledCreation } from '../src/core/journal.mjs';
import {
  buildJournalAnchor, verifyJournalAnchorArtifact, writeJournalAnchorExport,
} from '../src/core/journal/anchor.mjs';
import { bindWorkspace, prepareWorkspace } from '../src/core/workspaces.mjs';
import { VALID_ANSWERS, cleanup, makeTempDir, writeJson } from './helpers.mjs';

function fixture() {
  const dir = makeTempDir('key-rotation');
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
    journal: path.join(dir, '.scopegrain/state/journal'),
    integrity: path.join(dir, '.scopegrain/state/integrity'),
  };
}

function change(area, rel, recordId = rel.replaceAll('/', '-')) {
  return {
    sourceKind: 'task', recordId, sourceRevision: 0, areaIds: [area],
    file: { rel, content: `content:${rel}` },
  };
}

function checkpointLines(f) {
  return fs.readFileSync(path.join(f.journal, 'checkpoints.jsonl'), 'utf8')
    .split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

function checkByName(result, name) {
  const check = result.checks.find((item) => item.name === name);
  assert.ok(check, `missing check ${name}`);
  return check;
}

function projectFile(f, rel) {
  return path.join(f.dir, ...rel.split('/'));
}

function flipHex(hex) {
  return `${hex[0] === '0' ? '1' : '0'}${hex.slice(1)}`;
}

function sealedChain(f) {
  applyJournaledCreation(f.bound, [change(f.area, 'records/one')]);
  const first = createJournalCheckpoint(f.bound, { at: '2026-12-03T00:00:00.000Z' });
  applyJournaledCreation(f.bound, [change(f.area, 'records/two')]);
  return first;
}

test('backward compatibility: a single-key chain without rotation artifacts still verifies', () => {
  const f = fixture();
  try {
    sealedChain(f);
    const lines = checkpointLines(f);
    assert.equal(lines.length, 2);
    for (const line of lines) {
      assert.equal(Object.hasOwn(line.checkpoint, 'supersedesKeyId'), false);
    }
    assert.equal(fs.existsSync(path.join(f.integrity, 'rotations')), false);
    assert.equal(fs.existsSync(path.join(f.integrity, 'keys')), false);

    const result = verifyJournalIntegrity(f.bound);
    assert.equal(result.ok, true);
    assert.equal(result.signed, true);
    assert.equal(checkByName(result, 'checkpoint-signatures').detail.rotationCount, undefined);
    const key = journalSigningPublicKey(f.bound);
    assert.equal(key.rel, '.scopegrain/state/integrity/journal-ed25519.pub');
  } finally {
    cleanup(f.dir);
  }
});

test('rotation mid-chain keeps old checkpoints verifiable and seals the key transition once', () => {
  const f = fixture();
  try {
    sealedChain(f);
    const beforeRotation = verifyJournalIntegrity(f.bound);
    assert.equal(beforeRotation.ok, true);
    assert.equal(beforeRotation.signed, true);
    const oldKey = journalSigningPublicKey(f.bound);

    const preview = prepareJournalKeyRotation(f.bound);
    assert.equal(preview.mode, 'dry-run');
    assert.equal(preview.applied, false);
    assert.equal(preview.plan.verb, 'journal rotate-key');
    assert.equal(preview.plan.previousKeyId, oldKey.keyId);
    assert.equal(preview.plan.rotationSeq, 0);
    assert.equal(fs.existsSync(path.join(f.integrity, 'rotations')), false);

    const rotation = rotateJournalSigningKey(f.bound, {
      at: '2026-12-03T01:00:00.000Z',
    });
    assert.equal(rotation.mode, 'applied');
    assert.equal(rotation.rotationSeq, 0);
    assert.equal(rotation.previousKeyId, oldKey.keyId);
    assert.notEqual(rotation.keyId, oldKey.keyId);
    assert.equal(rotation.supersedesKeyId, oldKey.keyId);
    assert.equal(fs.existsSync(projectFile(f, rotation.rotationPath)), true);
    assert.equal(fs.existsSync(projectFile(f, rotation.publicKeyPath)), true);

    const active = journalSigningPublicKey(f.bound);
    assert.equal(active.keyId, rotation.keyId);
    assert.equal(active.rel, rotation.publicKeyPath);

    // Rotation alone appends no checkpoint and does not invalidate the two
    // historical lines signed by the retired key.
    assert.equal(checkpointLines(f).length, 2);
    const historical = verifyJournalIntegrity(f.bound);
    assert.equal(historical.ok, true);
    assert.equal(historical.signed, true);
    assert.equal(historical.lastCheckpoint.keyId, oldKey.keyId);

    applyJournaledCreation(f.bound, [change(f.area, 'records/three')]);
    const lines = checkpointLines(f);
    assert.equal(lines.length, 3);
    assert.equal(lines[2].signature.keyId, rotation.keyId);
    assert.equal(lines[2].checkpoint.supersedesKeyId, oldKey.keyId);

    const rotated = verifyJournalIntegrity(f.bound);
    assert.equal(rotated.ok, true);
    assert.equal(rotated.signed, true);
    const signatureDetail = checkByName(rotated, 'checkpoint-signatures').detail;
    assert.equal(signatureDetail.rotationCount, 1);
    assert.deepEqual(signatureDetail.keyIds, [oldKey.keyId, rotation.keyId]);

    const continued = createJournalCheckpoint(f.bound);
    assert.equal(continued.keyId, rotation.keyId);
    // 721: the head was already auto-sealed by the transition line
    // (lines[2], checkpointSeq 2); the explicit seal of the same head
    // returns that existing record instead of appending a duplicate, so
    // the tail stays the transition line declaring supersedesKeyId.
    assert.equal(continued.checkpointSeq, 2);
    assert.equal(checkpointLines(f).length, 3);
    const after = checkpointLines(f).at(-1);
    assert.equal(after.checkpoint.supersedesKeyId, oldKey.keyId);
    const final = verifyJournalIntegrity(f.bound);
    assert.equal(final.ok, true);
    assert.equal(final.signed, true);
  } finally {
    cleanup(f.dir);
  }
});

test('two rotations before the next checkpoint still connect the key transition transitively', () => {
  const f = fixture();
  try {
    applyJournaledCreation(f.bound, [change(f.area, 'records/one')]);
    createJournalCheckpoint(f.bound);
    const genesis = journalSigningPublicKey(f.bound);
    const first = rotateJournalSigningKey(f.bound);
    const second = rotateJournalSigningKey(f.bound);
    assert.equal(first.rotationSeq, 0);
    assert.equal(second.rotationSeq, 1);
    assert.equal(second.previousKeyId, first.keyId);

    applyJournaledCreation(f.bound, [change(f.area, 'records/two')]);
    const lines = checkpointLines(f);
    assert.equal(lines.length, 2);
    assert.equal(lines[1].signature.keyId, second.keyId);
    assert.equal(lines[1].checkpoint.supersedesKeyId, genesis.keyId);

    const result = verifyJournalIntegrity(f.bound);
    assert.equal(result.ok, true);
    assert.equal(result.signed, true);
    const detail = checkByName(result, 'checkpoint-signatures').detail;
    assert.equal(detail.rotationCount, 2);
    assert.deepEqual(detail.keyIds, [genesis.keyId, first.keyId, second.keyId]);
  } finally {
    cleanup(f.dir);
  }
});

test('a correctly signed but false key-transition declaration still fails', () => {
  const f = fixture();
  try {
    sealedChain(f);
    const rotation = rotateJournalSigningKey(f.bound);
    applyJournaledCreation(f.bound, [change(f.area, 'records/three')]);
    const lines = checkpointLines(f);
    assert.equal(lines.length, 3);

    // Remove the mandatory transition marker but re-sign the checkpoint with
    // the correct active key. Verification must reject the semantics of the
    // key change, not merely the now-valid Ed25519 signature.
    const transition = lines[2];
    delete transition.checkpoint.supersedesKeyId;
    const privateKey = crypto.createPrivateKey(
      fs.readFileSync(path.join(f.integrity, 'keys', `${rotation.keyId}.key`), 'utf8'));
    transition.signature.sig = crypto.sign(null,
      Buffer.from(canonicalJSON(transition.checkpoint), 'utf8'), privateKey)
      .toString('base64');
    lines[2] = transition;
    fs.writeFileSync(path.join(f.journal, 'checkpoints.jsonl'),
      `${lines.map((line) => canonicalJSON(line)).join('\n')}\n`);

    const result = verifyJournalIntegrity(f.bound);
    assert.equal(result.ok, false);
    assert.equal(result.signed, false);
    const signatures = checkByName(result, 'checkpoint-signatures');
    assert.equal(signatures.ok, false);
    assert.equal(signatures.detail.reason,
      'key change does not declare the previous key id');
  } finally {
    cleanup(f.dir);
  }
});

test('a tampered rotation record rejects the whole signed checkpoint audit', () => {
  const f = fixture();
  try {
    sealedChain(f);
    const rotation = rotateJournalSigningKey(f.bound);
    applyJournaledCreation(f.bound, [change(f.area, 'records/three')]);
    assert.equal(verifyJournalIntegrity(f.bound).ok, true);

    const recordAbs = projectFile(f, rotation.rotationPath);
    const record = JSON.parse(fs.readFileSync(recordAbs, 'utf8'));
    record.rotation.nextKey.keyId = flipHex(record.rotation.nextKey.keyId);
    // Re-canonicalize after editing: rejection must come from the cryptographic
    // and lineage validation, not merely from whitespace/canonicalization drift.
    fs.writeFileSync(recordAbs, `${canonicalJSON(record)}\n`);

    const result = verifyJournalIntegrity(f.bound);
    assert.equal(result.ok, false);
    assert.equal(result.signed, false);
    const signatures = checkByName(result, 'checkpoint-signatures');
    assert.equal(signatures.ok, false);
    assert.equal(signatures.detail.reason, 'key lineage unreadable');
    assert.match(signatures.detail.code, /^INTEGRITY_KEY_/);
  } finally {
    cleanup(f.dir);
  }
});

test('a manual key swap without a signed rotation cannot continue the checkpoint chain', () => {
  const f = fixture();
  try {
    sealedChain(f);
    const other = crypto.generateKeyPairSync('ed25519');
    fs.writeFileSync(path.join(f.integrity, 'journal-ed25519.key'),
      other.privateKey.export({ format: 'pem', type: 'pkcs8' }));
    fs.writeFileSync(path.join(f.integrity, 'journal-ed25519.pub'),
      other.publicKey.export({ format: 'pem', type: 'spki' }));

    assert.throws(() => createJournalCheckpoint(f.bound),
      (error) => error.code === 'INTEGRITY_KEY_ROTATION_INVALID');
    // Rotation must not launder an unauthenticated key swap into a fresh
    // well-formed lineage: the broken transition is rejected before writing.
    assert.throws(() => rotateJournalSigningKey(f.bound),
      (error) => error.code === 'INTEGRITY_KEY_ROTATION_INVALID'
        && /does not continue the checkpoint chain/.test(error.message));
    assert.equal(fs.existsSync(path.join(f.integrity, 'rotations')), false);
    const result = verifyJournalIntegrity(f.bound);
    assert.equal(result.ok, false);
    assert.equal(result.signed, false);
    assert.equal(checkByName(result, 'checkpoint-signatures').ok, false);
  } finally {
    cleanup(f.dir);
  }
});

test('661: rotate-key hint distinguishes first use from private-key loss', () => {
  // First use: no checkpoints, no keys — checkpoint --apply is the right hint.
  const firstUse = fixture();
  try {
    assert.throws(() => prepareJournalKeyRotation(firstUse.bound),
      (e) => e.code === 'INTEGRITY_KEY_NOT_FOUND'
        && /run journal checkpoint --apply first/.test(e.message));
  } finally {
    cleanup(firstUse.dir);
  }

  // Key loss: sealed history present, private key gone — the hint must not
  // send the operator into the checkpoint trap; it must point at custody.
  const f = fixture();
  try {
    sealedChain(f);
    const keyAbs = path.join(f.integrity, 'journal-ed25519.key');
    fs.unlinkSync(keyAbs);
    for (const attempt of [
      () => prepareJournalKeyRotation(f.bound),
      () => rotateJournalSigningKey(f.bound),
    ]) {
      assert.throws(attempt,
        (e) => e.code === 'INTEGRITY_KEY_NOT_FOUND'
          && /custody/.test(e.message)
          && !/run journal checkpoint --apply first/.test(e.message));
    }
    // Neither attempt regenerated a spurious private key.
    assert.equal(fs.existsSync(keyAbs), false);
  } finally {
    cleanup(f.dir);
  }
});

test('anchor export after rotation remains self-contained and verifies offline', () => {
  const f = fixture();
  try {
    sealedChain(f);
    const oldKey = journalSigningPublicKey(f.bound);
    const rotation = rotateJournalSigningKey(f.bound);

    // Edge case: before the first post-rotation checkpoint exists, the latest
    // seal still belongs to the retired key. Export must embed that key rather
    // than substituting the active generation.
    const preRotationHeadArtifact = buildJournalAnchor(f.bound);
    assert.equal(preRotationHeadArtifact.publicKey.keyId, oldKey.keyId);
    assert.equal(preRotationHeadArtifact.signature.keyId, oldKey.keyId);
    assert.equal(verifyJournalAnchorArtifact(preRotationHeadArtifact).ok, true);

    applyJournaledCreation(f.bound, [change(f.area, 'records/three')]);

    const written = writeJournalAnchorExport(f.bound);
    const artifact = JSON.parse(fs.readFileSync(projectFile(f, written.path), 'utf8'));
    assert.equal(artifact.checkpoint.supersedesKeyId, oldKey.keyId);
    assert.equal(artifact.signature.keyId, rotation.keyId);
    assert.equal(artifact.publicKey.keyId, rotation.keyId);

    const offline = verifyJournalAnchorArtifact(artifact);
    assert.equal(offline.ok, true);
    assert.equal(offline.keyId, rotation.keyId);
    assert.ok(offline.checks.every((check) => check.ok));
    assert.equal(journalSigningPublicKey(f.bound).pem, artifact.publicKey.pem);
  } finally {
    cleanup(f.dir);
  }
});
