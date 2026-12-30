// SPDX-License-Identifier: Apache-2.0
// CLI context fallback reports the same mcpParity contract as the MCP tool so
// a session without MCP knows which capabilities remain CLI-only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../src/cli.mjs';
import { bootstrappedCtx, cleanup, fakeIO } from './helpers.mjs';

test('CLI context includes mcpParity with cliOnly entries', async () => {
  const { dir } = bootstrappedCtx();
  try {
    const io = fakeIO();
    const code = await run(
      ['context', '--project', dir, '--no-vantadb', '--no-structure'], io);
    assert.equal(code, 0);
    const packet = JSON.parse(io.out.stdout[io.out.stdout.length - 1]);
    assert.equal(packet.mcpParity.profile, 'full');
    assert.equal(packet.mcpParity.fullTaskFlowViaMcp, true);
    assert.equal(packet.mcpParity.shellFallbackRequired, true);
    assert.ok(Array.isArray(packet.mcpParity.cliOnly));
    assert.ok(packet.mcpParity.cliOnly.some((e) => e.capability === 'plan create'));
  } finally { cleanup(dir); }
});
