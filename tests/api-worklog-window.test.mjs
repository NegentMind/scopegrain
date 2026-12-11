// SPDX-License-Identifier: Apache-2.0
// Worklog window honesty (BC-VI-008): a finite tail that drops older lines
// must flag truncated and echo the effective window size.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createApiServer } from '../src/api/server.mjs';
import { bootstrappedMiniCtx, cleanup } from './helpers.mjs';

const CONFIG_REL = '.scopegrain/config.json';

async function serve(dir) {
  const api = createApiServer({
    project: dir, config: CONFIG_REL, port: 0,
  });
  const bound = await api.listen();
  const base = `http://${api.host}:${bound.port}`;
  return {
    get: async (rel) => {
      const res = await fetch(`${base}${rel}`);
      return { status: res.status, body: await res.json() };
    },
    close: () => api.close(),
  };
}

test('memory window flags truncation and echoes the effective tail', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  const srv = await serve(dir);
  try {
    const logAbs = path.join(dir,
      ctx.config.paths.memory, 'lessons.jsonl');
    fs.mkdirSync(path.dirname(logAbs), { recursive: true });
    const lines = Array.from({ length: 250 }, (_, i) =>
      JSON.stringify({ text: `lesson ${i}` }));
    fs.writeFileSync(logAbs, lines.join('\n') + '\n', 'utf8');

    const win = await srv.get('/api/memory?log=lessons&tail=200');
    assert.equal(win.status, 200);
    assert.equal(win.body.entries.length, 200);
    assert.equal(win.body.truncated, true);
    assert.equal(win.body.tail, 200);
    assert.equal(win.body.entries.at(-1).text, 'lesson 249');

    const whole = await srv.get('/api/memory?log=lessons&tail=1000');
    assert.equal(whole.status, 200);
    assert.equal(whole.body.entries.length, 250);
    assert.equal(whole.body.truncated, false);
    assert.equal(whole.body.tail, 1000);

    // Exact fit: window == line count drops nothing and must not flag.
    const exact = await srv.get('/api/memory?log=lessons&tail=250');
    assert.equal(exact.status, 200);
    assert.equal(exact.body.entries.length, 250);
    assert.equal(exact.body.truncated, false);
  } finally {
    await srv.close();
    cleanup(dir);
  }
});
