#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Reproducible context-cost measurement: default session-start packet and
// eager catalog index, using the harness's own utf8-bytes/4 estimator.
// Deterministic ordering, no host model or network. This is a measurement
// tool, not a gate; over-budget figures are declared in `warnings`.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveContext } from '../src/core/context.mjs';
import {
  assembleContextPacket, COMPRESS_LOG_DEFAULT_MAX_ENTRIES,
  USABLE_BUDGET_DEFAULT_RATIO, USABLE_BUDGET_DEFAULT_RESERVE_TOKENS,
} from '../src/core/context-packet.mjs';
import {
  catalogFiles, loadCatalog, resolveEccSelection,
} from '../src/core/catalog.mjs';
import { loadLimits } from '../src/core/policy.mjs';
import { estimateJson, TOKEN_ESTIMATOR } from '../src/core/tokens.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO = path.resolve(HERE, '..');
// The eager catalog index and the session packet share the same default
// advisory ceiling. It is read from operation limits (policy) so the script
// never shadows a policy change with a second hard-coded number; the fixed
// fallback only applies if the policy cannot be read by this measurement tool.
export const DEFAULT_INDEX_CEILING_TOKENS = 16000;
export function defaultIndexCeilingTokens() {
  try {
    const tokens = loadLimits().packetBudgetTokens;
    return Number.isSafeInteger(tokens) && tokens > 0
      ? tokens : DEFAULT_INDEX_CEILING_TOKENS;
  } catch {
    return DEFAULT_INDEX_CEILING_TOKENS;
  }
}
export const INDEX_CEILING_TOKENS = defaultIndexCeilingTokens();

function sortedSections(tokenEstimate) {
  const sections = tokenEstimate?.sections ?? {};
  return Object.fromEntries(Object.entries(sections)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => [key, value?.estimatedTokens ?? null]));
}

export async function measurePacket({
  project = REPO, tail = 5, compress = false,
  tokenBudget = undefined, contextWindowTokens = undefined,
  reserveTokens = undefined, budgetRatio = undefined,
  noStructure = false,
} = {}) {
  const ctx = resolveContext({ project });
  const started = performance.now();
  const options = {
    tail, noVantadb: true, noStructure,
    ...(compress ? { compress: true } : {}),
    ...(Number.isInteger(tokenBudget) ? { tokenBudget } : {}),
    ...(contextWindowTokens !== undefined ? { contextWindowTokens } : {}),
    ...(reserveTokens !== undefined ? { reserveTokens } : {}),
    ...(budgetRatio !== undefined ? { budgetRatio } : {}),
  };
  const packet = await assembleContextPacket(ctx, options);
  const durationMs = Math.round(performance.now() - started);
  const bytes = estimateJson(packet).bytes;
  return {
    estimator: TOKEN_ESTIMATOR,
    options: {
      tail,
      noVantadb: true,
      noStructure,
      compress,
      tokenBudget: Number.isInteger(tokenBudget) ? tokenBudget : null,
      contextWindowTokens: contextWindowTokens ?? null,
      reserveTokens: reserveTokens ?? null,
      budgetRatio: budgetRatio ?? null,
    },
    bytes,
    estimatedTokens: estimateJson(packet).estimatedTokens,
    wireEstimatedTokens: packet.tokenEstimate?.wire?.estimatedTokens ?? null,
    warnings: [...(packet.warnings ?? [])],
    sections: sortedSections(packet.tokenEstimate),
    budget: packet.budget ?? null,
    progress: {
      kept: Array.isArray(packet.progress?.entries)
        ? packet.progress.entries.length : 0,
      compressed: packet.progress?.compressed ?? null,
    },
    durationMs,
  };
}

export function measureCatalogIndex({
  installRoot = REPO, profiles = ['minimal', 'core', 'full'],
  budgetTokens = INDEX_CEILING_TOKENS,
} = {}) {
  const started = performance.now();
  const catalog = loadCatalog({ installRoot });
  const rows = [];
  const warnings = [];
  for (const profile of profiles) {
    const unboundedSelection = resolveEccSelection(catalog, { profile });
    const unboundedFiles = catalogFiles({
      installRoot, catalog, selection: unboundedSelection,
    });
    const unboundedIndex = unboundedFiles.find((f) => f.rel === 'catalog.json');
    const unboundedBytes = Buffer.byteLength(unboundedIndex.content, 'utf8');
    const unboundedTokens = Math.ceil(unboundedBytes / 4);
    const boundedSelection = resolveEccSelection(catalog,
      { profile, budgetTokens });
    const boundedFiles = catalogFiles({
      installRoot, catalog, selection: boundedSelection,
    });
    const boundedIndex = boundedFiles.find((f) => f.rel === 'catalog.json');
    const boundedBytes = Buffer.byteLength(boundedIndex.content, 'utf8');
    const boundedTokens = Math.ceil(boundedBytes / 4);
    const over = unboundedTokens > budgetTokens;
    if (over) {
      warnings.push(
        `${profile}: index exceeds default indexTokens=${budgetTokens}: `
        + `${unboundedTokens} estTok`);
    }
    rows.push({
      profile,
      unbounded: {
        entries: unboundedSelection.counts.total,
        bytes: unboundedBytes,
        estimatedTokens: unboundedTokens,
        overDefaultCeiling: over,
      },
      bounded: {
        requestedTokens: budgetTokens,
        entries: boundedSelection.counts.total,
        truncated: boundedSelection.truncated.entries,
        bytes: boundedBytes,
        estimatedTokens: boundedTokens,
        withinBudget: boundedTokens <= budgetTokens,
      },
    });
  }
  return {
    estimator: TOKEN_ESTIMATOR,
    defaultBudgetTokens: budgetTokens,
    catalogEntries: catalog.entries.length,
    profiles: rows,
    warnings,
    durationMs: Math.round(performance.now() - started),
  };
}

