// SPDX-License-Identifier: Apache-2.0
// Doctor cases: content comparison, templates check, warning propagation.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runDoctor as runDoctorImpl } from '../src/core/doctor.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { applyPlan, prepareInit } from '../src/core/bootstrap.mjs';
import { loadJournalPolicy, resetPolicyCaches } from '../src/core/policy.mjs';
import {
  VALID_ANSWERS, cleanup, exists, makeTempDir, writeFile, writeJson,
} from './helpers.mjs';
import {
  bootstrappedMiniCtx, destroyLifecycleInstall, lifecycleInstallRoot,
} from './helpers/lifecycle-fixture.mjs';

after(() => destroyLifecycleInstall());

// Most doctor assertions exercise state validation and generated-file
// comparison logic, not the size of the real resource catalog. The shared
// minimal installation carries the real templates/policies and every host
// adapter but only a tiny representative resource set, reducing a doctor
// pass from several seconds (real catalog scan + regeneration) to a fraction
// of a second.
function bootstrapped() {
  const { dir, ctx } = bootstrappedMiniCtx(VALID_ANSWERS);
  return { dir, ctx };
}

function doctor(ctx, opts = {}) {
  return runDoctorImpl(ctx, {
    installRoot: lifecycleInstallRoot(),
    ...opts,
  });
}

// Full-catalog fixture retained for the few integration assertions whose
// subject is the real installation itself (fresh ready state, documentation
// drift, MCP/viewer install detection).
function bootstrappedReal() {
  const dir = makeTempDir('doctor-real');
  applyPlan(dir, prepareInit({ projectRoot: dir, configRel: '.scopegrain/config.json',
    answers: VALID_ANSWERS }).files);
  const ctx = resolveContext({ project: dir });
  return { dir, ctx };
}

test('freshly initialized project reports ready', () => {
  const { dir, ctx } = bootstrappedReal();
  try {
    const report = runDoctorImpl(ctx);
    assert.equal(report.status, 'ready');
    assert.equal(report.changedDiscovery, false);
    assert.deepEqual(report.summary, {
      ok: report.checks.filter((c) => c.ok).length,
      warnings: 0, failures: 0,
    });
  } finally { cleanup(dir); }
});

test('hostless config: host checks pass as no hosts configured (283)', () => {
  const { dir, ctx } = bootstrappedMiniCtx({ ...VALID_ANSWERS, hosts: [] });
  try {
    const report = doctor(ctx);
    for (const name of ['host-fragments', 'host-cli']) {
      const check = report.checks.find((c) => c.name === name);
      assert.ok(check, `${name} check must exist`);
      assert.equal(check.ok, true, `${name}: ${check.detail}`);
      assert.equal(check.detail, 'no hosts configured');
    }
  } finally { cleanup(dir); }
});

test('persisted catalog preset: doctor stays ready and declares policy omissions (750)', () => {
  const dir = makeTempDir('doctor-preset');
  try {
    // Real installation + prepareInit so the pinned discovery fingerprint is
    // the post-init tree (a hand-built fixture would report it stale).
    applyPlan(dir, prepareInit({
      projectRoot: dir, configRel: '.scopegrain/config.json',
      answers: { ...VALID_ANSWERS, hosts: ['claude'],
        catalog: { selection: { profile: 'minimal' } } },
    }).files);
    const report = runDoctorImpl(resolveContext({ project: dir }));
    assert.equal(report.status, 'ready',
      report.checks.filter((c) => !c.ok).map((c) => `${c.name}: ${c.detail}`).join('\n'));
    assert.equal(report.upgradeAvailable, false);
    assert.ok(!report.checks.some((c) => c.name === 'upgrade' && !c.ok),
      'a minimal snapshot must not be reported as a perpetual upgrade');
    // The workspace mounts no agent, but the installation policy still
    // declares its read-only ids: omission is declared, never silent.
    const hostFragments = report.checks.find((c) => c.name === 'host-fragments');
    assert.equal(hostFragments.ok, true);
    assert.ok((hostFragments.readOnlyOmitted ?? []).length > 0,
      'read-only policy ids absent from the workspace are declared');
    assert.match(hostFragments.detail, /read-only agent\(s\) not mounted/);
  } finally { cleanup(dir); }
});

