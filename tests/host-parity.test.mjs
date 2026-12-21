// SPDX-License-Identifier: Apache-2.0
// Host binding parity: canonical source sets across activation plans.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hostParity, fileSource } from '../src/hosts/parity.mjs';
import { buildActivation } from '../src/hosts/activation.mjs';
import { bootstrappedCtx, cleanup, VALID_ANSWERS } from './helpers.mjs';

const HOSTS = VALID_ANSWERS.hosts; // claude, codex, opencode, devin

test('parity reports coverage, drift and structural absence per host', () => {
  const { dir, ctx } = bootstrappedCtx(VALID_ANSWERS);
  try {
    const r = hostParity(ctx, { hosts: HOSTS });
    assert.equal(typeof r.ok, 'boolean');
    assert.deepEqual(Object.keys(r.coverage).sort(), [...HOSTS].sort());
    for (const h of Object.keys(r.coverage)) {
      assert.ok(r.coverage[h].resources > 0, `${h} projects resources`);
    }
    for (const d of r.drift) {
      assert.ok(d.source.includes('/') && d.missingFrom.length > 0);
    }
    // codex emits no agent/* files — every agent absence must classify
    // as structural, never as unexpected drift.
    const unexpectedAgents = r.drift.filter(
      (d) => d.source.startsWith('agent/'));
    assert.equal(unexpectedAgents.length, 0);
  } finally { cleanup(dir); }
});

test('parity counts Devin agents via the body provenance comment (551)', () => {
  const { dir, ctx } = bootstrappedCtx(VALID_ANSWERS);
  try {
    const plan = buildActivation(ctx, { host: 'devin' });
    const agents = plan.applyable.filter(
      (f) => /\/agents\/[^/]+\.md$/.test(f.rel));
    // Contract 551: the fixture carries 82 Devin agents (15 curated + 67
    // imported advanced ECC agents), and since 538 their provenance lives
    // in a one-line HTML body comment - never in a `metadata:` frontmatter
    // key (Devin CFG005).
    assert.equal(agents.length, 82);
    for (const f of agents) {
      const text = String(f.content);
      assert.match(text,
        /^<!-- generated-by: scopegrain v[^;]+; source: "agent\/[^"]+" -->$/m,
        `${f.rel} must carry the HTML provenance comment`);
      assert.doesNotMatch(text, /^metadata:/m,
        `${f.rel} must not reintroduce metadata frontmatter (CFG005)`);
    }
    const r = hostParity(ctx, { hosts: HOSTS });
    // Before the fix parity saw no source on those 82 files: devin
    // reported fewer resources than claude and agents classified as
    // structurally absent. Counted via the comment, sets are equal.
    assert.equal(r.coverage.devin.resources, r.coverage.claude.resources,
      'devin must count the same catalog sources, agents included');
    assert.ok(r.coverage.devin.nonCatalogFiles < agents.length,
      'Devin agent files must leave the non-catalog bucket');
    for (const item of [...r.drift, ...r.structural]) {
      if (!item.source.startsWith('agent/')) continue;
      assert.ok(!item.missingFrom.includes('devin'),
        `agent '${item.source}' must not be reported missing from devin`);
    }
  } finally { cleanup(dir); }
});

test('fileSource accepts the HTML comment only with the exact scopegrain marker', () => {
  const html = (body) => `---\nname: "x"\n---\n\n${body}\n\n# Body\n`;
  // Exact native.mjs provBodyComment form (Devin agents, task 538).
  assert.equal(
    fileSource(html('<!-- generated-by: scopegrain v0.1.1; source: "agent/reviewer" -->')),
    'agent/reviewer');
  // Arbitrary user comments are not provenance: without the exact
  // `generated-by: scopegrain` marker they must not count.
  assert.equal(fileSource(html('<!-- source: "agent/reviewer" -->')), null);
  assert.equal(fileSource(html(
    '<!-- generated-by: someone-else v1; source: "agent/reviewer" -->')), null);
  assert.equal(fileSource(html('<!-- just a note -->')), null);
  // The body-comment form is the Devin-agent stamp only (native.mjs
  // emits it exclusively for host devin agents): other kinds do not
  // count through this fallback.
  assert.equal(fileSource(html(
    '<!-- generated-by: scopegrain v0.1.1; source: "command/plan-work" -->')), null);
  // The frontmatter path is unchanged and still preferred.
  assert.equal(fileSource(
    '---\nname: "x"\nmetadata:\n  source: "agent/reviewer"\n---\nbody\n'),
    'agent/reviewer');
});

test('parity with a single host declares the vacuous comparison (270)', () => {
  const { dir, ctx } = bootstrappedCtx(VALID_ANSWERS);
  try {
    const r = hostParity(ctx, { hosts: ['claude'] });
    // Drift is only computed between selected hosts: with one host there
    // is nothing to compare against, so ok:true must not certify parity
    // silently — the output declares the vacuity.
    assert.equal(r.ok, true);
    assert.deepEqual(r.drift, []);
    assert.deepEqual(r.hosts, ['claude']);
    assert.equal(r.vacuous, true);
    assert.deepEqual(r.comparedHosts, []);
  } finally { cleanup(dir); }
});

test('parity with two hosts is not vacuous (270)', () => {
  const { dir, ctx } = bootstrappedCtx(VALID_ANSWERS);
  try {
    const r = hostParity(ctx, { hosts: ['claude', 'codex'] });
    assert.equal(r.vacuous, false);
    assert.deepEqual(r.comparedHosts, ['claude', 'codex']);
    assert.deepEqual(r.hosts, ['claude', 'codex']);
  } finally { cleanup(dir); }
});

test('parity on a hostless config declares vacuity instead of throwing (283)', () => {
  const { dir, ctx } = bootstrappedCtx({ ...VALID_ANSWERS, hosts: [] });
  try {
    // No --hosts: the selection falls back to config.hosts ([]). There
    // is nothing to compare, so the report declares the vacuity (same
    // honesty as the single-host case, task 270) instead of failing an
    // otherwise usable hostless project.
    const r = hostParity(ctx);
    assert.equal(r.ok, true);
    assert.equal(r.vacuous, true);
    assert.deepEqual(r.comparedHosts, []);
    assert.deepEqual(r.hosts, []);
    assert.deepEqual(r.coverage, {});
    assert.deepEqual(r.drift, []);
    assert.deepEqual(r.structural, []);
    // An explicitly empty selection is still a caller error: it must
    // not silently masquerade as the config-derived vacuous report.
    assert.throws(() => hostParity(ctx, { hosts: [] }),
      (e) => e.code === 'INVALID_ARGS');
  } finally { cleanup(dir); }
});

test('parity rejects unselected and unknown hosts', () => {
  const { dir, ctx } = bootstrappedCtx(VALID_ANSWERS);
  try {
    assert.throws(
      () => hostParity(ctx, { hosts: ['hermes'] }),
      (e) => e.code === 'HOST_NOT_SELECTED');
    assert.throws(
      () => hostParity(ctx, { hosts: ['bogus'] }),
      (e) => e.code === 'UNKNOWN_HOST');
  } finally { cleanup(dir); }
});
