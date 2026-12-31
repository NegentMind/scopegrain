// SPDX-License-Identifier: Apache-2.0
// Offline, synthetic review-escape evidence: protocol metadata, labelled
// with/without independent-review comparison and the recorded proxy metric.
// No real model runs are simulated or claimed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  REVIEW_ESCAPE_PROTOCOL, compareReviewArms, defectEscapeReport,
  reviewArmOfTask, reviewEscapeReport,
} from '../src/core/review-escape.mjs';
import { bootstrappedMiniCtx, cleanup } from './helpers.mjs';

const FIXTURE = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  'fixtures', 'approvals-review-wave-review-escape.json');

test('fixture declares itself synthetic and records the real-run spend limit', () => {
  const fixture = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
  assert.equal(fixture.synthetic, true);
  assert.match(fixture.provenance, /NOT evidence from real model runs/);
  assert.match(fixture.provenance, /network.*spend/i);
  assert.match(REVIEW_ESCAPE_PROTOCOL.spendNetworkLimit, /network\/model spend/);
  assert.match(REVIEW_ESCAPE_PROTOCOL.spendNetworkLimit, /no real model runs/);
  assert.match(REVIEW_ESCAPE_PROTOCOL.highRisk, /human signature/);
  assert.match(REVIEW_ESCAPE_PROTOCOL.offlineFixture,
    /tests\/approvals-review-wave-review-escape\.test\.mjs/);
});

test('comparison with and without independent review uses labelled fixture arms', () => {
  const fixture = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
  const comparison = compareReviewArms(fixture.comparisonSamples);
  assert.equal(comparison.arms.independent.accepted, 12);
  assert.equal(comparison.arms.independent.escaped, 3);
  assert.equal(comparison.arms.independent.escapeRate, 0.25);
  assert.equal(comparison.arms['self-review'].accepted, 12);
  assert.equal(comparison.arms['self-review'].escaped, 6);
  assert.equal(comparison.arms['self-review'].escapeRate, 0.5);
  assert.equal(comparison.comparison.selfMinusIndependent, 0.25);
  // Missing arms stay null: the helper never invents observations.
  const partial = compareReviewArms([
    { arm: 'independent', accepted: 2, escaped: 0 },
  ]);
  assert.equal(partial.comparison.selfReviewEscapeRate, null);
  assert.equal(partial.comparison.selfMinusIndependent, null);
});

test('defectEscapeReport measures the synthetic task proxy per review arm', () => {
  const fixture = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
  const report = defectEscapeReport(fixture.tasks);
  assert.equal(report.basis, 'post-accept-rework-proxy');
  assert.match(report.limitation, /proxy/);
  assert.equal(report.scanner.tasksScanned, 7);
  assert.equal(report.accepted, 6);
  assert.equal(report.escaped, 2);
  assert.equal(report.escapeRate, 0.333333);
  assert.equal(report.byArm['fresh-registered'].accepted, 2);
  assert.equal(report.byArm['fresh-registered'].escaped, 1);
  assert.equal(report.byArm['fresh-registered'].escapeRate, 0.5);
  assert.equal(report.byArm['fresh-declared'].accepted, 1);
  assert.equal(report.byArm.waived.accepted, 1);
  assert.equal(report.byArm.waived.escaped, 1);
  assert.equal(report.byArm['same-context'].accepted, 1);
  assert.equal(report.byArm.absent.accepted, 1);
  assert.equal(report.byArm.invalid.accepted, 0);
  assert.equal(reviewArmOfTask(fixture.tasks[1]), 'fresh-registered');
  assert.equal(reviewArmOfTask(fixture.tasks[0]), 'fresh-registered');
});

test('reviewEscapeReport reads an empty task store read-only and degrades cleanly', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const report = reviewEscapeReport(ctx);
    assert.equal(report.basis, 'post-accept-rework-proxy');
    assert.equal(report.accepted, 0);
    assert.equal(report.escaped, 0);
    assert.equal(report.escapeRate, null);
    assert.equal(report.byArm['fresh-registered'].accepted, 0);
  } finally { cleanup(dir); }
});