test('corrupt or divergent integration fragment is needs-attention', () => {
  const { dir, ctx } = bootstrapped();
  try {
    writeFile(dir, '.scopegrain/integrations/claude-mcp.json', '{corrupt');
    const report = doctor(ctx);
    assert.equal(report.status, 'needs-attention');
    assert.ok(report.warnings.some((w) => w.includes('claude-mcp.json')));
    assert.ok(report.summary.failures >= 1);
    assert.equal(report.summary.warnings,
      report.warnings.length - report.summary.failures);
  } finally { cleanup(dir); }
});

test('changed manifest fingerprint is reported', () => {
  const { dir, ctx } = bootstrapped();
  try {
    writeJson(dir, 'package.json', { name: 'new', scripts: { test: 't' } });
    const report = doctor(ctx);
    assert.equal(report.changedDiscovery, true);
    assert.ok(report.warnings.some((w) => w.includes('fingerprint')));
    // Advisory-only warnings: status demands attention with zero failures.
    assert.equal(report.summary.failures, 0);
    assert.ok(report.summary.warnings >= 1);
  } finally { cleanup(dir); }
});

test('adding a lockfile after init changes fingerprint presence', () => {
  // The manifest must exist BEFORE bootstrap; re-init on a changed manifest
  // is an explicit conflict, so lockfile presence is what varies here.
  const dir = makeTempDir('doctor-lock');
  try {
    writeJson(dir, 'package.json', { name: 'x', scripts: { test: 't' } });
    applyPlan(dir, prepareInit({ projectRoot: dir, configRel: '.scopegrain/config.json',
      answers: VALID_ANSWERS }).files);
    const ctx = resolveContext({ project: dir });
    assert.equal(runDoctorImpl(ctx).changedDiscovery, false);
    writeFile(dir, 'package-lock.json', '{}');
    assert.equal(runDoctorImpl(ctx).changedDiscovery, true);
  } finally { cleanup(dir); }
});

test('missing or corrupt discovery.json is needs-attention, never repaired', () => {
  const { dir, ctx } = bootstrapped();
  try {
    fs.rmSync(path.join(dir, '.scopegrain', 'discovery.json'));
    assert.equal(doctor(ctx).status, 'needs-attention');
    assert.ok(doctor(ctx).warnings.some((w) => w.startsWith('discovery')));
    assert.ok(!exists(dir, '.scopegrain/discovery.json')); // doctor never writes
    writeFile(dir, '.scopegrain/discovery.json', '{corrupt');
    const report = doctor(ctx);
    assert.equal(report.status, 'needs-attention');
    assert.ok(report.warnings.some((w) => w.includes('malformed JSON')));
    for (const raw of ['null', '[]', '"record"', 'false', '1']) {
      writeFile(dir, '.scopegrain/discovery.json', raw);
      assert.equal(doctor(ctx).status, 'needs-attention');
    }
    // Fingerprint mismatch also surfaces.
    writeFile(dir, '.scopegrain/discovery.json',
      JSON.stringify({ schemaVersion: 1, fingerprint: 'different' }));
    const r2 = doctor(ctx);
    assert.ok(r2.warnings.some((w) => w.includes('fingerprint')));
  } finally { cleanup(dir); }
});

test('failing checks carry a fix hint naming the repair', () => {
  const { dir, ctx } = bootstrapped();
  try {
    fs.rmSync(path.join(dir, '.scopegrain', 'discovery.json'));
    writeFile(dir, '.scopegrain/state/sessions/abc.json', '[]');
    const report = doctor(ctx);
    const failing = report.checks.filter((c) => !c.ok);
    assert.ok(failing.length >= 2, 'expected at least two failing checks');
    for (const c of failing) {
      assert.ok(typeof c.fix === 'string' && c.fix.length > 0,
        `check ${c.name} must name its repair`);
    }
    // A missing discovery file points at update; a fingerprint
    // mismatch points at re-init instead.
    const disc = failing.find((c) => c.name === 'discovery');
    assert.ok(disc.fix.includes('update'));
    writeFile(dir, '.scopegrain/discovery.json',
      JSON.stringify({ schemaVersion: 1, fingerprint: 'different' }));
    const r2 = doctor(ctx);
    const disc2 = r2.checks.find(
      (c) => c.name === 'discovery' && !c.ok);
    assert.ok(disc2.fix.includes('init'));
  } finally { cleanup(dir); }
});

