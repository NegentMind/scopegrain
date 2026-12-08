// SPDX-License-Identifier: Apache-2.0
// API <-> viewer contract: the viewer's typed client (viewer/src/lib/api.ts)
// must only call API resources that the server actually serves. Catches the
// silent break where the viewer requests /api/<x> and the route table dropped
// or renamed it (the viewer would just show a 404 card).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ROUTES } from '../src/api/server.mjs';

test('every API resource the viewer calls exists in the route table', () => {
  const src = fs.readFileSync(
    new URL('../viewer/src/lib/api.ts', import.meta.url), 'utf8');
  const resources = new Set(
    [...src.matchAll(/\/api\/([a-z][a-z-]*)(?![\w.])/g)].map((m) => m[1]));
  const served = new Set(ROUTES.map((r) => r.pattern[1]));
  assert.ok(resources.size >= 20,
    `expected the viewer to use many resources, parsed ${resources.size}`);
  for (const resource of resources) {
    assert.ok(served.has(resource),
      `viewer calls /api/${resource} but no route serves it`);
  }
});
