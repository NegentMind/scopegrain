// SPDX-License-Identifier: Apache-2.0
// API audit regressions: IPv6 loopback binding ('::1' in Host arrives
// bracketed through WHATWG URL) and strict-UTF8 decode errors surfacing
// as 422 MALFORMED* instead of 500.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { createTask } from '../src/core/tasks.mjs';
import { createApiServer } from '../src/api/server.mjs';
import {
  VALID_ANSWERS, cleanup, makeTempDir, writeFile, writeJson,
} from './helpers.mjs';

const CONFIG_REL = '.scopegrain/config.json';
const BAD_UTF8 = Buffer.from([0x62, 0x61, 0x64, 0x20, 0xff, 0x0a]);

function baseFixture() {
  const dir = makeTempDir('api-audit');
  writeJson(dir, CONFIG_REL, createConfig(dir, VALID_ANSWERS, {}));
  const ctx = resolveContext({ project: dir, config: CONFIG_REL });
  return { dir, ctx };
}

function ipv6Unavailable(e) {
  const codes = ['EADDRNOTAVAIL', 'EAFNOSUPPORT', 'EPROTONOSUPPORT',
    'ENETUNREACH', 'ECONNREFUSED'];
  return codes.includes(e?.code) || codes.includes(e?.cause?.code);
}

test('api bound to ::1 serves requests without 421', async (t) => {
  const f = baseFixture();
  let api = null;
  try {
    try {
      api = createApiServer({
        project: f.dir, config: CONFIG_REL, host: '::1', port: 0,
      });
      const bound = await api.listen();
      const base = `http://[::1]:${bound.port}`;
      const health = await fetch(`${base}/api/health`);
      assert.equal(health.status, 200);
      assert.equal((await health.json()).status, 'ok');
      const tasks = await fetch(`${base}/api/tasks`);
      assert.equal(tasks.status, 200);
      const unknown = await fetch(`${base}/api/nope`);
      assert.equal(unknown.status, 404);
      await unknown.text();
    } catch (e) {
      if (ipv6Unavailable(e)) {
        t.skip('IPv6 loopback unavailable on this host');
        return;
      }
      throw e;
    }
  } finally {
    if (api) await api.close();
    cleanup(f.dir);
  }
});

test('corrupt UTF-8 in memory logs returns 422 MALFORMED, not 500', async () => {
  const f = baseFixture();
  const p = f.ctx.config.paths;
  // Small log: the whole-file decode path.
  writeFile(f.dir, `${p.memory}/lessons.jsonl`, BAD_UTF8);
  writeFile(f.dir, `${p.memory}/progress.jsonl`, BAD_UTF8);
  // Over-window log: the bounded tail-window decode path (tail=1 => a
  // 16 KiB window, so the corrupt tail line is inside the window).
  const valid = [];
  for (let i = 0; i < 400; i += 1) {
    valid.push(JSON.stringify({ at: new Date().toISOString(),
      taskId: crypto.randomUUID(), title: `pad ${i}` }) + '\n');
  }
  writeFile(f.dir, `${p.memory}/activity.jsonl`,
    Buffer.concat([Buffer.from(valid.join(''), 'utf8'), BAD_UTF8]));
  const api = createApiServer({
    project: f.dir, config: CONFIG_REL, port: 0,
  });
  try {
    const bound = await api.listen();
    const base = `http://127.0.0.1:${bound.port}`;
    const cases = [
      '/api/memory?log=lessons',
      '/api/memory?log=activity&tail=1',
      '/api/graph/files',
    ];
    for (const rel of cases) {
      const res = await fetch(`${base}${rel}`);
      const body = await res.json();
      assert.equal(res.status, 422, `${rel} -> ${res.status}`);
      assert.ok(String(body.error.code).includes('MALFORMED'),
        `${rel} code ${body.error.code}`);
    }
  } finally {
    await api.close();
    cleanup(f.dir);
  }
});

