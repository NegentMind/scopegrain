// SPDX-License-Identifier: Apache-2.0
// M-02: the viewer endpoint table in docs/viewer.md and docs/en/viewer.md
// must document every route declared in src/api/server.mjs (no missing and
// no phantom routes), so a new endpoint cannot ship undocumented.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROUTES } from '../src/api/server.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

function routePath(pattern) {
  return '/api/' + pattern.slice(1)
    .map((part) => (part.startsWith(':') ? part : part)).join('/');
}

function documentedPaths(file) {
  const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => l.trim() === '| Endpoint | Payload |');
  assert.notEqual(start, -1, `${file} has no endpoint table`);
  const paths = new Set();
  for (const line of lines.slice(start + 2)) {
    if (!line.startsWith('|')) break;
    for (const m of line.matchAll(/`(?:GET|PUT|POST|DELETE)?\s*(\/api\/[^`?\s]+)/g)) {
      paths.add(m[1].replace(/\/$/, ''));
    }
  }
  return paths;
}

test('docs/viewer.md and docs/en/viewer.md document every API route', () => {
  const routePaths = ROUTES.map((r) => routePath(r.pattern));
  for (const file of ['docs/viewer.md', 'docs/en/viewer.md']) {
    const documented = documentedPaths(file);
    const missing = routePaths.filter((p) => !documented.has(p));
    assert.deepEqual(missing, [], `${file} misses routes: ${missing.join(', ')}`);
    const routeSet = new Set(routePaths);
    const phantom = [...documented].filter((p) => !routeSet.has(p));
    assert.deepEqual(phantom, [],
      `${file} documents routes not declared in ROUTES: ${phantom.join(', ')}`);
  }
});

test('M-02 endpoints are in both viewer docs tables', () => {
  for (const file of ['docs/viewer.md', 'docs/en/viewer.md']) {
    const documented = documentedPaths(file);
    for (const required of [
      '/api/checklists', '/api/constitution', '/api/active-task',
      '/api/goals/:id',
    ]) {
      assert.ok(documented.has(required),
        `${file} lacks ${required}`);
    }
  }
});
