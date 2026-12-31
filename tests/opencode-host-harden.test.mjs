// SPDX-License-Identifier: Apache-2.0
// Task 9789c4ee: guards for the OpenCode host hardening slice:
// - readOnlyMcpDeny uses the live server-prefixed permission action names;
// - --min-risk is declared on `host gate` / `host activate`;
// - the versioned project read-only agents match the policy deny list;
// - ES/EN public and internal docs keep the corrected claims and limits.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { COMMAND_SPECS } from '../src/cli/surface.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('readOnlyMcpDeny carries the 30 server-prefixed MCP permission actions', () => {
  const policy = JSON.parse(read('policy/native-variants.json'));
  const v2 = policy.hosts.opencode.find((v) => v.id === 'v2');
  assert.equal(v2.readOnlyMcpDeny.length, 30);
  assert.equal(new Set(v2.readOnlyMcpDeny).size, 30);
  for (const action of v2.readOnlyMcpDeny) {
    assert.match(action, /^scopegrain_scopegrain_[a-z0-9_]+$/, action);
  }
  assert.ok(v2.readOnlyMcpDeny.includes(
    'scopegrain_scopegrain_note_create'));
  assert.ok(v2.readOnlyMcpDeny.includes(
    'scopegrain_scopegrain_task_transition'));
  assert.match(v2.permissionScope, /<server>_<tool>/);
  assert.match(v2.permissionScope, /scopegrain/);
});

test('versioned read-only OpenCode agents carry the prefixed policy denies', () => {
  const policy = JSON.parse(read('policy/native-variants.json'));
  const deny = policy.hosts.opencode.find((v) => v.id === 'v2')
    .readOnlyMcpDeny;
  const ids = JSON.parse(read('policy/native-adapters.json'))
    .readOnlyAgentIds;
  for (const id of ids) {
    const text = read(`.opencode/agents/scopegrain-${id}.md`);
    for (const action of deny) {
      assert.ok(text.includes(`  - action: ${action}\n`),
        `${id} missing ${action}`);
    }
    for (const action of ['edit', 'shell', 'subagent']) {
      assert.ok(text.includes(`  - action: ${action}\n`), `${id}: ${action}`);
    }
  }
});

test('host gate and host activate declare --min-risk', () => {
  for (const name of ['host gate', 'host activate']) {
    const spec = COMMAND_SPECS[name];
    assert.ok(spec.flags.includes('--min-risk'), name);
    assert.match(spec.usage, /--min-risk medium\|high\|critical/, name);
  }
  assert.match(read('src/cli.mjs'), /'--min-risk'/);
  assert.match(read('src/cli/lifecycle.mjs'), /function parseMinRiskFlag/);
});

test('ES/EN public docs state the validated hook and MCP claims', () => {
  const es = read('docs/native-hosts.md');
  const en = read('docs/en/native-hosts.md');
  for (const [label, text] of [['ES', es], ['EN', en]]) {
    for (const expected of [
      '--min-risk', 'scopegrain_scopegrain_note_create',
      'WARN failed to load plugin', 'opencode-host-harden-validation.md',
      'permission.evaluate', 'readOnlyMcpDeny',
    ]) {
      assert.ok(text.includes(expected), `${label} missing ${expected}`);
    }
  }
  for (const rel of ['docs/cli-reference.md', 'docs/en/cli-reference.md']) {
    const text = read(rel);
    assert.match(text, /host gate[^\n]*--min-risk/);
    assert.match(text, /host activate[^\n]*--min-risk/);
  }
});

test('ES/EN internal validation docs record the live evidence and limits', () => {
  const es = read('docs/internal/opencode-host-harden-validation.md');
  const en = read('docs/internal/en/opencode-host-harden-validation.md');
  const common = [
    'opencode v2.7.0', 'permission.evaluate', 'tool.execute.before',
    'session.hook', 'event.effect', 'failed to load plugin',
    '--min-risk', 'scopegrain_scopegrain_note_create', 'readOnlyMcpDeny',
    'setup()', 'fail-open', 'WORKSPACE_NOT_FOUND',
  ];
  for (const expected of common) {
    assert.ok(es.includes(expected), `ES internal doc missing ${expected}`);
    assert.ok(en.includes(expected), `EN internal doc missing ${expected}`);
  }
  assert.match(es, /no es un sandbox/);
  assert.match(en, /not a sandbox/);
});
