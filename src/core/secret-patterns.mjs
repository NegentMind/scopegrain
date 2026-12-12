// SPDX-License-Identifier: Apache-2.0
// Shared credential-pattern catalog (task 446): the single source for
// the 16-pattern secret detector (15 content patterns + sensitive
// filenames). Dependency direction is deliberate and one-way:
//   core/secret-patterns.mjs  <-  core/journal, core/hooks-policy,
//                                 integrations/vantadb (+ runtime)
// This leaf imports only the error primitive, so core modules never
// import the integrations layer (which imports the journal) and no
// import cycle can form. Egress screening (vantadb) and ingest
// screening (journal/hooks-policy) therefore share ONE catalog and
// cannot diverge; the future .githooks pre-commit (task 441) imports
// this same leaf instead of copying patterns. Scope note: the FP2
// provenance-packet profile in core/trigger-provenance.mjs is a
// deliberately wider, separate profile (short assignments included)
// declared "not a scanner" there — it is not part of this catalog and
// must not be unified into the journal path (digest false positives).
//
// A hit yields only a pattern TAG (secret-pattern-<i> /
// secret-filename) — never the matched bytes, which must not be
// copied into errors, receipts or logs. Shape only: a clean result
// never proves a value is not a secret.
import { err } from './errors.mjs';

// Stable code for ingest-time rejections across every site.
export const SECRET_INGEST_CODE = 'SECRET_INGEST_BLOCKED';

// Mirrors the private basename detector in discovery/structure.mjs
// (kept in sync by hand there — it is not exported here either).
export const SECRET_NAME_RE =
  /(^|\.)(pem|key|p12|pfx|jks|keystore|asc|gpg|pgp|crt|cer|der|secrets?|credentials?|id_rsa|id_ed25519|id_ecdsa|id_dsa|htpasswd|netrc|npmrc|pypirc|env)$/i;

// High-confidence credential shapes plus credential-named assignments
// (JSON "name": "value" and shell/yaml NAME=value|NAME: value forms)
// with long values — thresholds tuned so hex digests, UUIDs and other
// journal-native shapes never match. ORDER IS CONTRACTUAL: tags are
// secret-pattern-<index> and existing reports/tests refer to them.
export const SECRET_CONTENT_RES = Object.freeze([
  /-----BEGIN [A-Z0-9 ]{0,24}PRIVATE KEY(?: BLOCK)?-----/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{22,}\b/,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
  /\bsk-[A-Za-z0-9_-]{20,}\b/,
  /\bAIza[0-9A-Za-z_-]{35}\b/,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}\b/,
  /"(?:password|passwd|pwd|api[_-]?key|apikey|secret[_-]?key|client[_-]?secret|access[_-]?token|auth[_-]?token|private[_-]?key)"\s*:\s*"[^"\r\n]{8,}"/i,
  /\b(?:password|passwd|api[_-]?key|apikey|secret[_-]?key|client[_-]?secret|access[_-]?token|auth[_-]?token|private[_-]?key)\s*[:=]\s*["']?[^\s"',}\]]{12,}/i,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/,
  /\bDefaultEndpointsProtocol=https?\b/i,
  /\bAccountKey=[A-Za-z0-9+/]{20,}={0,2}\b/i,
  /\bsk_live_[A-Za-z0-9]{16,}\b/,
  /\bxapp-[A-Za-z0-9-]{10,}\b/,
]);

// Returns a detector tag when `text` (optionally identified by
// `sourceRel`) looks like credential material, else null. Callers
// treat a hit as fail-closed: persist/transmit nothing, report the tag.
export function secretPatternTag(text, sourceRel = '') {
  // The regex is anchored on ^|\. — test the basename too so nested
  // paths like 'records/id_rsa' are caught, not only root-level names.
  const base = typeof sourceRel === 'string'
    ? sourceRel.split('/').pop() ?? '' : '';
  if (base !== ''
      && (SECRET_NAME_RE.test(sourceRel) || SECRET_NAME_RE.test(base))) {
    return 'secret-filename';
  }
  if (typeof text === 'string') {
    for (let i = 0; i < SECRET_CONTENT_RES.length; i += 1) {
      if (SECRET_CONTENT_RES[i].test(text)) return `secret-pattern-${i}`;
    }
  }
  return null;
}

// Typed ingest rejection: stable code, field/location in the message,
// pattern tag only — the matched value never reaches the error.
export function rejectSecretMaterial(tag, where) {
  throw err(SECRET_INGEST_CODE,
    `${where} matched ${tag}; credential-shaped material is blocked `
    + 'before persistence — remove and rotate it, or register a waiver');
}
