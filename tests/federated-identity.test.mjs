// SPDX-License-Identifier: Apache-2.0
// Federated identity consumption (task 447). Scopegrain verifies ID tokens
// from the client's IdP offline against an injected JWKS and maps groups to
// the existing roles (author/reviewer/owner). It never issues tokens, stores
// credentials or fetches discovery/JWKS documents. Local mode degrades to an
// explicit `declared` attestation and `authenticatesEvidence` stays false.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildFederatedIdentityAttestation,
  loadFederatedIdentityPolicy,
  mapGroupsToPolicyRoles,
  validateFederatedIdentityAttestation,
  validateFederatedIdentityPolicy,
  validateOidcDiscovery,
  validateReview,
  verifyFederatedIdToken,
} from '../src/core/evidence.mjs';
import { loadLimits, resetPolicyCaches } from '../src/core/policy.mjs';
import { cleanup, makeTempDir } from './helpers.mjs';

const NOW = 1767225600; // 2026-01-01T00:00:00Z
const ISSUER = 'https://idp.example/tenant-a';
const AUDIENCE = 'scopegrain';

// ── Simulated IdP: real keys, real signatures, no network ────────────────
const IDP_CACHE = new Map();
function createIdp(alg) {
  if (alg === 'RS256') {
    const { publicKey, privateKey } = crypto.generateKeyPairSync(
      'rsa', { modulusLength: 2048 });
    return { alg, kid: 'rsa-1', privateKey,
      jwk: { ...publicKey.export({ format: 'jwk' }),
        kid: 'rsa-1', use: 'sig', alg: 'RS256' } };
  }
  if (alg === 'ES256') {
    const { publicKey, privateKey } = crypto.generateKeyPairSync(
      'ec', { namedCurve: 'P-256' });
    return { alg, kid: 'ec-1', privateKey,
      jwk: { ...publicKey.export({ format: 'jwk' }),
        kid: 'ec-1', use: 'sig', alg: 'ES256' } };
  }
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  return { alg: 'EdDSA', kid: 'ed-1', privateKey,
    jwk: { ...publicKey.export({ format: 'jwk' }),
      kid: 'ed-1', use: 'sig', alg: 'EdDSA' } };
}
function idp(alg = 'RS256') {
  if (!IDP_CACHE.has(alg)) IDP_CACHE.set(alg, createIdp(alg));
  return IDP_CACHE.get(alg);
}
function jwks(alg = 'RS256') {
  return { keys: [structuredClone(idp(alg).jwk)] };
}
function encodeJson(value) {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}
function signJwt(alg, payload, header = {}) {
  const fixture = idp(alg);
  const h = { alg, kid: fixture.kid, typ: 'JWT', ...header };
  const input = `${encodeJson(h)}.${encodeJson(payload)}`;
  const data = Buffer.from(input, 'utf8');
  let signature;
  if (alg === 'RS256') {
    signature = crypto.sign('sha256', data, fixture.privateKey);
  } else if (alg === 'ES256') {
    signature = crypto.sign('sha256', data,
      { key: fixture.privateKey, dsaEncoding: 'ieee-p1363' });
  } else {
    signature = crypto.sign(null, data, fixture.privateKey);
  }
  return `${input}.${signature.toString('base64url')}`;
}
function claims(over = {}) {
  return {
    iss: ISSUER, sub: 'user-1', aud: AUDIENCE,
    iat: NOW - 60, exp: NOW + 3600, groups: ['sg-reviewers'], ...over,
  };
}
function verify(token, over = {}) {
  return verifyFederatedIdToken(token, {
    jwks: jwks(), issuer: ISSUER, audience: AUDIENCE, now: NOW, ...over,
  });
}
function rejects(fn, pattern) {
  assert.throws(fn,
    (e) => e.code === 'INVALID_EVIDENCE' && pattern.test(e.message));
}
function rejectsPolicy(fn, pattern) {
  assert.throws(fn,
    (e) => e.code === 'POLICY_MALFORMED' && pattern.test(e.message));
}

