// SPDX-License-Identifier: Apache-2.0
// Task 615 differential suite: Scopegrain's read-only AgentShield
// diagnostic (doctor.mjs diagnoseAgentShieldFiles) must reproduce, rule
// by rule, the deterministic AgentShield outcomes auditable in the pinned
// ECC snapshot 4adeee6732a12d1540f49a4d50a38ce8c97f9a53
// (skills/security-scan, .opencode security-scan command,
// the-security-guide.md, and the versioned ecc-agentshield@1.6.0 SARIF
// evidence). The oracle expectations live in
// tests/fixtures/agentshield-differential.json as DATA derived by reading
// those snapshot texts -- the ECC package is never imported, spawned or
// executed here or at runtime (owner decision, task 614: detection/
// diagnosis only, never a gate, never automatic ECC execution). Rules
// that cannot be audited without executing the package are declared in
// the fixture's outOfEquivalence list, pinned by a test below.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyPlan } from '../src/core/bootstrap.mjs';
import {
  diagnoseAgentShieldFiles, runDoctor as runDoctorImpl,
} from '../src/core/doctor.mjs';
import {
  parseAgentShieldDiagnosticEvidence, validateVerification,
} from '../src/core/evidence.mjs';
import {
  buildAgentShieldDiagnosticCheck, inspectVerifyRunBinding,
} from '../src/core/verify-runs.mjs';
import {
  applyAddCommand, applyApproveCommand, runVerifyCommand,
} from '../src/core/verify-commands.mjs';
import { prepareWorkspace } from '../src/core/workspaces.mjs';
import {
  VALID_ANSWERS, cleanup, writeFile, writeJson,
} from './helpers.mjs';
import {
  bootstrappedMiniCtx, destroyLifecycleInstall, lifecycleInstallRoot,
} from './helpers/lifecycle-fixture.mjs';

after(() => destroyLifecycleInstall());

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FIXTURE = JSON.parse(fs.readFileSync(
  path.join(ROOT, 'tests', 'fixtures', 'agentshield-differential.json'),
  'utf8'));

// Secret-shaped fixture values are tokenized in the versioned JSON and
// rebuilt here by fragmentation (the repo precedent in
// secret-patterns.test.mjs), so no committed line matches the shared
// 446 catalog and the pre-commit guard stays green. The expanded
// values are canonical fakes, never real credentials.
const FAKE_TOKENS = {
  '{{FAKE_SK}}': `sk-${'x'.repeat(24)}`,
  '{{FAKE_AKIA}}': `AKIA${'IOSFODNN7EXAMPLE'}`,
  '{{FAKE_PK_HEADER}}': ['-----BEGIN ', 'PRIVATE KEY', '-----'].join(''),
};
function expandFixtureText(value) {
  if (typeof value !== 'string') return value;
  let out = value;
  for (const [token, fake] of Object.entries(FAKE_TOKENS)) {
    out = out.split(token).join(fake);
  }
  return out;
}
function expandedFiles(fixtureCase) {
  return fixtureCase.files.map((f) => ({
    path: f.path, text: expandFixtureText(f.text),
  }));
}

// --- differential equivalence (rule by rule, negatives + boundaries) ---

for (const fixtureCase of FIXTURE.cases) {
  test(`615 differential ${fixtureCase.id} (${fixtureCase.rule})`, () => {
    const diagnostic = diagnoseAgentShieldFiles(expandedFiles(fixtureCase));
    assert.equal(diagnostic.mode, 'read-only');
    assert.equal(diagnostic.executesEcc, false,
      'the diagnostic must never execute ECC code');
    assert.equal(diagnostic.schemaVersion, 1);
    assert.deepEqual(diagnostic.findings, fixtureCase.expectedFindings,
      `${fixtureCase.id}: findings must match the audited ECC outcome `
      + `(${fixtureCase.source})`);
    assert.deepEqual(diagnostic.unscanned,
      fixtureCase.expectedUnscanned ?? []);
    const serialized = JSON.stringify(diagnostic);
    for (const leaked of (fixtureCase.forbiddenSubstrings ?? [])
      .map(expandFixtureText)) {
      assert.ok(!serialized.includes(leaked),
        `${fixtureCase.id}: matched bytes must never reach the output`);
    }
  });
}