test('operational checks: malformed worklog line fails', () => {
  const { dir, ctx } = bootstrapped();
  try {
    writeFile(dir, '.scopegrain/memory/progress.jsonl',
      '{"ok":true}\nnot-json\n');
    const report = doctor(ctx);
    assert.equal(report.status, 'needs-attention');
    assert.ok(report.warnings.some(
      (w) => w.startsWith('worklogs') && w.includes('progress.jsonl')));
  } finally { cleanup(dir); }
});

test('operational checks: malformed verify store fails', () => {
  const { dir, ctx } = bootstrapped();
  try {
    writeFile(dir, '.scopegrain/state/verify-commands.json', '{corrupt');
    const report = doctor(ctx);
    assert.equal(report.status, 'needs-attention');
    assert.ok(report.warnings.some((w) => w.startsWith('verify-store')));
  } finally { cleanup(dir); }
});

test('operational checks: malformed session record fails', () => {
  const { dir, ctx } = bootstrapped();
  try {
    writeFile(dir, '.scopegrain/state/sessions/abc.json', '[]');
    const report = doctor(ctx);
    assert.equal(report.status, 'needs-attention');
    assert.ok(report.warnings.some((w) => w.startsWith('sessions')));
  } finally { cleanup(dir); }
});

test('operational checks: malformed journal outbox entry fails', () => {
  const { dir, ctx } = bootstrapped();
  try {
    writeFile(dir, '.scopegrain/state/journal/outbox/x.json', 'oops');
    const report = doctor(ctx);
    assert.equal(report.status, 'needs-attention');
    assert.ok(report.warnings.some(
      (w) => w.startsWith('journal-internals')));
  } finally { cleanup(dir); }
});

test('operational checks: legacy head without pendingOperations still reports pendings and age', () => {
  const { dir, ctx } = bootstrapped();
  try {
    writeJson(dir, '.scopegrain/state/journal/head.json',
      { schemaVersion: 1, lastSequence: 1, activeOperation: null });
    const idxName = '123e4567-e89b-42d3-a456-000000000001.json';
    writeJson(dir, `.scopegrain/state/journal/outbox/${idxName}`, {
      schemaVersion: 1,
      operationId: '123e4567-e89b-42d3-a456-000000000001',
      intentDigest: 'a'.repeat(64),
    });
    const idxAbs = path.join(dir, '.scopegrain/state/journal/outbox', idxName);
    const old = new Date(Date.now() - 30 * 24 * 3600 * 1000);
    fs.utimesSync(idxAbs, old, old);
    const report = doctor(ctx);
    const check = report.checks.find((c) => c.name === 'journal');
    assert.ok(check, 'journal check present');
    assert.match(check.detail, /1 pending projection\(s\)/);
    assert.match(check.detail, /oldest index \d{4}-\d{2}-\d{2}T/);
  } finally { cleanup(dir); }
});

test('operational checks: journal at pending capacity is a non-blocking warning', () => {
  const { dir, ctx } = bootstrapped();
  try {
    const max = loadJournalPolicy().maxPendingOperations;
    writeJson(dir, '.scopegrain/state/journal/head.json', {
      schemaVersion: 1, lastSequence: 1, activeOperation: null,
      pendingOperations: max,
    });
    const report = doctor(ctx);
    const check = report.checks.find((c) => c.name === 'journal');
    assert.ok(check, 'journal check present');
    assert.equal(check.ok, false);
    assert.equal(check.severity, 'warning');
    assert.match(check.detail, new RegExp(`${max} pending projection`));
    assert.match(check.detail, /at pending capacity/);
    assert.match(check.detail, /journal compact/);
    assert.match(check.fix, /compact/);
    assert.ok(report.warnings.some(
      (w) => w.startsWith('journal:') && w.includes('at pending capacity')));
    // Non-blocking: failures count only non-warning failing checks.
    assert.equal(report.summary.failures,
      report.checks.filter((c) => !c.ok && c.severity !== 'warning').length);
    assert.ok(report.summary.warnings >= 1);
  } finally { cleanup(dir); }
});

