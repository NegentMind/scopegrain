// SPDX-License-Identifier: Apache-2.0
import { decimalInt, projectFlag } from './args.mjs';

// Loopback viewer API — read-only unless --allow-write opts in to the
// bounded catalog-doc edit endpoint. The returned server handle keeps the
// process alive; the operator stops it with Ctrl+C. The live handle is
// exposed on io.viewServer so embedders/tests can close it explicitly.
export async function cmdView(flags, io) {
  const { runDoctor } = await import('../core/doctor.mjs');
  const { inspectProject } = await import('../discovery/inspect.mjs');
  const { taskMetrics } = await import('../core/worklog.mjs');
  const { loadCatalog, loadWorkspaceCatalog } = await import('../core/catalog.mjs');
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
      reloadMode: 'supervised' };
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
    host: bound.host, port: bound.port };
}
