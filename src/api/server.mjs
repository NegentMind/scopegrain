// SPDX-License-Identifier: Apache-2.0
// Localhost-only JSON API over Scopegrain stores.
//
// Contract:
// - node:http only, no dependencies, no auth beyond the loopback bind. It
//   is a local convenience for the viewer, never a production host: do
//   not expose the port.
// - Read-only by default. Four bounded, CAS-checked writes exist only
//   behind explicit opt-ins: PUT /api/catalog/:kind/:id (a catalog document
//   edit) with `allowWrite: true` (`view --allow-write`), PUT /api/config
//   (a governed project-config field edit from a closed catalog) with
//   `allowConfigWrite: true` (`view --allow-config-write`), PUT /api/data
//   (a governed project-data edit from a closed catalog: owner context.md,
//   superseding notes, task semantic fields) with `allowDataWrite: true`
//   (`view --allow-data-write`), and PUT /api/global-config (the governed
//   global user-config onboarding defaults; never a workspace config) with
//   `allowGlobalConfigWrite: true` (`view --allow-global-config-write`);
//   every other
//   method stays 405. When writes are enabled the PUT also requires the
//   per-startup write token in the
//   `X-Scopegrain-Write-Token` header (BAJA-1, audit 425): a random token
//   minted per server start, served same-origin at GET /api/write-token
//   (the SPA fetches it lazily before previewing or saving) and emitted on
//   the startup
//   handle/JSON (`writeToken`) for non-SPA clients. The Host/Origin
//   loopback guard alone accepts any loopback port, so without the token
//   any browser page served from another loopback port could drive the
//   PUT blindly; it cannot read the token (no CORS grant is ever sent),
//   so the write now fails closed (403 WRITE_TOKEN_*) with no mutation.
// - createApiServer({ project, config, host, port }) resolves the context
//   eagerly (fail fast on a bad project/config) and binds only to a
//   literal loopback address. '0.0.0.0', '::', 'localhost' and any other
//   name are rejected: names resolve through DNS and may not be loopback.
// - Strict route/method whitelist; unknown paths are 404, unsupported
//   methods 405, malformed query params 400. Errors are
//   {error:{code,message}}.
import http from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { err } from '../core/errors.mjs';
import { resolveContext } from '../core/context.mjs';
import { loadLimits } from '../core/policy.mjs';
import {
  createApiQueries, parseListOptions, sanitizedErrorPayload,
} from './queries.mjs';

// Literal addresses only: 'localhost' is deliberately absent because
// listen() would resolve it through DNS, which can map off-loopback.
const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1']);
const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 7731;
const MAX_URL_BYTES = 4096;

// Own server bounds (BAJA-3, audit 425) instead of the Node defaults
// (headers 60s / request 300s / keep-alive 5s / connections unbounded),
// which are sized for public internet servers. This socket only ever
// serves one local user on loopback: handlers are fast synchronous local
// reads plus one bounded PUT (≤ maxDocumentBytes + envelope), so a
// legitimate client finishes in milliseconds. 10s to deliver headers and
// 30s for the whole request are generous on loopback yet stop a stalled
// or slow-drip client from holding the socket; 64 connections is far
// above browser HTTP/1.1 parallelism (~6 per origin) while still
// bounding file descriptors and memory. Shapes/semantics are unchanged:
// an over-bound request simply never answers (or is refused by Node).
export const SERVER_HEADERS_TIMEOUT_MS = 10000;
export const SERVER_REQUEST_TIMEOUT_MS = 30000;
export const SERVER_KEEP_ALIVE_TIMEOUT_MS = 5000;
export const SERVER_MAX_CONNECTIONS = 64;

// Per-startup write token (BAJA-1): required on the opt-in PUT only.
export const WRITE_TOKEN_HEADER = 'x-scopegrain-write-token';

function resolveWriteToken(options, allowWrite) {
  if (!allowWrite) return null;
  // A caller (the view supervisor) may pin one token for the whole view
  // process so supervised worker respawns do not rotate it under an
  // already-loaded SPA; everyone else gets a fresh random token.
  const supplied = options.writeToken;
  if (typeof supplied === 'string' && supplied !== '') return supplied;
  return randomBytes(32).toString('hex');
}

