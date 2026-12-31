// SPDX-License-Identifier: Apache-2.0
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mcpParityForProfile } from '../src/core/mcp-parity.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

test('mcpParity reports discovery mode per profile', () => {
  const full = mcpParityForProfile('full');
  assert.equal(full.discovery.mode, 'direct');
  assert.equal(full.discovery.tool, null);
  const core = mcpParityForProfile('core');
  assert.equal(core.discovery.mode, 'progressive');
  assert.equal(core.discovery.tool, 'scopegrain_find_tool');
  assert.match(core.discovery.activateArgument, /activate:true/);
});

test('Code Mode and measured profile costs are documented ES/EN', () => {
  for (const rel of ['docs/mcp.md', 'docs/en/mcp.md']) {
    const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.match(text, /Code Mode/);
    assert.match(text, /codemode/);
    assert.match(text, /26/);
    assert.match(text, /79/);
  }
  const manual = fs.readFileSync(path.join(ROOT, 'templates/agent-manual.md'), 'utf8');
  assert.match(manual, /26-tool/);
  assert.match(manual, /Code Mode/);
  assert.match(manual, /discovery/);
});
