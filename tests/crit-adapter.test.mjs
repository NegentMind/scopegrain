// SPDX-License-Identifier: Apache-2.0
// Crit adapter contract tests (task 747): export-before-approve ordering,
// local drift recomputation against the plan-mode false positive observed in
// validation 378, and the 354 field mapping with its documented absences.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  collectCritEvidence,
  evaluateReviewRound,
  exportCritEvidenceBeforeApproval,
  mapCritReview,
  parseApprovedOutput,
  planDigestOf,
  readCritReview,
  recomputeDrift,
  validateArchiveShape,
} from '../src/experimental/crit-adapter.mjs';
import { readJson, writeFile, writeJson, makeTempDir, cleanup } from './helpers.mjs';

const PLAN_TEXT = [
  '# Plan',
  '',
  'Linea uno',
  'Linea dos',
  'Linea tres',
  'Linea cuatro (se reescribira).',
  'Linea cinco',
  'Linea seis (se desplazara).',
  '',
].join('\n');

function critComment(overrides = {}) {
  return {
    id: 'c_9bb215',
    start_line: 1,
    end_line: 1,
    body: 'Probe relocate: insertare dos lineas arriba de esta.',
    anchor: 'Linea seis (se desplazara).',
    scope: 'line',
    created_at: '2026-12-14T11:07:24Z',
    updated_at: '2026-12-14T11:07:51Z',
    carried_forward: true,
    review_round: 1,
    ...overrides,
  };
}

function critReview({ fileHash, comments }) {
  return {
    branch: 'develop',
    base_ref: '3adb6938ef9fb84416359a4893f3ab67cf92b2d4',
    updated_at: '2026-12-14T11:07:51Z',
    review_round: 2,
    cli_args: ['C:\\state\\crit\\plans\\driftp-378\\current.md'],
    files: {
      'driftp-378.md': {
        status: 'modified',
        file_hash: fileHash,
        comments,
      },
    },
    cwd: 'C:\\repo',
  };
}

function mappedComment(overrides = {}) {
  return {
    id: 'c_ok',
    scope: 'line',
    quote: 'Linea seis (se desplazara).',
    anchor: { path: 'plan.md', start_line: 8, end_line: 8 },
    author: 'Reviewer',
    body: 'nota',
    replies: [{ id: 'rp_1', author: 'Agent', body: 'respuesta' }],
    resolved: true,
    drifted: false,
    ...overrides,
  };
}

function completeArchive(overrides = {}) {
  return {
    reviewSessionId: 'review-session-1',
    round: 1,
    planDigest: planDigestOf(PLAN_TEXT),
    planRef: 'plan.md',
    approved: true,
    waiver: null,
    comments: [mappedComment()],
    ...overrides,
  };
}