function writeTokenMatches(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string') {
    return false;
  }
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

// The viewer build is mounted same-origin when it ships with the package
// (viewer/dist inside the tarball). Absent the build, non-/api paths stay
// 404 — the JSON API alone is still fully usable.
const VIEWER_DIST = fileURLToPath(
  new URL('../../viewer/dist/', import.meta.url));
const STATIC_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

function sendStatic(res, segments) {
  if (segments.some((s) => s === '.' || s === '..')) {
    sendError(res, 400, 'INVALID_PATH', 'path contains traversal segments');
    return;
  }
  const rel = segments.join('/');
  const root = path.resolve(VIEWER_DIST);
  const candidate = path.resolve(root, rel === '' ? 'index.html' : rel);
  if (candidate !== root && !candidate.startsWith(root + path.sep)) {
    sendError(res, 400, 'INVALID_PATH', 'path escapes the viewer root');
    return;
  }
  let file = null;
  if (existsSync(candidate) && statSync(candidate).isFile()) {
    file = candidate;
  } else if (path.extname(candidate) === '') {
    const index = path.join(root, 'index.html');
    if (existsSync(index)) file = index;
  }
  if (file === null) {
    sendError(res, 404, 'NOT_FOUND',
      rel === '' ? 'viewer build is not installed' : `not found: /${rel}`);
    return;
  }
  const body = readFileSync(file);
  const type = STATIC_TYPES[path.extname(file).toLowerCase()]
    ?? 'application/octet-stream';
  // Only Vite's content-addressed build output under assets/ can be
  // cached immutably. Root entries such as index.html and the theme boot
  // script keep stable URLs across builds and must be revalidated so a
  // new build is picked up immediately.
  const relFromRoot = path.relative(root, file).split(path.sep).join('/');
  const cacheControl = relFromRoot.startsWith('assets/')
    ? 'public, max-age=31536000, immutable'
    : 'no-store';
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': body.length,
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Frame-Options': 'DENY',
    // Strict script policy: no inline scripts, no eval. index.html loads
    // only same-origin external scripts (the module bundle plus the theme
    // boot classic script at /theme-boot.js).
    'Content-Security-Policy':
      "default-src 'self'; img-src 'self' data:; "
      + "style-src 'self' 'unsafe-inline'; script-src 'self'; "
      + "frame-ancestors 'none'; base-uri 'none'",
  });
  res.end(body);
}