// ── Token verification ───────────────────────────────────────────────────
test('a valid RS256 ID token verifies offline into normalized claims', () => {
  const token = signJwt('RS256', claims());
  const out = verify(token);
  assert.deepEqual(out, {
    issuer: ISSUER,
    subject: 'user-1',
    audience: [AUDIENCE],
    groups: ['sg-reviewers'],
    algorithm: 'RS256',
    keyId: 'rsa-1',
    issuedAt: new Date((NOW - 60) * 1000).toISOString(),
    expiresAt: new Date((NOW + 3600) * 1000).toISOString(),
    verifiedAt: new Date(NOW * 1000).toISOString(),
    tokenDigest: crypto.createHash('sha256').update(token, 'utf8')
      .digest('hex'),
  });
  assert.equal(Object.hasOwn(out, 'token'), false);
});

test('the closed algorithm table verifies ES256 and EdDSA too', () => {
  for (const alg of ['ES256', 'EdDSA']) {
    const out = verify(signJwt(alg, claims()), { jwks: jwks(alg) });
    assert.equal(out.algorithm, alg);
    assert.equal(out.subject, 'user-1');
  }
});

test('signature, algorithm and key confusion fail closed', () => {
  const token = signJwt('RS256', claims());
  const [h, , s] = token.split('.');
  const tamperedPayload = `${h}.${encodeJson(claims({ sub: 'attacker' }))}.${s}`;
  rejects(() => verify(tamperedPayload), /signature/);
  rejects(() => verify(`${h}.${token.split('.')[1]}.${'A'.repeat(s.length)}`),
    /signature/);
  rejects(() => verify(signJwt('RS256', claims(), { alg: 'none' })),
    /never accepted/);
  rejects(() => verify(signJwt('RS256', claims(), { alg: 'HS256' })),
    /alg must be one of/);
  rejects(() => verify(signJwt('RS256', claims(), { kid: '' })), /kid/);
  rejects(() => verify(signJwt('RS256', claims(), { kid: 'unknown' })),
    /not present/);
  const wrongAlg = jwks();
  wrongAlg.keys[0].alg = 'ES256';
  rejects(() => verify(token, { jwks: wrongAlg }), /declares algorithm/);
  const encKey = jwks();
  encKey.keys[0].use = 'enc';
  rejects(() => verify(token, { jwks: encKey }), /signing key/);
  const privateKey = jwks();
  privateKey.keys[0].d = 'private';
  rejects(() => verify(token, { jwks: privateKey }), /private key material/);
  // x5c is declared-untrusted: the chain is never validated, so a JWKS that
  // carries one is rejected instead of silently ignoring the extra material.
  const withChain = jwks();
  withChain.keys[0].x5c = ['MIIBszCCAVmgAwIBAgIU'];
  rejects(() => verify(token, { jwks: withChain }), /x5c/);
  rejects(() => verify(token, { jwks: { keys: [jwks().keys[0], jwks().keys[0]] } }),
    /multiple keys/);
  rejects(() => verify(signJwt('RS256', claims(), { jku: 'https://evil.example' })),
    /out of band/);
  rejects(() => verify(signJwt('RS256', claims(), { crit: ['exp'] })),
    /crit/);
  const ecToken = signJwt('ES256', claims());
  rejects(() => verify(ecToken, { jwks: jwks('RS256') }), /not present/);
});