test('operational checks: malformed vantadb enrollment fails', () => {
  const { dir, ctx } = bootstrapped();
  try {
    writeFile(dir, '.scopegrain/vantadb.json',
      JSON.stringify({ backendId: 'vantadb' })); // no schemaVersion
    const report = doctor(ctx);
    assert.equal(report.status, 'needs-attention');
    assert.ok(report.warnings.some((w) => w.startsWith('vantadb')));
  } finally { cleanup(dir); }
});

test('operational checks: absent stores stay green on fresh init', () => {
  const { dir, ctx } = bootstrapped();
  try {
    const report = doctor(ctx);
    // journal-internals is conditional: it only reports once the lazily
    // created journal directory exists.
    for (const name of ['runtime', 'policy',
      'verify-store', 'sessions', 'worklogs', 'record-ownership',
      'vantadb', 'git-hook']) {
      assert.ok(report.checks.some((c) => c.name === name && c.ok),
        `expected ok check: ${name}`);
    }
  } finally { cleanup(dir); }
});

test('policy check reports the declared gate coverage and its gaps', () => {
  const { dir, ctx } = bootstrapped();
  try {
    const check = doctor(ctx).checks.find((c) => c.name === 'policy');
    assert.ok(check && check.ok, 'policy check stays green');
    // Task 606/ADR 0008: the shipped declaration is `full` (edit+exec
    // where wired); the uncovered classes are still named in the line.
    assert.equal(check.gateCoverage, 'full');
    assert.match(check.detail, /policy files parse/);
    assert.match(check.detail, /gateCoverage=full/);
    // A declared coverage must never read as a sandbox: the uncovered
    // classes are named in the same line the count lives in.
    assert.match(check.detail,
      /network, MCP and host UI tools are not intercepted/);
  } finally { cleanup(dir); }
});

test('policy check defaults absent gateCoverage and fails invalid ones', () => {
  const { dir, ctx } = bootstrapped();
  const fakeRoot = makeTempDir('doctor-gate');
  try {
    fs.cpSync(new URL('../policy/', import.meta.url),
      path.join(fakeRoot, 'policy'), { recursive: true });
    const limAbs = path.join(fakeRoot, 'policy', 'operation-limits.json');
    const lim = JSON.parse(fs.readFileSync(limAbs, 'utf8'));
    // Absent field: the historical edit-class posture is what doctor states.
    delete lim.gateCoverage;
    fs.writeFileSync(limAbs, JSON.stringify(lim));
    const legacy = doctor(ctx, { installRoot: fakeRoot })
      .checks.find((c) => c.name === 'policy');
    assert.ok(legacy && legacy.ok, legacy && legacy.detail);
    assert.equal(legacy.gateCoverage, 'edit-class');
    assert.match(legacy.detail, /gateCoverage=edit-class/);
    // An out-of-enum value is a policy failure with the check's own name,
    // not a green report that silently keeps the edit-class default.
    // loadLimits caches per policyDir, so the fixture re-authors the file
    // and drops the cache before the second read.
    fs.writeFileSync(limAbs,
      JSON.stringify({ ...lim, gateCoverage: 'edit-class-and-shell' }));
    resetPolicyCaches();
    const invalid = doctor(ctx, { installRoot: fakeRoot })
      .checks.find((c) => c.name === 'policy');
    assert.ok(invalid && !invalid.ok);
    assert.match(invalid.detail, /policy schema invalid/);
    assert.match(invalid.detail, /gateCoverage/);
  } finally {
    cleanup(fakeRoot);
    cleanup(dir);
  }
});