// Route table: method whitelist is GET plus the opt-in PUTs. `query` lists
// the permitted query-string keys per endpoint (strict schemas, nothing else
// passes). `writeOptIn` names which server option a route's PUT requires;
// absent means `allowWrite` (the catalog channel).
export const ROUTES = [
  { pattern: ['api', 'health'], query: [],
    handler: (q) => q.health() },
  { pattern: ['api', 'config'], query: [],
    handler: (q) => q.config(),
    put: (q, _url, _p, body) => q.configWrite(body),
    writeOptIn: 'allowConfigWrite' },
  { pattern: ['api', 'data'], query: [],
    handler: (q) => q.data(),
    put: (q, _url, _p, body) => q.dataWrite(body),
    writeOptIn: 'allowDataWrite' },
  { pattern: ['api', 'global-config'], query: [],
    handler: (q) => q.globalConfig(),
    put: (q, _url, _p, body) => q.globalConfigWrite(body),
    writeOptIn: 'allowGlobalConfigWrite' },
  { pattern: ['api', 'workspace'], query: [],
    handler: (q) => q.workspace() },
  { pattern: ['api', 'tasks'], query: ['limit', 'offset', 'order'],
    handler: (q, url) => q.tasks(parseListOptions(url)) },
  { pattern: ['api', 'tasks', 'link-suggest'], query: [],
    handler: (q) => q.linkSuggestions() },
  { pattern: ['api', 'tasks', ':id'], query: [],
    handler: (q, _url, p) => q.task(p.id) },
  { pattern: ['api', 'tasks', ':id', 'doc'], query: [],
    handler: (q, _url, p) => q.taskDoc(p.id) },
  { pattern: ['api', 'plans'], query: ['limit', 'offset'],
    // Opt-in pagination: without limit/offset params the legacy full list
    // is preserved (internal consumers call api.plans() unpaged).
    handler: (q, url) => q.plans(
      url.searchParams.has('limit') || url.searchParams.has('offset')
        ? parseListOptions(url) : {}) },
  { pattern: ['api', 'plan-docs'], query: ['limit', 'offset'],
    handler: (q, url) => q.planDocs(
      url.searchParams.has('limit') || url.searchParams.has('offset')
        ? parseListOptions(url) : {}) },
  { pattern: ['api', 'plan-docs', ':name'], query: [],
    handler: (q, _url, p) => q.planDoc(p.name) },
  { pattern: ['api', 'plans', ':key'], query: [],
    handler: (q, _url, p) => q.plan(p.key) },
  { pattern: ['api', 'plans', ':key', 'status'], query: [],
    handler: (q, _url, p) => q.planStatus(p.key) },
  { pattern: ['api', 'artifact-docs'], query: ['kind'],
    handler: (q, url) => q.artifactDocs(url.searchParams.get('kind')) },
  { pattern: ['api', 'artifact-docs', ':kind', ':name'], query: ['dir'],
    // 499: optional ?dir= (whitelisted in the query layer to the
    // kind's doc dirs) disambiguates same-name canonical/legacy docs.
    handler: (q, url, p) => q.artifactDoc(p.kind, p.name, url.searchParams.get('dir')) },
  { pattern: ['api', 'artifacts'], query: ['kind', 'limit', 'offset', 'order'],
    handler: (q, url) => q.artifacts(url, parseListOptions(url)) },
  { pattern: ['api', 'artifacts', ':kind', ':id'], query: [],
    handler: (q, _url, p) => q.artifact(p.kind, p.id) },
  { pattern: ['api', 'journal', 'operations'], query: ['limit', 'offset', 'order', 'archived'],
    handler: (q, url) => q.journalOperations({
      ...parseListOptions(url),
      archived: url.searchParams.get('archived'),
    }) },
  { pattern: ['api', 'journal', 'operations', ':id'], query: [],
    handler: (q, _url, p) => q.journalOperation(p.id) },
  { pattern: ['api', 'journal', 'operations', ':id', 'events', ':eventId', 'snapshot'], query: [],
    handler: (q, _url, p) => q.journalSnapshot(p.id, p.eventId) },
  { pattern: ['api', 'journal', 'pending'], query: ['limit', 'afterSequence'],
    handler: (q, url) => q.journalPending({
      ...parseListOptions(url),
      limitRaw: url.searchParams.get('limit'),
    }) },
  { pattern: ['api', 'captures'], query: ['limit', 'offset', 'order'],
    handler: (q, url) => q.captures(parseListOptions(url)) },
  // Read-only notes surface (f1-inbox-notes): the proven note store of the
  // project, optionally filtered by ?q= over title/body/tags. No write
  // route exists here; notes are only created through the CLI/MCP.
  { pattern: ['api', 'notes'], query: ['q', 'limit'],
    handler: (q, url) => q.notes(url) },
  { pattern: ['api', 'memory'], query: ['log', 'tail', 'archives'],
    handler: (q, url) => q.memory(url) },
  { pattern: ['api', 'checklists'], query: ['limit', 'offset', 'order'],
    handler: (q, url) => q.checklists(parseListOptions(url)) },
  { pattern: ['api', 'constitution'], query: [],
    handler: (q) => q.constitution() },
  { pattern: ['api', 'active-task'], query: [],
    handler: (q) => q.activeTask() },
  { pattern: ['api', 'goals'], query: [],
    handler: (q) => q.goals() },
  { pattern: ['api', 'goals', ':id'], query: [],
    handler: (q, _url, p) => q.goal(p.id) },
  { pattern: ['api', 'metrics'], query: [],
    handler: (q) => q.metrics() },
  { pattern: ['api', 'reports'], query: ['limit', 'offset', 'order'],
    handler: (q, url) => q.reports(parseListOptions(url)) },
  { pattern: ['api', 'reports', ':name'], query: [],
    handler: (q, _url, p) => q.report(p.name) },
  { pattern: ['api', 'sessions'], query: ['limit', 'offset', 'order'],
    handler: (q, url) => q.sessions(parseListOptions(url)) },
  { pattern: ['api', 'sessions', ':id'], query: [],
    handler: (q, _url, p) => q.session(p.id) },
  { pattern: ['api', 'approvals'], query: ['limit', 'offset', 'order'],
    handler: (q, url) => q.approvals(parseListOptions(url)) },
  { pattern: ['api', 'approvals', ':id'], query: [],
    handler: (q, _url, p) => q.approval(p.id) },
  { pattern: ['api', 'catalog'], query: [],
    handler: (q) => q.catalog() },
  { pattern: ['api', 'catalog', ':kind', ':id'], query: ['locale'],
    handler: (q, _url, p) =>
      q.catalogDoc(p.kind, p.id, _url.searchParams.get('locale') ?? undefined),
    put: (q, _url, p, body) => q.catalogDocWrite(p.kind, p.id, body) },
  // Same-origin token handout for the opt-in PUT (BAJA-1): guarded by the
  // same Host/Origin loopback check as every route and never granted
  // CORS, so only a same-origin caller (the served SPA, or the Vite dev
  // proxy) can read it in a browser.
  { pattern: ['api', 'write-token'], query: [],
    handler: (q) => q.writeToken() },
  { pattern: ['api', 'verify'], query: [],
    handler: (q) => q.verifyCommands() },
  { pattern: ['api', 'vantadb'], query: [],
    handler: (q) => q.vantadb() },
  { pattern: ['api', 'workflow'], query: [],
    handler: (q) => q.workflow() },
  // Read-only GitHub status (f1-pr-issues): PRs, issues, workflow runs and
  // an aggregate. `limit` bounds each gh page; there is no write verb.
  { pattern: ['api', 'repo'], query: ['limit'],
    handler: (q, url) => q.repo(url) },
  { pattern: ['api', 'graph', 'files'], query: ['limit', 'offset'],
    handler: (q, url) => q.graphFiles(parseListOptions(url)) },
  { pattern: ['api', 'rules'], query: [],
    handler: (q) => q.rulesIndex() },
];

