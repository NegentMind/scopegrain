// SPDX-License-Identifier: Apache-2.0
// Continuous learning cycle (task 610): declared learnings from worklog
// signals, an explicit lifecycle, promotion evidence and rollback, and a gate
// that never activates a rule without the approval level in force. No actor
// is authenticated anywhere: approvals are declarations, not identities.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { prepareWorkspace } from '../src/core/workspaces.mjs';
import { proposeMemoryRules } from '../src/core/memory-rules.mjs';
import { RULE_STATUSES, parseRuleMeta } from '../src/core/rule-meta.mjs';
import { createCaptureStore, learningCaptureInput } from '../src/core/captures.mjs';
import {
  LEARNING_RULE_STATUS, applyLearningTransition, learningFromProposal,
  listLearnings, listProposalDecisions, persistProposalDecision,
  planLearningTransition, proposeLearnings, readLearningGate,
  recordLearningGate, resolveLearningGate,
  ruleProposalsFromMemory,
} from '../src/core/capture-proposals.mjs';
import {
  LEARNING_LOG, LEARNING_STATUSES, appendWorklog, importEccMemory,
  readWorklog,
} from '../src/core/worklog.mjs';
import {
  bootstrappedMiniCtx, cleanup,
} from './helpers.mjs';

const NOW = '2026-12-15T00:00:00.000Z';
const DAY_MS = 24 * 60 * 60 * 1000;
const later = (days) => new Date(Date.parse(NOW) + days * DAY_MS).toISOString();
const lesson = (ctx, fields) => appendWorklog(ctx, 'lessons', fields);
const learned = (ctx, fields) => appendWorklog(ctx, LEARNING_LOG, fields);

function enrolled(ctx, dir) {
  const prepared = prepareWorkspace(ctx, {
    areas: [{ key: 'alpha', name: 'Alpha' }],
  });
  applyPlan(dir, [prepared.file]);
  return prepared.workspace.areas.map((area) => area.id);
}

function learningFields(overrides = {}) {
  return {
    schemaVersion: 1,
    learningId: '11111111-1111-5111-8111-111111111111',
    proposalId: null,
    statement: 'Verification commands must be the real ones.',
    status: 'draft',
    source: { producer: 'manual', ref: null },
    ruleId: null,
    risk: 'normal',
    evidence: ['manual:test'],
    approval: null,
    reason: null,
    expiresAt: later(30),
    supersedes: null,
    rollbackOf: null,
    ...overrides,
  };
}

test('learning ledger: closed shape, bounded, screened, timestamped', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const record = learned(ctx, learningFields());
    assert.equal(record.status, 'draft');
    assert.ok(Number.isFinite(Date.parse(record.at)));
    const read = readWorklog(ctx, LEARNING_LOG, { tail: Infinity });
    assert.equal(read.entries.length, 1);
    assert.deepEqual(read.entries[0], record);
    // Unknown keys and caller-supplied timestamps are rejected.
    assert.throws(() => learned(ctx, { ...learningFields(), extra: true }),
      (e) => e.code === 'UNKNOWN_KEY');
    assert.throws(() => learned(ctx, { ...learningFields(), at: NOW }),
      (e) => e.code === 'UNKNOWN_KEY');
    // Closed vocabulary.
    assert.throws(() => learned(ctx, learningFields({ status: 'approved' })),
      (e) => e.code === 'INVALID_VALUE');
    assert.throws(() => learned(ctx, learningFields({ risk: 'unknown' })),
      (e) => e.code === 'INVALID_VALUE');
    assert.throws(() => learned(ctx, learningFields({ evidence: [] })),
      (e) => e.code === 'INVALID_VALUE');
    // A credential shape is blocked before persistence, tag only.
    assert.throws(() => learned(ctx, learningFields({
      // Construido en runtime: el valor dispara el catalogo de secretos
      // (446) pero el literal no vive en el fuente que escanea el guard.
      statement: 'token sk-' + 'abcdefghijklmnopqrstuvwx leaked',
    })), (e) => e.code === 'SECRET_INGEST_BLOCKED'
      && !e.message.includes('abcdefghijklmnopqrstuvwx'));
    // Nothing above was written.
    assert.equal(readWorklog(ctx, LEARNING_LOG, { tail: Infinity })
      .entries.length, 1);
  } finally { cleanup(dir); }
});