test('corrupt UTF-8 in stored docs returns 422 MALFORMED, not 500', async () => {
  const f = baseFixture();
  const p = f.ctx.config.paths;
  const task = createTask(f.ctx, {
    title: 'T', contract: 'C', authorContext: 'a', scope: [],
  });
  writeFile(f.dir, `${p.tasks}/${task.id}.md`, BAD_UTF8);
  writeFile(f.dir, `${p.plans}/broken-plan.md`, BAD_UTF8);
  writeFile(f.dir, `${p.decisions}/broken-doc.md`, BAD_UTF8);
  writeFile(f.dir, `${p.reports}/broken-status.json`, BAD_UTF8);
  writeFile(f.dir, `${p.reports}/syntax-status.json`, 'not json\n');
  writeFile(f.dir, '.scopegrain/prompts/bad.md', BAD_UTF8);
  writeJson(f.dir, '.scopegrain/catalog.json', {
    schemaVersion: 2,
    entries: [
      { kind: 'prompt', id: 'bad', path: 'prompts/bad.md',
        description: 'Corrupt prompt',
        sha256: crypto.createHash('sha256').update(BAD_UTF8).digest('hex') },
    ],
  });
  const api = createApiServer({
    project: f.dir, config: CONFIG_REL, port: 0,
  });
  try {
    const bound = await api.listen();
    const base = `http://127.0.0.1:${bound.port}`;
    const cases = [
      `/api/tasks/${task.id}/doc`,
      '/api/plan-docs/broken-plan.md',
      '/api/artifact-docs/decision/broken-doc.md',
      '/api/reports/broken-status.json',
      '/api/catalog/prompt/bad',
    ];
    for (const rel of cases) {
      const res = await fetch(`${base}${rel}`);
      const body = await res.json();
      assert.equal(res.status, 422, `${rel} -> ${res.status}`);
      assert.ok(String(body.error.code).includes('MALFORMED'),
        `${rel} code ${body.error.code}`);
    }
    const badJson = await fetch(`${base}/api/reports/syntax-status.json`);
    assert.equal(badJson.status, 422);
    assert.equal((await badJson.json()).error.code, 'MALFORMED_JSON');
  } finally {
    await api.close();
    cleanup(f.dir);
  }
});

test('catalog locale=es resolves the flat translation for a tiered entry', async () => {
  const f = baseFixture();
  const en = 'English canonical body\n';
  const es = 'Cuerpo canonico en espanol\n';
  writeFile(f.dir, '.scopegrain/commands/plan-work.md', en);
  writeFile(f.dir, 'resources/i18n/es/commands/plan-work.md', es);
  writeJson(f.dir, '.scopegrain/catalog.json', {
    schemaVersion: 2,
    entries: [{
      kind: 'command', id: 'plan-work',
      path: 'commands/plan-work.md',
      description: 'Plan work',
      modes: ['default'],
      sha256: crypto.createHash('sha256').update(en).digest('hex'),
    }],
  });
  const api = createApiServer({ project: f.dir, config: CONFIG_REL, port: 0 });
  try {
    const bound = await api.listen();
    const base = `http://127.0.0.1:${bound.port}`;
    const enRes = await fetch(`${base}/api/catalog/command/plan-work`);
    const enBody = await enRes.json();
    assert.equal(enRes.status, 200);
    assert.equal(enBody.doc.locale, 'en');
    // Canonical paths are tiered; translations stay flat. A verbatim
    // concatenation would look for i18n/es/resources/core/... and silently
    // fall back to English for every entry.
    const esRes = await fetch(
      `${base}/api/catalog/command/plan-work?locale=es`);
    const esBody = await esRes.json();
    assert.equal(esRes.status, 200);
    assert.equal(esBody.doc.locale, 'es');
    assert.equal(esBody.doc.body, es);
  } finally {
    await api.close();
    cleanup(f.dir);
  }
});
