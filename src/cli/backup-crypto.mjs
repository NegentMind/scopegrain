// SPDX-License-Identifier: Apache-2.0
// Encrypted, authenticated backup artifacts (task 445).
//
// Format `SGBACKUP1` (declared, NOT age-compatible): the machine has no
// `age` binary and this task must not download one, so the artifact uses
// only Node's built-in crypto (`node:crypto`), which provides the same
// properties age would: confidentiality, authentication of header and
// ciphertext, and per-recipient key wrapping.
//
// Layout:  "SGBACKUP1\n" <headerLen decimal> "\n" <header JSON> <ciphertext>
// Header (closed schema): {schemaVersion, format, cipher, createdAt,
//   plaintext:{bytes, sha256}, iv, tag, recipients:[{fingerprint,
//   ephemeralPublic, wrapIv, wrapTag, wrappedKey}]}  (base64url fields)
// - A random 256-bit file key encrypts the plaintext with AES-256-GCM;
//   the GCM AAD binds format, createdAt, plaintext digest and every
//   recipient fingerprint/ephemeral public key, so any header edit fails
//   authentication.
// - Per recipient: ephemeral X25519 + ECDH with the recipient public key,
//   HKDF-SHA256 (RFC 5869) derives the wrapping key, AES-256-GCM wraps
//   the file key. Recipients are named ONLY by fingerprint =
//   sha256(SPKI DER of the public key). Private keys never enter an
//   artifact, a result object or a log line.
//
// The plaintext is a versioned archive of the plain v1 bundle (core
// `backup`/`restore` format, unchanged): manifest entries keep their
// per-file {rel, sha256, bytes}; every payload hash is verified here
// BEFORE anything is materialized, and core restore re-verifies again.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { err } from '../core/errors.mjs';
import { lstatOrNull, readDirBounded } from '../core/fsx.mjs';
import { assertDestination, resolveInside } from '../core/paths.mjs';

export const ARTIFACT_MAGIC = 'SGBACKUP1\n';
export const ARTIFACT_FORMAT = 'scopegrain-encrypted-backup';
export const ARCHIVE_MAGIC = 'SGBUNDLE-ARCHIVE v1\n';
export const MAX_ARTIFACT_BYTES = 512 * 1024 * 1024;
const MAX_KEY_BYTES = 64 * 1024;
const MAX_HEADER_BYTES = 128 * 1024;
// The plaintext archive header carries the whole bundle manifest
// (up to MAX_ARCHIVE_ENTRIES entries), so it needs a far larger bound
// than the artifact header. 10000 entries * ~200 bytes < 2 MiB.
const MAX_ARCHIVE_HEADER_BYTES = 8 * 1024 * 1024;
const MAX_RECIPIENTS = 16;
// Mirrors core MAX_MANIFEST_ENTRIES (src/core/lifecycle.mjs).
const MAX_ARCHIVE_ENTRIES = 10000;
const HEADER_KEYS = ['schemaVersion', 'format', 'cipher', 'createdAt',
  'plaintext', 'iv', 'tag', 'recipients'];
const RECIPIENT_KEYS = ['fingerprint', 'ephemeralPublic',
  'wrapIv', 'wrapTag', 'wrappedKey'];
const HEX64 = /^[0-9a-f]{64}$/;

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const b64u = (buf) => Buffer.from(buf).toString('base64url');
function unb64u(value, label) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]*$/.test(value)) {
    throw err('BACKUP_ARTIFACT_MALFORMED', `${label} is not base64url`);
  }
  return Buffer.from(value, 'base64url');
}

// RFC 5869 HKDF-SHA256, hand-rolled over HMAC so the artifact format does
// not depend on `hkdfSync` availability across Node builds.
function hkdfSha256(salt, ikm, info, length) {
  const prk = crypto.createHmac('sha256', salt).update(ikm).digest();
  const blocks = [];
  let prev = Buffer.alloc(0);
  for (let i = 1; Buffer.concat(blocks).length < length; i += 1) {
    prev = crypto.createHmac('sha256', prk)
      .update(Buffer.concat([prev, info, Buffer.from([i])])).digest();
    blocks.push(prev);
  }
  return Buffer.concat(blocks).subarray(0, length);
}

