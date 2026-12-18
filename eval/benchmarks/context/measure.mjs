// SPDX-License-Identifier: Apache-2.0
// Context-efficiency measurement (B5). It answers one falsifiable question
// with existing APIs only: how many estimated tokens does a host pay for the
// eager catalog index and for the session-start packet, per selection profile
// and per section?
//
//  - index: loadCatalog -> resolveEccSelection (profile preset, optional
//    budgetTokens) -> catalogFiles projects the exact catalog.json document a
//    host discovers. Both the unbounded cost (what the profile really is) and
//    the bounded cost (what a budget leaves) are measured; the estimator is
//    the harness's own utf8-bytes/4 (src/core/tokens.mjs).
//  - packet: assembleContextPacket with catalogBudget on a mounted project;
//    every top-level section is measured, plus the catalog budget sub-block.
//
// The decided ceilings (5000 intake, 16000 index) are declared thresholds,
// not gates: exceeding one produces an explicit warning in the output, never
// a silent pass and never a non-zero exit. Output is ordered and deterministic
// (sorted keys, no paths, no timestamps).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  catalogFiles, loadCatalog, resolveEccSelection,
} from '../../../src/core/catalog.mjs';
import { assembleContextPacket } from '../../../src/core/context-packet.mjs';
import { resolveContext } from '../../../src/core/context.mjs';
import { estimateJson, estimateTokens } from '../../../src/core/tokens.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO = path.resolve(HERE, '../../..');

// Decided ceilings (eval/benchmarks/README.md): an intake packet should stay under
// 5000 estTok and an eager index under 16000. They are advisory thresholds.
export const CEILINGS = Object.freeze({
  intakeTokens: 5000,
  indexTokens: 16000,
});
export const PROFILES = Object.freeze(['minimal', 'core', 'full']);