test('policy check derives its count from the install policy directory', () => {
  const { dir, ctx } = bootstrapped();
  const fakeRoot = makeTempDir('doctor-policy-count');
  try {
    // The success detail must count the *.json files actually present in
    // the install policy/ directory and parsed by the check — never a
    // hardcoded subtotal that drifts as policy/ grows (H-22: the detail
    // said 7 while the real policy/ held 11 files).
    const lifecycleCount = fs.readdirSync(
      path.join(lifecycleInstallRoot(), 'policy'))
      .filter((n) => n.endsWith('.json')).length;
    const check = doctor(ctx).checks.find((c) => c.name === 'policy');
    assert.ok(check && check.ok, check && check.detail);
    assert.match(check.detail,
      new RegExp(`^${lifecycleCount} policy files parse`));

    // A valid extra policy file raises the derived count by one; a
    // malformed one fails this check by name instead of being invisible.
    fs.cpSync(new URL('../policy/', import.meta.url),
      path.join(fakeRoot, 'policy'), { recursive: true });
    const extraAbs = path.join(fakeRoot, 'policy', 'zzz-extra.json');
    fs.writeFileSync(extraAbs, '{"schemaVersion":1}\n');
    const withExtra = doctor(ctx, { installRoot: fakeRoot })
      .checks.find((c) => c.name === 'policy');
    assert.ok(withExtra && withExtra.ok, withExtra && withExtra.detail);
    assert.match(withExtra.detail,
      new RegExp(`^${lifecycleCount + 1} policy files parse`));
    fs.writeFileSync(extraAbs, '{corrupt');
    const malformed = doctor(ctx, { installRoot: fakeRoot })
      .checks.find((c) => c.name === 'policy');
    assert.ok(malformed && !malformed.ok, malformed && malformed.detail);
    assert.ok(malformed.detail.includes('zzz-extra.json'),
      malformed.detail);
  } finally {
    cleanup(fakeRoot);
    cleanup(dir);
  }
});

test('operational checks: stale lock with dead pid warns', () => {
  const { dir, ctx } = bootstrapped();
  try {
    // 99999999 exceeds the Windows pid space; provably dead on any OS.
    writeFile(dir, '.scopegrain/state/journal/.lock',
      '{"t":"x","pid":99999999,"at":0}\n');
    const report = doctor(ctx);
    const check = report.checks.find((c) => c.name === 'stale-locks');
    assert.ok(check && !check.ok);
    assert.equal(check.severity, 'warning'); // auto-reclaimable, not fatal
    assert.ok(check.detail.includes('dead pid'));
    // Still a foreign file: doctor never deletes locks.
    assert.ok(exists(dir, '.scopegrain/state/journal/.lock'));
  } finally { cleanup(dir); }
});

test('operational checks: divergent host fragment fails', async () => {
  const { dir, ctx } = bootstrapped();
  try {
    const { prepareActivation }
      = await import('../src/hosts/activation.mjs');
    const plan = prepareActivation(ctx, {
      host: 'devin', installRoot: lifecycleInstallRoot(),
    });
    const target = plan.files.find((f) => f.action === 'create');
    assert.ok(target, 'expected at least one applyable devin proposal');
    writeFile(dir, target.rel, 'tampered fragment\n');
    const report = doctor(ctx);
    assert.equal(report.status, 'needs-attention');
    const check = report.checks.find((c) => c.name === 'host-fragments');
    assert.ok(check && !check.ok);
    assert.ok(check.detail.includes(target.rel));
  } finally { cleanup(dir); }
});

test('opencode host-fragments: the manual merge target is never a conflict', () => {
  // The opencode MCP fragment is a manual-merge proposal (kind 'mcp'), so it
  // is never part of the applyable set doctor re-renders. A real project
  // config file with different content must therefore not surface as
  // fragment drift.
  const { dir, ctx } = bootstrapped();
  try {
    writeFile(dir, 'opencode.jsonc', '{ "mcp": { "servers": {} } }\n');
    const report = doctor(ctx);
    const check = report.checks.find((c) => c.name === 'host-fragments');
    assert.ok(check, 'host-fragments check exists');
    assert.ok(check.ok, check.detail);
    assert.match(check.detail, /opencode:v2: 0 ok, \d+ pending/);
    assert.ok(!check.detail.includes('opencode.jsonc'),
      'the manual merge target must not be classified as a fragment');
  } finally { cleanup(dir); }
});