export function publicFingerprint(publicKey) {
  return sha256(publicKey.export({ type: 'spki', format: 'der' }));
}

function readKeyFile(file, label) {
  const abs = path.resolve(file);
  const st = lstatOrNull(abs);
  if (!st) throw err('INPUT_NOT_FOUND', `${label} not found: ${abs}`);
  if (!st.isFile() || st.isSymbolicLink()) {
    throw err('BACKUP_KEY_INVALID', `${label} is not a regular file: ${abs}`);
  }
  if (st.size > MAX_KEY_BYTES) {
    throw err('BACKUP_KEY_INVALID', `${label} exceeds ${MAX_KEY_BYTES} bytes`);
  }
  return fs.readFileSync(abs, 'utf8');
}

// Loads (never logs) an X25519 public key PEM. Returns {key, fingerprint}.
export function loadRecipientPublicKey(file) {
  const pem = readKeyFile(file, 'recipient public key');
  let key;
  try {
    key = crypto.createPublicKey(pem);
  } catch {
    throw err('BACKUP_KEY_INVALID', `unparseable recipient public key: ${file}`);
  }
  if (key.asymmetricKeyType !== 'x25519') {
    throw err('BACKUP_KEY_INVALID',
      `recipient public key is ${key.asymmetricKeyType ?? 'unknown'}, expected x25519`);
  }
  return { key, fingerprint: publicFingerprint(key) };
}

// Loads (never logs) an X25519 private key PEM. Returns {key, fingerprint}.
export function loadRecipientPrivateKey(file) {
  const pem = readKeyFile(file, 'recipient private key');
  let key;
  try {
    key = crypto.createPrivateKey(pem);
  } catch {
    throw err('BACKUP_KEY_INVALID', `unparseable recipient private key: ${file}`);
  }
  if (key.asymmetricKeyType !== 'x25519') {
    throw err('BACKUP_KEY_INVALID',
      `recipient private key is ${key.asymmetricKeyType ?? 'unknown'}, expected x25519`);
  }
  return { key, fingerprint: publicFingerprint(crypto.createPublicKey(key)) };
}

// Comma-separated CLI value (`--recipient a.pem,b.pem`) -> loaded keys.
export function loadRecipientList(value) {
  const files = String(value).split(',').map((s) => s.trim()).filter(Boolean);
  if (files.length === 0) {
    throw err('INVALID_ARGS', '--recipient requires at least one public key file');
  }
  if (files.length > MAX_RECIPIENTS) {
    throw err('BACKUP_KEY_INVALID', `too many recipients (max ${MAX_RECIPIENTS})`);
  }
  const loaded = files.map(loadRecipientPublicKey);
  const seen = new Set();
  for (const r of loaded) {
    if (seen.has(r.fingerprint)) {
      throw err('BACKUP_KEY_INVALID', `duplicate recipient ${r.fingerprint}`);
    }
    seen.add(r.fingerprint);
  }
  return loaded;
}

function wrapAad(fingerprint, ephemeralDer) {
  return Buffer.from(
    `scopegrain-backup-wrap-v1:${fingerprint}:${sha256(ephemeralDer)}`, 'utf8');
}