function matchRoute(segments) {
  for (const route of ROUTES) {
    if (route.pattern.length !== segments.length) continue;
    const params = {};
    let ok = true;
    for (let i = 0; i < segments.length; i += 1) {
      const part = route.pattern[i];
      if (part.startsWith(':')) {
        params[part.slice(1)] = segments[i];
      } else if (part !== segments[i]) {
        ok = false;
        break;
      }
    }
    if (ok) return { route, params };
  }
  return null;
}

// Conservative TaskError -> HTTP status mapping for a read API.
function statusFor(code) {
  if (typeof code !== 'string') return 500;
  if (code === 'NOT_FOUND' || code.endsWith('_NOT_FOUND')) return 404;
  if (code === 'SCOPE_DENIED' || code === 'WRITE_DISABLED'
      || code === 'USER_CONFIG_DISABLED') return 403;
  if (code === 'USER_CONFIG_INVALID') return 400;
  if (code === 'WORKSPACE_STALE' || code === 'REVISION_MISMATCH'
      || code === 'BACKLOG_CREATION_FROZEN' || code.endsWith('_CONFLICT')) {
    return 409;
  }
  if (code.startsWith('INVALID') || code.startsWith('UNKNOWN_')
      || code.startsWith('SECRET_')
      || code === 'PATH_OVERLAP' || code === 'PATH_COLLISION'
      || code === 'RESERVED_PATH' || code === 'OUTSIDE_ROOT') {
    return 400;
  }
  if (code.includes('MALFORMED') || code === 'MALFORMED_JSON'
      || code.endsWith('_DRIFT') || code === 'DOCUMENT_TOO_LARGE'
      || code === 'SYMLINK_REJECTED' || code === 'DATA_NOT_FILE'
      || code.startsWith('JOURNAL_SNAPSHOT')) {
    return 422;
  }
  return 500;
}

function sendJson(res, status, payload) {
  const body = Buffer.from(JSON.stringify(payload, null, 2) + '\n', 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    // Loopback-only service; no ambient CORS grant. The viewer reaches this
    // API through the dev-server proxy or a same-origin static mount.
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    // Blocks cross-origin no-cors reads (images, embeds, opaque fetches)
    // in browsers that do not enforce the private-network-access rules.
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  });
  res.end(body);
}

