#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Task 762721ec: reproducible local smoke for OpenCode V2 without network or
// model calls. It exercises what can be verified against the real binary and
// local MCP server:
//   1. `opencode debug config` + `opencode mcp list` in a temp fixture with
//      BOTH `.opencode/opencode.json` and root `opencode.jsonc`: the two
//      sources merge and both MCP servers are listed.
//   2. In the target project: `opencode debug config` loads project sources,
//      `opencode mcp list` reports the `scopegrain` server, and
//      `opencode debug agents` resolves the projected read-only agents with
//      the 30 `readOnlyMcpDeny` actions as effective deny rules.
//   3. Real stdio MCP handshake with `--tools core`: 26 tools, then
//      `scopegrain_find_tool` activates a non-core tool and the client
//      receives `notifications/tools/list_changed` and sees 27 tools.
//   4. Gate plugin/bridge installation state (doctor/context contract), and
//      the honest limit: permission.evaluate / execute.before need a model
//      turn, so live hook firing is not exercised here (covered by fixture
//      tests tests/opencode-gate-bypass-1fdebdcd.test.mjs and
//      tests/gate-channel.test.mjs).
// Usage: node scripts/opencode-smoke.mjs [--project DIR]
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js';
import { inspectOpencodeGate } from '../src/core/host-gates.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SERVER = path.join(ROOT, 'src', 'mcp', 'server.mjs');

function run(bin, args, cwd, timeout = 60_000) {
  return spawnSync(bin, args, {
    cwd, encoding: 'utf8', timeout, windowsHide: true,
  });
}

// npm installs a .cmd shim on Windows; spawnSync cannot execute it directly
// without a shell, so resolve the real executable behind the shim when
// possible and fall back to the shim name elsewhere.
function resolveOpencode() {
  if (process.platform !== 'win32') return 'opencode';
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!dir) continue;
    const cmd = path.join(dir, 'opencode.cmd');
    if (!fs.existsSync(cmd)) continue;
    const exe = path.join(dir, 'node_modules', '@opencode', 'cli', 'bin',
      'opencode.exe');
    if (fs.existsSync(exe)) return exe;
  }
  return 'opencode';
}

const OPENCODE = resolveOpencode();

function runOpencode(args, cwd, timeout = 60_000) {
  return run(OPENCODE, args, cwd, timeout);
}

function parseArgs(argv) {
  let project = process.cwd();
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--project' && argv[i + 1]) project = argv[++i];
  }
  return { project: path.resolve(project) };
}

function policyDenyList() {
  const policy = JSON.parse(fs.readFileSync(
    path.join(ROOT, 'policy', 'native-variants.json'), 'utf8'));
  return policy.hosts.opencode.find((v) => v.id === 'v2').readOnlyMcpDeny;
}

function readOnlyAgentIds() {
  const adapters = JSON.parse(fs.readFileSync(
    path.join(ROOT, 'policy', 'native-adapters.json'), 'utf8'));
  return adapters.readOnlyAgentIds;
}

function opencodeVersion() {
  const res = runOpencode(['--version'], process.cwd());
  if (res.error || res.status !== 0) {
    return { available: false, error: res.error?.code ?? `exit ${res.status}` };
  }
  return { available: true, version: res.stdout.trim() };
}