function wrapFileKey(fileKey, recipient) {
  const ephemeral = crypto.generateKeyPairSync('x25519');
  const ephemeralDer = ephemeral.publicKey.export({ type: 'spki', format: 'der' });
  const shared = crypto.diffieHellman({
    privateKey: ephemeral.privateKey, publicKey: recipient.key,
  });
  const wrapKey = hkdfSha256(
    Buffer.from(sha256(ephemeralDer), 'hex'), shared,
    Buffer.from('scopegrain-backup-recipient-v1', 'utf8'), 32);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', wrapKey, iv);
  cipher.setAAD(wrapAad(recipient.fingerprint, ephemeralDer));
  const wrappedKey = Buffer.concat([cipher.update(fileKey), cipher.final()]);
  return {
    fingerprint: recipient.fingerprint,
    ephemeralPublic: b64u(ephemeralDer),
    wrapIv: b64u(iv),
    wrapTag: b64u(cipher.getAuthTag()),
    wrappedKey: b64u(wrappedKey),
  };
}

// Canonical AAD: fixed key order, binds everything an attacker could edit
// in the header without the file key.
function headerAad(core) {
  return Buffer.from(JSON.stringify({
    schemaVersion: core.schemaVersion,
    format: core.format,
    cipher: core.cipher,
    createdAt: core.createdAt,
    plaintext: core.plaintext,
    recipients: core.recipients.map((r) => ({
      fingerprint: r.fingerprint, ephemeralPublic: r.ephemeralPublic,
    })),
  }), 'utf8');
}

export function encryptBytes(plaintext, recipients, options = {}) {
  const plain = Buffer.from(plaintext);
  if (!Array.isArray(recipients) || recipients.length === 0) {
    throw err('BACKUP_KEY_INVALID', 'at least one recipient is required');
  }
  const fileKey = crypto.randomBytes(32);
  const iv = crypto.randomBytes(12);
  const core = {
    schemaVersion: 1,
    format: ARTIFACT_FORMAT,
    cipher: 'AES-256-GCM',
    createdAt: options.createdAt ?? new Date().toISOString(),
    plaintext: { bytes: plain.length, sha256: sha256(plain) },
    recipients: recipients.map((r) => wrapFileKey(fileKey, r)),
  };
  const cipher = crypto.createCipheriv('aes-256-gcm', fileKey, iv);
  cipher.setAAD(headerAad(core));
  const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
  const header = { ...core, iv: b64u(iv), tag: b64u(cipher.getAuthTag()) };
  // Fixed key order in the stored header, matching the closed schema.
  const ordered = {
    schemaVersion: header.schemaVersion, format: header.format,
    cipher: header.cipher, createdAt: header.createdAt,
    plaintext: header.plaintext, iv: header.iv, tag: header.tag,
    recipients: header.recipients,
  };
  const headerBytes = Buffer.from(JSON.stringify(ordered), 'utf8');
  return Buffer.concat([
    Buffer.from(ARTIFACT_MAGIC, 'utf8'),
    Buffer.from(`${headerBytes.length}\n`, 'utf8'),
    headerBytes,
    ciphertext,
  ]);
}