test('missing required template is needs-attention without touching it', () => {
  const { dir, ctx } = bootstrapped();
  try {
    const fakeRoot = makeTempDir('doctor-noroot');
    try {
      const report = doctor(ctx, { installRoot: fakeRoot });
      assert.equal(report.status, 'needs-attention');
      assert.ok(report.warnings.some((w) => w.startsWith('templates')));
    } finally { cleanup(fakeRoot); }
  } finally { cleanup(dir); }
});

test('user content outside managed markers does not trip the generated check', () => {
  const { dir, ctx } = bootstrapped();
  try {
    const agents = fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8');
    assert.ok(agents.includes('SCOPEGRAIN:BEGIN'));
    fs.writeFileSync(path.join(dir, 'AGENTS.md'),
      `${agents}\n# Project-owned rules\n\nExtra user content.\n`, 'utf8');
    const report = doctor(ctx);
    assert.ok(!report.warnings.some((w) => w.includes('AGENTS.md')),
      'managed-body equality must ignore user bytes outside markers');
    const gen = report.checks.filter((c) => c.name === 'generated');
    assert.ok(gen.every((c) => c.ok), 'generated check stays green');
  } finally { cleanup(dir); }
});

test('stale managed body still fails the generated check', () => {
  const { dir, ctx } = bootstrapped();
  try {
    const agents = fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8');
    fs.writeFileSync(path.join(dir, 'AGENTS.md'),
      agents.replace('Session start', 'Session STALE'), 'utf8');
    const report = doctor(ctx);
    assert.ok(report.warnings.some((w) => w.includes('AGENTS.md')),
      'a diverged managed body is still reported');
  } finally { cleanup(dir); }
});

test('marker-less diverged AGENTS.md still fails the generated check', () => {
  const { dir, ctx } = bootstrapped();
  try {
    fs.writeFileSync(path.join(dir, 'AGENTS.md'),
      '# my own rules\n\nNo managed section here.\n', 'utf8');
    const report = doctor(ctx);
    assert.ok(report.warnings.some((w) => w.includes('AGENTS.md')),
      'a marker-less file that differs stays flagged');
  } finally { cleanup(dir); }
});

test('docs-cli-drift is skipped for a host project unless opted in', () => {
  const { dir, ctx } = bootstrappedReal();
  try {
    const skipped = runDoctorImpl(ctx).checks.find((c) => c.name === 'docs-cli-drift');
    assert.ok(skipped && skipped.ok && skipped.skipped,
      'host project docs are not compared against the Scopegrain CLI');
    writeFile(dir, 'docs/guide.md', '# Guia\n\n[roto](missing.md)\n');
    const forced = runDoctorImpl(ctx, { docsCliDrift: true }).checks
      .find((c) => c.name === 'docs-cli-drift');
    assert.equal(forced.ok, false);
    assert.deepEqual(forced.links, ["docs/guide.md: broken link 'missing.md'"]);
  } finally { cleanup(dir); }
});

test('docs-cli-drift forwards broken internal links structurally', () => {
  const { dir, ctx } = bootstrappedReal();
  try {
    const clean = runDoctorImpl(ctx, { docsCliDrift: true }).checks
      .find((c) => c.name === 'docs-cli-drift');
    assert.ok(clean, 'docs-cli-drift check exists');
    assert.deepEqual(clean.links, []);
    writeFile(dir, 'docs/guide.md', '# Guia\n\n[roto](missing.md)\n');
    const check = runDoctorImpl(ctx, { docsCliDrift: true }).checks
      .find((c) => c.name === 'docs-cli-drift');
    assert.equal(check.ok, false);
    assert.deepEqual(check.links, ["docs/guide.md: broken link 'missing.md'"]);
    assert.ok(check.detail.includes('broken links'));
  } finally { cleanup(dir); }
});

