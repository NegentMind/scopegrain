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
import {
  DEFAULT_ANSWERS, bootstrappedMiniCtx, cleanup,
} from './helpers.mjs';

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

// f2-folders: the declared reviews workspace is scanned in addition to the
// legacy flat dir inferred from paths.decisions. With the default config both
// are `.scopegrain/reviews` (deduped, no behaviour change); with a custom
// decisions path the declared dir would otherwise be missed.
test('declared reviews workspace joins the artifact-doc dirs', async () => {
  const { dir } = bootstrappedMiniCtx({
    ...DEFAULT_ANSWERS,
    paths: { ...DEFAULT_ANSWERS.paths, decisions: 'custom/decisions' },
  });
  const srv = await serve(dir);
  try {
    const reviewsDir = path.join(dir, '.scopegrain', 'reviews');
    fs.mkdirSync(reviewsDir, { recursive: true });
    fs.writeFileSync(path.join(reviewsDir, 'declared.md'), '# Declared\n', 'utf8');
    const res = await srv.get('/api/artifact-docs?kind=review');
    assert.equal(res.status, 200);
    const doc = res.body.docs.find((d) => d.name === 'declared.md');
    assert.ok(doc, JSON.stringify(res.body));
    assert.equal(doc.dir, '.scopegrain/reviews');
  } finally {
    await srv.close();
    cleanup(dir);
  }
});

// 499 point (2), additive API: the list payload already carries `dir`
// per doc, but the detail endpoint resolved by name alone (first dir
// wins), so two same-name docs in canonical vs legacy dirs collapsed
// to one content. Optional ?dir= (whitelisted to the kind's doc dirs)
// disambiguates; omitting it keeps the legacy first-match behaviour.
test('artifact-doc detail disambiguates same-name docs by dir (499)', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  const srv = await serve(dir);
  try {
    const canonicalRel = artifactDirRel(ctx, 'spec');
    const canonicalDir = path.join(dir, canonicalRel);
    fs.mkdirSync(canonicalDir, { recursive: true });
    fs.writeFileSync(path.join(canonicalDir, 'shared.md'), '# Canonical\n', 'utf8');
    const stateRoot = path.posix.dirname(
      ctx.config.paths.decisions.replaceAll('\\', '/'));
    const legacyRel = `${stateRoot}/specs`;
    const legacyDir = path.join(dir, legacyRel);
    fs.mkdirSync(legacyDir, { recursive: true });
    fs.writeFileSync(path.join(legacyDir, 'shared.md'), '# Legacy\n', 'utf8');

    // Legacy dir returns the legacy body, not the canonical first match.
    const legacy = await srv.get(
      `/api/artifact-docs/spec/shared.md?dir=${encodeURIComponent(legacyRel)}`);
    assert.equal(legacy.status, 200);
    assert.equal(legacy.body.dir, legacyRel);
    assert.match(legacy.body.doc, /Legacy/);

    // Canonical dir returns the canonical body.
    const canonical = await srv.get(
      `/api/artifact-docs/spec/shared.md?dir=${encodeURIComponent(canonicalRel)}`);
    assert.equal(canonical.status, 200);
    assert.equal(canonical.body.dir, canonicalRel);
    assert.match(canonical.body.doc, /Canonical/);

    // Back-compat: no dir keeps first-match (canonical) resolution.
    const plain = await srv.get('/api/artifact-docs/spec/shared.md');
    assert.equal(plain.status, 200);
    assert.equal(plain.body.dir, canonicalRel);

    // A dir outside the kind's whitelisted doc dirs is rejected, never
    // resolved as a path.
    const bogus = await srv.get(
      `/api/artifact-docs/spec/shared.md?dir=${encodeURIComponent('../outside')}`);
    assert.equal(bogus.status, 400);
  } finally {
    await srv.close();
    cleanup(dir);
  }
});
