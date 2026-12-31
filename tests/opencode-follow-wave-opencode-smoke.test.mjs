// SPDX-License-Identifier: Apache-2.0
// Task 762721ec: reproducible local OpenCode smoke. The MCP stdio core ->
// find_tool -> tools/list_changed path is deterministic and always runs; the
// live OpenCode portion (debug config merge, mcp list, debug agents/deny
// table) runs against the installed opencode v2.6/v2.7 binary and skips when
// the host CLI is unavailable or another version.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { bootstrappedMiniCtx, cleanup } from './helpers.mjs';
import {
  mcpCoreSmoke, opencodeVersion, resolveOpencode,
} from '../scripts/opencode-smoke.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SCRIPT = path.join(ROOT, 'scripts', 'opencode-smoke.mjs');

test('smoke: core stdio MCP activates a tool and emits tools/list_changed',
  async () => {
    const { dir } = bootstrappedMiniCtx();
    try {
      const result = await mcpCoreSmoke(dir);
      assert.equal(result.ok, true, JSON.stringify(result));
      assert.equal(result.toolsBefore, 26);
      assert.equal(result.toolsAfter, 27);
      assert.equal(result.listChangedCapability, true);
      assert.equal(result.findToolActivated, true);
      assert.equal(result.notificationToolsListChanged, true);
    } finally {
      cleanup(dir);
    }
  }, { timeout: 120_000 });

test('smoke: live opencode v2.6/v2.7 config merge, agents and MCP', (t) => {
  const version = opencodeVersion();
  if (!version.available) {
    t.skip(`opencode CLI unavailable: ${version.error}`);
    return;
  }
  if (!/^opencode v2\.(6|7)\./.test(version.version)) {
    t.skip(`opencode version outside v2.6/v2.7 smoke range: ${version.version}`);
    return;
  }
  const res = spawnSync(resolveOpencode(), ['--version'], { encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  const run = spawnSync(process.execPath, [SCRIPT, '--project', ROOT], {
    encoding: 'utf8', timeout: 120_000, windowsHide: true,
  });
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  const report = JSON.parse(run.stdout);
  assert.equal(report.ok, true);
  assert.equal(report.opencode.available, true);
  assert.match(report.opencode.version, /^opencode v2\.(6|7)\./);
  // Merge of .opencode/opencode.json + opencode.jsonc in a fixture.
  assert.equal(report.configMerge.ok, true, JSON.stringify(report.configMerge));
  assert.ok(report.configMerge.sources.includes('.opencode/opencode.json'));
  assert.ok(report.configMerge.sources.includes('opencode.jsonc'));
  assert.equal(report.configMerge.listedProjectJson, true);
  assert.equal(report.configMerge.listedRootJsonc, true);
  // Project: merged config + connected scopegrain + read-only agents.
  const ps = report.projectSmoke;
  assert.equal(ps.ok, true, JSON.stringify(ps));
  assert.equal(ps.config.projectSourcesLoaded, true);
  assert.ok(ps.config.mergedServers.includes('scopegrain'));
  assert.equal(ps.mcp.connected, true);
  assert.equal(ps.agents.total > 0, true);
  assert.equal(ps.agents.missingAgents.length, 0);
  assert.deepEqual(ps.agents.staleAgents, []);
  assert.equal(ps.agents.denyActionsPerAgent, 30);
  assert.equal(ps.agents.readOnlyChecked >= 7, true);
  // Honest boundary: hooks are not fired without a model session.
  assert.equal(ps.hooks.livePermissionEvaluate, 'not-exercised');
  assert.match(ps.hooks.reason, /live model session/);
  // The smoke script exists and is tracked under scripts/.
  assert.ok(fs.existsSync(SCRIPT));
}, { timeout: 180_000 });
