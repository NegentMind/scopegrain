// SPDX-License-Identifier: Apache-2.0
// Offline coverage for the MCP profile evaluation (task 76ebdd0c):
// scripts/opencode-profile-eval.mjs measures the real tools/list payload
// per profile without a model; the ES/EN evaluation docs record the
// measured recommendation and stay linked from the internal indexes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { bootstrappedMiniCtx, cleanup } from './helpers.mjs';
import {
  compareProfileMeasurements, summarizeSessionExport,
} from '../scripts/opencode-profile-eval.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SCRIPT = path.join(ROOT, 'scripts', 'opencode-profile-eval.mjs');
const readDoc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('offline tools/list measurement reports 79 vs 26 and byte savings',
  () => {
    const { dir } = bootstrappedMiniCtx();
    try {
      const res = spawnSync(process.execPath, [SCRIPT, '--project', dir], {
        encoding: 'utf8', timeout: 120_000, windowsHide: true,
      });
      assert.equal(res.status, 0, `${res.stdout}\n${res.stderr}`);
      const report = JSON.parse(res.stdout);
      assert.equal(report.ok, true);
      assert.equal(report.profiles.full.count, 79);
      assert.equal(report.profiles.core.count, 26);
      assert.equal(report.profiles.full.hasProgressiveDiscovery, false);
      assert.equal(report.profiles.core.hasProgressiveDiscovery, true);
      assert.ok(report.profiles.core.toolNames.includes('scopegrain_find_tool'));
      assert.ok(report.profiles.full.jsonBytes > report.profiles.core.jsonBytes);
      assert.ok(report.comparison.bytesSaved > 0);
      assert.equal(report.comparison.toolCountDelta, 53);
      assert.ok(report.comparison.percentBytesSaved >= 50);
      assert.ok(report.comparison.estimatedTokensSaved > 10_000);
      assert.equal(
        report.comparison.bytesSaved,
        report.profiles.full.jsonBytes - report.profiles.core.jsonBytes);
    } finally {
      cleanup(dir);
    }
  }, { timeout: 120_000 });

test('offline comparator keeps null comparison when a profile is absent', () => {
  const profiles = {
    full: { count: 79, jsonBytes: 1000, estimatedTokens: 250 },
    core: { count: 26, jsonBytes: 400, estimatedTokens: 100 },
  };
  assert.deepEqual(compareProfileMeasurements(profiles), {
    toolCountDelta: 53,
    bytesSaved: 600,
    percentBytesSaved: 60,
    estimatedTokensSaved: 150,
    percentEstimatedTokensSaved: 60,
  });
  assert.equal(compareProfileMeasurements({ full: profiles.full }), null);
});

test('session export summary totals tokens, steps, calls and errors', () => {
  const doc = {
    info: {
      title: 'sample', outcome: 'succeeded', model: { id: 'free' },
      tokens: {
        input: 10, output: 2, reasoning: 1,
        cache: { read: 100, write: 5 },
      },
      time: { created: 1000, updated: 2500 },
    },
    messages: [
      { type: 'user', text: 'hola' },
      {
        type: 'assistant',
        tokens: { input: 10, cache: { read: 100, write: 5 } },
        content: [
          {
            type: 'tool', name: 'execute',
            state: {
              status: 'completed', content: [{ type: 'text', text: 'ok' }],
            },
          },
          {
            type: 'tool', name: 'read',
            state: { status: 'error', content: [] },
          },
          {
            type: 'tool', name: 'execute',
            state: {
              status: 'completed',
              content: [{ type: 'text', text: 'Error: boom' }],
            },
          },
        ],
      },
    ],
  };
  const summary = summarizeSessionExport(doc);
  assert.equal(summary.promptTokens, 115);
  assert.equal(summary.totalTokens, 118);
  assert.equal(summary.steps, 1);
  assert.equal(summary.toolCalls, 3);
  assert.equal(summary.toolErrors, 2);
  assert.equal(summary.firstTool, 'execute');
  assert.equal(summary.firstStepPromptTokens, 115);
  assert.equal(summary.durationMs, 1500);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-profile-summary-'));
  try {
    const file = path.join(tmp, 'export.json');
    fs.writeFileSync(file, JSON.stringify(doc));
    const res = spawnSync(process.execPath,
      [SCRIPT, '--summarize', file], {
        encoding: 'utf8', timeout: 30_000, windowsHide: true,
      });
    assert.equal(res.status, 0, `${res.stdout}\n${res.stderr}`);
    const parsed = JSON.parse(res.stdout);
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0].title, 'sample');
    assert.equal(parsed[0].promptTokens, 115);
  } finally {
    cleanup(tmp);
  }
});

test('ES/EN evaluation docs record the measured recommendation and limits',
  () => {
    for (const rel of [
      'docs/internal/opencode-profile-evaluation.md',
      'docs/internal/en/opencode-profile-evaluation.md',
    ]) {
      const doc = readDoc(rel);
      for (const needle of [
        'full', 'core', '79', '26', 'tools/list', 'Code Mode',
        'scopegrain_find_tool', 'bytes/4', 'opencode v2.7.0',
        '2026-12-31',
      ]) {
        assert.ok(doc.includes(needle), `${rel} omits ${needle}`);
      }
    }
    const es = readDoc('docs/internal/opencode-profile-evaluation.md');
    assert.match(es, /Recomendación: mantener `full` como perfil por defecto/);
    assert.ok(es.includes('95.479'));
    assert.ok(es.includes('34.604'));
    assert.ok(es.includes('60.875'));
    assert.ok(es.includes('15.219'));
    assert.ok(es.includes('75.304'));
    const en = readDoc('docs/internal/en/opencode-profile-evaluation.md');
    assert.match(en, /Recommendation: keep `full` as the default profile/);
    assert.ok(en.includes('95,479'));
    assert.ok(en.includes('34,604'));
    assert.ok(en.includes('60,875'));
    assert.ok(en.includes('15,219'));
    assert.ok(en.includes('75,304'));
    assert.ok(en.includes('translated-from: docs/internal/opencode-profile-evaluation.md'));
  });

test('internal indexes and public MCP/OpenCode docs link the evaluation',
  () => {
    for (const rel of [
      'docs/internal/README.md', 'docs/internal/en/README.md',
    ]) {
      assert.ok(readDoc(rel).includes('opencode-profile-evaluation.md'),
        `${rel} omits the evaluation link`);
    }
    for (const [rel, needle] of [
      ['docs/mcp.md', 'internal/opencode-profile-evaluation.md'],
      ['docs/en/mcp.md', '../internal/en/opencode-profile-evaluation.md'],
      ['docs/opencode-quickstart.md', 'internal/opencode-profile-evaluation.md'],
      ['docs/en/opencode-quickstart.md',
        '../internal/en/opencode-profile-evaluation.md'],
    ]) {
      const doc = readDoc(rel);
      assert.ok(doc.includes(needle), `${rel} omits ${needle}`);
      assert.ok(doc.includes('opencode-profile-evaluation.md'));
    }
    assert.ok(readDoc('docs/mcp.md').includes('95,5 KB'));
    assert.ok(readDoc('docs/en/mcp.md').includes('95.5 KB'));
  });