test('export archives the 354 JSON and raw snapshots BEFORE approval deletes .crit', () => {
  const dir = makeTempDir('crit-adapter');
  try {
    const critDir = path.join(dir, '.crit');
    const digest = planDigestOf(PLAN_TEXT);
    writeJson(critDir, 'review.json', critReview({
      fileHash: `sha256:${digest}`,
      comments: [{
        ...critComment(),
        resolved: true,
        resolved_round: 2,
        replies: [{
          id: 'rp_376693', body: 'respuesta', author: 'OpenCode',
          created_at: '2026-12-14T10:53:12Z', review_round: 2,
        }],
      }],
    }));
    writeFile(critDir, 'snapshots/v001.md', 'version uno\n');
    writeFile(critDir, 'snapshots/v002.md', 'version dos\n');
    const archiveDir = path.join(dir, 'archive');

    let archiveExistedAtApproval = false;
    let approvalCalls = 0;
    const result = exportCritEvidenceBeforeApproval({
      critDir,
      archiveDir,
      planRef: 'plan.md',
      sessionId: 'review-session-378',
      planText: PLAN_TEXT,
      approved: false,
      approve: ({ archivePath }) => {
        approvalCalls += 1;
        // The callback stands in for Crit's cleanupOnApproval: by the time
        // the approval runs, the evidence must already be on disk.
        archiveExistedAtApproval = fs.existsSync(archivePath);
        fs.rmSync(critDir, { recursive: true, force: true });
        return { approved: true };
      },
    });

    assert.equal(approvalCalls, 1);
    assert.equal(archiveExistedAtApproval, true);
    assert.equal(fs.existsSync(critDir), false, 'cleanup removed .crit');
    assert.equal(fs.existsSync(result.archivePath), true,
      'archive survives the cleanup');
    const archived = readJson(archiveDir, 'review-gate.json');
    assert.equal(archived.reviewSessionId, 'review-session-378');
    assert.equal(archived.round, 2);
    assert.equal(archived.planDigest, digest);
    assert.equal(archived.planRef, 'plan.md');
    assert.equal(archived.approved, true, 'post-approval update is recorded');
    assert.equal(archived.waiver, null);
    assert.equal(archived.comments.length, 1);
    assert.equal(archived.comments[0].resolved, true);
    assert.equal(archived.comments[0].replies[0].id, 'rp_376693');
    assert.equal(fs.readFileSync(
      path.join(archiveDir, 'crit-raw', 'snapshots', 'v001.md'), 'utf8'),
    'version uno\n');
    assert.equal(fs.readFileSync(
      path.join(archiveDir, 'crit-raw', 'snapshots', 'v002.md'), 'utf8'),
    'version dos\n');
    const manifest = readJson(archiveDir, 'crit-raw/manifest.json');
    assert.deepEqual(manifest.files.map((file) => file.path),
      ['snapshots/v001.md', 'snapshots/v002.md']);
    assert.equal(manifest.files[0].captured, true);
  } finally { cleanup(dir); }
});

test('export never approves when the evidence cannot be archived', () => {
  const dir = makeTempDir('crit-adapter');
  try {
    const critDir = path.join(dir, '.crit');
    writeFile(critDir, 'review.json', '{ not json');
    let approvalCalls = 0;
    assert.throws(() => exportCritEvidenceBeforeApproval({
      critDir,
      archiveDir: path.join(dir, 'archive'),
      approve: () => { approvalCalls += 1; return { approved: true }; },
    }), (e) => e.code === 'INVALID_JSON');
    assert.equal(approvalCalls, 0);
    assert.equal(fs.existsSync(critDir), true, 'nothing was deleted');
  } finally { cleanup(dir); }
});

test('plan-mode drift false positive is recomputed locally from the anchor text', () => {
  // Fixture reproduced from 378: Crit marked BOTH comments drifted:true at
  // line 1 on round 2. In the current plan, the relocate anchor exists
  // literally at line 15 while the rewritten line is gone.
  const lines = Array.from({ length: 14 }, (_, i) => `Linea ${i + 1}`);
  lines.push('Linea seis (se desplazara).');
  const planText = lines.join('\n');
  assert.equal(lines[14], 'Linea seis (se desplazara).');

  const comments = [
    mappedComment({
      id: 'c_9bb215',
      quote: 'Linea seis (se desplazara).',
      anchor: { path: 'driftp-378.md', start_line: 1, end_line: 1 },
      drifted: true,
    }),
    mappedComment({
      id: 'c_9083f8',
      quote: 'Linea cuatro (se reescribira).',
      anchor: { path: 'driftp-378.md', start_line: 1, end_line: 1 },
      drifted: true,
    }),
  ];
  const { comments: recomputed, evidence } = recomputeDrift(comments, planText);

  const relocated = recomputed[0];
  assert.equal(relocated.drifted, false, 'intact text is not drifted');
  assert.deepEqual(relocated.anchor,
    { path: 'driftp-378.md', start_line: 15, end_line: 15 });
  assert.equal(evidence[0].reason, 'relocated');
  assert.equal(evidence[0].previous.drifted, true,
    "Crit's plan-mode flag is kept as provenance, never trusted");
  assert.deepEqual(evidence[0].current, { start: 15, end: 15 });

  const rewritten = recomputed[1];
  assert.equal(rewritten.drifted, true, 'missing text is drifted');
  assert.equal(evidence[1].reason, 'text-not-found');
});