function mcpCoreSmoke(project) {
  return (async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [SERVER, '--project', project, '--config', '.scopegrain/config.json',
        '--tools', 'core'],
      stderr: 'pipe',
    });
    const client = new Client(
      { name: 'opencode-smoke', version: '0.0.0' }, { capabilities: {} });
    try {
      await client.connect(transport);
      const caps = client.getServerCapabilities();
      const before = (await client.listTools()).tools;
      const notified = new Promise((resolve) => {
        client.setNotificationHandler(ToolListChangedNotificationSchema,
          () => resolve(true));
      });
      const res = await client.callTool({
        name: 'scopegrain_find_tool',
        arguments: { name: 'scopegrain_metrics', activate: true },
      });
      const info = JSON.parse(res.content[0].text);
      const gotNotification = await Promise.race([
        notified, new Promise((r) => setTimeout(() => r(false), 5000)),
      ]);
      const after = (await client.listTools()).tools;
      return {
        ok: before.length === 26 && info.activated === true
          && gotNotification && after.length === 27
          && after.some((t) => t.name === 'scopegrain_metrics'),
        toolsBefore: before.length,
        toolsAfter: after.length,
        listChangedCapability: caps?.tools?.listChanged === true,
        findToolActivated: info.activated === true,
        findToolActivation: info.activation,
        notificationToolsListChanged: gotNotification,
      };
    } finally {
      await client.close().catch(() => {});
    }
  })();
}

function configMergeSmoke() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-opencode-merge-'));
  try {
    fs.mkdirSync(path.join(dir, '.opencode'), { recursive: true });
    const server = (name) => JSON.stringify({
      mcp: {
        servers: {
          [name]: {
            type: 'local', command: ['node', '-e', 'process.exit(0)'],
            disabled: true,
          },
        },
      },
    });
    fs.writeFileSync(path.join(dir, '.opencode', 'opencode.json'),
      server('smoke-project-json'));
    fs.writeFileSync(path.join(dir, 'opencode.jsonc'),
      server('smoke-root-jsonc'));
    const cfg = runOpencode(['debug', 'config'], dir);
    let sources = [];
    let sourceOk = false;
    try {
      const docs = JSON.parse(cfg.stdout);
      sources = docs
        .filter((d) => typeof d.path === 'string')
        .map((d) => path.relative(dir, d.path).replace(/\\/g, '/'));
      sourceOk = sources.includes('.opencode/opencode.json')
        && sources.includes('opencode.jsonc');
    } catch { sourceOk = false; }
    let listed = { status: 1, stdout: '', stderr: '' };
    let text = '';
    let listedAlpha = false;
    let listedBeta = false;
    // A fresh project directory can take a moment to appear in the host's
    // project service; retry until both merged servers are listed. The
    // budget stays bounded but must survive a loaded host (full-suite runs
    // execute six test files in parallel with this spawn-heavy smoke).
    for (let attempt = 0; attempt < 12 && !(listedAlpha && listedBeta);
      attempt += 1) {
      if (attempt > 0) {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 600);
      }
      listed = runOpencode(['mcp', 'list'], dir);
      text = `${listed.stdout}\n${listed.stderr}`;
      listedAlpha = /smoke-project-json\s+disabled/.test(text);
      listedBeta = /smoke-root-jsonc\s+disabled/.test(text);
    }
    return {
      ok: cfg.status === 0 && listed.status === 0 && sourceOk
        && listedAlpha && listedBeta,
      sources,
      listedProjectJson: listedAlpha,
      listedRootJsonc: listedBeta,
      mcpListExcerpt: text.split(/\r?\n/)
        .filter((line) => /smoke-/.test(line))
        .map((line) => line.trim()),
    };
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ }
  }
}

