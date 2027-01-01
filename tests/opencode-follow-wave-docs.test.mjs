// SPDX-License-Identifier: Apache-2.0
// Task c4e3e208 (docs/render verification slice): the OpenCode guide,
// quickstart/onboarding/README references, MCP fragment documentation and
// current render output agree: `.opencode/opencode.json` is active with
// `disabled:false` and no `--tools` (default full profile stays unchanged),
// the root `opencode.jsonc` remains a manual-merge target, and the generated
// `integrations/opencode-mcp.json` fragment stays `disabled:true` without
// `--tools`. The guide documents the local verification commands and the
// curation selector.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareActivation } from '../src/hosts/activation.mjs';
import { renderNativeAdapters } from '../src/hosts/native.mjs';
import { renderAdapters } from '../src/hosts/render.mjs';
import { loadCatalog } from '../src/core/catalog.mjs';
import { COMMAND_SPECS } from '../src/cli/surface.mjs';
import {
  bootstrappedMiniCtx, destroyLifecycleInstall, lifecycleInstallRoot,
} from './helpers/lifecycle-fixture.mjs';

after(() => destroyLifecycleInstall());

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const readDoc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function opencodeFixture() {
  return bootstrappedMiniCtx({
    name: 'oc-docs', locale: 'es', hosts: ['opencode'],
    paths: {
      plans: '.scopegrain/plans', tasks: '.scopegrain/tasks',
      reports: '.scopegrain/reports', research: '.scopegrain/research',
      decisions: '.scopegrain/decisions', memory: '.scopegrain/memory',
      state: '.scopegrain/state',
    },
  });
}

test('render output: active project config and manual fragment stay as documented',
  () => {
    const f = opencodeFixture();
    try {
      // The activation plan exposes the generated project config and the
      // manual-merge root fragment.
      const plan = prepareActivation(f.ctx, {
        host: 'opencode', installRoot: lifecycleInstallRoot(),
      });
      const active = plan.files.find(
        (x) => x.rel === '.opencode/opencode.json');
      assert.ok(active, 'activation must generate .opencode/opencode.json');
      assert.equal(active.action, 'create');
      assert.equal(active.source,
        '.scopegrain/integrations/native/opencode/.opencode/opencode.json');

      // Render in memory so the check does not depend on ignored
      // project-local generated state absent from a clean clone.
      const installRoot = lifecycleInstallRoot();
      const catalog = loadCatalog({ installRoot });
      const { files: renderedFiles } = renderNativeAdapters(f.ctx.config, {
        configRel: f.ctx.configPath,
        projectRoot: f.ctx.projectRoot,
        installRoot,
        catalog,
      });
      const bySuffix = (suffix) => {
        const hit = renderedFiles.find((x) => x.rel.endsWith(suffix));
        assert.ok(hit, `renderer must emit ${suffix}`);
        return JSON.parse(hit.content);
      };
      const projectDoc = bySuffix('native/opencode/.opencode/opencode.json');
      assert.equal(projectDoc.$schema, 'https://opencode.ai/config.json');
      const server = projectDoc.mcp.servers.scopegrain;
      assert.equal(server.type, 'local');
      assert.equal(server.disabled, false);
      assert.ok(!server.command.includes('--tools'),
        'default profile must stay full with no --tools injection');
      assert.ok(server.command.includes('--project'));
      assert.ok(server.command.includes('--config'));

      // Root opencode.jsonc is never written; only a skipped manual merge.
      assert.ok(plan.skipped.some((s) => s.destination === 'opencode.jsonc'),
        'root opencode.jsonc must remain a manual-merge target');
      assert.ok(!plan.files.some((x) => x.rel === 'opencode.jsonc'));

      // The generated fragment source (renderer output) is disabled:true
      // and also does not inject --tools.
      const fragmentFile = renderAdapters(f.ctx.config, {
        projectRoot: f.ctx.projectRoot,
        configPath: path.resolve(f.ctx.projectRoot, f.ctx.configPath),
        serverPath: path.join(ROOT, 'bin', 'scopegrain.mjs'),
      }).files.find((x) => x.relativePath === 'integrations/opencode-mcp.json');
      assert.ok(fragmentFile, 'renderAdapters must emit integrations/opencode-mcp.json');
      const fragment = JSON.parse(fragmentFile.content);
      assert.equal(fragment.mcp.servers.scopegrain.disabled, true);
      assert.ok(!fragment.mcp.servers.scopegrain.command.includes('--tools'));

      // The rendered native source matches the same shape.
      const rendered = bySuffix('native/opencode/.opencode/opencode.json');
      assert.equal(rendered.mcp.servers.scopegrain.disabled, false);
      assert.ok(!rendered.mcp.servers.scopegrain.command.includes('--tools'));
    } finally {
      fs.rmSync(f.dir, { recursive: true, force: true });
    }
  });

