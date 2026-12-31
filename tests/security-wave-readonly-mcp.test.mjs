// SPDX-License-Identifier: Apache-2.0
// Task 9789c4ee (H-06) + bea94fc5 least-privilege MCP: the OpenCode V2
// read-only role must deny every mutating Scopegrain MCP tool in addition
// to edit/shell/subagent, while keeping read-only MCP tools, network tools
// and unknown third-party MCP tools explicitly declared (not claimed safe).
// The effective permission table is parsed from the generated reviewer
// agent and pinned; server write annotations are checked against policy.
// OpenCode v2.7 evaluates MCP tools under the server-prefixed action
// `scopegrain_<tool>` (for tool `scopegrain_note_create`:
// `scopegrain_scopegrain_note_create`), verified live in a disposable
// fixture; the unprefixed rule matched nothing and let the write tool run.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderNativeAdapters } from '../src/hosts/native.mjs';
import { applyActivation } from '../src/hosts/activation.mjs';
import { createConfig } from '../src/core/config.mjs';
import {
  DEFAULT_ANSWERS, cleanup, makeTempDir,
} from './helpers.mjs';
import {
  destroyLifecycleInstall, lifecycleInstallRoot,
} from './helpers/lifecycle-fixture.mjs';

after(() => destroyLifecycleInstall());

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));

function parsePermissions(frontmatter) {
  const rules = [];
  let current = null;
  for (const raw of frontmatter.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('- action:')) {
      current = { action: line.slice('- action:'.length).trim() };
      rules.push(current);
    } else if (current && line.startsWith('resource:')) {
      current.resource = line.slice('resource:'.length).trim()
        .replace(/^"|"$/g, '');
    } else if (current && line.startsWith('effect:')) {
      current.effect = line.slice('effect:'.length).trim();
    }
  }
  return rules;
}

function effectiveEffect(rules, action) {
  let effect = 'allow'; // inherited host base policy * -> allow
  for (const rule of rules) {
    if (rule.action === action || rule.action === '*') {
      if (rule.resource === '*' || rule.resource === action) {
        effect = rule.effect;
      }
    }
  }
  return effect;
}

function serverWriteTools() {
  const text = fs.readFileSync(
    path.join(REPO_ROOT, 'src', 'mcp', 'server.mjs'), 'utf8');
  const ms = [...text.matchAll(/name:\s*'(scopegrain_[^']+)'/g)];
  const names = [];
  for (let i = 0; i < ms.length; i += 1) {
    const start = ms[i].index;
    const end = i + 1 < ms.length ? ms[i + 1].index : text.length;
    const chunk = text.slice(start, end);
    const ann = /annotations:\s*(WRITE_LOCAL|WRITE_DISCARD)/.exec(chunk);
    if (ann) names.push(ms[i][1]);
  }
  return names.sort();
}

function opencodeReviewer() {
  const dir = makeTempDir('ro-mcp');
  const config = createConfig(dir,
    { ...DEFAULT_ANSWERS, hosts: ['opencode'] }, {});
  const { files } = renderNativeAdapters(config, {
    configRel: '.scopegrain/config.json',
    projectRoot: dir,
    installRoot: lifecycleInstallRoot(),
  });
  const agent = files.find((f) => f.rel.endsWith(
    '/opencode/v2/.opencode/agents/scopegrain-reviewer.md'));
  assert.ok(agent, 'opencode read-only reviewer bridge must be emitted');
  const fm = agent.content.toString('utf8').split(/^---$/m)[1];
  return { dir, frontmatter: fm, rules: parsePermissions(fm) };
}

test('opencode read-only effective table denies edit/shell/subagent and every mutating MCP tool', () => {
  const { dir, rules } = opencodeReviewer();
  try {
    const policy = JSON.parse(fs.readFileSync(
      path.join(REPO_ROOT, 'policy', 'native-variants.json'), 'utf8'));
    const oc = policy.hosts.opencode.find((v) => v.id === 'v2');
    const deny = [...oc.readOnlyMcpDeny].sort();
    // OpenCode v2.7 names MCP permission actions with the MCP server prefix:
    // server `scopegrain` + tool `scopegrain_note_create` is evaluated as
    // `scopegrain_scopegrain_note_create` (observed live). The policy list must
    // carry that real action name for every server WRITE tool.
    assert.deepEqual(deny,
      serverWriteTools().map((t) => `scopegrain_${t}`).sort(),
      'policy deny list must cover exactly the server WRITE annotations');

    for (const action of ['edit', 'shell', 'subagent', ...deny]) {
      assert.equal(effectiveEffect(rules, action), 'deny', action);
    }
    // Read-only MCP tools remain available (inherited allow), using the same
    // live `scopegrain_` server prefix.
    for (const action of [
      'scopegrain_scopegrain_status', 'scopegrain_scopegrain_context',
      'scopegrain_scopegrain_list_tasks', 'scopegrain_scopegrain_get_task',
      'scopegrain_scopegrain_memory_read', 'scopegrain_scopegrain_skills_search',
      'scopegrain_scopegrain_workflow_packet', 'scopegrain_scopegrain_verify_list',
    ]) {
      assert.equal(effectiveEffect(rules, action), 'allow', action);
    }

    // Declared limits (documented in docs/native-hosts.md): these are NOT
    // denied by the read-only profile and must not be presented as isolated.
    for (const action of ['webfetch', 'websearch', 'skill', 'todowrite',
      'third_party_write_tool']) {
      assert.equal(effectiveEffect(rules, action), 'allow',
        `${action} remains inherited-allow by declared contract`);
    }
    // Exact denied set (no accidental widening from a partial edit).
    const deniedActions = [...new Set(rules
      .filter((r) => r.effect === 'deny' && r.action !== '*')
      .map((r) => r.action))].sort();
    assert.deepEqual(deniedActions,
      ['edit', 'shell', 'subagent', ...deny].sort());
  } finally { cleanup(dir); }
});

