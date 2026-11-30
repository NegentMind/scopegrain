// SPDX-License-Identifier: Apache-2.0
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { err } from '../core/errors.mjs';
import { resolveContext } from '../core/context.mjs';
import { configRel } from '../core/paths.mjs';
import { decimalInt, projectFlag, requireFlag } from './args.mjs';

const RECALL_SCOPES = ['session', 'agent', 'team'];
const SEARCH_MODES = ['keyword', 'vector', 'hybrid'];

export async function cmdVantaDB(sub, positional, flags) {
  const { bindWorkspace, getWorkspace } = await import('../core/workspaces.mjs');
  const { DEFAULT_VANTADB_VERSION, VANTADB_BACKEND_ID, callVantaDBTool, defaultInstallRoot, defaultStoragePath, ensureVantaDBBinary, getVantaDBRecord, releaseAsset, requireVantaDBConfig, saveVantaDBConfig, syncVantaDB, vantaDBContext, vantaDBDistill, vantaDBProbe, vantaDBReinforce, vantaDBStatus, vantaDBSyncPersona, vantaDBSyncWorklogs } = await import('../integrations/vantadb-runtime.mjs');
  const ctx = resolveContext({
    project: projectFlag(flags), config: flags['--config'],
  });
  if (sub === 'setup') {
    const version = flags['--version'] ?? DEFAULT_VANTADB_VERSION;
    const storagePath = flags['--storage']
      ? path.resolve(flags['--storage']) : defaultStoragePath();
    const installRoot = flags['--install-dir']
      ? path.resolve(flags['--install-dir']) : defaultInstallRoot();
    const explicitBinary = flags['--binary'] ? path.resolve(flags['--binary']) : null;
    const asset = explicitBinary ? null : releaseAsset(version);
    const vantaCfgRel = configRel(ctx, 'vantadb.json');
    if (!flags['--apply']) {
      return {
        preview: true, version, storagePath, installRoot,
        binary: explicitBinary ?? `download ${asset.name}`,
        asset, configRel: vantaCfgRel,
      };
    }
    let binaryPath;
    let downloaded = false;
    let sha256 = null;
    if (explicitBinary) {
      if (!fs.existsSync(explicitBinary) || !fs.statSync(explicitBinary).isFile()) {
        throw err('VANTADB_BINARY_MISSING',
          `--binary does not name a file: ${explicitBinary}`);
      }
      binaryPath = explicitBinary;
    } else {
      const ensured = await ensureVantaDBBinary({ version, installRoot });
      binaryPath = ensured.binaryPath;
      downloaded = ensured.downloaded;
      sha256 = ensured.sha256;
    }
    // Pin the binary digest at enrollment: when the config already
    // exists on disk (e.g. a cache hit during ensure) or --binary is
    // used, digest the resolved file now so later spawns detect swaps.
    if (sha256 === null) {
      sha256 = crypto.createHash('sha256')
        .update(fs.readFileSync(binaryPath)).digest('hex');
    }
    fs.mkdirSync(storagePath, { recursive: true });
    const cfg = {
      schemaVersion: 1, backendId: VANTADB_BACKEND_ID, version,
      binaryPath, storagePath, binarySha256: sha256,
    };
    const configAbs = saveVantaDBConfig(ctx, cfg);
    return { applied: true, config: cfg, configPath: configAbs, downloaded, sha256 };
  }
  const workspace = getWorkspace(ctx);
  const bound = bindWorkspace(ctx, { areaIds: workspace.areas.map((area) => area.id) });
  const timeoutMs = flags['--timeout'] !== undefined
    ? decimalInt(flags['--timeout'], '--timeout') : undefined;
  if (sub === 'status') {
    const report = vantaDBStatus({ ctx, bound });
    if (flags['--probe'] === true) {
      try {
        report.probe = await vantaDBProbe({ cfg: requireVantaDBConfig(ctx),
          timeoutMs });
        if (report.probe?.embedding?.model_present === false) {
          report.warnings = [{ signal: 'embedding-model-missing',
            detail: report.probe.embedding.detail
              ?? 'local embedding model files not present; vector search degrades to keyword-only' }];
        }
      } catch (e) {
        report.probe = { error: { code: e.code ?? 'VANTADB_PROBE_FAILED',
          message: e.message } };
      }
    }
    return report;
  }
  if (sub === 'get') {
    const namespace = requireFlag(flags, '--namespace');
    const key = requireFlag(flags, '--key');
    return getVantaDBRecord({ cfg: requireVantaDBConfig(ctx), namespace, key, timeoutMs });
  }
  if (sub === 'search') {
    const args = { namespace: requireFlag(flags, '--namespace') };
    if (flags['--query'] !== undefined) args.text_query = flags['--query'];
    if (flags['--top-k'] !== undefined) {
      args.top_k = decimalInt(flags['--top-k'], '--top-k');
    }
    if (flags['--mode'] !== undefined) {
      if (!SEARCH_MODES.includes(flags['--mode'])) {
        throw err('INVALID_ARGS',
          `--mode must be one of ${SEARCH_MODES.join(',')}`);
      }
      args.search_profile = { mode: flags['--mode'] };
    }
    return callVantaDBTool({ cfg: requireVantaDBConfig(ctx),
      name: 'memory_search', arguments: args, timeoutMs });
  }
  if (sub === 'list') {
    const namespace = requireFlag(flags, '--namespace');
    const args = { namespace };
    if (flags['--cursor'] !== undefined) {
      args.cursor = decimalInt(flags['--cursor'], '--cursor');
    }
    return callVantaDBTool({ cfg: requireVantaDBConfig(ctx),
      name: 'memory_list', arguments: args, timeoutMs });
  }
  if (sub === 'recall') {
    const args = { query: requireFlag(flags, '--query') };
    if (flags['--top-k'] !== undefined) {
      args.top_k = decimalInt(flags['--top-k'], '--top-k');
    }
    // Explicit --scope opts INTO the engine's memory_recall pool
    // (machine-global at scope=agent); the default is project-scoped
    // memory_search at l1/sg-<projectHash> — see the module comment in
    // vantadb-rehydrate.mjs for why recall cannot isolate by project.
    if (flags['--scope'] !== undefined) {
      if (!RECALL_SCOPES.includes(flags['--scope'])) {
        throw err('INVALID_ARGS',
          `--scope must be one of ${RECALL_SCOPES.join(',')}`);
      }
      args.scope = flags['--scope'];
      return callVantaDBTool({ cfg: requireVantaDBConfig(ctx),
        name: 'memory_recall', arguments: args, timeoutMs });
    }
    const { projectScopedRecall } = await import(
      '../integrations/vantadb-rehydrate.mjs');
    return projectScopedRecall({ ctx, query: args.query,
      topK: args.top_k, timeoutMs });
  }
  if (sub === 'reinforce') {
    const cfg = requireVantaDBConfig(ctx);
    // Server-side mutation: without --apply the call is never made (the
    // records it would modify are remote, so the preview is a plan).
    if (!flags['--apply']) {
      return {
        mode: 'dry-run', applied: false,
        plan: {
          verb: 'vantadb reinforce',
          namespace: requireFlag(flags, '--namespace'),
          key: requireFlag(flags, '--key'),
          outcome: requireFlag(flags, '--outcome'),
        },
      };
    }
    return vantaDBReinforce({ cfg,
      namespace: flags['--namespace'], key: flags['--key'],
      outcome: flags['--outcome'], timeoutMs });
  }
  if (sub === 'context') {
    const recordId = requireFlag(flags, '--record-id');
    return vantaDBContext({ cfg: requireVantaDBConfig(ctx), recordId,
      topK: flags['--top-k'] !== undefined
        ? decimalInt(flags['--top-k'], '--top-k') : undefined,
      maxNamespaces: flags['--limit'] !== undefined
        ? decimalInt(flags['--limit'], '--limit') : undefined,
      timeoutMs });
  }
  if (sub === 'distill') {
    const cfg = requireVantaDBConfig(ctx);
    if (!flags['--apply']) {
      return {
        mode: 'dry-run', applied: false,
        plan: { verb: 'vantadb distill' },
      };
    }
    return vantaDBDistill({ bound, cfg,
      limit: flags['--limit'] !== undefined
        ? decimalInt(flags['--limit'], '--limit') : undefined,
      timeoutMs });
  }
  if (sub === 'sync-memory') {
    const cfg = requireVantaDBConfig(ctx);
    if (!flags['--apply']) {
      return {
        mode: 'dry-run', applied: false,
        plan: { verb: 'vantadb sync-memory' },
      };
    }
    return vantaDBSyncWorklogs({ ctx, bound, cfg,
      limit: flags['--limit'] !== undefined
        ? decimalInt(flags['--limit'], '--limit') : undefined,
      timeoutMs });
  }
  if (sub === 'sync-persona') {
    const apply = !!flags['--apply'];
    const cfg = apply ? requireVantaDBConfig(ctx) : null;
    return vantaDBSyncPersona({ ctx, bound, cfg,
      limit: flags['--limit'] !== undefined
        ? decimalInt(flags['--limit'], '--limit') : undefined,
      apply, timeoutMs });
  }
  // sub === 'sync' — one-shot run; same preview/--apply gate as every
  // other mutating verb (FIND-028).
  const cfg = requireVantaDBConfig(ctx);
  if (!flags['--apply']) {
    return { mode: 'dry-run', applied: false, plan: { verb: 'vantadb sync' } };
  }
  const limit = flags['--limit'] !== undefined
    ? decimalInt(flags['--limit'], '--limit') : undefined;
  return syncVantaDB({ ctx, bound, cfg, limit, timeoutMs });
}