function validateHeader(header) {
  const bad = (m) => err('BACKUP_ARTIFACT_MALFORMED', m);
  if (header === null || typeof header !== 'object' || Array.isArray(header)) {
    throw bad('artifact header must be an object');
  }
  for (const k of Object.keys(header)) {
    if (!HEADER_KEYS.includes(k)) throw bad(`artifact header has unknown key '${k}'`);
  }
  if (header.schemaVersion !== 1 || header.format !== ARTIFACT_FORMAT
      || header.cipher !== 'AES-256-GCM'
      || typeof header.createdAt !== 'string'
      || header.plaintext === null || typeof header.plaintext !== 'object'
      || Array.isArray(header.plaintext)
      || !Number.isSafeInteger(header.plaintext.bytes) || header.plaintext.bytes < 0
      || typeof header.plaintext.sha256 !== 'string'
      || !HEX64.test(header.plaintext.sha256)
      || !Array.isArray(header.recipients)
      || header.recipients.length === 0
      || header.recipients.length > MAX_RECIPIENTS) {
    throw bad('artifact header has invalid fields');
  }
  if (unb64u(header.iv, 'header.iv').length !== 12
      || unb64u(header.tag, 'header.tag').length !== 16) {
    throw bad('artifact header iv/tag have invalid length');
  }
  const seen = new Set();
  for (const [i, r] of header.recipients.entries()) {
    if (r === null || typeof r !== 'object' || Array.isArray(r)) {
      throw bad(`recipients[${i}] must be an object`);
    }
    for (const k of Object.keys(r)) {
      if (!RECIPIENT_KEYS.includes(k)) throw bad(`recipients[${i}] has unknown key '${k}'`);
    }
    if (typeof r.fingerprint !== 'string' || !HEX64.test(r.fingerprint)) {
      throw bad(`recipients[${i}].fingerprint is invalid`);
    }
    if (seen.has(r.fingerprint)) throw bad(`duplicate recipient ${r.fingerprint}`);
    seen.add(r.fingerprint);
    if (unb64u(r.ephemeralPublic, `recipients[${i}].ephemeralPublic`).length === 0
        || unb64u(r.wrapIv, `recipients[${i}].wrapIv`).length !== 12
        || unb64u(r.wrapTag, `recipients[${i}].wrapTag`).length !== 16
        || unb64u(r.wrappedKey, `recipients[${i}].wrappedKey`).length !== 32) {
      throw bad(`recipients[${i}] has invalid wrapped-key fields`);
    }
  }
  return header;
}

// Parses magic + length + header from the start of `buf` (which may be a
// prefix, as the doctor check reads). Returns {header, headerEnd}.
export function parseArtifactHeader(buf) {
  const text = Buffer.from(buf);
  if (text.length < ARTIFACT_MAGIC.length
      || text.subarray(0, ARTIFACT_MAGIC.length).toString('utf8') !== ARTIFACT_MAGIC) {
    throw err('BACKUP_ARTIFACT_MALFORMED', 'artifact does not start with SGBACKUP1 magic');
  }
  const nl = text.indexOf(0x0a, ARTIFACT_MAGIC.length);
  if (nl < 0) throw err('BACKUP_ARTIFACT_MALFORMED', 'artifact header length missing');
  const lenText = text.subarray(ARTIFACT_MAGIC.length, nl).toString('utf8');
  if (!/^(0|[1-9][0-9]*)$/.test(lenText)) {
    throw err('BACKUP_ARTIFACT_MALFORMED', 'artifact header length is invalid');
  }
  const headerLen = Number(lenText);
  if (!Number.isSafeInteger(headerLen) || headerLen <= 0
      || headerLen > MAX_HEADER_BYTES) {
    throw err('BACKUP_ARTIFACT_MALFORMED', 'artifact header length out of bounds');
  }
  const headerEnd = nl + 1 + headerLen;
  if (text.length < headerEnd) {
    throw err('BACKUP_ARTIFACT_MALFORMED', 'artifact header is truncated');
  }
  let header;
  try {
    header = JSON.parse(text.subarray(nl + 1, headerEnd).toString('utf8'));
  } catch {
    throw err('BACKUP_ARTIFACT_MALFORMED', 'artifact header is not valid JSON');
  }
  return { header: validateHeader(header), headerEnd };
}

