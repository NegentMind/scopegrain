// SPDX-License-Identifier: Apache-2.0
// EXPERIMENTAL module (ADR 0009, task 79c53287): the Crit host adapter has
// no production CLI/MCP/API consumer yet. It lives under src/experimental
// so it is not mistaken for a wired core surface; `doctor` verifies that no
// production surface imports it and that an ADR records its disposition.
// Importing it is not a supported product surface.
//
// Crit host adapter for the archivable review gate (task 747; contract in
// resources/core/references/review-gate-contract.md, task 354; empirical
// validation in .scopegrain/research/378-crit-loop-validation/).
//
// Crit owns an interactive review session and writes its own session JSON
// (review.json plus plan snapshots) under a local state directory. That JSON
// is host state, not the gate contract: this adapter translates it into the
// 354 archive shape and stores it outside Crit's directory, because Crit's
// cleanupOnApproval deletes review.json and the snapshots once the round is
// approved (378 finding 1). Export therefore happens BEFORE approval, and
// approval is a callback that only runs after the archive is durable.
//
// Field mapping and documented absences (378 finding 3). Every entry names
// the Crit equivalent and the substitute the adapter uses; `verdict` reuses
// the vocabulary of 378's crit-vs-354-mapping.json:
//
//   reviewSessionId  adapter-must-add
//     Not in review.json. The daemon session id lives in the review path
//     (<state>/crit/reviews/<session>/review.json) or crit status --json.
//     The adapter takes it from the caller; null means the archive is
//     incomplete and must not gate (validateArchiveShape reports it).
//   round            mappable                 <- review_round
//   planDigest       mappable                 <- files[<plan>].file_hash
//     Crit writes "sha256:<hex>"; the archive keeps bare lowercase hex and,
//     when the plan text is supplied, verifies sha256(planText) equals it.
//   planRef          adapter-must-map
//     <- caller planRef, else cli_args[0] (Crit's stored current.md copy,
//     not necessarily the authored artifact path).
//   approved         adapter-must-capture-from-process
//     Not in review.json: only the process output carries the literal
//     "approved: true|false" line (parseApprovedOutput). The caller records
//     it; before approval the value is false (or null when unknown).
//   waiver           no-equivalent
//     Crit has no waiver concept. null is the contract-valid default; a
//     real waiver is an owner record {owner, reference, reason} supplied
//     by the caller and never inferred by this adapter.
//
//   comments[].id       mappable           <- id
//   comments[].scope    mappable           <- scope (line|file|review)
//   comments[].quote    mappable-when-selected
//     <- quote when the reviewer selected text; otherwise the anchor string
//     (Crit's anchor IS the text of the anchored lines) is used verbatim.
//   comments[].anchor   adapter-must-build-object
//     Crit stores the anchored TEXT in `anchor` and the locator as sibling
//     path/start_line/end_line fields; the archive needs the locator object.
//   comments[].author   partial
//     Present in diff mode (git user.name) and in replies; plan parent
//     comments omit it. null is recorded, never guessed: labels are
//     declared attestations, not authenticated identity.
//   comments[].body     mappable           <- body
//   comments[].replies  mappable           <- replies[] (id/author/body kept;
//                                            timestamps and rounds stay in
//                                            Crit's JSON, not the archive)
//   comments[].resolved mappable           <- resolved (absent = false),
//                                            resolved_round, carried_forward
//     resolved:true is a contract POLICY (only the human resolves), not a
//     Crit invariant: the CLI exposes `crit comment --resolve`. The adapter
//     never resolves; it only reports Crit's stored flag.
//   comments[].drifted  unreliable-for-plan-mode
//     Crit computes drift reliably for git diffs, but in plan mode it
//     reported drifted:true at line 1 for an anchor that exists literally at
//     line 15 (378 probe). The adapter IGNORES Crit's plan-mode drifted flag
//     and recomputes it at EVALUATE against the current plan text
//     (recomputeDrift): exact anchored text found -> not drifted (the anchor
//     is relocalized when it moved); text no longer found -> drifted.
//     The 354 prose lists "moved" among drifted cases; relocation is kept
//     non-drifted here because the text is intact, and a materially edited
//     plan still fails ACCEPT through the frozen-digest check. If in doubt,
//     drift is the conservative direction: missing evidence -> drifted:true.
//
// Frictions recorded by 378, documented here instead of "fixed" (they are
// Crit behavior or environment limits, not adapter defects):
//   (5) XDG_STATE_HOME is ignored while the legacy ~/.crit exists, so an
//       isolated fixture must redirect USERPROFILE/HOME as well. Legacy
//       discovery is Crit's design; the adapter never writes Crit state.
//   (6) `crit plan` interactive mode stores byte-identical duplicate plan
//       versions (v001 == v002 by sha256). Benign for evidence: digests are
//       content-addressed, so duplicates prove nothing false; --no-wait
//       avoids them. The raw capture keeps each file by digest.
//   (7) share/unpublish/expiration need the external crit.md service. They
//       are NOT validated here; unpublish additionally depends on the review
//       file that cleanupOnApproval removes. Re-validation is the owner's
//       network-authorized round.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { err } from '../core/errors.mjs';
import {
  decodeUtf8Strict, lstatOrNull, mkdirpSync, readFileLimited,
  renameSyncWithRetry, writeFileExclusive,
} from '../core/fsx.mjs';

const HASH_RE = /^[0-9a-f]{64}$/;
const SCOPES = new Set(['review', 'file', 'line']);
const ARCHIVE_KEYS = [
  'reviewSessionId', 'round', 'planDigest', 'planRef', 'approved', 'waiver',
  'comments',
];
const COMMENT_KEYS = [
  'id', 'scope', 'quote', 'anchor', 'author', 'body', 'replies', 'resolved',
  'drifted',
];
const ANCHOR_KEYS = ['path', 'start_line', 'end_line'];
const WAIVER_KEYS = ['owner', 'reference', 'reason'];

