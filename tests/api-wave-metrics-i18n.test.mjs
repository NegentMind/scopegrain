// SPDX-License-Identifier: Apache-2.0
// Wave tests for the viewer/API ownership slice:
// - verify-run duration metrics (percentiles, samples, declared coverage,
//   budget deviation against an injected timing baseline) in core metrics
//   and the /api/metrics endpoint (task ed44afc3);
// - ES catalog doc variant resolution against the install root, so an
//   installed project without resources/i18n still receives translations
//   (task 5eb20388).
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { createApiQueries } from '../src/api/queries/index.mjs';
import { createApiServer } from '../src/api/server.mjs';
import { verifyRunMetrics } from '../src/core/metrics.mjs';
import {
  applyAddCommand, applyApproveCommand,
} from '../src/core/verify-commands.mjs';
import {
  VALID_ANSWERS, cleanup, makeTempDir, writeFile, writeJson,
} from './helpers.mjs';

const CONFIG_REL = '.scopegrain/config.json';
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const EMPTY_SHA = sha256('');

function baseProject(tag) {
  const dir = makeTempDir(tag);
  writeJson(dir, CONFIG_REL, createConfig(dir, VALID_ANSWERS, {}));
  const ctx = resolveContext({ project: dir, config: CONFIG_REL });
  return { dir, ctx };
}

function approvedCommand(ctx) {
  const added = applyAddCommand(ctx, {
    command: 'node --version', cwd: '.',
  });
  applyApproveCommand(ctx, added.record.id);
  const store = JSON.parse(fs.readFileSync(
    path.join(ctx.projectRoot, '.scopegrain/state/verify-commands.json'),
    'utf8'));
  const record = store.commands.find((c) => c.id === added.record.id);
  assert.ok(record?.approved, 'fixture command must be approved');
  return record;
}

function writeRun(ctx, { command, durationMs, finishedAt, id, result = 'pass' }) {
  const runId = id ?? crypto.randomUUID();
  const rel = `.scopegrain/state/verify-runs/${runId}.json`;
  writeJson(ctx.projectRoot, rel, {
    schemaVersion: 1,
    id: runId,
    commandId: command.id,
    command: command.command,
    argv: [...command.argv],
    cwd: command.cwd,
    fingerprint: command.fingerprint,
    startedAt: finishedAt,
    finishedAt,
    createdAt: finishedAt,
    status: 'exit',
    result,
    code: result === 'pass' ? 0 : 1,
    signal: null,
    durationMs,
    truncated: false,
    stdoutSha256: EMPTY_SHA,
    stderrSha256: EMPTY_SHA,
    stdoutBytes: 0,
    stderrBytes: 0,
    resolvedExe: 'node',
    resolvedArgv: [...command.argv],
    pinnedExe: null,
    shimRewrite: null,
    asserts: null,
  });
  return path.join(ctx.projectRoot, rel);
}

const BASELINE = {
  schemaVersion: 1,
  threshold: { multiplier: 1.5, minSlackMs: 750 },
  commands: { 'node --version': { durationMs: 100 } },
};

