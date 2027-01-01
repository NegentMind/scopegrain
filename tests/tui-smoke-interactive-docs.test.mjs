// SPDX-License-Identifier: Apache-2.0
// Focused coverage for the 2027-01-01 interactive TUI smoke report: ES/EN
// pair, plugin/evidence tokens, internal and public index links.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const readDoc = (rel) => fs.readFileSync(path.join(ROOT, ...rel.split('/')), 'utf8');
const ES = 'docs/internal/tui-smoke-interactive-2027-01-01.md';
const EN = 'docs/internal/en/tui-smoke-interactive-2027-01-01.md';

test('interactive TUI smoke report exists in ES/EN with the same evidence', () => {
  for (const rel of [ES, EN]) {
    const doc = readDoc(rel);
    for (const needle of [
      'opencode v2.7.0', 'ConPTY',
      '@slkiser/opencode-quota', '@hueyexe/opencode-ensemble',
      'opencode-telemetry', 'subagent-reporter', 'opencode-loop', 'crit',
      'OpenCode Quota v6.2.1', 'Ensemble: no active team',
      '/api/health', '79',
    ]) {
      assert.ok(doc.toLowerCase().includes(needle.toLowerCase()),
        `${rel} omits ${needle}`);
    }
    assert.ok(doc.includes('## Lim'),
      `${rel} lacks the limits section`);
  }
  assert.ok(readDoc(ES).includes('## Limites'));
  assert.ok(readDoc(EN).includes('## Limits'));
  assert.ok(readDoc(EN).includes(
    'translated-from: docs/internal/tui-smoke-interactive-2027-01-01.md'));
});

test('internal and public indexes link the interactive TUI smoke report', () => {
  for (const [rel, link] of [
    ['docs/internal/README.md', 'tui-smoke-interactive-2027-01-01.md'],
    ['docs/internal/en/README.md', 'tui-smoke-interactive-2027-01-01.md'],
    ['docs/index.md', 'internal/tui-smoke-interactive-2027-01-01.md'],
    ['docs/en/index.md', '../internal/en/tui-smoke-interactive-2027-01-01.md'],
  ]) {
    assert.ok(readDoc(rel).includes(link), `${rel} omits ${link}`);
  }
});