test('OpenCode guide ES/EN document current render, verification and limits',
  () => {
    for (const rel of ['docs/opencode-quickstart.md',
      'docs/en/opencode-quickstart.md']) {
      const doc = readDoc(rel);
      for (const needle of [
        '.opencode/opencode.json', 'disabled: false',
        '.scopegrain/integrations/opencode-mcp.json', 'disabled: true',
        'opencode.jsonc',
        '--tools core', '26 tools', '79 tools',
        'opencode debug config', 'opencode debug agents', 'opencode mcp list',
        'scripts/opencode-smoke.mjs', 'opencode-readonly-agents',
        'opencode-gate', 'hostGates.opencode', '--gate-only --apply',
        '--entry', 'notifications/tools/list_changed',
        'permission.evaluate', 'execute.before',
      ]) {
        assert.ok(doc.includes(needle), `${rel} omits ${needle}`);
      }
      assert.ok(!doc.includes('scopegrain_task_show'),
        `${rel} cites nonexistent scopegrain_task_show`);
    }
  });

test('README, quickstart and onboarding links describe project-local MCP config',
  () => {
    for (const [rel, needle] of [
      ['README.md', '.opencode/opencode.json'],
      ['README.en.md', '.opencode/opencode.json'],
      ['docs/quickstart.md', '.opencode/opencode.json'],
      ['docs/en/quickstart.md', '.opencode/opencode.json'],
      ['docs/onboarding.md', '.opencode/opencode.json'],
      ['docs/en/onboarding.md', '.opencode/opencode.json'],
    ]) {
      assert.ok(readDoc(rel).includes(needle), `${rel} omits ${needle}`);
    }
    // Stale absolute claims that activation never configures MCP are gone.
    for (const rel of ['docs/onboarding.md', 'docs/en/onboarding.md']) {
      const doc = readDoc(rel);
      assert.ok(!/no\*\* (?:fusiona|merge) el MCP|does \*\*not\*\* merge the MCP/.test(doc),
        `${rel} still claims the MCP is never merged`);
    }
  });

test('mcp docs ES/EN match fragment/profile render facts', () => {
    for (const rel of ['docs/mcp.md', 'docs/en/mcp.md']) {
      const doc = readDoc(rel);
      for (const needle of ['opencode-mcp.json', '.opencode/opencode.json',
        '--tools core', '79 tools', 'opencode-quickstart.md']) {
        assert.ok(doc.includes(needle), `${rel} omits ${needle}`);
      }
    }
  });

test('guide commands use flags that exist on the current CLI surface', () => {
    const quick = readDoc('docs/opencode-quickstart.md').replace(/\s+/g, ' ');
    for (const [cmd, verb, flag] of [
      ['init --project . --defaults --install-hooks --apply', 'init',
        '--install-hooks'],
      ['host activate --project . --host opencode --apply', 'host activate',
        '--host'],
      ['host activate --project . --host opencode --gate-only --apply',
        'host activate', '--gate-only'],
      ['host activate --project . --host opencode --entry workflow-status',
        'host activate', '--entry'],
      ['task create --project . --input task.json --apply', 'task create',
        '--input'],
    ]) {
      assert.ok(quick.includes(cmd), `guide omits command ${cmd}`);
      assert.ok(COMMAND_SPECS[verb]?.flags.includes(flag),
        `CLI surface lacks ${flag} on ${verb}`);
    }
  });