function sortedObject(entries) {
  return Object.fromEntries(entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

export function ceilingWarnings({
  indexTokens = null, intakeTokens = null,
  indexCeiling = CEILINGS.indexTokens, intakeCeiling = CEILINGS.intakeTokens,
} = {}) {
  const warnings = [];
  if (indexTokens !== null && indexTokens > indexCeiling) {
    warnings.push(`index exceeds indexTokens=${indexCeiling}: ${indexTokens} estTok`);
  }
  if (intakeTokens !== null && intakeTokens > intakeCeiling) {
    warnings.push(`packet exceeds intakeTokens=${intakeCeiling}: ${intakeTokens} estTok`);
  }
  return warnings;
}

// Per-kind section of a projected catalog index. Each kind is measured as its
// own JSON array, so the figures compare kinds but are not additive to the
// whole document (array punctuation and aliases belong to the total).
function indexByKind(document) {
  const kinds = [...new Set(document.entries.map((e) => e.kind))].sort();
  return sortedObject(kinds.map((kind) => {
    const rows = document.entries.filter((e) => e.kind === kind);
    const measured = estimateTokens(JSON.stringify(rows, null, 2));
    return [kind, {
      entries: rows.length,
      estimatedTokens: measured.estimatedTokens,
    }];
  }));
}

function projectedIndex(installRoot, catalog, selection) {
  const files = catalogFiles({ installRoot, catalog, selection });
  const indexFile = files.find((f) => f.rel === 'catalog.json');
  if (!indexFile) throw new Error('catalogFiles projected no catalog.json');
  const document = JSON.parse(indexFile.content);
  return { content: indexFile.content, document, files: files.length };
}

export function measureIndex({
  installRoot = REPO, profiles = PROFILES,
  budgetTokens = CEILINGS.indexTokens, indexCeiling = CEILINGS.indexTokens,
} = {}) {
  const catalog = loadCatalog({ installRoot });
  const rows = [];
  for (const profile of profiles) {
    const unboundedSelection = resolveEccSelection(catalog, { profile });
    const unbounded = projectedIndex(installRoot, catalog, unboundedSelection);
    const boundedSelection = resolveEccSelection(catalog, { profile, budgetTokens });
    const bounded = projectedIndex(installRoot, catalog, boundedSelection);
    const unboundedTokens = estimateTokens(unbounded.content).estimatedTokens;
    const boundedTokens = estimateTokens(bounded.content).estimatedTokens;
    rows.push({
      profile,
      unbounded: {
        entries: unboundedSelection.counts.total,
        estimatedTokens: unboundedTokens,
        byKind: indexByKind(unbounded.document),
        aliases: estimateTokens(JSON.stringify(unbounded.document.aliases, null, 2))
          .estimatedTokens,
        overCeiling: unboundedTokens > indexCeiling,
      },
      bounded: {
        requestedTokens: boundedSelection.budget.requestedTokens,
        entries: boundedSelection.counts.total,
        keptOf: boundedSelection.totals.entries,
        truncated: boundedSelection.truncated.entries,
        estimatedTokens: boundedTokens,
        selectionEstimate: boundedSelection.budget.estimatedTokens,
        withinBudget: boundedSelection.budget.withinBudget
          && boundedTokens <= budgetTokens,
      },
      bodies: {
        bytes: boundedSelection.totals.bytes,
        onDemand: true,
      },
    });
  }
  return {
    source: 'resources/manifest.json',
    catalog: {
      entries: catalog.entries.length,
      aliases: catalog.aliases.length,
    },
    estimator: 'utf8-bytes/4',
    profiles: rows,
    warnings: rows.flatMap((row) => ceilingWarnings({
      indexTokens: row.unbounded.estimatedTokens, indexCeiling,
    }).map((w) => `${row.profile}: ${w}`)),
  };
}

export async function measurePacket({
  project, profiles = PROFILES,
  budgetTokens = CEILINGS.intakeTokens,
  catalogBudgetTokens = CEILINGS.indexTokens,
  intakeCeiling = CEILINGS.intakeTokens,
} = {}) {
  if (typeof project !== 'string' || !fs.existsSync(project)) {
    throw Object.assign(new Error('project directory does not exist'),
      { code: 'INPUT_ERROR' });
  }
  const ctx = resolveContext({ project });
  const rows = [];
  for (const profile of profiles) {
    const packet = await assembleContextPacket(ctx, {
      noVantadb: true,
      noStructure: true,
      catalogBudget: { profile, tokens: catalogBudgetTokens },
    });
    const sections = sortedObject(Object.keys(packet).sort().map((key) => [
      key, estimateJson(packet[key]).estimatedTokens,
    ]));
    const total = estimateJson(packet).estimatedTokens;
    const catalogBudget = packet.catalogBudget ?? null;
    rows.push({
      profile,
      estimatedTokens: total,
      overCeiling: total > intakeCeiling,
      sections,
      catalogBudget: catalogBudget === null ? null : {
        entries: catalogBudget.entries ?? null,
        index: catalogBudget.index ?? null,
        bodies: catalogBudget.bodies ?? null,
        byKind: catalogBudget.byKind ?? null,
        warnings: catalogBudget.warnings ?? [],
      },
    });
  }
  return {
    estimator: 'utf8-bytes/4',
    requestedBudgetTokens: budgetTokens,
    profiles: rows,
    warnings: rows.flatMap((row) => ceilingWarnings({
      intakeTokens: row.estimatedTokens, intakeCeiling,
    }).map((w) => `${row.profile}: ${w}`)),
  };
}

function arg(argv, name) {
  const i = argv.indexOf(name);
  return i < 0 ? undefined : argv[i + 1];
}

function intArg(argv, name) {
  const raw = arg(argv, name);
  if (raw === undefined) return undefined;
  if (!/^[0-9]+$/.test(raw)) throw new Error(name + ' needs an integer');
  return Number(raw);
}

function profileArg(argv) {
  const raw = arg(argv, '--profiles');
  if (raw === undefined) return PROFILES;
  const profiles = raw.split(',').map((p) => p.trim()).filter(Boolean);
  for (const profile of profiles) {
    if (!PROFILES.includes(profile)) throw new Error('unknown profile ' + profile);
  }
  return profiles;
}

export async function main(argv = []) {
  const project = arg(argv, '--project');
  const report = {
    schemaVersion: 1,
    benchmark: 'B5-context-efficiency',
    ceilings: CEILINGS,
    estimator: 'utf8-bytes/4',
    index: measureIndex({
      installRoot: arg(argv, '--catalog') ?? REPO,
      profiles: profileArg(argv),
      indexCeiling: intArg(argv, '--index-ceiling') ?? CEILINGS.indexTokens,
    }),
    packet: project === undefined
      ? { skipped: 'no --project given' }
      : await measurePacket({
        project,
        profiles: profileArg(argv),
        intakeCeiling: intArg(argv, '--intake-ceiling') ?? CEILINGS.intakeTokens,
        catalogBudgetTokens: intArg(argv, '--index-ceiling') ?? CEILINGS.indexTokens,
      }),
  };
  report.warnings = [
    ...report.index.warnings,
    ...(report.packet.warnings ?? []),
  ];
  const text = JSON.stringify(report, null, 2) + '\n';
  const out = arg(argv, '--out');
  if (out) fs.writeFileSync(path.resolve(out), text);
  process.stdout.write(text);
  return 0;
}

if (process.argv[1]
    && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (e) {
    console.error(JSON.stringify({ status: 'error', code: e.code ?? 'ERROR', message: e.message }));
    process.exitCode = 2;
  }
}

