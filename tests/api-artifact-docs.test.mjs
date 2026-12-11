// SPDX-License-Identifier: Apache-2.0
// artifact-docs scan-cap honesty (BC-VD-010): a directory whose matching
// documents exceed the scan cap must say truncated:true with the real
// total. (Unlike plan-docs, which separates has-next-page truncated from
// scanTruncated, this endpoint is unpaginated and flags the cap itself.)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createApiServer } from '../src/api/server.mjs';
import { artifactDirRel } from '../src/core/artifacts.mjs';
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

test('artifact-docs flags scan truncation with the real total', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  const srv = await serve(dir);
  try {
    const specDir = path.join(dir, artifactDirRel(ctx, 'spec'));
    fs.mkdirSync(specDir, { recursive: true });
    for (let i = 0; i < 502; i += 1) {
      fs.writeFileSync(
        path.join(specDir, `doc-${String(i).padStart(3, '0')}.md`),
        '# Doc\n', 'utf8');
    }
    // Legacy flat dir (<stateRoot>/specs, second candidate in
    // artifactDocDirs): totals aggregate across dirs, cap is per dir.
    const stateRoot = path.posix.dirname(
      ctx.config.paths.decisions.replaceAll('\\', '/'));
    const legacyDir = path.join(dir, stateRoot, 'specs');
    fs.mkdirSync(legacyDir, { recursive: true });
    for (let i = 0; i < 3; i += 1) {
      fs.writeFileSync(path.join(legacyDir, `legacy-${i}.md`), '# L\n', 'utf8');
    }
    const res = await srv.get('/api/artifact-docs?kind=spec');
    assert.equal(res.status, 200);
    assert.equal(res.body.docs.length, 504);
    assert.equal(res.body.truncated, true);
    assert.equal(res.body.total, 505);

    const small = await srv.get('/api/artifact-docs?kind=lesson');
    assert.equal(small.status, 200);
    assert.equal(small.body.truncated, false);
    assert.equal(small.body.total, small.body.docs.length);
  } finally {
    await srv.close();
    cleanup(dir);
  }
});