test('proposeLearnings: deterministic drafts from lessons, capped by recurrence',
  () => {
    const { dir, ctx } = bootstrappedMiniCtx();
    try {
      const text = 'Gates must run the real command, never a stub.';
      lesson(ctx, { topic: 'verify-gates', text });
      lesson(ctx, { topic: 'verify-gates', text });
      lesson(ctx, { topic: 'verify-gates', text: 'Only once.' });
      const first = proposeLearnings(ctx, { now: NOW });
      assert.equal(first.mode, 'suggestions');
      assert.equal(first.gate.level, 'proposals-only');
      assert.equal(first.gate.decided, false);
      assert.equal(first.proposals.length, 1);
      const [p] = first.proposals;
      assert.equal(p.statement, text);
      assert.equal(p.status, 'draft');
      assert.equal(p.source.producer, 'lessons');
      assert.equal(p.source.ref, 'verify-gates');
      assert.ok(p.evidence.includes('lessons-count:2'));
      assert.equal(p.expiresAt, later(30));
      // Deterministic: same input, same ids and bytes.
      assert.deepEqual(proposeLearnings(ctx, { now: NOW }), first);
      // The once-only lesson is reported, never silently dropped.
      assert.ok(first.suppressed.some((s) =>
        s.reason === 'below minCount 2'));
    } finally { cleanup(dir); }
  });

test('proposeLearnings: recorded statements dedupe; expired ones reopen',
  () => {
    const { dir, ctx } = bootstrappedMiniCtx();
    try {
      const text = 'Repeated lesson for dedupe.';
      lesson(ctx, { topic: 'dedupe', text });
      lesson(ctx, { topic: 'dedupe', text });
      const [p] = proposeLearnings(ctx, { now: NOW }).proposals;
      learned(ctx, p);
      const second = proposeLearnings(ctx, { now: NOW });
      assert.equal(second.proposals.length, 0);
      assert.ok(second.suppressed.some((s) =>
        s.reason === 'already recorded as draft'));
      // Expiring the record closes the cycle; recurrence re-proposes it.
      learned(ctx, { ...p, status: 'expired', reason: 'ttl elapsed' });
      const third = proposeLearnings(ctx, { now: later(31) });
      assert.equal(third.proposals.length, 1);
      assert.equal(third.proposals[0].learningId, p.learningId);
    } finally { cleanup(dir); }
  });

test('cycle: review, refusal to promote without the gate, rejection sticks',
  () => {
    const { dir, ctx } = bootstrappedMiniCtx();
    try {
      const draft = learned(ctx, learningFields());
      const inReview = planLearningTransition(draft, { action: 'review' });
      assert.equal(inReview.allowed, true);
      assert.equal(inReview.to, 'in-review');
      assert.equal(inReview.ruleStatus, 'proposed');
      // Reviewing twice is refused, not silently idempotent.
      assert.equal(planLearningTransition({ ...draft, status: 'in-review' },
        { action: 'review' }).allowed, false);
      // No proposalId -> no approval decision can exist -> never promotable
      // under the fail-closed default.
      const promote = planLearningTransition(
        { ...draft, status: 'in-review' }, { action: 'promote' }, { now: NOW });
      assert.equal(promote.allowed, false);
      assert.match(promote.reason, /proposals-only/);
      assert.match(promote.reason, /decision 609/);
      assert.equal(promote.ruleStatus, 'proposed');
      // Apply refuses and writes nothing.
      assert.throws(() => applyLearningTransition(ctx,
        { ...draft, status: 'in-review' }, { action: 'promote' },
        { now: NOW, decisions: [] }),
      (e) => e.code === 'LEARNING_TRANSITION_REFUSED');
      assert.equal(listLearnings(ctx).records.length, 1);
      // Rejection requires a reason and never activates.
      assert.throws(() => applyLearningTransition(ctx,
        { ...draft, status: 'in-review' }, { action: 'reject' },
        { now: NOW }), (e) => e.code === 'LEARNING_TRANSITION_REFUSED');
      const rejected = applyLearningTransition(ctx,
        { ...draft, status: 'in-review' },
        { action: 'reject', reason: 'not generalizable' }, { now: NOW });
      assert.equal(rejected.record.status, 'deprecated');
      assert.equal(rejected.plan.ruleStatus, 'archived');
      const effective = listLearnings(ctx).effective;
      assert.equal(effective.length, 1);
      assert.equal(effective[0].effectiveStatus, 'deprecated');
      // An active learning cannot be rejected; rollback is the named path.
      assert.match(planLearningTransition(
        { ...draft, status: 'active' }, { action: 'reject', reason: 'x' })
        .reason, /rollback/);
    } finally { cleanup(dir); }
  });

