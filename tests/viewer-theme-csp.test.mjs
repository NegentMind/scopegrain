// SPDX-License-Identifier: Apache-2.0
// CSP regression (task f587ae6b): the viewer's pre-paint theme boot must
// not rely on an inline <script>, because the static server sends
// `script-src 'self'` and every load would log a CSP violation while the
// stored theme failed to apply before first paint. index.html loads a
// same-origin classic script copied from viewer/public instead.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const INDEX = path.join(ROOT, 'viewer', 'index.html');
const BOOT = path.join(ROOT, 'viewer', 'public', 'theme-boot.js');

test('viewer index.html has no inline script and loads the theme boot externally', () => {
  const html = fs.readFileSync(INDEX, 'utf8');
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  assert.ok(scripts.length >= 2,
    'expected the theme boot and module entry scripts');

  for (const [, attrs, body] of scripts) {
    assert.match(attrs, /\bsrc\s*=/i,
      'inline <script> is blocked by CSP script-src \'self\'');
    assert.equal(body.trim(), '',
      'a <script src> tag must not carry an inline body');
  }

  // The boot script must be a blocking same-origin external script in
  // <head>, before the deferred module entry, so it applies the theme
  // before first paint.
  assert.match(html, /<script\s+src="\/theme-boot\.js"><\/script>/);
  const bootAt = html.indexOf('src="/theme-boot.js"');
  const entryAt = html.indexOf('src="/src/main.tsx"');
  assert.ok(bootAt > 0 && entryAt > bootAt,
    'theme boot must precede the module entry');
  assert.ok(bootAt < html.indexOf('<body>'),
    'theme boot must be in <head> to run before first paint');

  // CSP script-src 'self' also rejects inline event handlers.
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i);
});

test('viewer/public ships the classic theme boot script', () => {
  assert.ok(fs.existsSync(BOOT),
    'viewer/public/theme-boot.js is missing');
  const source = fs.readFileSync(BOOT, 'utf8');
  assert.match(source, /scopegrain-viewer-theme/);
  assert.match(source, /prefers-color-scheme:\s*dark/);
  assert.match(source, /classList\.add\('dark'\)/);
  assert.doesNotMatch(source, /^\s*(?:import|export)\b/m,
    'boot script must stay a classic script');
});