test('drift: an anchor that still points at the text stays intact', () => {
  const planText = 'uno\ndos\ntres ancla\ncuatro\n';
  const { comments, evidence } = recomputeDrift([
    mappedComment({
      quote: 'tres ancla',
      anchor: { path: 'plan.md', start_line: 3, end_line: 3 },
    }),
  ], planText);
  assert.equal(comments[0].drifted, false);
  assert.deepEqual(comments[0].anchor,
    { path: 'plan.md', start_line: 3, end_line: 3 });
  assert.equal(evidence[0].reason, 'anchor-intact');
});

test('drift fails closed for a line comment without quote', () => {
  const { comments, evidence } = recomputeDrift([
    mappedComment({ quote: '', anchor: { path: 'plan.md', start_line: 2, end_line: 2 } }),
  ], 'uno\ndos\n');
  assert.equal(comments[0].drifted, true);
  assert.equal(evidence[0].reason, 'missing-quote');
});

test('mapping documents every 354 absence with its substitute', () => {
  const digest = planDigestOf(PLAN_TEXT);
  const review = critReview({
    fileHash: `sha256:${digest}`,
    comments: [critComment({ author: undefined, quote: undefined })],
  });
  const { archive, mapping } = mapCritReview({
    review,
    planText: PLAN_TEXT,
    sessionId: null,
    approved: null,
  });

  // Mappable fields are real values, not claims.
  assert.equal(archive.round, 2);
  assert.equal(archive.planDigest, digest);
  assert.equal(archive.planRef, review.cli_args[0]);
  assert.equal(archive.reviewSessionId, null);
  assert.equal(archive.approved, null);
  assert.equal(archive.waiver, null);
  assert.equal(mapping.digest.match, true);

  // Absent fields stay absent and are named, with what stands in for them.
  assert.equal(mapping.fields.reviewSessionId.present, false);
  assert.equal(mapping.fields.reviewSessionId.verdict, 'adapter-must-add');
  assert.match(mapping.fields.reviewSessionId.substitute, /session id/);
  assert.equal(mapping.fields.approved.present, false);
  assert.equal(mapping.fields.approved.verdict,
    'adapter-must-capture-from-process');
  assert.equal(mapping.fields.waiver.verdict, 'no-equivalent');
  assert.equal(mapping.fields.waiver.critEquivalent, null);
  assert.ok(mapping.gaps.includes('archive.reviewSessionId'));
  assert.ok(mapping.gaps.includes('archive.approved'));
  assert.ok(mapping.gaps.includes('comments[].author (0/1)'));

  // Crit's anchor is text; the archive anchor is the locator object.
  const comment = archive.comments[0];
  assert.deepEqual(comment.anchor,
    { path: 'driftp-378.md', start_line: 1, end_line: 1 });
  assert.equal(comment.quote, 'Linea seis (se desplazara).');
  assert.equal(comment.author, null);
  assert.equal(mapping.comments.fields.anchor.verdict,
    'adapter-must-build-object');
  assert.equal(mapping.comments.fields.drifted.verdict,
    'unreliable-for-plan-mode');

  // The incomplete archive is structurally flagged, never silently gating.
  const issues = validateArchiveShape(archive);
  assert.equal(issues.length, 1, JSON.stringify(issues));
  assert.match(issues[0], /reviewSessionId/);
});

test('mapping never claims a digest it could not verify', () => {
  const review = critReview({
    fileHash: `sha256:${'a'.repeat(64)}`,
    comments: [critComment()],
  });
  const { archive, mapping } = mapCritReview({
    review, planText: PLAN_TEXT, sessionId: 'review-1', approved: false,
  });
  assert.equal(archive.planDigest, 'a'.repeat(64));
  assert.equal(mapping.digest.match, false);
  assert.equal(mapping.fields.planDigest.verifiedAgainstPlanText, false);
});