test('issuer, audience, nonce and temporal claims are enforced', () => {
  rejects(() => verify(signJwt('RS256', claims({ iss: 'https://other' }))),
    /issuer/);
  rejects(() => verify(signJwt('RS256', claims({ aud: 'other' }))),
    /audience/);
  assert.equal(
    verify(signJwt('RS256', claims({ azp: AUDIENCE }))).subject, 'user-1');
  rejects(() => verify(signJwt('RS256', claims({ azp: 'other' }))),
    /azp/);
  // Multiple audiences: OIDC requires azp to be present and to name this
  // client (the expected audience), not merely one of the aud values.
  assert.deepEqual(
    verify(signJwt('RS256', claims({ aud: ['other', AUDIENCE], azp: AUDIENCE }))).audience,
    [AUDIENCE, 'other'].sort());
  rejects(() => verify(signJwt('RS256', claims({ aud: ['other', AUDIENCE] }))),
    /azp is required/);
  rejects(() => verify(signJwt('RS256',
    claims({ aud: ['other', AUDIENCE], azp: 'other' }))), /azp/);
  rejects(() => verify(signJwt('RS256', claims({ azp: 7 }))), /azp/);
  rejects(() => verify(signJwt('RS256', claims({ exp: NOW - 60 }))),
    /expired/);
  rejects(() => verify(signJwt('RS256', claims({ nbf: NOW + 61 }))),
    /nbf/);
  rejects(() => verify(signJwt('RS256', claims({ iat: NOW + 61 }))),
    /iat/);
  rejects(() => verify(signJwt('RS256', claims({ exp: undefined }))),
    /exp/);
  rejects(() => verify(signJwt('RS256', claims({ exp: 'soon' }))),
    /exp/);
  rejects(() => verify(signJwt('RS256', claims({ sub: '' }))), /sub/);
  const nonceToken = signJwt('RS256', claims({ nonce: 'n-1' }));
  rejects(() => verify(nonceToken, { nonce: 'n-2' }), /nonce/);
  assert.equal(verify(nonceToken, { nonce: 'n-1' }).subject, 'user-1');
});

test('malformed tokens fail closed before any claim is trusted', () => {
  rejects(() => verify('a.b'), /three JWT segments/);
  rejects(() => verify(''), /non-empty string/);
  const token = signJwt('RS256', claims());
  const [h, p, s] = token.split('.');
  rejects(() => verify(`${h}.${p}.${s}=`), /base64url/);
  rejects(() => verify(`${encodeJson('not-an-object')}.${p}.${s}`),
    /JSON object/);
  rejects(() => verify(`${encodeJson([])}.${p}.${s}`), /JSON object/);
  rejects(() => verify(`${h}.${encodeJson([1, 2])}.${s}`), /JSON object/);
  const invalidUtf8 = Buffer.from([0xff, 0xfe]).toString('base64url');
  rejects(() => verify(`${invalidUtf8}.${p}.${s}`), /UTF-8/);
});

test('groups normalize from a string or array claim, under a configurable name', () => {
  assert.deepEqual(verify(signJwt('RS256', claims({ groups: 'b a a' }))).groups,
    ['a', 'b']);
  assert.deepEqual(
    verify(signJwt('RS256', claims({ groups: ['b', 'a', 'b'] }))).groups,
    ['a', 'b']);
  assert.deepEqual(
    verify(signJwt('RS256', claims({ roles: ['r1'] })),
      { groupsClaim: 'roles' }).groups,
    ['r1']);
  rejects(() => verify(signJwt('RS256', claims({ groups: [1] }))),
    /non-empty string/);
  rejects(() => verify(signJwt('RS256', claims({ groups: {} }))),
    /string or an array/);
});

// ── Group -> role mapping ────────────────────────────────────────────────
const MAPPING = {
  author: ['sg-authors'], reviewer: ['sg-reviewers'], owner: ['sg-owners'],
};

test('groups map onto the existing policy roles, unknown groups grant nothing', () => {
  assert.deepEqual(
    mapGroupsToPolicyRoles(['sg-owners', 'sg-reviewers', 'unknown'], MAPPING),
    ['reviewer', 'owner']);
  assert.deepEqual(mapGroupsToPolicyRoles(['unknown'], MAPPING), []);
  assert.deepEqual(mapGroupsToPolicyRoles([], MAPPING), []);
  // Exact, case-sensitive group names: no fuzzy privilege.
  assert.deepEqual(mapGroupsToPolicyRoles(['SG-REVIEWERS'], MAPPING), []);
});

test('the group mapping is closed and disjoint', () => {
  rejectsPolicy(() => mapGroupsToPolicyRoles([], {
    reviewer: ['g'], owner: ['g'],
  }), /both/);
  rejectsPolicy(() => mapGroupsToPolicyRoles([], { reviewer: ['g', 'g'] }),
    /repeats/);
  rejectsPolicy(() => mapGroupsToPolicyRoles([], { admin: ['g'] }),
    /unknown role/);
  rejectsPolicy(() => mapGroupsToPolicyRoles([], { reviewer: [1] }),
    /non-empty group name/);
  rejects(() => mapGroupsToPolicyRoles('g', MAPPING), /must be an array/);
  rejects(() => mapGroupsToPolicyRoles(['g', 'g'], MAPPING), /duplicated/);
});

