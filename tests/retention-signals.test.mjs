// SPDX-License-Identifier: Apache-2.0
// Local retention signals (task dd8f1293): conversion issues -> results,
// repeated teams proxy, retention by host and measured default cost, all
// derived from already recorded state with explicit empty states, limit
// codes and no external telemetry or automatic upload.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { applyPlan, preflightPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { retentionSignals } from '../src/core/metrics.mjs';
import { appendGateDecision } from '../src/core/gate-decisions.mjs';
import {
  prepareSession, recordSession,
} from '../src/core/sessions.mjs';
import { createApiQueries } from '../src/api/queries.mjs';
import {
  VALID_ANSWERS, cleanup, makeTempDir, writeJson,
} from './helpers.mjs';

function project(tag, hosts = ['opencode', 'claude']) {
  const dir = makeTempDir(tag);
  writeJson(dir, '.scopegrain/config.json',
    createConfig(dir, { ...VALID_ANSWERS, hosts }, {}));
  const ctx = resolveContext({ project: dir });
  return { dir, ctx };
}

function writeTask(dir, ctx, overrides = {}) {
  const id = overrides.id ?? crypto.randomUUID();
  const createdAt = overrides.createdAt ?? '2026-12-01T10:00:00.000Z';
  const history = overrides.history ?? [{
    at: createdAt, event: 'created', state: 'PLAN', revision: 0,
  }];
  const updatedAt = overrides.updatedAt ?? history.at(-1).at;
  const task = {
    schemaVersion: 1,
    id,
    title: `task ${id}`,
    contract: 'contract',
    authorContext: 'ctx-a',
    scope: ['src/x'],
    state: 'PLAN',
    revision: 0,
    createdAt,
    updatedAt,
    history,
    ...overrides,
  };
  writeJson(dir, `${ctx.config.paths.tasks}/${id}.json`, task);
  return id;
}

const PASS_CHECK = [{
  command: 'node --test tests/x.test.mjs', cwd: '.',
  status: 'pass', evidence: 'ok',
}];

function approvedReview(overrides = {}) {
  return {
    mode: 'fresh', reviewer: 'reviewer', authorContext: 'ctx-a',
    reviewerContext: 'reviewer-1', verdict: 'approve', ...overrides,
  };
}

test('empty project reports explicit empty states and privacy limits', () => {
  const { dir, ctx } = project('retention-empty');
  try {
    const s = retentionSignals(ctx);
    assert.equal(s.schemaVersion, 1);
    assert.deepEqual(s.privacy, {
      localOnly: true, externalTelemetry: false, automaticUpload: false,
      aggregateOnly: true, recordedDataOnly: true,
    });
    assert.equal(s.conversion.status, 'empty');
    assert.equal(s.conversion.issues, 0);
    assert.equal(s.conversion.conversionRate, null);
    assert.ok(s.conversion.limits.includes('live-tasks-only'));
    assert.equal(s.repeatedTeams.status, 'empty');
    assert.equal(s.repeatedTeams.contexts, 0);
    assert.equal(s.repeatedTeams.repeatRate, null);
    assert.equal(s.hosts.status, 'empty');
    assert.deepEqual(s.hosts.configured, ['claude', 'opencode']);
    assert.equal(s.hosts.recorded.length, 2);
    assert.ok(s.hosts.recorded.every((r) => r.decisions === 0
      && r.activeDays === 0 && r.returning === false));
    assert.equal(s.hosts.retentionRate, 0);
    assert.equal(s.defaultCost.status, 'empty');
    assert.equal(s.defaultCost.posture, 'unavailable');
    assert.equal(s.defaultCost.outcomeSnapshots.estimatedTokensTotal, null);
    assert.equal(s.defaultCost.sessionTokens.sessions, 0);
    assert.equal(s.defaultCost.contextBytes.available, false);
    assert.ok(s.limits.includes('no-external-telemetry'));
    assert.ok(s.limits.includes('no-automatic-upload'));
  } finally { cleanup(dir); }
});