test('gate: promotion only with the approval level in force', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const areaIds = enrolled(ctx, dir);
    lesson(ctx, { topic: 'lint-style', text: 'First lint lesson.' });
    lesson(ctx, { topic: 'lint-style', text: 'Second lint lesson.' });
    const [proposal] = ruleProposalsFromMemory(
      proposeMemoryRules(ctx), { areaIds });
    const draft = learningFromProposal(proposal, { now: NOW });
    assert.equal(draft.proposalId, proposal.proposalId);
    assert.equal(draft.ruleId, 'lint-style');
    // The journal path shares the same adapter: provenance, not text, decides
    // the source, and the operation id becomes the source ref.
    const opId = '44444444-4444-5444-8444-444444444444';
    const fromJournal = learningFromProposal({
      ...proposal,
      provenance: { ...proposal.provenance, producer: 'journal',
        operationId: opId, recordId: null },
    }, { now: NOW });
    assert.equal(fromJournal.source.producer, 'journal');
    assert.equal(fromJournal.source.ref, opId);
    // Default (no owner decision): explicit approve decision required.
    assert.deepEqual(resolveLearningGate(undefined),
      { level: 'proposals-only', decided: false });
    assert.throws(() => resolveLearningGate('auto-everything'),
      (e) => e.code === 'INVALID_LEARNING_GATE');
    const stored = learned(ctx, draft);
    const before = planLearningTransition(stored,
      { action: 'promote' }, { now: NOW, decisions: [] });
    assert.equal(before.allowed, false);
    // A persisted approve decision is the human gate.
    persistProposalDecision(ctx, proposal, { action: 'approve' });
    const decisions = listProposalDecisions(ctx).decisions;
    const allowed = planLearningTransition(stored,
      { action: 'promote' }, { now: NOW, decisions });
    assert.equal(allowed.allowed, true);
    assert.equal(allowed.to, 'active');
    assert.deepEqual(allowed.approval,
      { level: 'proposals-only', actor: null });
    assert.equal(allowed.ruleStatus, 'active');
    // A reject decision does not authorize anything.
    const rejectedOnly = decisions.map((d) => ({ ...d, action: 'reject' }));
    assert.equal(planLearningTransition(stored,
      { action: 'promote' }, { now: NOW, decisions: rejectedOnly }).allowed,
    false);
    // Levels (b)/(c) requested by the caller alone never authorize: only a
    // persisted gate record (surfaced here as persistedGateLevel evidence)
    // backs them. Without it the fail-closed proposals-only level applies.
    const low = { ...stored, risk: 'low' };
    assert.equal(planLearningTransition(low, { action: 'promote' },
      { now: NOW, gateLevel: 'low-risk-audit', decisions: [] }).allowed,
    false);
    assert.equal(planLearningTransition(stored, { action: 'promote' },
      { now: NOW, gateLevel: 'auto-activate', actor: 'owner',
        decisions: [] }).allowed, false);
    // Level (b) with persisted evidence: low risk auto-activates with the
    // audit level recorded, normal risk still needs the decision.
    const autoLow = planLearningTransition(low, { action: 'promote' },
      { now: NOW, persistedGateLevel: 'low-risk-audit', decisions: [] });
    assert.equal(autoLow.allowed, true);
    assert.deepEqual(autoLow.approval,
      { level: 'low-risk-audit', actor: null });
    assert.equal(planLearningTransition({ ...stored, risk: 'normal' },
      { action: 'promote' },
      { now: NOW, persistedGateLevel: 'low-risk-audit',
        decisions: [] }).allowed, false);
    // Level (c) with persisted evidence: always allowed, always recorded.
    const auto = planLearningTransition(stored, { action: 'promote' },
      { now: NOW, persistedGateLevel: 'auto-activate', actor: 'owner',
        decisions: [] });
    assert.equal(auto.allowed, true);
    assert.deepEqual(auto.approval,
      { level: 'auto-activate', actor: 'owner' });
    // Apply end to end: the ledger records the promotion.
    const applied = applyLearningTransition(ctx, stored,
      { action: 'promote' }, { now: NOW });
    assert.equal(applied.record.status, 'active');
    assert.equal(applied.record.approval.level, 'proposals-only');
    assert.ok(applied.record.evidence.includes('gate:proposals-only'));
  } finally { cleanup(dir); }
});