test('operational checks: mcp-deps, viewer-build, and user-artifacts', async () => {
  const os = await import('node:os');
  const { dir, ctx } = bootstrapped();
  try {
    const clean = runDoctorImpl(ctx);
    const mcpOk = clean.checks.find((c) => c.name === 'mcp-deps');
    assert.ok(mcpOk && mcpOk.ok, 'mcp-deps passes in installed repo');
    const viewerChk = clean.checks.find((c) => c.name === 'viewer-build');
    assert.ok(viewerChk && viewerChk.ok && typeof viewerChk.built === 'boolean');
    const artOk = clean.checks.find((c) => c.name === 'user-artifacts');
    assert.ok(artOk && artOk.ok);

    // Valid context.md + valid JSON user artifact stay green.
    writeFile(dir, '.scopegrain/context.md', '# Notes\n');
    writeJson(dir, 'docs/agent/tasks/valid-task.json', { id: 'ok' });
    const withValid = doctor(ctx);
    const artValid = withValid.checks.find((c) => c.name === 'user-artifacts');
    assert.ok(artValid && artValid.ok && artValid.checked === 2);

    // Corrupt user artifact JSON under tasks fails user-artifacts check.
    writeFile(dir, 'docs/agent/tasks/bad-task.json', '{corrupt');
    const badArt = doctor(ctx);
    assert.equal(badArt.status, 'needs-attention');
    const artBad = badArt.checks.find((c) => c.name === 'user-artifacts');
    assert.ok(artBad && !artBad.ok);
    assert.ok(artBad.detail.includes('bad-task.json'));

    // Missing MCP deps in an isolated installRoot outside node_modules warns.
    const isoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-nomcp-'));
    try {
      const noMcp = doctor(ctx, { installRoot: isoRoot });
      const mcpInfo = noMcp.checks.find((c) => c.name === 'mcp-deps');
      assert.ok(mcpInfo && mcpInfo.ok && mcpInfo.ready === false);
      assert.ok(mcpInfo.missing.includes('@modelcontextprotocol/sdk'));
      const viewerNo = noMcp.checks.find((c) => c.name === 'viewer-build');
      assert.ok(viewerNo && viewerNo.ok && viewerNo.built === false);
    } finally {
      fs.rmSync(isoRoot, { recursive: true, force: true });
    }
  } finally { cleanup(dir); }
});

// --- constitution.json (source of truth) vs constitution.md (companion) ---
// Only the declared Version line of the template is mechanically
// comparable: the companion carries principle prose (statement plus
// reason, no ids), so doctor never parses statements. Divergence is a
// warning-level, read-only aviso pointing at constitution.json.
const CONSTITUTION_JSON = {
  schemaVersion: 1,
  version: '1.2.3',
  principles: [{
    id: 'P1', title: 'Honest evidence',
    statement: 'Nothing unexecuted is claimed done.',
  }],
  history: [{
    version: '1.2.3', bump: 'minor', at: '2026-12-12T00:00:00.000Z',
    summary: 'fixture genesis',
  }],
};

function constitutionMd(versionLine) {
  return [
    '# Project Constitution',
    '',
    ...(versionLine === null ? [] : [versionLine]),
    '',
    '## Principles',
    '',
    // Prose paraphrase of the JSON statement (plus its reason): the
    // companion is not expected to copy statements verbatim.
    '1. Honest evidence — Nothing unexecuted is claimed done, ever.',
    '   Because trust.',
    '',
  ].join('\n');
}

function constitutionCheck(report) {
  return report.checks.find((c) => c.name === 'constitution');
}

test('constitution: divergent md/json versions warn read-only, fix names the JSON source', () => {
  const { dir, ctx } = bootstrapped();
  try {
    writeJson(dir, '.scopegrain/constitution.json', CONSTITUTION_JSON);
    writeFile(dir, '.scopegrain/constitution.md',
      constitutionMd('> **Version:** 1.0.0'));
    const jsonBefore = fs.readFileSync(
      path.join(dir, '.scopegrain/constitution.json'), 'utf8');
    const mdBefore = fs.readFileSync(
      path.join(dir, '.scopegrain/constitution.md'), 'utf8');
    const report = doctor(ctx);
    const check = constitutionCheck(report);
    assert.ok(check, 'constitution check present');
    assert.equal(check.ok, false);
    assert.equal(check.severity, 'warning');
    assert.equal(check.jsonVersion, '1.2.3');
    assert.equal(check.mdVersion, '1.0.0');
    assert.match(check.detail, /1\.0\.0/);
    assert.match(check.detail, /1\.2\.3/);
    assert.match(check.detail, /constitution\.json/);
    assert.match(check.fix, /constitution\.json/);
    assert.match(check.fix, /source of truth|prevails/i);
    assert.match(check.fix, /constitution\.md/);
    assert.ok(report.warnings.some((w) => w.startsWith('constitution:')));
    // Doctor is read-only: neither file was merged or rewritten.
    assert.equal(fs.readFileSync(
      path.join(dir, '.scopegrain/constitution.json'), 'utf8'), jsonBefore);
    assert.equal(fs.readFileSync(
      path.join(dir, '.scopegrain/constitution.md'), 'utf8'), mdBefore);
  } finally { cleanup(dir); }
});

