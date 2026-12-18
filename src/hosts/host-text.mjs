// SPDX-License-Identifier: Apache-2.0
// Windows text-read tolerance at host boundaries (task 677).
//
// A UTF-8 BOM and CRLF line endings are what Windows editors and PowerShell
// (`Out-File`, `Set-Content -Encoding utf8`) put on disk; neither changes
// what a configuration, hook or template MEANS. JSON already tolerates
// CRLF as whitespace, but a leading BOM makes JSON.parse throw, and a BOM
// before a frontmatter fence hides the fence from an anchored regex.
//
// Normalization is for PARSING only. Byte identity keeps the raw bytes:
// hashes (host manifests, integrity digests), create-only destination
// comparisons and cache verification still see the file exactly as stored,
// so a CRLF copy never silently passes as the pinned artifact.

import { decodeUtf8Strict } from '../core/fsx.mjs';

// Strip exactly one leading U+FEFF (UTF-8 BOM decoded). A literal U+FEFF
// elsewhere in the text is content and stays.
export function stripBom(text) {
  return typeof text === 'string' && text.charCodeAt(0) === 0xfeff
    ? text.slice(1) : text;
}

// CRLF and lone CR -> LF. Idempotent; never touches other bytes.
export function normalizeEol(text) {
  return String(text).replace(/\r\n?/g, '\n');
}

// Strict UTF-8 decode with the BOM removed (CRLF is preserved: JSON, TOML
// comments and JS templates all accept it, and preserving it keeps line
// numbers honest).
export function decodeHostText(bytes, code, label) {
  return stripBom(decodeUtf8Strict(bytes, code, label));
}

// Decode + parse a host JSON document. `code` is the caller's domain code
// for malformed stored data (same contract as decodeUtf8Strict).
export function parseHostJson(bytes, code, label) {
  const text = decodeHostText(bytes, code, label);
  try {
    return JSON.parse(text);
  } catch {
    throw Object.assign(new Error(`${label} is not valid JSON`), { code });
  }
}