test('evaluate: ACCEPT requires approval, resolution, no drift and frozen digest', () => {
  const archive = completeArchive();
  const clean = evaluateReviewRound({ archive, planText: PLAN_TEXT });
  assert.equal(clean.acceptance.ok, true,
    JSON.stringify(clean.acceptance.blockers));
  assert.equal(clean.digest.match, true);

  // Inserting lines above relocates the anchor without drift, but the plan
  // digest changed, so the round's approval does not transfer.
  const edited = `nueva linea\n${PLAN_TEXT}`;
  const relocated = evaluateReviewRound({ archive, planText: edited });
  assert.equal(relocated.acceptance.ok, false);
  assert.ok(relocated.acceptance.blockers.includes(
    'digest mismatch: the current plan differs from planDigest'));
  assert.equal(relocated.drift[0].reason, 'relocated');
  assert.equal(relocated.archive.comments[0].drifted, false);

  // Rewriting the anchored text is real drift.
  const rewritten = PLAN_TEXT.replace('Linea seis (se desplazara).',
    'Linea seis (reescrita).');
  const drifted = evaluateReviewRound({ archive, planText: rewritten });
  assert.equal(drifted.acceptance.ok, false);
  assert.ok(drifted.acceptance.drifted.includes('c_ok'));
  assert.ok(drifted.acceptance.blockers.some((b) => b.startsWith('drifted:')));

  // Unresolved without a waiver blocks; approved:false blocks too.
  const unresolved = evaluateReviewRound({
    archive: completeArchive({ comments: [mappedComment({ resolved: false })] }),
    planText: PLAN_TEXT,
  });
  assert.equal(unresolved.acceptance.ok, false);
  assert.ok(unresolved.acceptance.blockers.includes('unresolved: c_ok'));
  const notApproved = evaluateReviewRound({
    archive: completeArchive({ approved: false }), planText: PLAN_TEXT,
  });
  assert.ok(notApproved.acceptance.blockers.includes('approved is not true'));
});

test('evaluate: a waiver covers unresolved comments but never the digest', () => {
  const waiver = {
    owner: 'owner', reference: 'decision-1', reason: 'accepted residual',
  };
  const archive = completeArchive({
    comments: [mappedComment({ resolved: false })],
    waiver,
  });
  const waived = evaluateReviewRound({ archive, planText: PLAN_TEXT });
  assert.equal(waived.acceptance.ok, true,
    JSON.stringify(waived.acceptance.blockers));

  const staleDigest = evaluateReviewRound({
    archive, planText: `cambio\n${PLAN_TEXT}`,
  });
  assert.equal(staleDigest.acceptance.ok, false);
  assert.ok(staleDigest.acceptance.blockers.includes(
    'digest mismatch: the current plan differs from planDigest'));
});

test('approved is captured from the literal process line, never guessed', () => {
  assert.equal(parseApprovedOutput('approved: true\nReview approved.'), true);
  assert.equal(parseApprovedOutput('approved: false\n1 unresolved'), false);
  assert.equal(parseApprovedOutput('Review approved. All comments are resolved'),
    null);
  assert.equal(parseApprovedOutput(''), null);
});

test('crit review is read bounded and only from a real directory', () => {
  const dir = makeTempDir('crit-adapter');
  try {
    assert.throws(() => readCritReview(path.join(dir, 'missing')),
      (e) => e.code === 'INVALID_VALUE');
    writeJson(dir, 'crit/review.json', { review_round: 1, files: {} });
    assert.deepEqual(readCritReview(path.join(dir, 'crit')),
      { review_round: 1, files: {} });
    const evidence = collectCritEvidence(path.join(dir, 'crit'));
    assert.equal(evidence.files.length, 0);
    assert.ok(Buffer.isBuffer(evidence.reviewBytes));
  } finally { cleanup(dir); }
});