test('verifyRunMetrics aggregates approved commands, percentiles and coverage', () => {
  const { ctx } = baseProject('metrics-verify-runs');
  try {
    const cmd = approvedCommand(ctx);
    writeRun(ctx, { command: cmd, durationMs: 100,
      finishedAt: '2026-12-30T01:00:00.000Z' });
    writeRun(ctx, { command: cmd, durationMs: 200,
      finishedAt: '2026-12-30T02:00:00.000Z' });
    writeRun(ctx, { command: cmd, durationMs: 5000,
      finishedAt: '2026-12-30T03:00:00.000Z', result: 'fail' });
    // Malformed JSON artifact and a run for an unapproved command id.
    writeFile(ctx.projectRoot, '.scopegrain/state/verify-runs/broken.json', '{');
    writeRun(ctx, {
      command: { ...cmd, id: 'vc000000000000', command: 'other cmd',
        argv: ['other', 'cmd'] },
      durationMs: 300, finishedAt: '2026-12-30T04:00:00.000Z',
    });

    const m = verifyRunMetrics(ctx, { baseline: BASELINE });
    assert.equal(m.schemaVersion, 1);
    assert.equal(m.baseline.declared, true);
    assert.equal(m.baseline.source, 'injected');
    assert.deepEqual(m.baseline.threshold, { multiplier: 1.5, minSlackMs: 750 });
    assert.equal(m.coverage.approvedCommands, 1);
    assert.equal(m.coverage.commandsWithRuns, 1);
    assert.equal(m.coverage.commandsWithoutRuns, 0);
    assert.equal(m.coverage.validArtifacts, 4);
    assert.equal(m.coverage.malformedArtifacts, 1);
    assert.equal(m.coverage.unmatchedArtifacts, 1);
    assert.equal(m.commands.length, 1);
    const c = m.commands[0];
    assert.equal(c.command, 'node --version');
    assert.equal(c.samples, 3);
    assert.deepEqual(c.durationMs, { p50: 200, p95: 5000, last: 5000 });
    assert.deepEqual(c.results, { pass: 2, fail: 1, error: 0 });
    // threshold = max(100 * 1.5, 100 + 750) = 850; last and p95 exceed it.
    assert.equal(c.budget.declared, true);
    assert.equal(c.budget.baselineMs, 100);
    assert.equal(c.budget.thresholdMs, 850);
    assert.equal(c.budget.status, 'regression');
    assert.equal(c.budget.regressed, true);
    assert.equal(c.budget.lastOverBudget, true);
    assert.equal(c.budget.p95OverBudget, true);
    assert.equal(c.budget.deltaMs, 4900);
    assert.equal(c.budget.ratio, 50);
    assert.equal(m.undeclaredBudgetCommands, 0);
    // Deterministic and read-only: a second read returns the same shape.
    assert.deepEqual(verifyRunMetrics(ctx, { baseline: BASELINE }), m);
  } finally { cleanup(ctx.projectRoot); }
});

test('verifyRunMetrics declares missing baseline and no-run commands honestly', () => {
  const { ctx } = baseProject('metrics-verify-runs-nobase');
  try {
    const cmd = approvedCommand(ctx);
    const none = verifyRunMetrics(ctx, { baseline: BASELINE });
    assert.equal(none.commands.length, 1);
    assert.equal(none.commands[0].samples, 0);
    assert.equal(none.commands[0].budget.status, 'no-samples');
    assert.equal(none.coverage.commandsWithoutRuns, 1);

    writeRun(ctx, { command: cmd, durationMs: 1200,
      finishedAt: '2026-12-30T01:00:00.000Z' });
    const undeclared = verifyRunMetrics(ctx, {
      baseline: { schemaVersion: 1, threshold: { multiplier: 1.5,
        minSlackMs: 750 }, commands: {} },
    });
    assert.equal(undeclared.commands[0].budget.declared, false);
    assert.equal(undeclared.commands[0].budget.status, 'undeclared');
    assert.equal(undeclared.commands[0].budget.regressed, false);
    assert.equal(undeclared.undeclaredBudgetCommands, 1);

    const noBaselineFile = verifyRunMetrics(ctx, {
      baseline: path.join(ctx.projectRoot, 'does-not-exist.json'),
    });
    assert.equal(noBaselineFile.baseline.declared, false);
    assert.equal(noBaselineFile.baseline.source, null);
  } finally { cleanup(ctx.projectRoot); }
});

