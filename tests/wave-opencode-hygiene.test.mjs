// SPDX-License-Identifier: Apache-2.0
// A-01/A-11: doctor detects applied OpenCode read-only agents whose deny list
// is stale against policy readOnlyMcpDeny; generated ECC instructions state
// the real project-local MCP activation.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { applyActivation } from '../src/hosts/activation.mjs';
import { opencodeEccInstructions } from '../src/hosts/opencode-ecc.mjs';
import { runDoctor } from '../src/core/doctor.mjs';
import {
  cleanup, writeFile,
} from './helpers.mjs';
import {
  bootstrappedMiniCtx, destroyLifecycleInstall, lifecycleInstallRoot,
} from './helpers/lifecycle-fixture.mjs';

after(() => destroyLifecycleInstall());

function fixture() {
  const { dir, ctx } = bootstrappedMiniCtx({
    name: 'opencode-hygiene', locale: 'es', hosts: ['opencode'],
    paths: {
      plans: '.scopegrain/plans', tasks: '.scopegrain/tasks',
      reports: '.scopegrain/reports', research: '.scopegrain/research',
      decisions: '.scopegrain/decisions', memory: '.scopegrain/memory',
      state: '.scopegrain/state',
    },
  });
  return { dir, ctx, installRoot: lifecycleInstallRoot() };
}

const checkOf = (report) =>
  report.checks.find((c) => c.name === 'opencode-readonly-agents');

test('A-01: doctor passes fresh OpenCode read-only agents and catches stale deny',
  () => {
    const f = fixture();
    try {
      let report = runDoctor(f.ctx, { installRoot: f.installRoot });
      let check = checkOf(report);
      assert.equal(check.ok, true, check.detail);
      assert.equal(check.checked, 0);

      applyActivation(f.ctx, { host: 'opencode', installRoot: f.installRoot });
      report = runDoctor(f.ctx, { installRoot: f.installRoot });
      check = checkOf(report);
      assert.equal(check.ok, true, check.detail);
      assert.ok(check.checked > 0);
      assert.equal(check.expectedDeny, 30);

      // Simulate the stale applied agent: old frontmatter only denies
      // edit/shell/subagent, missing all 30 policy MCP actions.
      const rel = '.opencode/agents/scopegrain-reviewer.md';
      const abs = path.join(f.dir, ...rel.split('/'));
      const original = fs.readFileSync(abs, 'utf8');
      const staleFm = '---\nname: "scopegrain-reviewer"\n'
        + 'description: "stale"\nmode: subagent\npermissions:\n'
        + '  - action: edit\n    resource: "*"\n    effect: deny\n'
        + '  - action: shell\n    resource: "*"\n    effect: deny\n'
        + '  - action: subagent\n    resource: "*"\n    effect: deny\n'
        + '---\nbody\n';
      assert.notEqual(original, staleFm);
      writeFile(f.dir, rel, staleFm);
      report = runDoctor(f.ctx, { installRoot: f.installRoot });
      check = checkOf(report);
      assert.equal(check.ok, false);
      assert.ok(check.stale.some((s) => s.id === 'reviewer'
        && s.missing.length === 30));
      assert.match(check.detail, /read-only agent\(s\) stale/);
      assert.match(check.fix, /host activate --project \. --host opencode --apply/);
    } finally { cleanup(f.dir); }
  });

test('A-01: fresh generated reviewer ships the deny list (policy render)', () => {
  const f = fixture();
  try {
    applyActivation(f.ctx, { host: 'opencode', installRoot: f.installRoot });
    const check = checkOf(runDoctor(f.ctx, { installRoot: f.installRoot }));
    assert.equal(check.ok, true, check.detail);
    assert.equal(check.stale, undefined);
  } finally { cleanup(f.dir); }
});

test('A-11: OpenCode ECC instructions describe project-local MCP activation',
  () => {
    const text = opencodeEccInstructions('.scopegrain/');
    assert.match(text, /\.opencode\/opencode\.json/);
    assert.match(text, /host activate --host opencode/);
    assert.match(text, /mcp\.servers\.scopegrain/);
    assert.match(text, /never auto-applied and never required for MCP/);
    assert.ok(!/MCP stays a manual merge/.test(text),
      'must not contradict the automated project-local MCP config');
  });