const DEFAULT_MAX_REVIEW_BYTES = 4 * 1024 * 1024;
const DEFAULT_MAX_RAW_BYTES = 16 * 1024 * 1024;
const MAX_RAW_FILE_BYTES = 2 * 1024 * 1024;
const MAX_RAW_FILES = 1000;
const MAX_RAW_DEPTH = 16;
const MAX_QUOTE_MATCHES = 1000;

const CONTRACT_FIELDS = Object.freeze({
  reviewSessionId: {
    verdict: 'adapter-must-add',
    critEquivalent: 'not in review.json: daemon session id '
      + '(crit status --json review_file path segment)',
    substitute: 'caller-supplied session id; null makes the archive '
      + 'incomplete and non-gating (validateArchiveShape reports it)',
  },
  round: {
    verdict: 'mappable', critEquivalent: 'review_round', substitute: null,
  },
  planDigest: {
    verdict: 'mappable',
    critEquivalent: 'files[<plan>].file_hash ("sha256:<hex>")',
    substitute: 'bare lowercase hex; verified against sha256(planText) '
      + 'when the plan text is supplied',
  },
  planRef: {
    verdict: 'adapter-must-map',
    critEquivalent: 'cli_args[0] (Crit stored current.md copy)',
    substitute: 'caller planRef wins; cli_args[0] is a path, not proof of '
      + 'the authored artifact',
  },
  approved: {
    verdict: 'adapter-must-capture-from-process',
    critEquivalent: 'process output literal "approved: true|false" '
      + '(not in review.json)',
    substitute: 'parseApprovedOutput(output) or the caller recorded '
      + 'decision; null means unknown and never gates',
  },
  waiver: {
    verdict: 'no-equivalent',
    critEquivalent: null,
    substitute: 'owner-recorded {owner, reference, reason} supplied by the '
      + 'caller; never inferred',
  },
});

const COMMENT_FIELDS = Object.freeze({
  id: { verdict: 'mappable', critEquivalent: 'id', substitute: null },
  scope: {
    verdict: 'mappable', critEquivalent: 'scope (line|file|review)',
    substitute: null,
  },
  quote: {
    verdict: 'mappable-when-selected',
    critEquivalent: 'quote (only when the reviewer selected text)',
    substitute: 'anchor string (the text of the anchored lines)',
  },
  anchor: {
    verdict: 'adapter-must-build-object',
    critEquivalent: 'anchor is the anchored TEXT; path/start_line/end_line '
      + 'are sibling fields',
    substitute: '{path, start_line, end_line} built from the siblings',
  },
  author: {
    verdict: 'partial',
    critEquivalent: 'author (diff mode: git user.name; plan parent '
      + 'comments omit it)',
    substitute: 'null, never guessed; labels are declared attestations',
  },
  body: { verdict: 'mappable', critEquivalent: 'body', substitute: null },
  replies: {
    verdict: 'mappable',
    critEquivalent: 'replies[] {id, author, body, created_at, review_round}',
    substitute: 'archive keeps id/author/body only',
  },
  resolved: {
    verdict: 'mappable',
    critEquivalent: 'resolved (absent = false), resolved_round, '
      + 'carried_forward',
    substitute: 'resolved === true; resolved_round/carried_forward remain '
      + 'in the mapping report only',
  },
  drifted: {
    verdict: 'unreliable-for-plan-mode',
    critEquivalent: 'drifted (reliable for git diffs; plan-mode false '
      + 'positive in 378)',
    substitute: 'recomputed by recomputeDrift against the current plan; '
      + "Crit's flag is never trusted",
  },
});

// sha256 of the UTF-8 bytes, matching Crit's file_hash for the same file.
export function planDigestOf(planText) {
  if (typeof planText !== 'string') {
    throw err('INVALID_VALUE', 'plan text must be a string');
  }
  return crypto.createHash('sha256').update(Buffer.from(planText, 'utf8'))
    .digest('hex');
}

// Crit's approval line is process output, not review state. Returns
// true/false, or null when the literal line is absent (never a guess).
export function parseApprovedOutput(output) {
  const text = typeof output === 'string' ? output : '';
  const match = /(?:^|\r?\n)\s*approved:\s*(true|false)\s*(?:\r?\n|$)/i
    .exec(text);
  return match ? match[1].toLowerCase() === 'true' : null;
}

function normalizeFileHash(value) {
  if (typeof value !== 'string') return null;
  const match = /^(?:sha256:)?([0-9a-f]{64})$/i.exec(value.trim());
  return match ? match[1].toLowerCase() : null;
}

