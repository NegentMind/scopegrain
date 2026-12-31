// SPDX-License-Identifier: Apache-2.0
// Task 9789c4ee (H-05/H-09) + bea94fc5/30475b11 (G19/G20/G12): static
// claim checks. Documentation must keep the threat model, read-only limits,
// tool-risk opt-in reachability, OpenCode live-evidence boundaries and
// anti-reward-hacking probe contract aligned across ES/EN.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('ES/EN security docs carry threat model, allowlist, limits and probes', () => {
  const es = read('docs/security.md');
  const en = read('docs/en/security.md');
  for (const [label, text, needles] of [
    ['es', es, [
      /## Modelo de amenazas y allowlist/,
      /Inyección directa\/indirecta/,
      /no es un sandbox|no un sandbox/,
      /readOnlyMcpDeny|30 (?:herramientas|tools) MCP mutantes/,
      /confirmación humana/i,
      /Guía operativa/,
      /Probes anti-reward-hacking y verificación isomórfica/,
      /gate-probes\.mjs/,
      /security-wave-probes\.test\.mjs/,
    ]],
    ['en', en, [
      /## Threat model and allowlist/,
      /Direct\/indirect prompt injection/,
      /not a sandbox/,
      /readOnlyMcpDeny|30 mutating Scopegrain MCP tools/,
      /human confirmation/i,
      /Operating guide/,
      /Anti-reward-hacking probes and isomorphic verification/,
      /gate-probes\.mjs/,
      /security-wave-probes\.test\.mjs/,
    ]],
  ]) {
    for (const re of needles) assert.match(text, re, `${label}: ${re}`);
  }
});

test('native-hosts ES/EN no longer overclaim OpenCode end-to-end hook or live MCP permission evidence', () => {
  const es = read('docs/native-hosts.md');
  const en = read('docs/en/native-hosts.md');
  assert.doesNotMatch(es,
    /La verificacion E2E del propio hook existe hoy para OpenCode/);
  assert.doesNotMatch(en,
    /End-to-end\s+verification of the hook itself currently exists for OpenCode/);
  for (const [label, text] of [['es', es], ['en', en]]) {
    assert.match(text, /readOnlyMcpDeny/, `${label}: deny list`);
    assert.match(text, /v2\.6\.7/, `${label}: revalidation`);
    assert.match(text, /tool-risk/i, `${label}: tool-risk opt-in`);
    assert.match(text, /\.scopegrain\/policy\/tool-risk\.json/,
      `${label}: project opt-in path`);
    assert.match(text,
      /no se revalido|no revalido|not revalidated|did not revalidate/i,
      `${label}: live revalidation limit`);
    assert.match(text, /pending|pendiente/i, `${label}: pending smoke`);
  }
});

test('policy readOnlyMcpDeny is closed and matches the documented 30-tool contract', () => {
  const policy = JSON.parse(read('policy/native-variants.json'));
  const v2 = policy.hosts.opencode.find((v) => v.id === 'v2');
  assert.ok(Array.isArray(v2.readOnlyMcpDeny));
  assert.equal(v2.readOnlyMcpDeny.length, 30);
  assert.equal(new Set(v2.readOnlyMcpDeny).size, 30);
  assert.ok(v2.readOnlyMcpDeny.every((name) =>
    /^scopegrain_[a-z0-9_]+$/.test(name)));
  assert.equal(v2.readOnlyAgentFrontmatter.includes('action: edit'), true);
  assert.equal(v2.readOnlyAgentFrontmatter.includes('action: shell'), true);
  assert.equal(v2.readOnlyAgentFrontmatter.includes('action: subagent'), true);
});