test('conversion and repeated teams derive from live task evidence', () => {
  const { dir, ctx } = project('retention-conversion');
  try {
    // One ok result: CLOSE + every check passes + approved review.
    writeTask(dir, ctx, {
      state: 'CLOSE', revision: 1, authorContext: 'team-alpha',
      verification: { schemaVersion: 1, checks: PASS_CHECK },
      review: approvedReview({ authorContext: 'team-alpha' }),
      history: [
        { at: '2026-12-01T10:00:00.000Z', event: 'created',
          state: 'PLAN', revision: 0 },
        { at: '2026-12-02T10:00:00.000Z', event: 'transition',
          from: 'PLAN', to: 'CLOSE', revision: 1 },
      ],
    });
    // One closed without ok: rejected review.
    writeTask(dir, ctx, {
      state: 'CLOSE', revision: 1, authorContext: 'team-alpha',
      verification: { schemaVersion: 1, checks: PASS_CHECK },
      review: {
        mode: 'waived', owner: 'owner', reference: 'ref', reason: 'no',
        verdict: 'reject',
      },
      history: [
        { at: '2026-12-01T10:00:00.000Z', event: 'created',
          state: 'PLAN', revision: 0 },
        { at: '2026-12-02T10:00:00.000Z', event: 'transition',
          from: 'PLAN', to: 'CLOSE', revision: 1 },
      ],
    });
    // One abandoned terminal task.
    writeTask(dir, ctx, {
      state: 'ABANDON', revision: 1, authorContext: 'ctx-unique',
      history: [
        { at: '2026-12-01T10:00:00.000Z', event: 'created',
          state: 'PLAN', revision: 0 },
        { at: '2026-12-02T10:00:00.000Z', event: 'transition',
          from: 'PLAN', to: 'ABANDON', revision: 1 },
      ],
    });
    // Two in-progress tasks: both author contexts now recur.
    writeTask(dir, ctx, { state: 'PLAN', authorContext: 'team-alpha' });
    writeTask(dir, ctx, { state: 'PLAN', authorContext: 'ctx-unique' });

    const s = retentionSignals(ctx);
    assert.equal(s.conversion.status, 'ok');
    assert.equal(s.conversion.issues, 5);
    assert.equal(s.conversion.results, 1);
    assert.equal(s.conversion.resultsFail, 1);
    assert.equal(s.conversion.inProgress, 2);
    assert.equal(s.conversion.abandoned, 1);
    assert.equal(s.conversion.conversionRate, 0.2);
    assert.equal(s.conversion.outcomeRate, 0.5);
    assert.deepEqual(s.conversion.coverage, { tasksConsidered: 5 });

    assert.equal(s.repeatedTeams.status, 'ok');
    assert.equal(s.repeatedTeams.contexts, 2);
    assert.equal(s.repeatedTeams.recurringContexts, 2);
    assert.equal(s.repeatedTeams.repeatRate, 1);
    assert.equal(s.repeatedTeams.tasks, 5);
    assert.equal(s.repeatedTeams.tasksWithDistinctReviewer, 1);
    assert.deepEqual(s.repeatedTeams.coverage,
      { tasks: 5, withAuthorContext: 5 });
  } finally { cleanup(dir); }
});

function gateDecision(ctx, overrides = {}) {
  appendGateDecision(ctx, {
    taskId: null, taskSlug: null, host: 'opencode', action: 'edit',
    paths: [], decision: 'allow', reason: 'ok', error: null, ...overrides,
  });
}

test('host retention uses host-tagged gate decisions and marks untagged', () => {
  const { dir, ctx } = project('retention-hosts');
  try {
    gateDecision(ctx);
    gateDecision(ctx);
    gateDecision(ctx, { host: null });
    gateDecision(ctx, { host: 'antigravity' });

    let s = retentionSignals(ctx);
    assert.equal(s.hosts.status, 'ok');
    assert.equal(s.hosts.untaggedDecisions, 1);
    assert.equal(s.hosts.coverage.decisionsRead, 4);
    const byHost = Object.fromEntries(s.hosts.recorded.map((r) => [r.host, r]));
    assert.equal(byHost.opencode.configured, true);
    assert.equal(byHost.opencode.decisions, 2);
    assert.equal(byHost.opencode.activeDays, 1);
    assert.equal(byHost.opencode.returning, false);
    assert.equal(byHost.claude.configured, true);
    assert.equal(byHost.claude.decisions, 0);
    assert.equal(byHost.antigravity.configured, false);
    assert.equal(byHost.antigravity.decisions, 1);
    assert.equal(s.hosts.thresholds.returningMinActiveDays, 2);
    assert.equal(s.hosts.retentionRate, 0);

    // Spread the recorded entries across two UTC days: the host becomes
    // returning and the configured-host retention rate reflects it. The
    // stored hash chain becomes stale but the entries stay readable.
    const logPath = `${dir}/.scopegrain/state/gate-decisions.jsonl`;
    const lines = fsReadLines(logPath);
    const rewritten = lines.map((line, i) => {
      const record = JSON.parse(line);
      if (record.host === 'opencode') {
        record.at = i === 0 ? '2026-12-01T10:00:00.000Z'
          : '2026-12-02T10:00:00.000Z';
      }
      return JSON.stringify(record);
    });
    fsWriteLines(logPath, rewritten);
    s = retentionSignals(ctx);
    const opencode = s.hosts.recorded.find((r) => r.host === 'opencode');
    assert.equal(opencode.activeDays, 2);
    assert.equal(opencode.returning, true);
    assert.equal(s.hosts.retentionRate, 0.5);
  } finally { cleanup(dir); }
});