test('expiration: only a due non-active learning expires', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const stored = learned(ctx, learningFields({ expiresAt: later(1) }));
    // Not due yet.
    assert.equal(planLearningTransition(stored, { action: 'expire' },
      { now: NOW }).allowed, false);
    // Past expiry a promotion is refused, never silently allowed.
    const late = later(2);
    const promote = planLearningTransition(stored, { action: 'promote' },
      { now: late, decisions: [] });
    assert.equal(promote.allowed, false);
    assert.match(promote.reason, /expired/);
    const applied = applyLearningTransition(ctx, stored, { action: 'expire' },
      { now: late });
    assert.equal(applied.record.status, 'expired');
    assert.equal(applied.plan.ruleStatus, 'archived');
    // An active learning never expires silently.
    const active = { ...stored, status: 'active' };
    assert.equal(planLearningTransition(active, { action: 'expire' },
      { now: late }).allowed, false);
  } finally { cleanup(dir); }
});

test('rollback: new lineage, evidence required, reverted id derives deprecated',
  () => {
    const { dir, ctx } = bootstrappedMiniCtx();
    try {
      const active = learned(ctx, learningFields({ status: 'active' }));
      assert.equal(planLearningTransition(active, { action: 'rollback' },
        { now: NOW }).allowed, false);
      assert.equal(planLearningTransition(active,
        { action: 'rollback', reason: 'regression' }, { now: NOW }).allowed,
      false);
      const plan = planLearningTransition(active,
        { action: 'rollback', reason: 'regression',
          evidence: ['journal:op-1'] }, { now: NOW });
      assert.equal(plan.allowed, true);
      assert.equal(plan.to, 'deprecated');
      assert.equal(plan.fields.rollbackOf, active.learningId);
      assert.notEqual(plan.fields.learningId, active.learningId);
      assert.equal(plan.fields.supersedes, active.learningId);
      assert.ok(plan.fields.evidence.includes(`rollback-of:${active.learningId}`));
      const applied = applyLearningTransition(ctx, active,
        { action: 'rollback', reason: 'regression',
          evidence: ['journal:op-1'] }, { now: NOW });
      const listing = listLearnings(ctx);
      assert.equal(listing.records.length, 2);
      const original = listing.effective.find(
        (r) => r.learningId === active.learningId);
      assert.equal(original.status, 'active'); // history untouched
      assert.equal(original.effectiveStatus, 'deprecated'); // derived
      assert.equal(original.rolledBackBy, applied.record.learningId);
      // Only an active learning rolls back.
      assert.equal(planLearningTransition({ ...active, status: 'draft' },
        { action: 'rollback', reason: 'x', evidence: ['e'] }).allowed, false);
    } finally { cleanup(dir); }
  });

test('rollback: a second rollback of the same id is refused', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const active = learned(ctx, learningFields({ status: 'active' }));
    const first = applyLearningTransition(ctx, active,
      { action: 'rollback', reason: 'regression', evidence: ['journal:op-1'] },
      { now: NOW });
    assert.equal(first.record.status, 'deprecated');
    const before = listLearnings(ctx).records.length;
    assert.throws(() => applyLearningTransition(ctx, active,
      { action: 'rollback', reason: 'again', evidence: ['journal:op-2'] },
      { now: NOW }), /already rolled back/);
    assert.equal(listLearnings(ctx).records.length, before);
  } finally { cleanup(dir); }
});