// DNS-rebinding guard. Binding to loopback only stops off-host traffic;
// it does NOT stop a hostile web page whose domain resolves to
// 127.0.0.1 from issuing same-origin requests in browsers without
// private-network-access enforcement (Firefox, Safari). Every request
// must therefore be addressed to the loopback socket itself: the Host
// hostname must be a loopback literal (or 'localhost'), and when a
// browser Origin header rides along it must be loopback as well.
// 'localhost' in Host is safe here because the connection already
// arrived at this bound socket — DNS is not re-consulted.
const TRUSTED_HOSTNAMES = new Set(
  [...LOOPBACK_HOSTS, '[::1]', 'localhost']);

function isTrustedHostname(name) {
  return TRUSTED_HOSTNAMES.has(String(name).toLowerCase());
}

function requestOriginAllowed(req) {
  const host = req.headers.host;
  if (typeof host !== 'string' || host === '') return false;
  let parsed;
  try {
    parsed = new URL(`http://${host}`);
  } catch {
    return false;
  }
  if (!isTrustedHostname(parsed.hostname)) return false;
  // No port check: the Vite dev proxy forwards with its own Host port.
  // The request already arrived at this bound socket; the loopback
  // hostname is the invariant that defeats DNS rebinding.
  const origin = req.headers.origin;
  if (origin !== undefined) {
    let o;
    try {
      o = new URL(origin);
    } catch {
      return false;
    }
    if (!isTrustedHostname(o.hostname)) return false;
  }
  return true;
}

function sendError(res, status, code, message) {
  sendJson(res, status, { error: { code, message } });
}

// Headroom over the document byte cap so a document that is exactly at the
// limit still fits inside its {content, expectedSha256} JSON envelope.
const BODY_ENVELOPE_SLACK = 8192;

// Bounded body reader for the write channel. Bytes past the cap are
// drained and discarded — the request stream must be consumed fully before
// the response goes out or a keep-alive connection would misread leftover
// bytes as a pipelined request. A stream error fails closed.
function readBoundedBody(req, maxBytes) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    let done = false;
    req.on('data', (chunk) => {
      if (done) return;
      size += chunk.length;
      if (size > maxBytes) {
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (done) return;
      done = true;
      resolve(size > maxBytes
        ? { ok: false, reason: 'exceeded' }
        : { ok: true, body: Buffer.concat(chunks) });
    });
    req.on('error', () => {
      if (done) return;
      done = true;
      resolve({ ok: false, reason: 'failed' });
    });
  });
}