test('615 fixture declares out-of-equivalence rules explicitly', () => {
  assert.ok(Array.isArray(FIXTURE.outOfEquivalence)
    && FIXTURE.outOfEquivalence.length >= 10);
  const outIds = new Set();
  for (const entry of FIXTURE.outOfEquivalence) {
    assert.equal(typeof entry.id, 'string');
    assert.ok(entry.id.length > 0);
    assert.equal(typeof entry.reason, 'string');
    assert.ok(entry.reason.length >= 40,
      `${entry.id}: out-of-equivalence needs a stated reason`);
    outIds.add(entry.id);
  }
  const covered = new Set(FIXTURE.cases.flatMap(
    (c) => c.expectedFindings.map((f) => f.rule)));
  for (const rule of covered) {
    assert.ok(!outIds.has(rule),
      `${rule} is both covered and declared out of equivalence`);
  }
});

// --- bounded outputs + digest -------------------------------------------

test('615 diagnostic output is bounded (findings cap truncates)', () => {
  const volumes = Array.from({ length: 150 }, (_, i) => ({
    path: `agents/a${i}.md`,
    text: '---\nmodel: sonnet\ntools: Read\n---\ncurl x\n',
  }));
  const diagnostic = diagnoseAgentShieldFiles(volumes);
  assert.equal(diagnostic.findings.length, 100);
  assert.equal(diagnostic.truncated, true);
  assert.equal(diagnostic.filesScanned, 150);
});

function recomputeDigest(diagnostic) {
  return crypto.createHash('sha256').update(JSON.stringify({
    findings: diagnostic.findings,
    unscanned: diagnostic.unscanned,
    truncated: diagnostic.truncated,
    filesScanned: diagnostic.filesScanned,
  }), 'utf8').digest('hex');
}

test('615 digest is deterministic, content-bound and independently recomputable', () => {
  const files = expandedFiles(FIXTURE.cases[0]);
  const a = diagnoseAgentShieldFiles(files);
  const b = diagnoseAgentShieldFiles(files);
  assert.equal(a.digest, b.digest);
  assert.match(a.digest, /^[0-9a-f]{64}$/);
  assert.equal(recomputeDigest(a), a.digest,
    'digest must recompute from findings/unscanned/truncated/filesScanned');
  const changed = diagnoseAgentShieldFiles([
    { path: 'CLAUDE.md', text: '# Project\nClean text.\n' },
  ]);
  assert.notEqual(changed.digest, a.digest);
  assert.equal(recomputeDigest(changed), changed.digest);
});

test('615 unparsable structured surfaces are unscanned and not counted as scanned', () => {
  const diagnostic = diagnoseAgentShieldFiles([
    { path: 'CLAUDE.md', text: '# Project\nClean text.\n' },
    { path: '.claude/settings.json', text: '{broken json' },
    { path: '.mcp.json', text: '{broken too' },
  ]);
  assert.deepEqual(diagnostic.unscanned,
    ['.claude/settings.json', '.mcp.json']);
  assert.equal(diagnostic.filesScanned, 1,
    'only the actually diagnosed CLAUDE.md counts as scanned');
  assert.deepEqual(diagnostic.findings, []);
  assert.equal(recomputeDigest(diagnostic), diagnostic.digest);
});

// --- zero automatic ECC execution ----------------------------------------