// ── Recorded attestation ────────────────────────────────────────────────
function attestation(over = {}) {
  const token = signJwt('RS256', claims());
  return {
    source: 'oidc', ...verify(token), roles: ['reviewer'], ...over,
  };
}

test('declared is the honest local label and oidc attestations normalize', () => {
  assert.deepEqual(validateFederatedIdentityAttestation({ source: 'declared' }),
    { source: 'declared' });
  const out = validateFederatedIdentityAttestation(attestation());
  assert.equal(out.source, 'oidc');
  assert.deepEqual(out.groups, ['sg-reviewers']);
  assert.deepEqual(out.roles, ['reviewer']);
  assert.match(out.tokenDigest, /^[0-9a-f]{64}$/);
  assert.equal(Object.hasOwn(out, 'token'), false);
});

test('raw credentials and self-asserted fields are never recordable', () => {
  for (const key of ['idToken', 'accessToken', 'refreshToken', 'clientSecret',
    'authorization', 'jwt', 'bearer']) {
    rejects(() => validateFederatedIdentityAttestation(
      attestation({ [key]: 'secret' })), /never stored/);
  }
  rejects(() => validateFederatedIdentityAttestation(
    attestation({ claims: { sub: 'x' } })), /unknown key/);
  rejects(() => validateFederatedIdentityAttestation(
    attestation({ tokenDigest: 'ABC' })), /tokenDigest/);
  rejects(() => validateFederatedIdentityAttestation(
    attestation({ roles: ['admin'] })), /roles/);
  rejects(() => validateFederatedIdentityAttestation(
    attestation({ subject: '' })), /subject/);
  rejects(() => validateFederatedIdentityAttestation(
    attestation({ expiresAt: attestation().verifiedAt })), /expiresAt/);
  rejects(() => validateFederatedIdentityAttestation(
    attestation({ source: 'idp' })), /declared.*oidc/);
  rejects(() => validateFederatedIdentityAttestation(
    attestation({ roles: ['owner'] }),
    { groupRoleMapping: MAPPING }), /do not match/);
});

// ── Review evidence compatibility ───────────────────────────────────────
const reviewTask = { authorContext: 'author-label' };
function freshReview(over = {}) {
  return {
    schemaVersion: 2, mode: 'fresh', reviewer: 'reviewer-label',
    authorContext: 'author-label', reviewerContext: 'reviewer-label',
    authorContextId: crypto.randomUUID(),
    reviewerContextId: crypto.randomUUID(),
    verdict: 'approve', ...over,
  };
}

test('review identity is optional, schemaVersion-2 only and legacy-safe', () => {
  const legacy = {
    mode: 'fresh', reviewer: 'r', authorContext: 'author-label',
    reviewerContext: 'other', verdict: 'approve',
  };
  assert.deepEqual(validateReview(legacy, reviewTask), legacy);
  const withDeclared = freshReview({ identity: { source: 'declared' } });
  assert.deepEqual(validateReview(withDeclared, reviewTask).identity,
    { source: 'declared' });
  // The canonical policy declares local mode with an empty mapping, so an
  // oidc attestation is recordable only when it asserts no mapped role.
  const withOidc = freshReview({ identity: attestation({ roles: [] }) });
  assert.equal(validateReview(withOidc, reviewTask).identity.source, 'oidc');
  // Review validation re-checks the mapping: a record cannot self-assert
  // a role the declared policy does not grant.
  rejects(() => validateReview(
    freshReview({ identity: attestation() }), reviewTask), /do not match/);
  rejects(() => validateReview(
    { ...legacy, identity: { source: 'declared' } }, reviewTask),
  /schemaVersion 2/);
  rejects(() => validateReview(freshReview({
    identity: { source: 'declared', idToken: 'x' },
  }), reviewTask), /never stored/);
  rejects(() => validateReview({
    mode: 'waived', owner: 'o', reference: 'r', reason: 'why',
    verdict: 'approve', identity: { source: 'declared' },
  }, reviewTask), /waived/);
});

