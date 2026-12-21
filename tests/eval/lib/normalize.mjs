// SPDX-License-Identifier: Apache-2.0
// Canonicalization helpers for golden sessions and cross-mode parity.
// Two CLI executions of the same steps can never be byte-identical
// (random UUIDs, wall-clock timestamps, machine-specific temp roots),
// so comparisons run on a normalized projection instead.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const UUID_RE =
  /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/g;
const ISO_TS_RE = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/g;
const ESTTOK_RE = /~\d+ estTok/g;
// Whole-value sha256 digests. Volatile digests (structure-index
// fingerprint is explicitly a path+size+mtime signature) can never
// repeat across runs; deterministic digests (discovery fingerprint,
// approval digests) hash the same inputs on both sides of a comparison,
// so replacing the value loses nothing — the inputs are still pinned by
// envelope fields and the state-tree hash.
const SHA256_RE = /\b[0-9a-fA-F]{64}\b/g;
// Catalog fingerprints persist "<size>:<mtimeNs>" pairs per file — the
// mtime half is inherently volatile while the size is meaningful state.
// 11+ digits cannot collide with revisions, sizes or ports.
const MTIME_RE = /(\d+:)\d{11,}(\.\d+)?/g;

// Object keys replaced wholesale during normalization. tokenEstimate is a
// heuristic figure that embeds the absolute project path length and the
// packet's own byte size; equal-length roots would make it deterministic,
// but pinning it would couple goldens to the machine's temp-dir layout.
const VOLATILE_KEYS = new Set(['tokenEstimate']);

// Every spelling the project root can take inside emitted or persisted
// JSON: native separators, forward slashes, and the JSON-escaped form
// found inside nested JSON payloads (integration fragments).
export function rootForms(root) {
  const fwd = root.split(path.sep).join('/');
  const escaped = JSON.stringify(root).slice(1, -1);
  return [...new Set([root, fwd, escaped])]
    .sort((a, b) => b.length - a.length);
}

export function normalizeString(s, forms) {
  let out = s;
  for (const form of forms) out = out.split(form).join('<ROOT>');
  return out
    .replace(UUID_RE, '<UUID>')
    .replace(ISO_TS_RE, '<TS>')
    .replace(SHA256_RE, '<SHA256>')
    .replace(MTIME_RE, '$1<MTIME>')
    .replace(ESTTOK_RE, '~<N> estTok');
}

export function normalizeValue(value, forms) {
  if (typeof value === 'string') return normalizeString(value, forms);
  if (Array.isArray(value)) {
    return value.map((item) => normalizeValue(item, forms));
  }
  if (value !== null && typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      out[key] = VOLATILE_KEYS.has(key)
        ? '<VOLATILE>' : normalizeValue(item, forms);
    }
    return out;
  }
  return value;
}

// Doctor checks whose result depends on the machine running the replay
// (Node version, $HOME, whether viewer/dist or node_modules exist, which
// host CLIs are installed) rather than on the project state under test.
// Their name is pinned; their verdict and detail are not comparable across
// machines, so the whole check is scrubbed.
const VOLATILE_DOCTOR_CHECKS = new Set([
  'runtime', 'host-cli', 'user-config', 'viewer-build', 'mcp-deps',
]);

function scrubDoctor(payload) {
  if (payload === null || typeof payload !== 'object'
      || !Array.isArray(payload.checks)) return payload;
  return {
    ...payload,
    checks: payload.checks.map((check) => (
      VOLATILE_DOCTOR_CHECKS.has(check?.name)
        ? { name: check.name, detail: '<VOLATILE>' }
        : check)),
  };
}

// The comparison unit for golden sessions and process/in-process parity:
// argv, exit code and both channels, parsed to JSON when the wire is JSON.
export function stepEnvelope(step, forms) {
  const isDoctor = step.cmd[0] === 'doctor';
  const normChannel = (parsed, raw) => {
    if (parsed === undefined) return normalizeString(raw, forms);
    const normalized = normalizeValue(parsed, forms);
    return isDoctor ? scrubDoctor(normalized) : normalized;
  };
  return {
    cmd: step.cmd.map((arg) => normalizeString(arg, forms)),
    exit: step.exit,
    stdout: normChannel(step.stdoutJson, step.stdout),
    stderr: normChannel(step.stderrJson, step.stderr),
  };
}

// Deterministic serialization for hashing (sorted object keys).
export function canonicalize(value) {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalize).join(',')}]`;
  }
  if (value !== null && typeof value === 'object') {
    return `{${Object.keys(value).sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalize(value[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

// Canonical sha256 over the whole persisted state tree: every file's
// normalized relative path and normalized content, sorted walk order.
// Equal hashes mean the two runs left byte-equivalent state modulo the
// volatile fields the normalizer scrubs.
//
// `extraRoots` names other absolute roots that can appear inside the state
// (the install/check-out root is embedded in generated host fragments such
// as integrations/claude-mcp.json). They are scrubbed exactly like the
// project root, so a golden recorded in one checkout replays in another.
export function hashStateTree(root, extraRoots = []) {
  const forms = [...new Set([root, ...extraRoots].flatMap(rootForms))]
    .sort((a, b) => b.length - a.length);
  const hash = crypto.createHash('sha256');
  const walk = (dir) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(abs);
        continue;
      }
      const rel = path.relative(root, abs).split(path.sep).join('/');
      if (entry.isSymbolicLink()) {
        hash.update(`LINK\0${normalizeString(rel, forms)}\0`);
        continue;
      }
      let content;
      try {
        // State files embed native paths (host MCP fragments carry the
        // project root plus its relative tail). Root substitution alone
        // leaves the separator, so a Windows recording and a Linux replay
        // hash differently. Separators are normalized for the hash only;
        // the on-disk bytes are never rewritten.
        content = normalizeString(fs.readFileSync(abs, 'utf8'), forms)
          .split('\\').join('/');
      } catch {
        content = fs.readFileSync(abs); // binary: hash bytes as-is
      }
      hash.update(`${normalizeString(rel, forms)}\0${content}\0`);
    }
  };
  walk(root);
  return hash.digest('hex');
}
