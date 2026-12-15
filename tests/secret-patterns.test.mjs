// SPDX-License-Identifier: Apache-2.0
// The shared credential catalog (secret-patterns.mjs): shapes are recognized
// by a stable tag and rejected at ingest with the tag and location only --
// the matched bytes never reach an error, receipt or log. Every fixture is
// assembled at runtime so this file carries no complete secret shape.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SECRET_CONTENT_RES,
  SECRET_INGEST_CODE,
  rejectSecretMaterial,
  secretPatternTag,
} from '../src/core/secret-patterns.mjs';

const join = (...parts) => parts.join('');
const repeat = (ch, n) => ch.repeat(n);

test('credential-named files are tagged by name, at any depth', () => {
  // The name pattern is anchored on the final segment/extension: a bare
  // `credentials` matches, `credentials.json` does not (its suffix is json).
  for (const rel of ['id_rsa', '.env', 'credentials',
    'records/id_ed25519', 'config/service.pem']) {
    assert.equal(secretPatternTag('harmless text', rel), 'secret-filename', rel);
  }
  for (const rel of ['notes.md', 'environment.md', 'envelope.json', '']) {
    assert.equal(secretPatternTag('harmless text', rel), null, rel);
  }
});

test('every content pattern family is reachable and tagged by its stable index', () => {
  const fixtures = [
    [0, join('-----BEGIN ', 'RSA PRIVATE KEY', '-----')],
    [1, join('AKIA', 'IOSFODNN7EXAMPLE')],
    [2, join('ghp', '_', repeat('a', 36))],
    [3, join('github', '_pat_', repeat('A', 22))],
    [4, join('xoxb', '-1234567890-', 'abcdefghij')],
    [5, join('sk', '-', repeat('a', 20))],
    [6, join('AIza', repeat('A', 35))],
    [7, join('Bearer ', repeat('a', 20))],
    [8, join('{"', 'api_key', '": "', repeat('v', 8), '"}')],
    [9, join('api_key', '=', repeat('a', 12))],
    [10, join('eyJ', repeat('a', 8), '.', repeat('b', 8), '.', repeat('c', 8))],
    [11, join('DefaultEndpointsProtocol', '=https')],
    [12, join('AccountKey', '=', repeat('A', 20))],
    [13, join('sk', '_live_', repeat('a', 16))],
    [14, join('xapp', '-', repeat('a', 10))],
  ];
  // The catalog order is contractual: one fixture per pattern, tag = index.
  assert.equal(fixtures.length, SECRET_CONTENT_RES.length);
  for (const [index, text] of fixtures) {
    assert.equal(secretPatternTag(text), `secret-pattern-${index}`, `pattern ${index}`);
  }
});

test('the first catalog match wins, not the first match in the text', () => {
  const jwtFirstInText = join(
    'eyJ', repeat('a', 8), '.', repeat('b', 8), '.', repeat('c', 8),
    ' ', 'AKIA', 'IOSFODNN7EXAMPLE');
  assert.equal(secretPatternTag(jwtFirstInText), 'secret-pattern-1');
});

test('a credential filename outranks content', () => {
  assert.equal(secretPatternTag(join('AKIA', 'IOSFODNN7EXAMPLE'), '.env'),
    'secret-filename');
});

test('hex digests, UUIDs and ordinary prose are not credential hits', () => {
  assert.equal(secretPatternTag(repeat('ab12', 16)), null);
  assert.equal(secretPatternTag('123e4567-e89b-12d3-a456-426614174000'), null);
  assert.equal(secretPatternTag('rename a file and retry the operation'), null);
  assert.equal(secretPatternTag(''), null);
  assert.equal(secretPatternTag(null), null);
});

test('rejection reports the tag and location, never the matched bytes', () => {
  const secret = join('AKIA', 'IOSFODNN7EXAMPLE');
  const tag = secretPatternTag(secret);
  assert.equal(tag, 'secret-pattern-1');
  assert.throws(() => rejectSecretMaterial(tag, 'journal ingest'), (e) => {
    assert.equal(e.code, SECRET_INGEST_CODE);
    assert.match(e.message, /secret-pattern-1/);
    assert.match(e.message, /journal ingest/);
    assert.ok(!e.message.includes(secret), 'the matched value must not leak');
    assert.ok(!e.message.includes('IOSFODNN7EXAMPLE'), 'no fragment leaks either');
    return true;
  });
});