export function createApiHandler(options) {
  const ctx = resolveContext({ project: options.project,
    config: options.config });
  const allowWrite = options.allowWrite === true;
  const allowConfigWrite = options.allowConfigWrite === true;
  const allowDataWrite = options.allowDataWrite === true;
  const allowGlobalConfigWrite = options.allowGlobalConfigWrite === true;
  const writeToken = resolveWriteToken(options,
    allowWrite || allowConfigWrite || allowDataWrite
      || allowGlobalConfigWrite);
  // One opt-in descriptor per write route: which flag enables it and whether
  // this server was started with it (`writeOptIn` defaults to allowWrite,
  // the catalog channel).
  const optIns = {
    allowWrite: { enabled: allowWrite, flag: '--allow-write' },
    allowConfigWrite: { enabled: allowConfigWrite,
      flag: '--allow-config-write' },
    allowDataWrite: { enabled: allowDataWrite, flag: '--allow-data-write' },
    allowGlobalConfigWrite: { enabled: allowGlobalConfigWrite,
      flag: '--allow-global-config-write' },
  };
  const optInFor = (route) => optIns[route.writeOptIn ?? 'allowWrite'];
  const queries = createApiQueries(ctx, {
    allowWrite, allowConfigWrite, allowDataWrite, allowGlobalConfigWrite,
    writeToken,
    env: options.env,
    reloadMode: options.reloadMode ?? 'manual',
    // Surface catalog ({cli, mcp} name lists) assembled by the CLI: core
    // must not import the CLI/MCP, so /api/metrics only mirrors
    // `metrics --usage` when the server process received it.
    surfaceCatalog: options.surfaceCatalog,
    // Installation root for harness-owned assets (i18n catalog variants),
    // injectable for tests; defaults to the source install root.
    installRoot: options.installRoot,
    // Optional verify-run timing baseline override (metrics budget).
    verifyTimingBaseline: options.verifyTimingBaseline,
    // Read-only GitHub status reader (f1-pr-issues): injectable for tests.
    repoStatusImpl: options.repoStatusImpl,
  });
  return async function apiHandler(req, res) {
    try {
      if (!requestOriginAllowed(req)) {
        req.resume();
        sendError(res, 421, 'MISDIRECTED_REQUEST',
          'this API only answers requests addressed to its loopback socket');
        return;
      }
      const rawUrl = typeof req.url === 'string' ? req.url : '';
      if (Buffer.byteLength(rawUrl, 'utf8') > MAX_URL_BYTES) {
        req.resume();
        sendError(res, 414, 'URI_TOO_LONG', 'request URI exceeds limit');
        return;
      }
      let url;
      try {
        url = new URL(rawUrl, 'http://127.0.0.1');
      } catch {
        req.resume();
        sendError(res, 400, 'INVALID_PATH', 'request URI is not parseable');
        return;
      }
      let segments;
      try {
        segments = url.pathname.split('/')
          .filter((s) => s !== '')
          .map((s) => decodeURIComponent(s));
      } catch {
        req.resume();
        sendError(res, 400, 'INVALID_PATH', 'path is not valid percent-encoding');
        return;
      }
      if (segments[0] !== 'api') {
        // Static surface stays GET-only in every mode.
        if (req.method !== 'GET') {
          req.resume();
          res.setHeader('Allow', 'GET');
          sendError(res, 405, 'METHOD_NOT_ALLOWED',
            'only GET is supported on this path');
          return;
        }
        sendStatic(res, segments);
        return;
      }
      const matched = matchRoute(segments);
      if (!matched) {
        req.resume();
        sendError(res, 404, 'NOT_FOUND', `unknown endpoint: ${url.pathname}`);
        return;
      }
      if (req.method === 'PUT' && matched.route.put) {
        // Opt-in write channel: without its flag the endpoint reports a
        // structured 403 rather than the generic 405 so the caller can
        // tell "disabled capability" from "no such method". Each route
        // names its own opt-in (`writeOptIn`); the catalog channel uses
        // --allow-write, the config channel --allow-config-write, the
        // data channel --allow-data-write and the global user-config
        // channel --allow-global-config-write.
        const optIn = optInFor(matched.route);
        if (!optIn.enabled) {
          req.resume();
          sendError(res, 403, 'WRITE_DISABLED',
            'this API was started without the write opt-in '
            + `(view ${optIn.flag})`);
          return;
        }
        // BAJA-1: the loopback Origin guard above accepts any loopback
        // port, so the write channel additionally requires the
        // per-startup token. Checked before the body is read; a
        // tokenless/invalid PUT mutates nothing.
        const providedToken = req.headers[WRITE_TOKEN_HEADER];
        if (providedToken === undefined) {
          req.resume();
          sendError(res, 403, 'WRITE_TOKEN_REQUIRED',
            'catalog doc writes require the per-startup write token '
            + `in the ${WRITE_TOKEN_HEADER} header `
            + '(GET /api/write-token, same-origin)');
          return;
        }
        if (!writeTokenMatches(providedToken, writeToken)) {
          req.resume();
          sendError(res, 403, 'WRITE_TOKEN_INVALID',
            'the write token in the '
            + `${WRITE_TOKEN_HEADER} header does not match this server`);
          return;
        }
        for (const key of url.searchParams.keys()) {
          if (!matched.route.query.includes(key)) {
            req.resume();
            sendError(res, 400, 'INVALID_QUERY',
              `unsupported query parameter '${key}'`);
            return;
          }
        }
        const contentType = req.headers['content-type'];
        if (typeof contentType !== 'string'
            || !/^application\/json\b/.test(contentType)) {
          req.resume();
          sendError(res, 400, 'INVALID_BODY',
            'request body must be application/json');
          return;
        }
        const bounded = await readBoundedBody(
          req, loadLimits().maxDocumentBytes + BODY_ENVELOPE_SLACK);
        if (!bounded.ok) {
          sendError(res,
            bounded.reason === 'exceeded' ? 422 : 400,
            bounded.reason === 'exceeded' ? 'DOCUMENT_TOO_LARGE'
              : 'INVALID_BODY',
            bounded.reason === 'exceeded'
              ? 'request body exceeds document limit'
              : 'request body could not be read');
          return;
        }
        let body;
        try {
          body = JSON.parse(bounded.body.toString('utf8'));
        } catch {
          sendError(res, 400, 'INVALID_BODY', 'request body is not JSON');
          return;
        }
        const payload = matched.route.put(
          queries, url, matched.params, body);
        sendJson(res, 200, payload);
        return;
      }
      // GET (the only other supported method) never reads request bodies;
      // discard anything a client pipelined so connection state stays
      // sane. Unknown methods on known routes get the same treatment.
      if (req.method !== 'GET') {
        req.resume();
        const putOptIn = matched.route.put
          ? optInFor(matched.route) : null;
        res.setHeader('Allow',
          putOptIn?.enabled ? 'GET, PUT' : 'GET');
        sendError(res, 405, 'METHOD_NOT_ALLOWED',
          'only GET is supported on this endpoint'
          + (putOptIn ? ` (PUT requires ${putOptIn.flag})` : ''));
        return;
      }
      req.resume();
      for (const key of url.searchParams.keys()) {
        if (!matched.route.query.includes(key)) {
          sendError(res, 400, 'INVALID_QUERY',
            `unsupported query parameter '${key}'`);
          return;
        }
      }
      const payload = matched.route.handler(queries, url, matched.params);
      sendJson(res, 200, payload);
    } catch (e) {
      // 715: thrown core messages can embed hand-edited record data
      // verbatim; the envelope ErrorBox renders goes through the same
      // 446-boundary sanitization as every other facade error channel.
      const payload = sanitizedErrorPayload(e);
      sendError(res, statusFor(payload.code), payload.code, payload.message);
    }
  };
}