export function decryptBytes(artifactBuf, privateRecipient) {
  const buf = Buffer.from(artifactBuf);
  if (buf.length > MAX_ARTIFACT_BYTES) {
    throw err('BACKUP_ARTIFACT_MALFORMED',
      `artifact exceeds ${MAX_ARTIFACT_BYTES} bytes`);
  }
  const { header, headerEnd } = parseArtifactHeader(buf);
  const entry = header.recipients
    .find((r) => r.fingerprint === privateRecipient.fingerprint);
  if (!entry) {
    throw err('BACKUP_RECIPIENT_MISMATCH',
      `recipient ${privateRecipient.fingerprint} is not among the artifact recipients `
      + `(${header.recipients.map((r) => r.fingerprint).join(', ')})`);
  }
  let fileKey;
  try {
    const ephemeralDer = unb64u(entry.ephemeralPublic, 'ephemeralPublic');
    const ephemeralPub = crypto.createPublicKey({ key: ephemeralDer, format: 'der', type: 'spki' });
    if (ephemeralPub.asymmetricKeyType !== 'x25519') throw new Error('ephemeral not x25519');
    const shared = crypto.diffieHellman({
      privateKey: privateRecipient.key, publicKey: ephemeralPub,
    });
    const wrapKey = hkdfSha256(
      Buffer.from(sha256(ephemeralDer), 'hex'), shared,
      Buffer.from('scopegrain-backup-recipient-v1', 'utf8'), 32);
    const unwrap = crypto.createDecipheriv(
      'aes-256-gcm', wrapKey, unb64u(entry.wrapIv, 'wrapIv'));
    unwrap.setAAD(wrapAad(entry.fingerprint, ephemeralDer));
    unwrap.setAuthTag(unb64u(entry.wrapTag, 'wrapTag'));
    fileKey = Buffer.concat([
      unwrap.update(unb64u(entry.wrappedKey, 'wrappedKey')), unwrap.final(),
    ]);
  } catch (e) {
    if (e && e.code === 'BACKUP_ARTIFACT_MALFORMED') throw e;
    throw err('BACKUP_TAMPERED',
      'wrapped file key failed authentication (artifact was modified)');
  }
  if (fileKey.length !== 32) {
    throw err('BACKUP_TAMPERED', 'unwrapped file key has invalid length');
  }
  let plain;
  try {
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm', fileKey, unb64u(header.iv, 'header.iv'));
    decipher.setAAD(headerAad(header));
    decipher.setAuthTag(unb64u(header.tag, 'header.tag'));
    plain = Buffer.concat([decipher.update(buf.subarray(headerEnd)), decipher.final()]);
  } catch {
    throw err('BACKUP_TAMPERED',
      'ciphertext failed authentication (artifact was modified)');
  }
  if (plain.length !== header.plaintext.bytes
      || sha256(plain) !== header.plaintext.sha256) {
    throw err('BACKUP_TAMPERED', 'plaintext digest does not match the artifact header');
  }
  return plain;
}

// --- plaintext archive (inside the encrypted artifact) ---------------------

export function buildArchive(header, payloads) {
  const headerBytes = Buffer.from(JSON.stringify(header), 'utf8');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(headerBytes.length, 0);
  return Buffer.concat([
    Buffer.from(ARCHIVE_MAGIC, 'utf8'), len, headerBytes,
    ...payloads.map((p) => Buffer.from(p)),
  ]);
}