test('constitution: aligned versions stay green even when md prose paraphrases statements', () => {
  const { dir, ctx } = bootstrapped();
  try {
    writeJson(dir, '.scopegrain/constitution.json', CONSTITUTION_JSON);
    writeFile(dir, '.scopegrain/constitution.md',
      constitutionMd('> **Version:** 1.2.3'));
    const report = doctor(ctx);
    const check = constitutionCheck(report);
    assert.ok(check && check.ok, check && check.detail);
    assert.equal(check.jsonVersion, '1.2.3');
    assert.equal(check.mdVersion, '1.2.3');
    assert.ok(!report.warnings.some((w) => w.startsWith('constitution:')));
  } finally { cleanup(dir); }
});

test('constitution: companion without a legible Version warns only about that absence', () => {
  const { dir, ctx } = bootstrapped();
  try {
    writeJson(dir, '.scopegrain/constitution.json', CONSTITUTION_JSON);
    writeFile(dir, '.scopegrain/constitution.md', constitutionMd(null));
    const report = doctor(ctx);
    const check = constitutionCheck(report);
    assert.ok(check && !check.ok, 'expected constitution aviso');
    assert.equal(check.severity, 'warning');
    assert.equal(check.jsonVersion, '1.2.3');
    assert.equal(check.mdVersion, null);
    assert.match(check.detail, /no legible Version/);
    assert.match(check.detail, /1\.2\.3/);
    assert.match(check.fix, /Version/);
    assert.match(check.fix, /constitution\.json/);
  } finally { cleanup(dir); }
});

test('constitution: malformed constitution.json with companion present warns, never crashes', () => {
  const { dir, ctx } = bootstrapped();
  try {
    writeFile(dir, '.scopegrain/constitution.json', '{corrupt');
    writeFile(dir, '.scopegrain/constitution.md',
      constitutionMd('> **Version:** 1.2.3'));
    const report = doctor(ctx);
    const check = constitutionCheck(report);
    assert.ok(check && !check.ok, 'expected constitution aviso');
    assert.equal(check.severity, 'warning');
    assert.equal(check.jsonVersion, null);
    assert.match(check.detail, /no legible semver version/);
    assert.match(check.fix, /constitution\.json/);
    assert.equal(fs.readFileSync(
      path.join(dir, '.scopegrain/constitution.json'), 'utf8'), '{corrupt');
  } finally { cleanup(dir); }
});

test('constitution: absent, md-only and json-only stay green (current behavior intact)', () => {
  const { dir, ctx } = bootstrapped();
  try {
    const mdAbs = path.join(dir, '.scopegrain/constitution.md');
    const jsonAbs = path.join(dir, '.scopegrain/constitution.json');
    let check = constitutionCheck(doctor(ctx));
    assert.ok(check && check.ok, 'neither present');
    assert.match(check.detail, /no constitution/);

    writeFile(dir, '.scopegrain/constitution.md',
      constitutionMd('> **Version:** 9.9.9'));
    check = constitutionCheck(doctor(ctx));
    assert.ok(check && check.ok, 'md only');
    assert.ok(!doctor(ctx).warnings.some((w) => w.startsWith('constitution:')));
    fs.rmSync(mdAbs);

    writeJson(dir, '.scopegrain/constitution.json', CONSTITUTION_JSON);
    check = constitutionCheck(doctor(ctx));
    assert.ok(check && check.ok, 'json only');
    assert.ok(!doctor(ctx).warnings.some((w) => w.startsWith('constitution:')));
    assert.ok(exists(dir, '.scopegrain/constitution.json'));
    assert.ok(fs.existsSync(jsonAbs));
  } finally { cleanup(dir); }
});