// ── Policy ──────────────────────────────────────────────────────────────
test('federation policy defaults to local mode with an empty mapping', () => {
  const defaults = validateFederatedIdentityPolicy(undefined);
  assert.equal(defaults.mode, 'local');
  assert.deepEqual(defaults.algorithms, ['RS256', 'ES256', 'EdDSA']);
  assert.deepEqual(defaults.groupRoleMapping,
    { author: [], reviewer: [], owner: [] });
  const canonical = loadFederatedIdentityPolicy();
  assert.equal(canonical.mode, 'local');
  assert.deepEqual(canonical.groupRoleMapping,
    { author: [], reviewer: [], owner: [] });
});

test('federation policy is closed and fails closed typed', () => {
  assert.equal(validateFederatedIdentityPolicy({
    mode: 'oidc', groupRoleMapping: MAPPING,
  }).mode, 'oidc');
  rejectsPolicy(() => validateFederatedIdentityPolicy({ mode: 'idp' }),
    /mode/);
  rejectsPolicy(() => validateFederatedIdentityPolicy({ algorithms: ['HS256'] }),
    /not supported/);
  rejectsPolicy(() => validateFederatedIdentityPolicy(
    { algorithms: ['RS256', 'RS256'] }), /repeated/);
  rejectsPolicy(() => validateFederatedIdentityPolicy(
    { algorithms: [] }), /non-empty/);
  rejectsPolicy(() => validateFederatedIdentityPolicy(
    { clockSkewSeconds: -1 }), /clockSkewSeconds/);
  rejectsPolicy(() => validateFederatedIdentityPolicy(
    { clockSkewSeconds: 301 }), /clockSkewSeconds/);
  rejectsPolicy(() => validateFederatedIdentityPolicy(
    { groupsClaim: ' groups' }), /groupsClaim/);
  rejectsPolicy(() => validateFederatedIdentityPolicy({ extra: true }),
    /unknown key/);
  rejectsPolicy(() => validateFederatedIdentityPolicy(
    { mode: 'local', groupRoleMapping: { reviewer: ['g'] } }),
  /mode local/);
});

test('the policy block is read from operation limits on the declared lane', () => {
  const dir = makeTempDir('federation-policy');
  try {
    const canonical = JSON.parse(fs.readFileSync(
      new URL('../policy/operation-limits.json', import.meta.url), 'utf8'));
    canonical.federatedIdentity = {
      mode: 'oidc', algorithms: ['ES256'],
      groupRoleMapping: { reviewer: ['sg-reviewers'] },
    };
    fs.writeFileSync(path.join(dir, 'operation-limits.json'),
      JSON.stringify(canonical));
    const policy = loadFederatedIdentityPolicy({ policyDir: dir });
    assert.equal(policy.mode, 'oidc');
    assert.deepEqual(policy.algorithms, ['ES256']);
    assert.deepEqual(policy.groupRoleMapping.reviewer, ['sg-reviewers']);
  } finally { cleanup(dir); }
});