test('/api/metrics exposes verifyRuns with a configured baseline', async () => {
  const { dir, ctx } = baseProject('api-metrics-verify-runs');
  const srv = createApiServer({
    project: dir, config: CONFIG_REL, port: 0,
    verifyTimingBaseline: BASELINE,
  });
  const bound = await srv.listen();
  try {
    const cmd = approvedCommand(ctx);
    writeRun(ctx, { command: cmd, durationMs: 120,
      finishedAt: '2026-12-30T01:00:00.000Z' });
    const res = await fetch(
      `http://${srv.host}:${bound.port}/api/metrics`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.verifyRuns.schemaVersion, 1);
    assert.equal(body.verifyRuns.coverage.approvedCommands, 1);
    assert.equal(body.verifyRuns.commands[0].budget.status, 'ok');
    assert.equal(body.verifyRuns.commands[0].durationMs.last, 120);
  } finally {
    await srv.close();
    cleanup(dir);
  }
});

function catalogFixture(tag) {
  const dir = makeTempDir(tag);
  writeJson(dir, CONFIG_REL, createConfig(dir, VALID_ANSWERS, {}));
  const body = '# Demo prompt\n\nEnglish body.\n';
  const sha = sha256(body);
  writeFile(dir, '.scopegrain/prompts/demo-prompt.md', body);
  writeJson(dir, '.scopegrain/catalog.json', {
    schemaVersion: 2,
    entries: [{
      kind: 'prompt', id: 'demo-prompt', path: 'prompts/demo-prompt.md',
      description: 'Demo prompt', sha256: sha,
    }],
  });
  return { dir, body };
}

async function getJson(srv, urlPath) {
  const bound = await srv.listen();
  const base = `http://${srv.host}:${bound.port}`;
  const res = await fetch(`${base}${urlPath}`);
  return { status: res.status, body: await res.json() };
}

test('catalog doc ES variant resolves from the install root in an installed project', async () => {
  const { dir } = catalogFixture('api-i18n-install');
  const installRoot = makeTempDir('api-i18n-install-root');
  try {
    writeFile(installRoot,
      'resources/i18n/es/prompts/demo-prompt.md',
      '---\nname: demo-prompt\ndescription: Demo\n---\n# Prompt de ejemplo\n\nCuerpo en español.\n');
    const srv = createApiServer({
      project: dir, config: CONFIG_REL, port: 0, installRoot,
    });
    try {
      const res = await getJson(srv,
        '/api/catalog/prompt/demo-prompt?locale=es');
      assert.equal(res.status, 200);
      assert.equal(res.body.doc.locale, 'es');
      assert.match(res.body.doc.body, /Cuerpo en español/);
      assert.equal(res.body.doc.writable, false);
      // The project itself carries no resources/i18n directory.
      assert.equal(fs.existsSync(path.join(dir, 'resources/i18n')), false);
    } finally {
      await srv.close();
    }
  } finally {
    cleanup(dir);
    cleanup(installRoot);
  }
});

test('catalog doc ES variant still falls back to a project-local resources/i18n', async () => {
  const { dir } = catalogFixture('api-i18n-project');
  const installRoot = makeTempDir('api-i18n-empty-install');
  try {
    writeFile(dir,
      'resources/i18n/es/prompts/demo-prompt.md',
      '# Prompt local\n\nSolo en el proyecto.\n');
    const srv = createApiServer({
      project: dir, config: CONFIG_REL, port: 0, installRoot,
    });
    try {
      const res = await getJson(srv,
        '/api/catalog/prompt/demo-prompt?locale=es');
      assert.equal(res.status, 200);
      assert.equal(res.body.doc.locale, 'es');
      assert.match(res.body.doc.body, /Solo en el proyecto/);
    } finally {
      await srv.close();
    }
  } finally {
    cleanup(dir);
    cleanup(installRoot);
  }
});

test('createApiQueries exposes metrics with verifyRuns when no runs exist', () => {
  const { ctx } = baseProject('api-queries-metrics-empty');
  try {
    const m = createApiQueries(ctx).metrics();
    assert.equal(m.verifyRuns.schemaVersion, 1);
    assert.deepEqual(m.verifyRuns.commands, []);
    assert.equal(m.verifyRuns.coverage.approvedCommands, 0);
  } finally { cleanup(ctx.projectRoot); }
});