// before/after delta helper for acceptance evidence. Returns null when
// either side lacks a numeric figure.
export function compareContextCost(before, after) {
  if (!before || !after) return null;
  const delta = (a, b) => (typeof a === 'number' && typeof b === 'number'
    ? b - a : null);
  const pct = (a, b) => (typeof a === 'number' && typeof b === 'number'
    && a > 0 ? Number((((b - a) / a) * 100).toFixed(2)) : null);
  const tokensBefore = before.estimatedTokens;
  const tokensAfter = after.estimatedTokens;
  return {
    bytesDelta: delta(before.bytes, after.bytes),
    bytesPercent: pct(before.bytes, after.bytes),
    estimatedTokensDelta: delta(tokensBefore, tokensAfter),
    estimatedTokensPercent: pct(tokensBefore, tokensAfter),
  };
}

function parseArgs(argv) {
  const opts = {
    project: REPO, tail: 5, compress: false, includeIndex: true,
    out: null, baseline: null, tokenBudget: undefined,
    contextWindowTokens: undefined, reserveTokens: undefined,
    budgetRatio: undefined, indexBudget: undefined,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === '--project' && next) { opts.project = path.resolve(next); i += 1; }
    else if (arg === '--tail' && next) { opts.tail = Number(next); i += 1; }
    else if (arg === '--compress') { opts.compress = true; }
    else if (arg === '--no-index') { opts.includeIndex = false; }
    else if (arg === '--out' && next) { opts.out = path.resolve(next); i += 1; }
    else if (arg === '--baseline' && next) {
      opts.baseline = path.resolve(next); i += 1;
    } else if (arg === '--token-budget' && next) {
      opts.tokenBudget = Number(next); i += 1;
    } else if (arg === '--context-window' && next) {
      opts.contextWindowTokens = Number(next); i += 1;
    } else if (arg === '--reserve-tokens' && next) {
      opts.reserveTokens = Number(next); i += 1;
    } else if (arg === '--budget-ratio' && next) {
      opts.budgetRatio = Number(next); i += 1;
    } else if (arg === '--index-budget' && next) {
      opts.indexBudget = Number(next); i += 1;
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  return opts;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    const packet = await measurePacket({
      project: opts.project, tail: opts.tail, compress: opts.compress,
      tokenBudget: opts.tokenBudget,
      contextWindowTokens: opts.contextWindowTokens,
      reserveTokens: opts.reserveTokens,
      budgetRatio: opts.budgetRatio,
    });
    const report = {
      schemaVersion: 1,
      benchmark: 'context-cost',
      estimator: TOKEN_ESTIMATOR,
      defaults: {
        usableBudget: {
          reserveTokens: USABLE_BUDGET_DEFAULT_RESERVE_TOKENS,
          ratio: USABLE_BUDGET_DEFAULT_RATIO,
        },
        compressMaxEntries: COMPRESS_LOG_DEFAULT_MAX_ENTRIES,
        indexCeilingTokens: INDEX_CEILING_TOKENS,
      },
      packet,
      ...(opts.includeIndex ? {
        index: measureCatalogIndex({
          installRoot: REPO,
          budgetTokens: opts.indexBudget ?? INDEX_CEILING_TOKENS,
        }),
      } : {}),
    };
    if (opts.baseline) {
      const before = JSON.parse(fs.readFileSync(opts.baseline, 'utf8'));
      report.comparison = compareContextCost(
        before.packet ?? before, packet);
    }
    const text = `${JSON.stringify(report, null, 2)}\n`;
    if (opts.out) fs.writeFileSync(opts.out, text, 'utf8');
    process.stdout.write(text);
  } catch (e) {
    process.stderr.write(`${JSON.stringify({ error: { message: e.message } })}\n`);
    process.exitCode = 1;
  }
}