test('operation limits validate federatedIdentity eagerly at load', () => {
  resetPolicyCaches();
  const dir = makeTempDir('federation-limits');
  const policyDir = path.join(dir, 'policy');
  fs.mkdirSync(policyDir, { recursive: true });
  const canonical = JSON.parse(fs.readFileSync(
    new URL('../policy/operation-limits.json', import.meta.url), 'utf8'));
  const write = (mut) => {
    const d = structuredClone(canonical);
    mut(d);
    fs.writeFileSync(path.join(policyDir, 'operation-limits.json'),
      JSON.stringify(d));
    resetPolicyCaches();
  };
  try {
    write((d) => { delete d.federatedIdentity; });
    assert.equal(loadLimits({ policyDir }).federatedIdentity, undefined,
      'absent federatedIdentity stays a supported legacy shape');
    write((d) => {
      d.federatedIdentity = {
        mode: 'oidc', groupRoleMapping: { reviewer: ['sg-reviewers'] },
      };
    });
    assert.equal(loadLimits({ policyDir }).federatedIdentity.mode, 'oidc');
    for (const bad of [
      null, [], 'garbage', { mode: 'idp' }, { algorithms: ['HS256'] },
      { algorithms: ['RS256', 'RS256'] }, { clockSkewSeconds: 301 },
      { mode: 'local', groupRoleMapping: { reviewer: ['g'] } },
      { groupRoleMapping: { reviewer: ['g'], owner: ['g'] } },
      { extra: true },
    ]) {
      write((d) => { d.federatedIdentity = bad; });
      assert.throws(() => loadLimits({ policyDir }),
        (e) => e.code === 'POLICY_MALFORMED'
          && /federatedIdentity/.test(e.message),
        `federatedIdentity ${JSON.stringify(bad)} must fail closed`);
    }
  } finally {
    resetPolicyCaches();
    cleanup(dir);
  }
});

// ── Discovery (validated, never fetched) ────────────────────────────────
test('discovery pins issuer/jwks_uri and intersects advertised algorithms', () => {
  const doc = {
    issuer: ISSUER,
    jwks_uri: `${ISSUER}/jwks`,
    id_token_signing_alg_values_supported: ['RS256', 'HS256'],
  };
  assert.deepEqual(validateOidcDiscovery(doc, { issuer: ISSUER }), {
    issuer: ISSUER, jwksUri: `${ISSUER}/jwks`, algorithms: ['RS256'],
  });
  assert.deepEqual(validateOidcDiscovery({ issuer: ISSUER, jwks_uri: `${ISSUER}/jwks` }).algorithms,
    ['RS256', 'ES256', 'EdDSA']);
  rejects(() => validateOidcDiscovery(doc, { issuer: 'https://other' }),
    /issuer/);
  rejects(() => validateOidcDiscovery({ issuer: ISSUER }), /jwks_uri/);
  rejects(() => validateOidcDiscovery({ issuer: ISSUER, jwks_uri: 'http://idp/jwks' }),
    /https/);
  rejects(() => validateOidcDiscovery({ issuer: 'not-a-url', jwks_uri: `${ISSUER}/jwks` }),
    /absolute URL/);
  rejects(() => validateOidcDiscovery({
    issuer: ISSUER, jwks_uri: `${ISSUER}/jwks`,
    id_token_signing_alg_values_supported: ['HS256'],
  }), /no algorithm/);
});

// ── End-to-end degradation and no network ──────────────────────────────
test('local mode degrades to declared; a token without IdP config is refused', () => {
  assert.deepEqual(buildFederatedIdentityAttestation(),
    { source: 'declared' });
  assert.deepEqual(
    buildFederatedIdentityAttestation({ policy: { mode: 'local' } }),
    { source: 'declared' });
  rejects(() => buildFederatedIdentityAttestation({
    policy: { mode: 'local' }, token: signJwt('RS256', claims()),
  }), /mode is local/);
});

test('oidc mode builds a role-mapped attestation without touching the network', () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = () => {
    calls += 1;
    throw new Error('network is forbidden');
  };
  try {
    const policy = {
      mode: 'oidc',
      groupRoleMapping: { reviewer: ['sg-reviewers'], owner: ['sg-owners'] },
    };
    const token = signJwt('RS256', claims({ groups: ['sg-owners', 'sg-reviewers'] }));
    const out = buildFederatedIdentityAttestation({
      token, jwks: jwks(), issuer: ISSUER, audience: AUDIENCE, now: NOW,
      policy,
    });
    assert.equal(out.source, 'oidc');
    assert.deepEqual(out.roles, ['reviewer', 'owner']);
    assert.equal(out.tokenDigest,
      crypto.createHash('sha256').update(token, 'utf8').digest('hex'));
    assert.equal(calls, 0);
    rejects(() => buildFederatedIdentityAttestation({
      token, jwks: jwks(), issuer: ISSUER, audience: AUDIENCE,
      now: NOW + 7200, policy,
    }), /expired/);
  } finally {
    globalThis.fetch = original;
  }
});