test('normal OpenCode agents keep inherited allow and receive no read-only denies', () => {
  const dir = makeTempDir('ro-mcp-normal');
  try {
    const config = createConfig(dir,
      { ...DEFAULT_ANSWERS, hosts: ['opencode'] }, {});
    // Use the real install catalog so non-read-only agents are rendered too;
    // the minimal lifecycle fixture only carries the seven read-only roles.
    const { files } = renderNativeAdapters(config, {
      configRel: '.scopegrain/config.json',
      projectRoot: dir,
      installRoot: REPO_ROOT,
    });
    const readOnly = JSON.parse(fs.readFileSync(
      path.join(REPO_ROOT, 'policy', 'native-adapters.json'), 'utf8'))
      .readOnlyAgentIds;
    const agents = files.filter((f) => f.rel.endsWith('.md')
      && f.rel.includes('/opencode/v2/.opencode/agents/scopegrain-'));
    const normal = agents.filter((f) => {
      const base = f.rel.split('/').pop();
      return !readOnly.some((id) => base === `scopegrain-${id}.md`);
    });
    assert.ok(normal.length > 0, 'normal OpenCode role agents must exist');
    for (const agent of normal) {
      const text = agent.content.toString('utf8');
      assert.ok(!text.includes('scopegrain_scopegrain_'), agent.rel);
      assert.ok(!/^\s+- action: edit$/m.test(text), agent.rel);
    }
  } finally { cleanup(dir); }
});

test('every rendered and activated read-only agent carries the 30 MCP deny rules (A-01)', () => {
  const project = makeTempDir('ro-mcp-act-proj');
  try {
    const installRoot = lifecycleInstallRoot();
    const config = createConfig(project,
      { ...DEFAULT_ANSWERS, hosts: ['opencode'] }, {});
    const policy = JSON.parse(fs.readFileSync(
      path.join(REPO_ROOT, 'policy', 'native-variants.json'), 'utf8'));
    const deny = policy.hosts.opencode
      .find((v) => v.id === 'v2').readOnlyMcpDeny;
    const readOnlyIds = JSON.parse(fs.readFileSync(
      path.join(REPO_ROOT, 'policy', 'native-adapters.json'), 'utf8'))
      .readOnlyAgentIds;
    assert.ok(readOnlyIds.length >= 1);
    const { files } = renderNativeAdapters(config, {
      configRel: '.scopegrain/config.json',
      projectRoot: project,
      installRoot,
    });
    for (const id of readOnlyIds) {
      const agent = files.find((f) => f.rel.endsWith(
        `/opencode/v2/.opencode/agents/scopegrain-${id}.md`));
      assert.ok(agent, `rendered read-only agent ${id} must exist`);
      const text = agent.content.toString('utf8');
      for (const action of deny) {
        assert.ok(text.includes(`- action: ${action}\n`),
          `${id} must deny ${action}`);
      }
      // The same agent also carries the three base denies.
      for (const action of ['edit', 'shell', 'subagent']) {
        assert.ok(text.includes(`- action: ${action}\n`), `${id}: ${action}`);
      }
    }
    applyActivation({ projectRoot: project,
      configPath: '.scopegrain/config.json', config },
    { host: 'opencode', installRoot });
    for (const id of readOnlyIds) {
      const applied = fs.readFileSync(path.join(
        project, '.opencode', 'agents', `scopegrain-${id}.md`), 'utf8');
      for (const action of deny) {
        assert.ok(applied.includes(`- action: ${action}\n`),
          `activated ${id} must deny ${action}`);
      }
    }
  } finally {
    cleanup(project);
  }
});

test('malformed readOnlyMcpDeny policy fails closed (no wildcard/empty entries)', () => {
  const dir = makeTempDir('ro-mcp-install');
  try {
    const root = lifecycleInstallRoot();
    fs.cpSync(root, dir, { recursive: true });
    const file = path.join(dir, 'policy', 'native-variants.json');
    const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
    doc.hosts.opencode[0].readOnlyMcpDeny = ['scopegrain_*'];
    fs.writeFileSync(file, JSON.stringify(doc, null, 2));

    const project = makeTempDir('ro-mcp-proj');
    try {
      const config = createConfig(project,
        { ...DEFAULT_ANSWERS, hosts: ['opencode'] }, {});
      assert.throws(() => renderNativeAdapters(config, {
        configRel: '.scopegrain/config.json',
        projectRoot: project,
        installRoot: dir,
      }), (e) => e.code === 'POLICY_MALFORMED');
    } finally { cleanup(project); }
  } finally { cleanup(dir); }
});