function fsReadLines(file) {
  return fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim() !== '');
}
function fsWriteLines(file, lines) {
  fs.writeFileSync(file, `${lines.join('\n')}\n`);
}

test('default cost keeps declared, estimated and byte-based figures apart', () => {
  const { dir, ctx } = project('retention-cost');
  try {
    const s = retentionSignals(ctx, {
      outcomes: {
        count: 2,
        coverage: { full: 1, partial: 1, unavailable: 0 },
        estTok: { total: 400, p50: 200 },
      },
      sessionConsumption: {
        sessions: 1, posture: 'declared',
        tokens: { prompt: 1, completion: 2, total: 3 }, declaredEvents: 1,
        estimatedTokens: { prompt: 50, completion: 50, total: 100 },
        estimatedEvents: 1, unavailableEvents: 2, sessionsTruncated: false,
      },
      surfaceUsage: {
        opencode: {
          context: { requests: 2, bytesTotal: 2048, bytesMax: 1024 },
        },
      },
    });
    assert.equal(s.defaultCost.status, 'ok');
    assert.equal(s.defaultCost.posture, 'declared');
    assert.equal(s.defaultCost.estimator, 'utf8-bytes/4');
    assert.deepEqual(s.defaultCost.outcomeSnapshots, {
      outcomes: 2,
      estimatedTokensTotal: 400,
      estimatedTokensP50: 200,
      coverage: { full: 1, partial: 1, unavailable: 0 },
    });
    assert.deepEqual(s.defaultCost.sessionTokens.declared,
      { prompt: 1, completion: 2, total: 3, events: 1 });
    assert.deepEqual(s.defaultCost.sessionTokens.estimated,
      { prompt: 50, completion: 50, total: 100, events: 1 });
    assert.equal(s.defaultCost.sessionTokens.unavailableEvents, 2);
    assert.deepEqual(s.defaultCost.contextBytes,
      { available: true, requests: 2, bytesTotal: 2048, bytesMax: 1024 });
  } finally { cleanup(dir); }
});

test('default cost fallback reads session records by posture', () => {
  const { dir, ctx } = project('retention-cost-sessions');
  try {
    writeTask(dir, ctx, { state: 'PLAN', authorContext: 'owner' });
    const taskId = crypto.randomUUID();
    writeTask(dir, ctx, { id: taskId, state: 'PLAN', authorContext: 'owner' });
    const prepared = prepareSession(ctx, {
      taskId, limit: 10, tokenLimit: 1000,
    });
    applyPlan(dir, preflightPlan(dir, [prepared.file]));
    const sid = prepared.session.id;
    recordSession(ctx, {
      id: sid, expectedRevision: 0, action: 'read', evidence: 'declared',
      tokens: { prompt: 2, completion: 3, total: 5 },
    });
    recordSession(ctx, {
      id: sid, expectedRevision: 1, action: 'read', evidence: 'estimated',
      tokens: { prompt: 50, completion: 50, total: 100 },
      tokenPosture: 'estimated',
    });
    recordSession(ctx, {
      id: sid, expectedRevision: 2, action: 'read', evidence: 'unavailable',
    });

    const s = retentionSignals(ctx);
    assert.equal(s.defaultCost.status, 'ok');
    assert.equal(s.defaultCost.posture, 'declared');
    assert.equal(s.defaultCost.sessionTokens.sessions, 1);
    assert.equal(s.defaultCost.sessionTokens.posture, 'declared');
    assert.deepEqual(s.defaultCost.sessionTokens.declared,
      { prompt: 2, completion: 3, total: 5, events: 1 });
    assert.deepEqual(s.defaultCost.sessionTokens.estimated,
      { prompt: 50, completion: 50, total: 100, events: 1 });
    assert.equal(s.defaultCost.sessionTokens.unavailableEvents, 1);
    // No terminal outcomes, so the snapshot estimate stays null.
    assert.equal(s.defaultCost.outcomeSnapshots.estimatedTokensTotal, null);
  } finally { cleanup(dir); }
});

test('api metrics exposes retentionSignals wired to recorded stores', () => {
  const { dir, ctx } = project('retention-api');
  try {
    writeTask(dir, ctx, { state: 'PLAN', authorContext: 'owner' });
    gateDecision(ctx);
    const metrics = createApiQueries(ctx).metrics();
    const s = metrics.retentionSignals;
    assert.equal(s.schemaVersion, 1);
    assert.equal(s.privacy.externalTelemetry, false);
    assert.equal(s.privacy.automaticUpload, false);
    assert.equal(s.conversion.status, 'ok');
    assert.equal(s.conversion.issues, 1);
    assert.equal(s.repeatedTeams.status, 'ok');
    assert.equal(s.hosts.status, 'ok');
    assert.equal(s.hosts.recorded.find((r) => r.host === 'opencode')
      .decisions, 1);
    assert.equal(s.defaultCost.status, 'empty');
  } finally { cleanup(dir); }
});