test('rule lifecycle mapping is total and matches the header fallback', () => {
  const labels = { draft: 'Draft', 'in-review': 'In review', active: 'Active',
    deprecated: 'Deprecated', expired: 'Archived' };
  for (const state of LEARNING_STATUSES) {
    const mapped = LEARNING_RULE_STATUS[state];
    assert.ok(RULE_STATUSES.has(mapped), `${state} maps into the rule enum`);
    const meta = parseRuleMeta(
      `# Rule\n\n> **Status:** ${labels[state]}\n`, 'rule', { source: 'local' });
    assert.equal(meta.status, mapped, `${state} header resolves to ${mapped}`);
  }
});

test('proposeLearnings: imported ECC learnings enter the same declared cycle',
  () => {
    const { dir, ctx } = bootstrappedMiniCtx();
    try {
      const imported = importEccMemory(ctx, {
        apply: true,
        records: [{
          schemaVersion: 1, kind: 'learning', id: 'ecc-learn-1',
          scope: 'project', title: 'Imported lesson',
          text: 'ECC records are declared data.', createdAt: NOW,
        }],
      });
      assert.equal(imported.written, 1);
      const out = proposeLearnings(ctx, { now: NOW });
      assert.equal(out.proposals.length, 1);
      const [p] = out.proposals;
      assert.equal(p.source.producer, 'ecc-memory');
      assert.equal(p.source.ref, 'ecc-learn-1');
      assert.equal(p.statement, 'ECC records are declared data.');
      assert.equal(p.status, 'draft');
      // Nothing was promoted by importing.
      assert.equal(listLearnings(ctx).records.length, 0);
    } finally { cleanup(dir); }
  });

test('capture bridge: terminal learnings project onto capture inputs', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const areaIds = enrolled(ctx, dir);
    const active = learned(ctx, learningFields({
      status: 'active', ruleId: 'lint-style', statement: 'Keep lint honest.',
    }));
    const input = learningCaptureInput(active, { areaIds });
    assert.equal(input.category, 'rule');
    assert.equal(input.subjectId, 'lint-style');
    assert.equal(input.basis, 'declared');
    assert.equal(input.summary, 'Keep lint honest.');
    const store = createCaptureStore(ctx, { areaIds, origin: 'local-cli' });
    const created = store.create(input);
    assert.equal(created.record.category, 'rule');
    // A lesson-only learning maps to a lesson capture.
    const lessonOnly = learned(ctx, learningFields({
      learningId: '22222222-2222-5222-8222-222222222222',
      status: 'active',
    }));
    assert.equal(learningCaptureInput(lessonOnly, { areaIds }).category,
      'lesson');
    // Drafts are not durable evidence yet.
    const draft = learned(ctx, learningFields({
      learningId: '33333333-3333-5333-8333-333333333333',
    }));
    assert.throws(() => learningCaptureInput(draft, { areaIds }),
      (e) => e.code === 'INVALID_CAPTURE_INPUT');
  } finally { cleanup(dir); }
});

test('learning ledger: reason and approval actor are secret-screened', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    // Construido en runtime, igual que en el cribado de statement: el
    // patron dispara pero el literal no vive en el fuente.
    const secret = 'token sk-' + 'abcdefghijklmnopqrstuvwx leaked';
    assert.throws(() => learned(ctx, learningFields({
      status: 'deprecated', reason: secret,
    })), (e) => e.code === 'SECRET_INGEST_BLOCKED'
      && !e.message.includes('abcdefghijklmnopqrstuvwx'));
    assert.throws(() => learned(ctx, learningFields({
      status: 'active',
      approval: { level: 'proposals-only', actor: secret },
    })), (e) => e.code === 'SECRET_INGEST_BLOCKED'
      && !e.message.includes('abcdefghijklmnopqrstuvwx'));
    assert.equal(readWorklog(ctx, LEARNING_LOG, { tail: Infinity })
      .entries.length, 0);
  } finally { cleanup(dir); }
});