// Parses and fully verifies payload lengths + hashes. For bundle archives
// every entry hash is checked here, before the caller writes anything.
export function parseArchive(buf) {
  const malformed = (m) => err('BACKUP_ARTIFACT_MALFORMED', m);
  if (buf.length < ARCHIVE_MAGIC.length + 4
      || buf.subarray(0, ARCHIVE_MAGIC.length).toString('utf8') !== ARCHIVE_MAGIC) {
    throw malformed('plaintext archive magic missing');
  }
  const off = ARCHIVE_MAGIC.length;
  const headerLen = buf.readUInt32BE(off);
  if (headerLen <= 0 || headerLen > MAX_ARCHIVE_HEADER_BYTES
      || off + 4 + headerLen > buf.length) {
    throw malformed('plaintext archive header out of bounds');
  }
  let header;
  try {
    header = JSON.parse(buf.subarray(off + 4, off + 4 + headerLen).toString('utf8'));
  } catch {
    throw malformed('plaintext archive header is not valid JSON');
  }
  if (header === null || typeof header !== 'object' || Array.isArray(header)) {
    throw malformed('plaintext archive header must be an object');
  }
  let pos = off + 4 + headerLen;
  const take = (n) => {
    if (pos + n > buf.length) throw malformed('plaintext archive is truncated');
    const out = buf.subarray(pos, pos + n);
    pos += n;
    return out;
  };
  if (header.kind === 'file') {
    for (const k of Object.keys(header)) {
      if (!['kind', 'bytes', 'sha256'].includes(k)) {
        throw malformed(`file archive header has unknown key '${k}'`);
      }
    }
    if (!Number.isSafeInteger(header.bytes) || header.bytes < 0
        || typeof header.sha256 !== 'string' || !HEX64.test(header.sha256)) {
      throw malformed('file archive header has invalid fields');
    }
    const content = Buffer.from(take(header.bytes));
    if (pos !== buf.length) throw malformed('file archive has trailing bytes');
    if (sha256(content) !== header.sha256) {
      throw err('BACKUP_TAMPERED', 'file archive payload hash mismatch');
    }
    return { kind: 'file', content };
  }
  if (header.kind !== 'bundle') {
    throw malformed('plaintext archive kind is unknown');
  }
  for (const k of Object.keys(header)) {
    if (!['kind', 'manifest'].includes(k)) {
      throw malformed(`bundle archive header has unknown key '${k}'`);
    }
  }
  const manifest = header.manifest;
  if (manifest === null || typeof manifest !== 'object' || Array.isArray(manifest)
      || manifest.schemaVersion !== 1 || manifest.kind !== 'scopegrain-backup'
      || !Array.isArray(manifest.entries)
      || typeof manifest.createdAt !== 'string'
      || manifest.entries.length > MAX_ARCHIVE_ENTRIES) {
    throw malformed('bundle archive manifest has invalid header fields');
  }
  const seen = new Set();
  const files = manifest.entries.map((e, i) => {
    if (e === null || typeof e !== 'object' || Array.isArray(e)
        || typeof e.rel !== 'string' || typeof e.sha256 !== 'string'
        || !HEX64.test(e.sha256)
        || !Number.isSafeInteger(e.bytes) || e.bytes < 0) {
      throw malformed(`bundle archive entries[${i}] has invalid fields`);
    }
    let rel;
    try {
      rel = assertDestination(e.rel, `entries[${i}].rel`);
    } catch (cause) {
      throw malformed(`bundle archive entries[${i}].rel is unsafe: ${cause.message}`);
    }
    if (rel !== e.rel) throw malformed(`bundle archive entries[${i}].rel is not canonical`);
    const key = rel.toLowerCase();
    if (seen.has(key)) throw malformed(`bundle archive duplicate entry: ${rel}`);
    seen.add(key);
    const content = Buffer.from(take(e.bytes));
    if (sha256(content) !== e.sha256) {
      throw err('BACKUP_TAMPERED',
        `bundle archive payload hash mismatch for ${rel}`);
    }
    return { rel, content };
  });
  if (pos !== buf.length) throw malformed('bundle archive has trailing bytes');
  return { kind: 'bundle', manifest, files };
}

// --- doctor check (task 445): warn on plain / unreadable newest backup ----