function projectOpencodeSmoke(project) {
  const cfg = runOpencode(['debug', 'config'], project);
  let configSources = [];
  let projectSourcesLoaded = false;
  let mergedServers = [];
  try {
    const docs = JSON.parse(cfg.stdout);
    const merged = new Map();
    for (const doc of docs) {
      if (typeof doc.path === 'string') {
        configSources.push(path.relative(project, doc.path)
          .replace(/\\/g, '/') || doc.path);
      }
      for (const [name, info] of Object.entries(
        doc.info?.mcp?.servers ?? {})) {
        merged.set(name, info);
      }
    }
    projectSourcesLoaded = configSources.some((s) =>
      s === 'opencode.jsonc' || s === 'opencode.json'
      || s.startsWith('.opencode/'));
    mergedServers = [...merged.keys()];
  } catch { /* unparsable output recorded below */ }

  const agentsRes = runOpencode(['debug', 'agents'], project);
  let agents = [];
  try { agents = JSON.parse(agentsRes.stdout); } catch { agents = []; }
  const deny = policyDenyList();
  const ids = readOnlyAgentIds();
  const agentNames = agents.map((a) => a.id);
  const missingAgents = ids.filter((id) => !agentNames.includes(`scopegrain-${id}`));
  const staleAgents = [];
  for (const id of ids) {
    const agent = agents.find((a) => a.id === `scopegrain-${id}`);
    if (!agent) continue;
    const denied = new Set(
      (agent.permissions ?? [])
        .filter((p) => p.effect === 'deny' && p.resource === '*')
        .map((p) => p.action));
    const missingDeny = [...deny, 'edit', 'shell', 'subagent']
      .filter((action) => !denied.has(action));
    if (agent.mode !== 'subagent' || missingDeny.length > 0) {
      staleAgents.push({ id: agent.id, mode: agent.mode,
        missingDeny: missingDeny.length, firstMissing: missingDeny[0] ?? null });
    }
  }

  const mcpList = runOpencode(['mcp', 'list'], project);
  const mcpText = `${mcpList.stdout}\n${mcpList.stderr}`;
  const scopegrainLine = mcpText.split(/\r?\n/)
    .find((line) => /\bscopegrain\b/.test(line) && !/opencode_console/.test(line))
    ?? null;
  const gate = inspectOpencodeGate(project);
  return {
    ok: cfg.status === 0 && projectSourcesLoaded
      && mergedServers.includes('scopegrain')
      && agentsRes.status === 0 && missingAgents.length === 0
      && staleAgents.length === 0
      && /connected/.test(scopegrainLine ?? ''),
    config: {
      status: cfg.status,
      projectSourcesLoaded,
      sources: configSources,
      mergedServers,
    },
    agents: {
      status: agentsRes.status,
      total: agents.length,
      scopegrainResolved: agentNames
        .filter((n) => String(n).startsWith('scopegrain-')).length,
      readOnlyChecked: ids.length - missingAgents.length,
      denyActionsPerAgent: deny.length,
      missingAgents,
      staleAgents,
    },
    mcp: {
      status: mcpList.status,
      scopegrainLine: scopegrainLine?.trim() ?? null,
      connected: /connected/.test(scopegrainLine ?? ''),
    },
    gate: {
      installed: gate.installed,
      status: gate.status,
      files: gate.files,
    },
    hooks: {
      livePermissionEvaluate: 'not-exercised',
      liveExecuteBefore: 'not-exercised',
      reason: 'permission.evaluate/execute.before need a live model session; '
        + 'no network/model in this smoke. Fixture coverage: '
        + 'tests/opencode-gate-bypass-1fdebdcd.test.mjs and tests/gate-channel.test.mjs.',
    },
  };
}

async function main() {
  const { project } = parseArgs(process.argv.slice(2));
  const report = {
    smoke: 'opencode-v2-local',
    generatedAt: new Date().toISOString(),
    node: process.version,
    project,
    opencode: opencodeVersion(),
    mcpCore: null,
    configMerge: null,
    projectSmoke: null,
  };
  report.mcpCore = await mcpCoreSmoke(project);
  if (report.opencode.available) {
    report.configMerge = configMergeSmoke();
    report.projectSmoke = projectOpencodeSmoke(project);
  }
  report.ok = Boolean(report.mcpCore?.ok)
    && (!report.opencode.available
      || (report.configMerge?.ok && report.projectSmoke?.ok));
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  process.exitCode = report.ok ? 0 : 1;
}

const invoked = process.argv[1]
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) {
  main().catch((error) => {
    process.stderr.write(`${error?.stack ?? error}\n`);
    process.exitCode = 1;
  });
}

export {
  configMergeSmoke, mcpCoreSmoke, opencodeVersion, projectOpencodeSmoke,
  resolveOpencode,
};