test('gate: latest decision wins and the approve hash must match (R1)', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const areaIds = enrolled(ctx, dir);
    lesson(ctx, { topic: 'lint-style', text: 'First lint lesson.' });
    lesson(ctx, { topic: 'lint-style', text: 'Second lint lesson.' });
    const [proposal] = ruleProposalsFromMemory(
      proposeMemoryRules(ctx), { areaIds });
    const draft = learningFromProposal(proposal, { now: NOW });
    // The creation binds the canonical proposal digest into evidence.
    const hashRefs = draft.evidence.filter(
      (ref) => ref.startsWith('proposal-hash:'));
    assert.equal(hashRefs.length, 1);
    assert.match(hashRefs[0], /^proposal-hash:[0-9a-f]{64}$/);
    const stored = learned(ctx, draft);
    persistProposalDecision(ctx, proposal, { action: 'approve' });
    const approvedDecisions = listProposalDecisions(ctx).decisions;
    assert.equal(planLearningTransition(stored, { action: 'promote' },
      { now: NOW, decisions: approvedDecisions }).allowed, true);
    // An approve recorded for a different proposal revision (hash
    // mismatch) never authorizes this learning.
    const forged = approvedDecisions.map(
      (d) => ({ ...d, proposalHash: '0'.repeat(64) }));
    const mismatch = planLearningTransition(stored, { action: 'promote' },
      { now: NOW, decisions: forged });
    assert.equal(mismatch.allowed, false);
    assert.match(mismatch.reason, /hash/);
    // A learning without the bound digest cannot be approved at all.
    const unbound = {
      ...stored,
      evidence: stored.evidence.filter(
        (ref) => !ref.startsWith('proposal-hash:')),
    };
    const unboundPlan = planLearningTransition(unbound, { action: 'promote' },
      { now: NOW, decisions: approvedDecisions });
    assert.equal(unboundPlan.allowed, false);
    assert.match(unboundPlan.reason, /proposal-hash/);
    // Sequence approve -> reject: latest wins, promotion is denied even
    // though an approve exists in history.
    persistProposalDecision(ctx, proposal, { action: 'reject' });
    const afterReject = planLearningTransition(stored, { action: 'promote' },
      { now: NOW, decisions: listProposalDecisions(ctx).decisions });
    assert.equal(afterReject.allowed, false);
    assert.match(afterReject.reason, /latest/);
    // A newer approve wins back.
    persistProposalDecision(ctx, proposal, { action: 'approve' });
    assert.equal(planLearningTransition(stored, { action: 'promote' },
      { now: NOW, decisions: listProposalDecisions(ctx).decisions }).allowed,
    true);
    // A malformed decisions log line fails the apply closed instead of
    // being silently ignored.
    const decisionsFile = path.join(ctx.projectRoot, ctx.config.paths.state,
      'capture-proposal-decisions.jsonl');
    fs.appendFileSync(decisionsFile, 'not a decision record\n', 'utf8');
    assert.throws(() => applyLearningTransition(ctx, stored,
      { action: 'promote' }, { now: NOW }),
    (e) => e.code === 'INVALID_STATE' && /malformed/.test(e.message));
  } finally { cleanup(dir); }
});

test('gate: caller-requested level never authorizes without a persisted record (R2)', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const stored = learned(ctx, learningFields());
    // Resolution: a requested level alone resolves to the fail-closed
    // default with decided:false; only persisted evidence backs a level.
    assert.deepEqual(resolveLearningGate('auto-activate'),
      { level: 'proposals-only', decided: false });
    assert.deepEqual(resolveLearningGate('low-risk-audit', 'low-risk-audit'),
      { level: 'low-risk-audit', decided: true });
    assert.deepEqual(resolveLearningGate(undefined, 'auto-activate'),
      { level: 'auto-activate', decided: true });
    const absent = readLearningGate(ctx);
    assert.equal(absent.level, null);
    assert.equal(absent.decided, false);
    assert.equal(absent.records, 0);
    // The caller asks for auto-activation: plan and apply both refuse.
    assert.equal(planLearningTransition(stored, { action: 'promote' },
      { now: NOW, gateLevel: 'auto-activate', decisions: [] }).allowed, false);
    assert.throws(() => applyLearningTransition(ctx, stored,
      { action: 'promote' },
      { now: NOW, gateLevel: 'auto-activate', decisions: [] }),
    (e) => e.code === 'LEARNING_TRANSITION_REFUSED');
    assert.equal(listLearnings(ctx).records.length, 1);
    // Recording is an explicit, separate declaration.
    assert.throws(() => recordLearningGate(ctx, { level: 'bogus' }),
      (e) => e.code === 'INVALID_LEARNING_GATE');
    const recorded = recordLearningGate(ctx, {
      level: 'auto-activate', actor: 'owner', reason: 'recorded for test',
    });
    assert.equal(recorded.level, 'auto-activate');
    assert.ok(Number.isFinite(Date.parse(recorded.at)));
    const present = readLearningGate(ctx);
    assert.equal(present.level, 'auto-activate');
    assert.equal(present.decided, true);
    // With the record in force, the apply promotes and records the level.
    const applied = applyLearningTransition(ctx, stored,
      { action: 'promote' }, { now: NOW, decisions: [] });
    assert.equal(applied.record.status, 'active');
    assert.equal(applied.record.approval.level, 'auto-activate');
    // Suggestions now report the persisted level, not the requested one.
    assert.deepEqual(proposeLearnings(ctx, { now: NOW,
      gateLevel: 'proposals-only' }).gate,
    { level: 'auto-activate', decided: true });
  } finally { cleanup(dir); }
});

