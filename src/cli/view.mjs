// SPDX-License-Identifier: Apache-2.0
import { randomBytes } from 'node:crypto';
import { resolveContext } from '../core/context.mjs';
import { decimalInt, projectFlag } from './args.mjs';
import { surfaceCatalog } from './surface-catalog.mjs';
import { viewerBuildStatus } from '../api/viewer-build.mjs';

// Loopback viewer API — read-only unless --allow-write opts in to the
// bounded catalog-doc edit endpoint or --allow-config-write opts in to the
// governed project-config editor, --allow-data-write to the project-data
// editor or --allow-global-config-write to the global user-config editor. The returned server handle keeps the
// process alive; the operator stops it with Ctrl+C. The live handle is
// exposed on io.viewServer so embedders/tests can close it explicitly.
export async function cmdView(flags, io) {
  const { createApiServer } = await import('../api/server.mjs');
  const options = {
    project: projectFlag(flags), config: flags['--config'],
  };
  if (Object.hasOwn(flags, '--host')) options.host = flags['--host'];
  const explicitPort = Object.hasOwn(flags, '--port');
  if (explicitPort) {
    options.port = decimalInt(flags['--port'], '--port');
  }
  if (flags['--allow-write']) options.allowWrite = true;
  // Separate opt-in for the governed project-config editor: the PUT
  // /api/config route only exists when this flag is present.
  if (flags['--allow-config-write']) options.allowConfigWrite = true;
  // And a third, independent opt-in for the governed project-data editor
  // (context.md, superseding notes, task semantic fields) on PUT /api/data.
  if (flags['--allow-data-write']) options.allowDataWrite = true;
  // And a fourth, independent opt-in for the governed GLOBAL user-config
  // editor (onboarding defaults; never a workspace config) on
  // PUT /api/global-config.
  if (flags['--allow-global-config-write']) {
    options.allowGlobalConfigWrite = true;
  }
  // Per-startup write token (BAJA-1): pinned once per `view` process so
  // supervised worker respawns keep serving the same token to an
  // already-loaded SPA, and emitted in the startup JSON below as
  // `writeToken` (the operator channel for non-SPA clients; the SPA
  // itself fetches it same-origin from GET /api/write-token).
  let writeFields = {};
  if (options.allowWrite === true || options.allowConfigWrite === true
      || options.allowDataWrite === true
      || options.allowGlobalConfigWrite === true) {
    options.writeToken = randomBytes(32).toString('hex');
    writeFields = { writeToken: options.writeToken };
  }
  // /api/metrics mirrors `metrics --usage` when the server receives the
  // surface catalog. Core must not import the CLI/MCP, so the CLI
  // assembles it here; it crosses the supervised worker boundary as plain
  // workerData (arrays of strings). Resolved only after flag validation
  // (host/port/unknown flags still fail pre-IO).
  options.surfaceCatalog = await surfaceCatalog(
    resolveContext({ project: options.project, config: options.config }));
  // Viewer-build staleness (task 546): computed once, before either
  // startup path, and surfaced in the stdout result as
  // `viewerBuild.status` plus a top-level `warning` (exact build
  // command) only when viewer/dist is missing or older than
  // viewer/src. Advisory only — the check must never block or fail
  // API startup, and nothing is built automatically.
  let buildStatus = null;
  try {
    buildStatus = viewerBuildStatus();
  } catch {
    buildStatus = null;
  }
  const buildFields = buildStatus === null ? {} : {
    viewerBuild: { status: buildStatus.status },
    ...(buildStatus.warning !== null
      ? { warning: buildStatus.warning } : {}),
  };
  if (!flags['--no-reload']) {
    // Supervised mode: the API runs in a Worker thread (fresh module
    // registry per spawn) and respawns when the src tree changes —
    // a stale server was a proven failure mode (old validators vs new
    // records, routes added mid-session 404ing). --no-reload opts out
    // for embedders/tests that manage the process lifecycle.
    const { startReloadingView } = await import('../api/view-reload.mjs');
    options.portWalk = !explicitPort;
    const supervised = await startReloadingView(options);
    if (io !== null && typeof io === 'object') {
      io.viewServer = supervised;
    }
    const sh = supervised.host.includes(':')
      ? `[${supervised.host}]` : supervised.host;
    return { url: `http://${sh}:${supervised.port}/`,
      host: supervised.host, port: supervised.port,
      reloadMode: 'supervised', ...buildFields, ...writeFields };
  }
  const attempts = explicitPort ? 1 : 16;
  let api = null;
  let bound = null;
  let lastErr = null;
  for (let i = 0; i < attempts && bound === null; i++) {
    api = createApiServer(options);
    try {
      bound = await api.listen();
    } catch (e) {
      lastErr = e;
      if (!e || e.code !== 'EADDRINUSE') throw e;
      options.port = api.port + 1;
    }
  }
  if (bound === null) throw lastErr;
  if (io !== null && typeof io === 'object') io.viewServer = api;
  const host = bound.host.includes(':') ? `[${bound.host}]` : bound.host;
  return { url: `http://${host}:${bound.port}/`,
    host: bound.host, port: bound.port, ...buildFields, ...writeFields };
}