// Reads only the artifact prefix needed to validate the header schema; the
// ciphertext is never touched and no key is involved.
function artifactHeaderReadable(abs) {
  let fd;
  try {
    fd = fs.openSync(abs, 'r');
    const prefix = Buffer.alloc(MAX_HEADER_BYTES + 64);
    const read = fs.readSync(fd, prefix, 0, prefix.length, 0);
    parseArtifactHeader(prefix.subarray(0, read));
    return true;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// Most recent artifact under `<configDir>/backups`: plain bundle dirs
// (manifest.json mtime) vs `*.sgbackup` files (file mtime). Returns the
// `backup-encryption` check, or null when no artifact exists at all (the
// doctor report then stays byte-identical to the core report).
export function backupDoctorCheck(ctx) {
  const backupsRel = ctx.configDir === '.' ? 'backups' : `${ctx.configDir}/backups`;
  const backupsAbs = resolveInside(ctx.projectRoot, backupsRel, 'backups');
  const st = lstatOrNull(backupsAbs);
  if (!st || !st.isDirectory() || st.isSymbolicLink()) return null;
  let entries;
  try {
    entries = readDirBounded(backupsAbs, 10000).entries;
  } catch {
    return null;
  }
  const candidates = [];
  for (const entry of entries) {
    const abs = path.join(backupsAbs, entry.name);
    const rel = `${backupsRel}/${entry.name}`;
    if (entry.isDirectory() && !entry.isSymbolicLink()) {
      const manAbs = path.join(abs, 'manifest.json');
      const manSt = lstatOrNull(manAbs);
      if (manSt && manSt.isFile() && !manSt.isSymbolicLink()) {
        candidates.push({
          kind: 'plain', rel, mtimeMs: Number(manSt.mtimeMs), recipients: [],
        });
      }
    } else if (entry.isFile() && !entry.isSymbolicLink()
        && entry.name.endsWith('.sgbackup')) {
      const fst = lstatOrNull(abs);
      if (!fst) continue;
      let kind = 'unreadable';
      let recipients = [];
      if (artifactHeaderReadable(abs)) {
        kind = 'encrypted';
        try {
          const fd = fs.openSync(abs, 'r');
          const prefix = Buffer.alloc(MAX_HEADER_BYTES + 64);
          const read = fs.readSync(fd, prefix, 0, prefix.length, 0);
          fs.closeSync(fd);
          recipients = parseArtifactHeader(prefix.subarray(0, read))
            .header.recipients.map((r) => r.fingerprint);
        } catch { /* readable verdict already false-path handled above */ }
      }
      candidates.push({ kind, rel, mtimeMs: Number(fst.mtimeMs), recipients });
    }
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => (a.mtimeMs - b.mtimeMs) || a.rel.localeCompare(b.rel));
  const newest = candidates[candidates.length - 1];
  if (newest.kind === 'encrypted') {
    return {
      name: 'backup-encryption', ok: true,
      detail: `most recent backup ${newest.rel} is encrypted `
        + `(SGBACKUP1, ${newest.recipients.length} recipient(s))`,
      kind: 'encrypted', path: newest.rel, recipients: newest.recipients,
    };
  }
  if (newest.kind === 'plain') {
    return {
      name: 'backup-encryption', ok: false, severity: 'warning',
      detail: `most recent backup ${newest.rel} is PLAIN (unencrypted, `
        + 'unauthenticated bundle); copy it off-disk only encrypted',
      kind: 'plain', path: newest.rel, recipients: [],
      fix: 'create an encrypted backup: `scopegrain backup --project . '
        + '--to <configDir>/backups/<stamp>.sgbackup --encrypt '
        + '--recipient <public-key.pem> --apply`',
    };
  }
  return {
    name: 'backup-encryption', ok: false, severity: 'warning',
    detail: `most recent backup ${newest.rel} is unreadable `
      + '(encrypted artifact header does not validate)',
    kind: 'unreadable', path: newest.rel, recipients: [],
    fix: 're-create the backup: `scopegrain backup --project . '
      + '--to <configDir>/backups/<stamp>.sgbackup --encrypt '
      + '--recipient <public-key.pem> --apply`',
  };
}

// Appends the check to a core doctor report, keeping summary/status
// semantics identical to core (warning severity never counts a failure).
export function withBackupDoctorCheck(report, ctx) {
  const check = backupDoctorCheck(ctx);
  if (!check) return report;
  const checks = [...report.checks, check];
  const warnings = [...report.warnings];
  if (!check.ok) warnings.push(`${check.name}: ${check.detail}`);
  const failures = report.summary.failures;
  return {
    ...report,
    checks,
    warnings,
    summary: {
      ok: checks.filter((c) => c.ok).length,
      warnings: warnings.length - failures,
      failures,
    },
    status: warnings.length === 0 ? 'ready' : 'needs-attention',
  };
}