/**
 * @param {Record<string, any>} [options]
 */
export function createApiServer(options = {}) {
  const host = options.host ?? DEFAULT_HOST;
  if (!LOOPBACK_HOSTS.has(host)) {
    throw err('INVALID_HOST',
      `api server binds loopback only; refused host '${String(host)}'`);
  }
  const port = options.port ?? DEFAULT_PORT;
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) {
    throw err('INVALID_VALUE', `port must be an integer 0..65535`);
  }
  // Pin the token here so the returned handle (and the view startup
  // JSON built from it) carries the same value the handler enforces.
  const resolvedOptions = { ...options };
  const writeToken = resolveWriteToken(
    resolvedOptions,
    resolvedOptions.allowWrite === true
      || resolvedOptions.allowConfigWrite === true
      || resolvedOptions.allowDataWrite === true
      || resolvedOptions.allowGlobalConfigWrite === true);
  if (writeToken !== null) resolvedOptions.writeToken = writeToken;
  const handler = createApiHandler(resolvedOptions);
  const server = http.createServer(handler);
  // Declared bounds (BAJA-3); see the constants' comment for why.
  server.headersTimeout = SERVER_HEADERS_TIMEOUT_MS;
  server.requestTimeout = SERVER_REQUEST_TIMEOUT_MS;
  server.keepAliveTimeout = SERVER_KEEP_ALIVE_TIMEOUT_MS;
  server.maxConnections = SERVER_MAX_CONNECTIONS;
  return {
    server,
    host,
    port,
    // Per-startup write token (null unless allowWrite): the channel the
    // `view` startup JSON emits for non-SPA clients.
    writeToken,
    listen() {
      return new Promise((resolveListen, rejectListen) => {
        server.once('error', rejectListen);
        server.listen(port, host, () => {
          /** @type {import('node:net').AddressInfo} */
          const address = /** @type {any} */ (server.address());
          resolveListen({ host: address.address, port: address.port });
        });
      });
    },
    close() {
      return new Promise((resolveClose, rejectClose) => {
        server.close((e) => (e ? rejectClose(e) : resolveClose(undefined)));
      });
    },
  };
}