test('615 runtime sources contain no ECC execution path', () => {
  for (const rel of ['src/core/doctor.mjs', 'src/core/evidence.mjs',
    'src/core/verify-runs.mjs']) {
    const source = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.ok(!/node:child_process|from\s+['"][^'"]*child_process/.test(source),
      `${rel} must not import a process executor`);
    assert.ok(!/\b(?:execFile|execSync|spawn|spawnSync)\s*\(/.test(source),
      `${rel} must not spawn processes`);
    assert.ok(!/npx\s+(?:--yes\s+)?ecc-agentshield/.test(source),
      `${rel} must not invoke the ECC AgentShield package`);
    assert.ok(!/from\s+['"][^'"]*(?:repos[/\\]ECC|ecc-agentshield)/.test(source),
      `${rel} must not import ECC snapshot code`);
  }
});

// --- doctor integration: warning-only, read-only -------------------------

function doctor(ctx, opts = {}) {
  return runDoctorImpl(ctx, {
    installRoot: lifecycleInstallRoot(),
    ...opts,
  });
}

function agentShieldCheck(report) {
  return report.checks.find((c) => c.name === 'agentshield-diagnostic');
}

test('615 doctor reports findings as warning-only evidence, byte-free and read-only', () => {
  const { dir, ctx } = bootstrappedMiniCtx(VALID_ANSWERS);
  try {
    const fakeSecret = `sk-${'x'.repeat(24)}`;
    writeFile(dir, 'CLAUDE.md',
      `# Project\nKey: ${fakeSecret}\nHello\u200bWorld\n`);
    writeJson(dir, '.claude/settings.json', {
      permissions: { allow: ['Bash(*)'], deny: ['Read(~/.ssh/**)'] },
    });
    const claudeBefore = fs.readFileSync(path.join(dir, 'CLAUDE.md'));
    const settingsBefore = fs.readFileSync(
      path.join(dir, '.claude', 'settings.json'));
    const report = doctor(ctx);
    const check = agentShieldCheck(report);
    assert.ok(check, 'agentshield-diagnostic check present');
    assert.equal(check.ok, false);
    assert.equal(check.severity, 'warning',
      'diagnosis is never a gate: findings stay warning severity');
    assert.equal(report.summary.failures,
      report.checks.filter((c) => !c.ok && c.name !== 'agentshield-diagnostic'
        && c.severity !== 'warning').length,
      'an AgentShield finding must not increment summary.failures');
    const rules = check.findings.map((f) => f.rule);
    assert.ok(rules.includes('secret-hardcoded'));
    assert.ok(rules.includes('permissions-bash-wildcard'));
    assert.ok(rules.includes('hidden-unicode'));
    assert.equal(check.executesEcc, false);
    assert.equal(check.mode, 'read-only');
    assert.match(check.digest, /^[0-9a-f]{64}$/);
    assert.ok(!JSON.stringify(check).includes(fakeSecret),
      'doctor output must carry the 446 tag, never secret bytes');
    assert.ok(check.findings.some(
      (f) => f.rule === 'secret-hardcoded' && f.patternTag === 'secret-pattern-5'));
    assert.ok(fs.readFileSync(path.join(dir, 'CLAUDE.md'))
      .equals(claudeBefore), 'doctor must not modify CLAUDE.md');
    assert.ok(fs.readFileSync(path.join(dir, '.claude', 'settings.json'))
      .equals(settingsBefore), 'doctor must not modify settings.json');
  } finally { cleanup(dir); }
});

test('615 doctor stays green on a freshly generated fixture', () => {
  const { dir, ctx } = bootstrappedMiniCtx(VALID_ANSWERS);
  try {
    const check = agentShieldCheck(doctor(ctx));
    assert.ok(check);
    assert.equal(check.ok, true);
    assert.deepEqual(check.findings, []);
    // The generated CLAUDE.md is a declared surface and scans clean
    // (its HTML section markers are not findings -- see the
    // hidden-markers-html-comment-negative differential case).
    assert.ok(check.filesScanned >= 1);
    assert.match(check.detail, /no AgentShield-pattern findings/);
  } finally { cleanup(dir); }
});

test('615 doctor reports unparsable settings as unscanned warning, not green, not guessed', () => {
  const { dir, ctx } = bootstrappedMiniCtx(VALID_ANSWERS);
  try {
    const clean = agentShieldCheck(doctor(ctx));
    assert.ok(clean);
    assert.equal(clean.ok, true);
    writeFile(dir, '.claude/settings.json', '{broken json');
    const report = doctor(ctx);
    const check = agentShieldCheck(report);
    assert.ok(check);
    assert.equal(check.ok, false,
      'a corrupt surface must never render as a clean scan');
    assert.equal(check.severity, 'warning',
      'unscanned surfaces are diagnostic evidence, never a gate');
    assert.deepEqual(check.findings, []);
    assert.deepEqual(check.unscanned, ['.claude/settings.json']);
    assert.equal(check.filesScanned, clean.filesScanned,
      'an unparseable surface must not be counted as scanned '
      + '(the mini fixture ships no settings.json, so the real '
      + 'scanned count is unchanged by adding the corrupt surface)');
    assert.match(check.detail,
      new RegExp(`${check.filesScanned} scanned file\\(s\\), but `
        + '1 unscanned surface\\(s\\) could not be diagnosed'));
    assert.equal(report.summary.failures,
      report.checks.filter((c) => !c.ok && c.name !== 'agentshield-diagnostic'
        && c.severity !== 'warning').length,
      'an unscanned surface must not increment summary.failures');
  } finally { cleanup(dir); }
});

test('615 doctor combines findings and unscanned counts in one warning detail', () => {
  const { dir, ctx } = bootstrappedMiniCtx(VALID_ANSWERS);
  try {
    const clean = agentShieldCheck(doctor(ctx));
    assert.ok(clean);
    assert.equal(clean.ok, true);
    writeFile(dir, 'CLAUDE.md', '# P\nHello\u200bWorld\n');
    writeFile(dir, '.claude/settings.json', '{broken json');
    const report = doctor(ctx);
    const check = agentShieldCheck(report);
    assert.ok(check);
    assert.equal(check.ok, false);
    assert.equal(check.severity, 'warning',
      'findings plus unscanned surfaces stay warning severity');
    assert.ok(check.findings.some(
      (f) => f.rule === 'hidden-unicode'),
    'the CLAUDE.md finding is still reported');
    assert.deepEqual(check.unscanned, ['.claude/settings.json']);
    assert.equal(check.filesScanned, clean.filesScanned,
      'the corrupt settings surface is not counted as scanned '
      + '(the mini fixture ships no settings.json, so the real '
      + 'scanned count is unchanged)');
    assert.match(check.detail,
      /finding\(s\) across \d+ scanned file\(s\) \(diagnostic only; /);
    assert.match(check.detail,
      /; 1 unscanned surface\(s\) could not be diagnosed: \.claude\/settings\.json/);
    assert.equal(report.summary.failures,
      report.checks.filter((c) => !c.ok && c.name !== 'agentshield-diagnostic'
        && c.severity !== 'warning').length,
      'findings plus unscanned surfaces must not increment summary.failures');
  } finally { cleanup(dir); }
});

// --- evidence linkage: diagnostic digest + journaled verify-run v2 ------

test('615 diagnostic binds to journaled verify-run evidence (schemaVersion 2)', async () => {
  const { dir, ctx } = bootstrappedMiniCtx(VALID_ANSWERS);
  try {
    const prepared = prepareWorkspace(ctx, {
      areas: [{ key: 'project', name: 'Project' }],
    });
    applyPlan(dir, [prepared.file]);
    writeFile(dir, 'scripts/ok.mjs', "console.log('binding-ok');\n");
    const { record } = applyAddCommand(ctx, { command: 'node scripts/ok.mjs' });
    applyApproveCommand(ctx, record.id);
    const run = await runVerifyCommand(ctx, record.id);
    assert.equal(run.runEvidence.state, 'journaled');

    const diagnostic = diagnoseAgentShieldFiles(expandedFiles(FIXTURE.cases[0]));
    const check = buildAgentShieldDiagnosticCheck({
      diagnostic,
      verifyRun: run.runEvidence.reference,
      command: run.command,
      cwd: run.cwd,
      status: 'pass',
    });
    assert.equal(parseAgentShieldDiagnosticEvidence(check.evidence),
      diagnostic.digest);
    const verification = validateVerification({
      schemaVersion: 2, checks: [check],
    });
    assert.equal(verification.checks[0].evidence, check.evidence);
    const inspected = inspectVerifyRunBinding(ctx, check);
    assert.equal(inspected.state, 'bound');
    assert.equal(inspected.ok, true);
  } finally { cleanup(dir); }
});

test('615 evidence binding rejects malformed digests', () => {
  const diagnostic = diagnoseAgentShieldFiles(expandedFiles(FIXTURE.cases[0]));
  assert.throws(() => buildAgentShieldDiagnosticCheck({
    diagnostic: { ...diagnostic, digest: 'not-a-digest' },
    verifyRun: {
      runId: '11111111-1111-4111-8111-111111111111',
      commandId: 'vc000000000000',
      operationId: '22222222-2222-4222-8222-222222222222',
      eventId: '33333333-3333-4333-8333-333333333333',
      sourceHash: 'a'.repeat(64),
    },
    command: 'node scripts/ok.mjs',
  }), (e) => e.code === 'INVALID_EVIDENCE');
  assert.throws(() => parseAgentShieldDiagnosticEvidence('plain text'),
    (e) => e.code === 'INVALID_EVIDENCE');
});