function readJsonDocument(abs, label, maxBytes) {
  const stat = lstatOrNull(abs);
  if (!stat || stat.isSymbolicLink() || !stat.isFile()) {
    throw err('INVALID_VALUE', `${label} is not a regular file: ${abs}`);
  }
  const limited = readFileLimited(abs, maxBytes);
  if (limited.exceeded) {
    throw err('DOCUMENT_TOO_LARGE',
      `${label} exceeds ${maxBytes} bytes: ${abs}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(decodeUtf8Strict(limited.content, 'INVALID_JSON',
      label));
  } catch (e) {
    if (e && e.code) throw e;
    throw err('INVALID_JSON', `${label} is malformed JSON: ${e.message}`);
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw err('INVALID_JSON', `${label} must be a JSON object`);
  }
  return { parsed, bytes: limited.content };
}

// Reads <critDir>/review.json. Crit state stays where Crit put it: this
// function only reads, bounded, and rejects symlinked state.
export function readCritReview(critDir,
  { maxBytes = DEFAULT_MAX_REVIEW_BYTES } = {}) {
  if (typeof critDir !== 'string' || critDir === '') {
    throw err('INVALID_VALUE', 'crit directory must be a non-empty path');
  }
  const dirStat = lstatOrNull(critDir);
  if (!dirStat || dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
    throw err('INVALID_VALUE',
      `crit state directory is not a real directory: ${critDir}`);
  }
  const { parsed } = readJsonDocument(path.join(critDir, 'review.json'),
    'crit review.json', maxBytes);
  return parsed;
}

// Captures review.json and every other regular file under critDir (plan
// snapshots included) as bytes plus sha256, before anything can delete
// them. Symlinks are never followed; oversized files are recorded by
// metadata only.
export function collectCritEvidence(critDir,
  { maxBytes = DEFAULT_MAX_RAW_BYTES } = {}) {
  if (typeof critDir !== 'string' || critDir === '') {
    throw err('INVALID_VALUE', 'crit directory must be a non-empty path');
  }
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) {
    throw err('INVALID_VALUE', 'maxBytes must be a non-negative safe integer');
  }
  const dirStat = lstatOrNull(critDir);
  if (!dirStat || dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
    throw err('INVALID_VALUE',
      `crit state directory is not a real directory: ${critDir}`);
  }
  const { parsed: review, bytes: reviewBytes } = readJsonDocument(
    path.join(critDir, 'review.json'), 'crit review.json', maxBytes);
  const files = [];
  let capturedBytes = 0;
  let seen = 0;
  const walk = (dirAbs, rel, depth) => {
    if (depth > MAX_RAW_DEPTH) {
      throw err('DOCUMENT_TOO_LARGE',
        `crit state nests deeper than ${MAX_RAW_DEPTH} levels`);
    }
    const entries = fs.readdirSync(dirAbs, { withFileTypes: true })
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const relPath = rel === '' ? entry.name : `${rel}/${entry.name}`;
      if (relPath === 'review.json') continue;
      seen += 1;
      if (seen > MAX_RAW_FILES) {
        throw err('DOCUMENT_TOO_LARGE',
          `crit state has more than ${MAX_RAW_FILES} files`);
      }
      const abs = path.join(dirAbs, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        // Dirent can miss a Windows junction; lstat is the authority.
        if (fs.lstatSync(abs).isSymbolicLink()) continue;
        walk(abs, relPath, depth + 1);
        continue;
      }
      if (!entry.isFile()) continue;
      const stat = fs.lstatSync(abs);
      const size = Number(stat.size);
      const capture = size <= MAX_RAW_FILE_BYTES
        && capturedBytes + size <= maxBytes;
      const content = capture ? fs.readFileSync(abs) : null;
      if (content) capturedBytes += content.length;
      files.push({
        path: relPath,
        size,
        sha256: content ? crypto.createHash('sha256').update(content)
          .digest('hex') : null,
        captured: content !== null,
        content,
      });
    }
  };
  walk(critDir, '', 0);
  return { review, reviewBytes, files };
}

// Flattens Crit comments from either review.json (files[..].comments) or
// `crit comments --json` (a flat array with a sibling path field).
function flattenCritComments(review, comments) {
  const out = [];
  if (Array.isArray(comments)) {
    comments.forEach((raw, index) => {
      if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
        throw err('INVALID_JSON',
          `crit comments[${index}] is not an object`);
      }
      out.push({
        filePath: typeof raw.path === 'string' ? raw.path : null,
        raw,
      });
    });
    return out;
  }
  if (comments !== null && comments !== undefined) {
    throw err('INVALID_VALUE', 'comments must be an array or null');
  }
  const files = review.files;
  if (files === undefined) return out;
  if (files === null || typeof files !== 'object' || Array.isArray(files)) {
    throw err('INVALID_JSON', 'crit review.files must be an object');
  }
  for (const [filePath, file] of Object.entries(files)) {
    const list = file && typeof file === 'object' ? file.comments : null;
    if (list === undefined || list === null) continue;
    if (!Array.isArray(list)) {
      throw err('INVALID_JSON',
        `crit review.files[${filePath}].comments must be an array`);
    }
    for (const raw of list) {
      if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
        throw err('INVALID_JSON',
          `crit review.files[${filePath}].comments entries must be objects`);
      }
      out.push({ filePath, raw });
    }
  }
  return out;
}

function mapReply(raw, index, parentId) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw err('INVALID_JSON',
      `crit comment ${parentId} reply[${index}] is not an object`);
  }
  return {
    id: typeof raw.id === 'string' && raw.id !== '' ? raw.id : null,
    author: typeof raw.author === 'string' && raw.author !== ''
      ? raw.author : null,
    body: typeof raw.body === 'string' ? raw.body : '',
  };
}

function mapComment(entry) {
  const raw = entry.raw;
  const id = typeof raw.id === 'string' && raw.id !== '' ? raw.id : null;
  const scope = SCOPES.has(raw.scope) ? raw.scope
    : (Number.isInteger(raw.start_line) ? 'line' : 'review');
  const anchorText = typeof raw.anchor === 'string' ? raw.anchor : '';
  const quote = typeof raw.quote === 'string' && raw.quote !== ''
    ? raw.quote : anchorText;
  const start = Number.isInteger(raw.start_line) ? raw.start_line : null;
  const end = Number.isInteger(raw.end_line) ? raw.end_line : start;
  const filePath = entry.filePath
    ?? (typeof raw.path === 'string' ? raw.path : null);
  const replies = Array.isArray(raw.replies)
    ? raw.replies.map((reply, index) => mapReply(reply, index, id ?? '?'))
    : [];
  return {
    archive: {
      id,
      scope,
      quote,
      anchor: {
        path: scope === 'review' ? null : filePath,
        start_line: scope === 'line' ? start : null,
        end_line: scope === 'line' ? end : null,
      },
      author: typeof raw.author === 'string' && raw.author !== ''
        ? raw.author : null,
      body: typeof raw.body === 'string' ? raw.body : '',
      replies,
      resolved: raw.resolved === true,
      // Placeholder: EVALUATE recomputes against the current plan. Crit's
      // plan-mode flag is unreliable (378) and is never copied.
      drifted: false,
    },
    crit: {
      id,
      drifted: raw.drifted === true,
      resolvedRound: Number.isInteger(raw.resolved_round)
        ? raw.resolved_round : null,
      carriedForward: raw.carried_forward === true,
      reviewRound: Number.isInteger(raw.review_round) ? raw.review_round : null,
    },
  };
}

function pickPlanFile(review, { file = null, planRef = null } = {}) {
  const files = review.files !== null && typeof review.files === 'object'
    && !Array.isArray(review.files) ? review.files : {};
  const names = Object.keys(files);
  if (file !== null) {
    if (!Object.hasOwn(files, file)) {
      throw err('INVALID_VALUE',
        `crit review has no files['${file}'] entry`);
    }
    return { name: file, entry: files[file], ambiguous: null };
  }
  if (typeof planRef === 'string' && planRef !== '') {
    const base = planRef.split(/[\\/]/).pop();
    if (base !== '' && Object.hasOwn(files, base)) {
      return { name: base, entry: files[base], ambiguous: null };
    }
  }
  if (names.length === 1) {
    return { name: names[0], entry: files[names[0]], ambiguous: null };
  }
  return {
    name: null,
    entry: null,
    ambiguous: names.length > 1 ? names : null,
  };
}

function normalizeWaiver(waiver) {
  if (waiver === null || waiver === undefined) return null;
  if (typeof waiver !== 'object' || Array.isArray(waiver)) {
    throw err('INVALID_VALUE', 'waiver must be null or an object');
  }
  const keys = Object.keys(waiver);
  if (keys.length !== WAIVER_KEYS.length
      || !WAIVER_KEYS.every((key) => Object.hasOwn(waiver, key))) {
    throw err('INVALID_VALUE',
      `waiver must have exactly ${WAIVER_KEYS.join(', ')}`);
  }
  for (const key of WAIVER_KEYS) {
    if (typeof waiver[key] !== 'string' || waiver[key].trim() === '') {
      throw err('INVALID_VALUE', `waiver.${key} must be a non-empty string`);
    }
  }
  return {
    owner: waiver.owner, reference: waiver.reference, reason: waiver.reason,
  };
}

function fieldStatus(definition, value, extra = {}) {
  return {
    present: value !== null && value !== undefined,
    value: value === undefined ? null : value,
    verdict: definition.verdict,
    critEquivalent: definition.critEquivalent ?? null,
    substitute: definition.substitute ?? null,
    ...extra,
  };
}

// Whether one archive comment actually carries what the 354 shape needs for
// this field. Valid empties are not gaps: an empty replies[] or a review-scope
// anchor with null path/lines is the contract's normal form.
function commentFieldPresent(comment, key) {
  switch (key) {
    case 'id': return typeof comment.id === 'string' && comment.id !== '';
    case 'scope': return SCOPES.has(comment.scope);
    case 'quote':
      return typeof comment.quote === 'string'
        && (comment.quote !== '' || comment.scope !== 'line');
    case 'anchor':
      return comment.anchor !== null && typeof comment.anchor === 'object'
        && !Array.isArray(comment.anchor);
    case 'author':
      return typeof comment.author === 'string' && comment.author !== '';
    case 'body': return typeof comment.body === 'string';
    case 'replies': return Array.isArray(comment.replies);
    case 'resolved': return typeof comment.resolved === 'boolean';
    case 'drifted': return typeof comment.drifted === 'boolean';
    default: return false;
  }
}

function commentFieldSummary(comments, key) {
  const presentCount = comments
    .filter((comment) => commentFieldPresent(comment, key)).length;
  const definition = COMMENT_FIELDS[key];
  return fieldStatus(definition, presentCount === comments.length
    ? 'all' : presentCount > 0 ? 'partial' : null, {
    presentCount,
    count: comments.length,
  });
}

// Maps Crit review state onto the 354 archive shape. Never invents a value:
// absent Crit fields stay null and are reported in `mapping` with their
// substitute. `comments` may be the parsed `crit comments --json` array;
// otherwise comments are read from review.json.
/**
 * @param {{ review?: any, comments?: any, planRef?: string | null,
 *   sessionId?: string | null, approved?: boolean | null, waiver?: any,
 *   planText?: string | null, file?: any }} [options]
 */
export function mapCritReview({
  review, comments = null, planRef = null, sessionId = null,
  approved = null, waiver = null, planText = null, file = null,
} = {}) {
  if (review === null || typeof review !== 'object' || Array.isArray(review)) {
    throw err('INVALID_VALUE', 'crit review must be an object');
  }
  if (approved !== null && typeof approved !== 'boolean') {
    throw err('INVALID_VALUE', 'approved must be boolean or null');
  }
  if (sessionId !== null && (typeof sessionId !== 'string'
      || sessionId.trim() === '')) {
    throw err('INVALID_VALUE', 'sessionId must be a non-empty string or null');
  }
  if (planRef !== null && (typeof planRef !== 'string' || planRef === '')) {
    throw err('INVALID_VALUE', 'planRef must be a non-empty string or null');
  }
  if (planText !== null && typeof planText !== 'string') {
    throw err('INVALID_VALUE', 'planText must be a string or null');
  }
  const round = Number.isInteger(review.review_round)
    && review.review_round >= 1 ? review.review_round : null;
  const planFile = pickPlanFile(review, { file, planRef });
  const recordedDigest = normalizeFileHash(
    planFile.entry?.file_hash ?? null);
  const computedDigest = planText === null ? null : planDigestOf(planText);
  const digestMatch = recordedDigest !== null && computedDigest !== null
    ? recordedDigest === computedDigest : null;
  const resolvedPlanRef = planRef ?? (
    Array.isArray(review.cli_args) && typeof review.cli_args[0] === 'string'
      && review.cli_args[0] !== '' ? review.cli_args[0] : null);
  const mapped = flattenCritComments(review, comments).map(mapComment);
  const mappedComments = mapped.map((entry) => entry.archive);
  const archive = {
    reviewSessionId: sessionId,
    round,
    planDigest: recordedDigest,
    planRef: resolvedPlanRef,
    approved,
    waiver: normalizeWaiver(waiver),
    comments: mappedComments,
  };

  const fields = {
    reviewSessionId: fieldStatus(CONTRACT_FIELDS.reviewSessionId,
      sessionId, {
        source: 'caller (daemon session id)',
        critField: null,
      }),
    round: fieldStatus(CONTRACT_FIELDS.round, round, {
      source: 'review.json', critField: 'review_round',
    }),
    planDigest: fieldStatus(CONTRACT_FIELDS.planDigest, recordedDigest, {
      source: planFile.name === null ? 'not resolvable'
        : `review.json files['${planFile.name}'].file_hash`,
      critField: 'files[].file_hash',
      verifiedAgainstPlanText: digestMatch,
      ambiguousFiles: planFile.ambiguous,
    }),
    planRef: fieldStatus(CONTRACT_FIELDS.planRef, resolvedPlanRef, {
      source: planRef !== null ? 'caller'
        : resolvedPlanRef !== null ? 'review.json cli_args[0]' : 'not present',
      critField: planRef !== null ? null : 'cli_args[0]',
    }),
    approved: fieldStatus(CONTRACT_FIELDS.approved, approved, {
      source: approved === null ? 'pending: process output not captured yet'
        : 'caller captured process decision',
      critField: null,
    }),
    waiver: fieldStatus(CONTRACT_FIELDS.waiver,
      archive.waiver === null ? null : 'registered', {
        source: archive.waiver === null
          ? 'none registered (null is contract-valid)'
          : 'caller owner record',
        critField: null,
      }),
  };
  const commentFields = {};
  for (const key of Object.keys(COMMENT_FIELDS)) {
    commentFields[key] = commentFieldSummary(mappedComments, key);
  }
  const gaps = [];
  for (const [key, status] of Object.entries(fields)) {
    // waiver:null is contract-valid (no owner waiver), not a hole.
    if (key === 'waiver') continue;
    if (!status.present) gaps.push(`archive.${key}`);
  }
  for (const [key, status] of Object.entries(commentFields)) {
    if (status.presentCount < status.count) {
      gaps.push(`comments[].${key} (${status.presentCount}/${status.count})`);
    }
  }
  const mapping = {
    schemaVersion: 1,
    generatedBy: 'scopegrain-crit-adapter',
    crit: {
      reviewRound: round,
      updatedAt: typeof review.updated_at === 'string'
        ? review.updated_at : null,
      baseRef: typeof review.base_ref === 'string' ? review.base_ref : null,
      commentCount: mappedComments.length,
      planFile: planFile.name,
      ambiguousFiles: planFile.ambiguous,
    },
    digest: {
      recorded: recordedDigest,
      computed: computedDigest,
      match: digestMatch,
    },
    fields,
    comments: {
      count: mappedComments.length,
      fields: commentFields,
      critFlags: mapped.map((entry) => entry.crit),
    },
    gaps,
    note: 'A gap is documented, not satisfied: the archive must not gate '
      + 'while any of these values is missing.',
  };
  return { archive, mapping };
}

function normalizeLines(text) {
  return text.replace(/\r\n/g, '\n').split('\n');
}

function findQuoteMatches(lines, quote) {
  const wanted = quote.replace(/\r\n/g, '\n');
  if (wanted.trim() === '') return [];
  const wantedLines = wanted.split('\n');
  const matches = [];
  for (let start = 0; start + wantedLines.length <= lines.length;
    start += 1) {
    let equal = true;
    for (let offset = 0; offset < wantedLines.length; offset += 1) {
      if (lines[start + offset] !== wantedLines[offset]) {
        equal = false;
        break;
      }
    }
    if (equal) {
      matches.push({ start: start + 1, end: start + wantedLines.length });
      if (matches.length >= MAX_QUOTE_MATCHES) return matches;
    }
  }
  if (matches.length > 0) return matches;
  // Partial-line selections: search the joined text and derive the span.
  const text = lines.join('\n');
  let from = 0;
  for (;;) {
    const at = text.indexOf(wanted, from);
    if (at === -1) break;
    const start = text.slice(0, at).split('\n').length;
    const end = start + wantedLines.length - 1;
    matches.push({ start, end });
    if (matches.length >= MAX_QUOTE_MATCHES) break;
    from = at + 1;
  }
  return matches;
}

function pickMatch(matches, startLine) {
  if (!Number.isInteger(startLine)) return matches[0];
  const containing = matches.find(
    (match) => startLine >= match.start && startLine <= match.end);
  if (containing) return containing;
  let best = matches[0];
  let bestDistance = Math.min(Math.abs(best.start - startLine),
    Math.abs(best.end - startLine));
  for (const match of matches.slice(1)) {
    const distance = Math.min(Math.abs(match.start - startLine),
      Math.abs(match.end - startLine));
    if (distance < bestDistance
        || (distance === bestDistance && match.start < best.start)) {
      best = match;
      bestDistance = distance;
    }
  }
  return best;
}

// Recomputes drift for already-mapped comments against the current plan.
// Exact anchored text found anywhere -> not drifted; the anchor is
// relocalized when the text moved. Text no longer found -> drifted:true.
// Line comments without a quote cannot be revalidated and fail closed.
export function recomputeDrift(comments, planText) {
  if (!Array.isArray(comments)) {
    throw err('INVALID_VALUE', 'comments must be an array');
  }
  if (typeof planText !== 'string') {
    throw err('INVALID_VALUE', 'plan text must be a string');
  }
  const lines = normalizeLines(planText);
  const evidence = [];
  const next = comments.map((comment) => {
    const anchor = comment.anchor !== null
      && typeof comment.anchor === 'object' && !Array.isArray(comment.anchor)
      ? comment.anchor
      : { path: null, start_line: null, end_line: null };
    const id = typeof comment.id === 'string' ? comment.id : null;
    const previous = {
      start_line: anchor.start_line,
      end_line: anchor.end_line,
      drifted: comment.drifted === true,
    };
    if (comment.scope !== 'line') {
      evidence.push({
        id, reason: 'not-anchored', previous, current: null,
      });
      return {
        ...comment,
        anchor: { path: anchor.path ?? null, start_line: null, end_line: null },
        drifted: false,
      };
    }
    const quote = typeof comment.quote === 'string' ? comment.quote : '';
    if (quote.trim() === '') {
      evidence.push({
        id, reason: 'missing-quote', previous, current: null,
      });
      return { ...comment, anchor, drifted: true };
    }
    const matches = findQuoteMatches(lines, quote);
    if (matches.length === 0) {
      evidence.push({
        id, reason: 'text-not-found', previous, current: null,
      });
      return { ...comment, anchor, drifted: true };
    }
    const chosen = pickMatch(matches, anchor.start_line);
    const intact = Number.isInteger(anchor.start_line)
      && anchor.start_line >= chosen.start && anchor.start_line <= chosen.end;
    evidence.push({
      id,
      reason: intact ? 'anchor-intact' : 'relocated',
      previous,
      current: chosen,
      occurrences: matches.length,
    });
    return {
      ...comment,
      anchor: {
        path: anchor.path ?? null,
        start_line: chosen.start,
        end_line: chosen.end,
      },
      drifted: false,
    };
  });
  return { comments: next, evidence };
}

function validateComment(comment, index, issues) {
  const label = `comments[${index}]`;
  if (comment === null || typeof comment !== 'object'
      || Array.isArray(comment)) {
    issues.push(`${label} is not an object`);
    return;
  }
  for (const key of Object.keys(comment)) {
    if (!COMMENT_KEYS.includes(key)) {
      issues.push(`${label} has unknown field '${key}'`);
    }
  }
  for (const key of COMMENT_KEYS) {
    if (!Object.hasOwn(comment, key)) {
      issues.push(`${label} is missing '${key}'`);
    }
  }
  if (typeof comment.id !== 'string' || comment.id === '') {
    issues.push(`${label}.id must be a non-empty string`);
  }
  if (!SCOPES.has(comment.scope)) {
    issues.push(`${label}.scope must be review|file|line`);
  }
  if (typeof comment.quote !== 'string') {
    issues.push(`${label}.quote must be a string`);
  } else if (comment.scope === 'line' && comment.quote.trim() === '') {
    issues.push(`${label}.quote is required for line scope`);
  }
  const anchor = comment.anchor;
  if (anchor === null || typeof anchor !== 'object' || Array.isArray(anchor)) {
    issues.push(`${label}.anchor must be an object`);
  } else {
    for (const key of Object.keys(anchor)) {
      if (!ANCHOR_KEYS.includes(key)) {
        issues.push(`${label}.anchor has unknown field '${key}'`);
      }
    }
    for (const key of ANCHOR_KEYS) {
      if (!Object.hasOwn(anchor, key)) {
        issues.push(`${label}.anchor is missing '${key}'`);
      }
    }
    if (anchor.path !== null && (typeof anchor.path !== 'string'
        || anchor.path === '')) {
      issues.push(`${label}.anchor.path must be a non-empty string or null`);
    }
    for (const key of ['start_line', 'end_line']) {
      if (anchor[key] !== null && (!Number.isInteger(anchor[key])
          || anchor[key] < 1)) {
        issues.push(`${label}.anchor.${key} must be an integer >= 1 or null`);
      }
    }
    if (comment.scope === 'line'
        && (!Number.isInteger(anchor.start_line)
          || !Number.isInteger(anchor.end_line))) {
      issues.push(`${label}.anchor line span is required for line scope`);
    }
  }
  if (comment.author !== null && (typeof comment.author !== 'string'
      || comment.author === '')) {
    issues.push(`${label}.author must be a non-empty string or null`);
  }
  if (typeof comment.body !== 'string') {
    issues.push(`${label}.body must be a string`);
  }
  if (!Array.isArray(comment.replies)) {
    issues.push(`${label}.replies must be an array`);
  } else {
    comment.replies.forEach((reply, replyIndex) => {
      const replyLabel = `${label}.replies[${replyIndex}]`;
      if (reply === null || typeof reply !== 'object'
          || Array.isArray(reply)) {
        issues.push(`${replyLabel} is not an object`);
        return;
      }
      for (const key of Object.keys(reply)) {
        if (!['id', 'author', 'body'].includes(key)) {
          issues.push(`${replyLabel} has unknown field '${key}'`);
        }
      }
      if (typeof reply.id !== 'string' || reply.id === '') {
        issues.push(`${replyLabel}.id must be a non-empty string`);
      }
      if (reply.author !== null && (typeof reply.author !== 'string'
          || reply.author === '')) {
        issues.push(`${replyLabel}.author must be a non-empty string or null`);
      }
      if (typeof reply.body !== 'string') {
        issues.push(`${replyLabel}.body must be a string`);
      }
    });
  }
  if (typeof comment.resolved !== 'boolean') {
    issues.push(`${label}.resolved must be a boolean`);
  }
  if (typeof comment.drifted !== 'boolean') {
    issues.push(`${label}.drifted must be a boolean`);
  }
}

// Structural validation of one archived round against the 354 shape.
// Returns human-readable issues; null required values are issues, because an
// archive with gaps must not gate (mapping.gaps documents the same holes).
export function validateArchiveShape(archive) {
  const issues = [];
  if (archive === null || typeof archive !== 'object'
      || Array.isArray(archive)) {
    return ['archive is not an object'];
  }
  for (const key of Object.keys(archive)) {
    if (!ARCHIVE_KEYS.includes(key)) {
      issues.push(`archive has unknown field '${key}'`);
    }
  }
  for (const key of ARCHIVE_KEYS) {
    if (!Object.hasOwn(archive, key)) {
      issues.push(`archive is missing '${key}'`);
    }
  }
  if (typeof archive.reviewSessionId !== 'string'
      || archive.reviewSessionId === '') {
    issues.push('reviewSessionId must be a non-empty string '
      + '(Crit has none: the adapter must add the daemon session id)');
  }
  if (!Number.isInteger(archive.round) || archive.round < 1) {
    issues.push('round must be an integer >= 1');
  }
  if (archive.planDigest === null) {
    issues.push('planDigest is missing (no resolvable file_hash)');
  } else if (!HASH_RE.test(archive.planDigest ?? '')) {
    issues.push('planDigest must be 64 lowercase hex');
  }
  if (archive.planRef === null) {
    issues.push('planRef is missing');
  } else if (typeof archive.planRef !== 'string' || archive.planRef === '') {
    issues.push('planRef must be a non-empty string');
  }
  if (archive.approved !== null && typeof archive.approved !== 'boolean') {
    issues.push('approved must be a boolean or null');
  }
  if (archive.waiver !== null) {
    if (typeof archive.waiver !== 'object'
        || Array.isArray(archive.waiver)) {
      issues.push('waiver must be null or an object');
    } else {
      for (const key of Object.keys(archive.waiver)) {
        if (!WAIVER_KEYS.includes(key)) {
          issues.push(`waiver has unknown field '${key}'`);
        }
      }
      for (const key of WAIVER_KEYS) {
        if (typeof archive.waiver[key] !== 'string'
            || archive.waiver[key].trim() === '') {
          issues.push(`waiver.${key} must be a non-empty string`);
        }
      }
    }
  }
  if (!Array.isArray(archive.comments)) {
    issues.push('comments must be an array');
  } else {
    archive.comments.forEach((comment, index) => {
      validateComment(comment, index, issues);
    });
  }
  return issues;
}

// EVALUATE-side re-ingestion: recomputes drift and the digest against the
// CURRENT plan, then applies the 354 ACCEPT rules (approved true, zero
// unresolved or a registered waiver, zero drifted, frozen digest). A waiver
// covers unresolved comments only; it never covers drift or a digest
// mismatch. Returns the updated archive; persisting it is the caller's act.
/**
 * @param {{ archive?: any, planText?: string | null,
 *   approved?: boolean | null | undefined, waiver?: any,
 *   sessionId?: string | null | undefined }} [options]
 */
export function evaluateReviewRound({
  archive, planText = null, approved = undefined, waiver = undefined,
  sessionId = undefined,
} = {}) {
  if (archive === null || typeof archive !== 'object'
      || Array.isArray(archive)) {
    throw err('INVALID_VALUE', 'archive must be an object');
  }
  if (planText !== null && typeof planText !== 'string') {
    throw err('INVALID_VALUE', 'planText must be a string or null');
  }
  const merged = { ...archive };
  if (approved !== undefined) {
    if (approved !== null && typeof approved !== 'boolean') {
      throw err('INVALID_VALUE', 'approved must be boolean or null');
    }
    merged.approved = approved;
  }
  if (waiver !== undefined) merged.waiver = normalizeWaiver(waiver);
  if (sessionId !== undefined) {
    if (typeof sessionId !== 'string' || sessionId.trim() === '') {
      throw err('INVALID_VALUE', 'sessionId must be a non-empty string');
    }
    merged.reviewSessionId = sessionId;
  }
  let drift = null;
  const digest = {
    recorded: typeof merged.planDigest === 'string' ? merged.planDigest : null,
    computed: null,
    match: null,
  };
  if (planText !== null) {
    digest.computed = planDigestOf(planText);
    digest.match = digest.recorded !== null
      && digest.recorded === digest.computed;
    const recomputed = recomputeDrift(merged.comments ?? [], planText);
    merged.comments = recomputed.comments;
    drift = recomputed.evidence;
  }
  const shapeIssues = validateArchiveShape(merged);
  const blockers = shapeIssues.map((issue) => `shape: ${issue}`);
  if (merged.approved !== true) blockers.push('approved is not true');
  const comments = Array.isArray(merged.comments) ? merged.comments : [];
  const unresolved = comments.filter((comment) => comment.resolved !== true)
    .map((comment) => comment.id ?? '(missing-id)');
  if (unresolved.length > 0 && merged.waiver === null) {
    for (const id of unresolved) blockers.push(`unresolved: ${id}`);
  }
  const drifted = comments.filter((comment) => comment.drifted === true)
    .map((comment) => comment.id ?? '(missing-id)');
  for (const id of drifted) blockers.push(`drifted: ${id}`);
  if (planText === null) {
    blockers.push('digest is unverified: current plan text was not supplied');
  } else if (digest.match !== true) {
    blockers.push('digest mismatch: the current plan differs from planDigest');
  }
  return {
    archive: merged,
    drift,
    digest,
    acceptance: {
      ok: blockers.length === 0,
      blockers,
      unresolved,
      drifted,
    },
  };
}

function syncDir(dirAbs) {
  let fd;
  try {
    fd = fs.openSync(dirAbs, 'r');
    fs.fsyncSync(fd);
  } catch { /* directory fsync is unsupported on some platforms */ }
  finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch { /* descriptor already broken */ }
    }
  }
}

// Durable replace: exclusive temp write + fsync, rename, directory fsync.
function writeJsonAtomic(fileAbs, value) {
  const dirAbs = path.dirname(fileAbs);
  mkdirpSync(dirAbs);
  const tmp = `${fileAbs}.tmp-${process.pid}-`
    + crypto.randomBytes(4).toString('hex');
  writeFileExclusive(tmp, `${JSON.stringify(value, null, 2)}\n`);
  try {
    renameSyncWithRetry(tmp, fileAbs);
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* best effort */ }
    throw e;
  }
  syncDir(dirAbs);
}

function containedPath(rootAbs, rel) {
  const parts = String(rel).split('/');
  if (parts.some((part) => part === '' || part === '.' || part === '..')) {
    throw err('INVALID_VALUE', `unsafe evidence path: ${rel}`);
  }
  const root = path.resolve(rootAbs);
  const abs = path.resolve(root, ...parts);
  if (!abs.startsWith(`${root}${path.sep}`)) {
    throw err('INVALID_VALUE', `evidence path escapes its root: ${rel}`);
  }
  return abs;
}

function writeRawFile(rootAbs, rel, content) {
  const abs = containedPath(rootAbs, rel);
  const dirAbs = path.dirname(abs);
  mkdirpSync(dirAbs);
  const tmp = `${abs}.tmp-${process.pid}-`
    + crypto.randomBytes(4).toString('hex');
  writeFileExclusive(tmp, content);
  try {
    renameSyncWithRetry(tmp, abs);
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* best effort */ }
    throw e;
  }
  syncDir(dirAbs);
  return abs;
}

function archiveRawEvidence(rawDir, evidence) {
  const written = [];
  written.push(writeRawFile(rawDir, 'review.json', evidence.reviewBytes));
  const manifest = [];
  for (const file of evidence.files) {
    manifest.push({
      path: file.path,
      size: file.size,
      sha256: file.sha256,
      captured: file.captured,
    });
    if (file.captured) {
      written.push(writeRawFile(rawDir, file.path, file.content));
    }
  }
  written.push(writeRawFile(rawDir, 'manifest.json',
    `${JSON.stringify({ files: manifest }, null, 2)}\n`));
  return { written, manifest };
}

// The ordering contract of 378 finding 1: collect, archive and fsync the
// evidence FIRST, then run the approval callback that makes Crit delete its
// review directory. If any export step throws, approve is never called.
// `approve({archivePath, rawDir, archive})` receives the durable archive and
// may return {approved: boolean} to update the archive's approved field
// after the decision. A crash between approval and that update leaves the
// pre-approval archive (approved:false/null): evidence is never lost, and
// the value fails closed.
/**
 * @param {{ critDir?: string, archiveDir?: string, approve?: Function,
 *   planRef?: string | null, sessionId?: string | null,
 *   approved?: boolean, waiver?: any, planText?: string | null,
 *   file?: any, maxBytes?: number }} [options]
 */
export function exportCritEvidenceBeforeApproval({
  critDir, archiveDir, approve, planRef = null, sessionId = null,
  approved = false, waiver = null, planText = null, file = null,
  maxBytes = DEFAULT_MAX_RAW_BYTES,
} = {}) {
  if (typeof approve !== 'function') {
    throw err('INVALID_VALUE', 'approve must be a function');
  }
  if (typeof archiveDir !== 'string' || archiveDir === '') {
    throw err('INVALID_VALUE', 'archiveDir must be a non-empty path');
  }
  const evidence = collectCritEvidence(critDir, { maxBytes });
  const mapped = mapCritReview({
    review: evidence.review,
    planRef,
    sessionId,
    approved,
    waiver,
    planText,
    file,
  });
  let drift = null;
  if (planText !== null) {
    const recomputed = recomputeDrift(mapped.archive.comments, planText);
    mapped.archive.comments = recomputed.comments;
    drift = recomputed.evidence;
  }
  mkdirpSync(archiveDir);
  const rawDir = path.join(archiveDir, 'crit-raw');
  const raw = archiveRawEvidence(rawDir, evidence);
  const archivePath = path.join(archiveDir, 'review-gate.json');
  writeJsonAtomic(archivePath, mapped.archive);
  const approval = approve({
    archivePath, rawDir, archive: mapped.archive,
  });
  let finalArchive = mapped.archive;
  if (approval !== null && typeof approval === 'object'
      && typeof approval.approved === 'boolean') {
    finalArchive = { ...mapped.archive, approved: approval.approved };
    writeJsonAtomic(archivePath, finalArchive);
  }
  return {
    archivePath,
    rawDir,
    rawFiles: raw.written,
    rawManifest: raw.manifest,
    archive: finalArchive,
    mapping: mapped.mapping,
    drift,
    approval,
  };
}
