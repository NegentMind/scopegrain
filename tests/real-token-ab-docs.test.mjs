// SPDX-License-Identifier: Apache-2.0
// Focused offline coverage for the real-token A/B report (tasks 3fde81a8
// and 9e465b01, 2026-12-31): pure parsing/scoring helpers of
// scripts/real-token-ab.mjs, fixture MCP env options, ES/EN evidence docs,
// internal index links and the update to verification/methodology claims.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  aggregateArm, parseOpencodeJsonl, scoreAnswer, summarizeOpencodeEvents,
  PROMPTS,
} from '../scripts/real-token-ab.mjs';
import {
  abOptionsFromEnv, AB_COMPRESS_ENV, AB_TAIL_ENV,
} from '../scripts/real-token-ab-context-server.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const readDoc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function sampleEvents() {
  const lines = [
    {
      type: 'step_finish', sessionID: 'ses_x',
      part: {
        cost: 0.0012,
        tokens: { input: 100, output: 5, reasoning: 2,
          cache: { read: 900, write: 0 } },
      },
    },
    {
      type: 'tool_use', sessionID: 'ses_x',
      part: {
        tool: 'execute', state: {
          status: 'completed',
          input: { code: 'return await tools.scopegrain.scopegrain_context({});' },
          content: [{ type: 'text', text: '{}' }],
        },
      },
    },
    {
      type: 'text', sessionID: 'ses_x',
      part: { messageID: 'm2', text: 'progress-59 multiply' },
    },
    {
      type: 'step_finish', sessionID: 'ses_x',
      part: {
        cost: 0.0003,
        tokens: { input: 50, output: 7, reasoning: 3,
          cache: { read: 950, write: 0 } },
      },
    },
  ];
  return lines.map((l) => JSON.stringify(l)).join('\n');
}

test('real-token A/B parser sums tokens/cost, tools and final answer', () => {
  const parsed = summarizeOpencodeEvents(sampleEvents());
  assert.equal(parsed.sessionID, 'ses_x');
  assert.equal(parsed.steps, 2);
  assert.equal(parsed.promptTokens, 2000);
  assert.equal(parsed.firstStepPromptTokens, 1000);
  assert.equal(parsed.totalTokens, 2000 + 12 + 5);
  assert.equal(parsed.eventsCost, 0.0015);
  assert.equal(parsed.toolCalls, 1);
  assert.equal(parsed.toolErrors, 0);
  assert.deepEqual(parsed.mcpCalls, ['scopegrain_context']);
  assert.equal(parsed.finalAnswer, 'progress-59 multiply');
  assert.equal(parseOpencodeJsonl('not json\n{"type":"x"}').invalidLines, 1);
});

test('real-token A/B scoring and aggregate stay deterministic', () => {
  const exp1 = summarizeOpencodeEvents(sampleEvents());
  exp1.finalAnswer = 'Skill seguida: organic-driven-development para math.mjs';
  assert.equal(scoreAnswer('exp1', exp1).success, true);
  const exp2 = summarizeOpencodeEvents(sampleEvents());
  assert.equal(scoreAnswer('exp2', exp2).success, true);
  assert.equal(scoreAnswer('exp1', exp2).success, false);
  const agg = aggregateArm([
    { steps: 2, toolCalls: 1, toolErrors: 0,
      firstStepPromptTokens: 100, promptTokens: 200, outputTokens: 4,
      reasoningTokens: 1, cacheReadTokens: 20, costUsd: 0.01,
      durationMs: 1000, contextBytesMax: 500, contextRequests: 2, success: true },
    { steps: 4, toolCalls: 3, toolErrors: 1,
      firstStepPromptTokens: 100, promptTokens: 400, outputTokens: 8,
      reasoningTokens: 3, cacheReadTokens: 40, costUsd: 0.03,
      durationMs: 3000, contextBytesMax: 700, contextRequests: 4, success: false },
  ]);
  assert.equal(agg.sessions, 2);
  assert.equal(agg.success, 1);
  assert.equal(agg.promptTokens.mean, 300);
  assert.equal(agg.promptTokens.min, 200);
  assert.equal(agg.promptTokens.max, 400);
  assert.equal(agg.costUsd.mean, 0.02);
  assert.equal(PROMPTS.exp1.includes('math.mjs'), true);
  assert.equal(PROMPTS.exp2.includes('ultimo registro'), true);
});

test('fixture MCP env parser enables compression and bounded tail only by opt-in', () => {
  assert.deepEqual(abOptionsFromEnv({}), { compress: false, defaultTail: 5 });
  assert.deepEqual(abOptionsFromEnv({
    [AB_COMPRESS_ENV]: '1', [AB_TAIL_ENV]: '60',
  }), { compress: true, defaultTail: 60 });
  assert.deepEqual(abOptionsFromEnv({
    [AB_COMPRESS_ENV]: '0', [AB_TAIL_ENV]: '999',
  }), { compress: false, defaultTail: 5 });
});

test('real-token A/B ES/EN reports record design, results and limits', () => {
  for (const rel of [
    'docs/internal/real-token-ab-2026-12-31.md',
    'docs/internal/en/real-token-ab-2026-12-31.md',
  ]) {
    const doc = readDoc(rel);
    for (const needle of [
      '3fde81a8', '9e465b01', 'opencode v2.7.0',
      'openrouter/deepseek/deepseek-v4.1-flash-1214',
      'USD 0.037', '75,390', '45,351', '39.85%', '41.48%',
      '104,411', '95,968', '8.09%', '266,666',
      'compress: true', 'n=3',
    ]) {
      assert.ok(doc.includes(needle), `${rel} omits ${needle}`);
    }
    assert.ok(doc.includes('3/3'), `${rel} omits success counts`);
  }
  assert.ok(readDoc('docs/internal/real-token-ab-2026-12-31.md')
    .includes('## Limites'));
  const en = readDoc('docs/internal/en/real-token-ab-2026-12-31.md');
  assert.ok(en.includes('## Limits'));
  assert.ok(en.includes('translated-from: docs/internal/real-token-ab-2026-12-31.md'));
});

test('internal indexes and methodology/verification link the real A/B report', () => {
  for (const rel of [
    'docs/internal/README.md', 'docs/internal/en/README.md',
    'docs/internal/verification.md', 'docs/internal/en/verification.md',
    'docs/internal/methodology.md', 'docs/internal/en/methodology.md',
  ]) {
    assert.ok(readDoc(rel).includes('real-token-ab-2026-12-31.md'),
      `${rel} omits the real A/B report link`);
  }
  const verifyEs = readDoc('docs/internal/verification.md');
  assert.ok(verifyEs.includes('USD 0.037'));
  assert.ok(verifyEs.includes('MCP de fixture'));
  const verifyEn = readDoc('docs/internal/en/verification.md');
  assert.ok(verifyEn.includes('USD 0.037'));
  assert.ok(verifyEn.includes('fixture-local MCP'));
});