test('apply: plans against the ledger effective record, never the snapshot (R3)', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const idA = 'aaaaaaaa-aaaa-5aaa-8aaa-aaaaaaaaaaaa';
    const storedA = learned(ctx, learningFields({ learningId: idA }));
    const rejected = applyLearningTransition(ctx, storedA,
      { action: 'reject', reason: 'not generalizable' }, { now: NOW });
    assert.equal(rejected.record.status, 'deprecated');
    // Promoting from the old draft snapshot after rejection is denied:
    // planning ran against the effective deprecated record.
    const stalePromote = () => applyLearningTransition(ctx, storedA,
      { action: 'promote' }, { now: NOW, decisions: [] });
    assert.throws(stalePromote,
      (e) => e.code === 'LEARNING_TRANSITION_REFUSED'
        && /promote requires/.test(e.message));
    assert.equal(listLearnings(ctx).records.length, 2);
    // Expire -> promote deny, same effective-record planning.
    const idB = 'bbbbbbbb-bbbb-5bbb-8bbb-bbbbbbbbbbbb';
    const storedB = learned(ctx, learningFields({
      learningId: idB, expiresAt: later(1),
    }));
    const expired = applyLearningTransition(ctx, storedB,
      { action: 'expire' }, { now: later(2) });
    assert.equal(expired.record.status, 'expired');
    assert.throws(() => applyLearningTransition(ctx, storedB,
      { action: 'promote' }, { now: later(2), decisions: [] }),
    (e) => e.code === 'LEARNING_TRANSITION_REFUSED');
    assert.equal(listLearnings(ctx).records.length, 4);
    // A fabricated snapshot with no ledger line is refused outright.
    const fabricated = learningFields({
      learningId: 'cccccccc-cccc-5ccc-8ccc-cccccccccccc',
    });
    assert.throws(() => applyLearningTransition(ctx, fabricated,
      { action: 'review' }, { now: NOW }),
    (e) => e.code === 'LEARNING_NOT_FOUND');
    assert.equal(listLearnings(ctx).records.length, 4);
    // A tampered snapshot cannot smuggle fields: the transition runs on
    // the effective record and keeps its statement.
    const idD = 'dddddddd-dddd-5ddd-8ddd-dddddddddddd';
    const storedD = learned(ctx, learningFields({ learningId: idD }));
    const tampered = { ...storedD, statement: 'Caller-tampered text.',
      risk: 'low' };
    const reviewed = applyLearningTransition(ctx, tampered,
      { action: 'review' }, { now: NOW });
    assert.equal(reviewed.record.status, 'in-review');
    assert.equal(reviewed.record.statement, storedD.statement);
    assert.equal(reviewed.record.risk, 'normal');
    // A malformed ledger line fails the apply closed.
    const ledgerFile = path.join(ctx.projectRoot, ctx.config.paths.memory,
      'learnings.jsonl');
    fs.appendFileSync(ledgerFile, 'not a learning record\n', 'utf8');
    assert.throws(() => applyLearningTransition(ctx, reviewed.record,
      { action: 'reject', reason: 'too late' }, { now: NOW }),
    (e) => e.code === 'INVALID_STATE' && /cannot prove state/.test(e.message));
  } finally { cleanup(dir); }
});
