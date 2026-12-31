// SPDX-License-Identifier: Apache-2.0
// Stable product requirement IDs and evidence traceability gate.
//
// Requirement IDs live in docs/internal/product-contract.md (R##) and docs/mvp.md
// (MVP-##); capability IDs and the traceability matrix live in
// docs/capability-map.md. The Spanish and English pairs must define the same
// ID sets. Every defined requirement and every capability declared present
// must cite an existing test file (tests/*.test.mjs run by npm test) or a
// verifier script wired into package.json or the CI workflow. Any document
// that cites an ID not defined in this registry fails the gate (task
// dd3c6ed8).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DOC_PAIRS = Object.freeze([
  Object.freeze({
    kind: 'requirements',
    es: 'docs/internal/product-contract.md',
    en: 'docs/internal/en/product-contract.md',
  }),
  Object.freeze({
    kind: 'mvp',
    es: 'docs/mvp.md',
    en: 'docs/en/mvp.md',
  }),
  Object.freeze({
    kind: 'capabilities',
    es: 'docs/capability-map.md',
    en: 'docs/en/capability-map.md',
  }),
]);

const ROW_ID_RE = /^(?:R\d{2}|MVP-\d{2}|CAP-\d{2})$/;
const REQUIREMENT_ID_RE = /^(?:R\d{2}|MVP-\d{2})$/;
const CITATION_RE = /\b(?:R\d{2}|MVP-\d{2}|CAP-\d{2})\b/g;
const EVIDENCE_RE = /(?:tests|scripts)\/[A-Za-z0-9._/-]+\.mjs/g;
const TEST_PATH_RE = /^tests\/[A-Za-z0-9._-]+\.test\.mjs$/;
const SCRIPT_PATH_RE = /^scripts\/[A-Za-z0-9._/-]+\.mjs$/;

const STATUS = new Map([
  ['presente', 'present'],
  ['present', 'present'],
  ['experimental', 'experimental'],
  ['ausente', 'absent'],
  ['absent', 'absent'],
]);

function readText(root, rel) {
  const abs = path.join(root, ...rel.split('/'));
  if (!fs.existsSync(abs)) return null;
  return fs.readFileSync(abs, 'utf8');
}

export function extractRequirementIds(text) {
  const ids = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^\|\s*(R\d{2})\s*\|/.exec(line.trim());
    if (m) ids.push(m[1]);
  }
  return ids;
}

export function extractMvpIds(text) {
  const ids = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*[-*]\s+\*\*(MVP-\d{2})\*\*/.exec(line);
    if (m) ids.push(m[1]);
  }
  return ids;
}

export function extractTraceRows(text) {
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('|')) continue;
    const cells = trimmed.replace(/^\|/, '').replace(/\|$/, '')
      .split('|').map((cell) => cell.trim());
    if (cells.length < 4 || !ROW_ID_RE.test(cells[0])) continue;
    rows.push({
      id: cells[0], label: cells[1], statusRaw: cells[2], evidenceRaw: cells[3],
    });
  }
  return rows;
}

export function extractEvidencePaths(cell) {
  const paths = [];
  for (const match of cell.matchAll(EVIDENCE_RE)) {
    if (!paths.includes(match[0])) paths.push(match[0]);
  }
  return paths;
}

function duplicates(list) {
  const seen = new Set();
  const dups = [];
  for (const id of list) {
    if (seen.has(id)) dups.push(id);
    seen.add(id);
  }
  return [...new Set(dups)];
}

function defineIds(kind, text) {
  if (kind === 'requirements') return extractRequirementIds(text);
  if (kind === 'mvp') return extractMvpIds(text);
  return extractTraceRows(text).map((row) => row.id);
}

function validateEvidencePath(root, rel, context, wiring) {
  const abs = path.join(root, ...rel.split('/'));
  if (!fs.existsSync(abs)) {
    return `${context}: evidence file does not exist: ${rel}`;
  }
  const text = fs.readFileSync(abs, 'utf8');
  if (TEST_PATH_RE.test(rel)) {
    if (!/\b(?:test|it)\s*\(/.test(text)) {
      return `${context}: test file has no test/it case: ${rel}`;
    }
    return null;
  }
  if (!SCRIPT_PATH_RE.test(rel)) {
    return `${context}: evidence path is neither a root test nor a verifier script: ${rel}`;
  }
  if (!wiring.includes(rel)) {
    return `${context}: verifier script is not wired into package.json or verify.yml: ${rel}`;
  }
  return null;
}

function walkMarkdown(root, rel, out) {
  const abs = path.join(root, ...rel.split('/'));
  if (!fs.existsSync(abs)) return;
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    const next = `${rel}/${entry.name}`;
    if (entry.isDirectory()) walkMarkdown(root, next, out);
    else if (entry.isFile() && entry.name.endsWith('.md')) out.push(next);
  }
}

export function collectCitationDocs(root) {
  const docs = [];
  walkMarkdown(root, 'docs', docs);
  for (const name of ['README.md', 'README.en.md', 'PRODUCT.md', 'DESIGN.md']) {
    if (fs.existsSync(path.join(root, name))) docs.push(name);
  }
  return docs.sort();
}

export function checkRequirements({ root } = {}) {
  const projectRoot = root ?? path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), '..');
  const errors = [];
  const counts = {
    requirements: 0, capabilities: 0, evidenceLinks: 0,
  };
  const packageText = (() => {
    const raw = readText(projectRoot, 'package.json');
    if (raw === null) return '';
    try {
      const pkg = JSON.parse(raw);
      return Object.values(pkg.scripts ?? {}).join('\n');
    } catch {
      errors.push('package.json is not valid JSON');
      return '';
    }
  })();
  const verifyText = readText(projectRoot, '.github/workflows/verify.yml') ?? '';
  const wiring = `${packageText}\n${verifyText}`;

  const pairData = new Map();
  for (const pair of DOC_PAIRS) {
    const esText = readText(projectRoot, pair.es);
    const enText = readText(projectRoot, pair.en);
    if (esText === null) errors.push(`missing document: ${pair.es}`);
    if (enText === null) errors.push(`missing document: ${pair.en}`);
    if (esText === null || enText === null) continue;
    const data = {};
    for (const [locale, rel, text] of [['es', pair.es, esText],
      ['en', pair.en, enText]]) {
      const ids = defineIds(pair.kind, text);
      const dupIds = duplicates(ids);
      for (const id of dupIds) {
        errors.push(`${rel}: duplicate definition of ${id}`);
      }
      data[locale] = { rel, text, ids: new Set(ids) };
    }
    pairData.set(pair.kind, data);
  }

  const requirementIds = new Set();
  for (const pair of DOC_PAIRS.filter((p) => p.kind !== 'capabilities')) {
    const data = pairData.get(pair.kind);
    if (!data) continue;
    const { es, en } = data;
    for (const id of es.ids) {
      if (!en.ids.has(id)) errors.push(`orphan: ${id} defined in ${es.rel} but missing from ${en.rel}`);
      requirementIds.add(id);
    }
    for (const id of en.ids) {
      if (!es.ids.has(id)) errors.push(`orphan: ${id} defined in ${en.rel} but missing from ${es.rel}`);
      requirementIds.add(id);
    }
  }
  counts.requirements = requirementIds.size;

  const trace = { es: new Map(), en: new Map() };
  const capData = pairData.get('capabilities');
  if (capData) {
    for (const locale of ['es', 'en']) {
      const rows = extractTraceRows(capData[locale].text);
      for (const row of rows) {
        if (trace[locale].has(row.id)) {
          errors.push(`${capData[locale].rel}: duplicate traceability row for ${row.id}`);
          continue;
        }
        const status = STATUS.get(row.statusRaw.toLowerCase());
        if (status === undefined) {
          errors.push(`${capData[locale].rel}: ${row.id} has unknown status '${row.statusRaw}'`);
        }
        trace[locale].set(row.id, { ...row, status, rel: capData[locale].rel });
      }
    }
    const idsEs = new Set(trace.es.keys());
    const idsEn = new Set(trace.en.keys());
    for (const id of idsEs) {
      if (!idsEn.has(id)) errors.push(`orphan: ${id} has a traceability row only in ${capData.es.rel}`);
    }
    for (const id of idsEn) {
      if (!idsEs.has(id)) errors.push(`orphan: ${id} has a traceability row only in ${capData.en.rel}`);
    }
  } else {
    errors.push('missing capability map pair for traceability');
  }

  const capabilityIds = new Set();
  for (const locale of ['es', 'en']) {
    for (const [id, row] of trace[locale]) {
      const context = `${row.rel} (${id})`;
      const evidence = extractEvidencePaths(row.evidenceRaw);
      if (row.status === 'present' && evidence.length === 0) {
        errors.push(`${context}: capability/requirement declared present without test or verifier`);
      }
      if (id.startsWith('CAP-')) capabilityIds.add(id);
      if (REQUIREMENT_ID_RE.test(id) && !requirementIds.has(id)) {
        errors.push(`${context}: cites unknown requirement ID ${id}`);
      }
      for (const rel of evidence) {
        const problem = validateEvidencePath(projectRoot, rel, context, wiring);
        if (problem) errors.push(problem);
        else counts.evidenceLinks += 1;
      }
    }
  }
  counts.capabilities = capabilityIds.size;

  for (const id of requirementIds) {
    if (!trace.es.has(id) || !trace.en.has(id)) {
      errors.push(`orphan: requirement ${id} has no traceability row in both capability maps`);
    }
  }
  for (const id of capabilityIds) {
    const esRow = trace.es.get(id);
    const enRow = trace.en.get(id);
    if (esRow && enRow && esRow.status !== enRow.status) {
      errors.push(`orphan: ${id} status differs between languages (${esRow.statusRaw} vs ${enRow.statusRaw})`);
    }
    for (const row of [esRow, enRow]) {
      if (!row) continue;
      const evidence = extractEvidencePaths(row.evidenceRaw);
      if (row.status === 'present' && evidence.length === 0) {
        errors.push(`${row.rel}: capability ${id} declared present without test or verifier`);
      }
    }
  }

  const known = new Set([...requirementIds, ...capabilityIds]);
  for (const rel of collectCitationDocs(projectRoot)) {
    const text = readText(projectRoot, rel);
    if (text === null) continue;
    for (const match of text.matchAll(CITATION_RE)) {
      if (!known.has(match[0])) {
        errors.push(`${rel}: cites unknown ID '${match[0]}'`);
      }
    }
  }

  return {
    ok: errors.length === 0, root: projectRoot, errors, counts,
  };
}

export function formatReport(result) {
  const lines = [
    `requirements check: ${result.counts.requirements} requirements, `
    + `${result.counts.capabilities} capabilities, `
    + `${result.counts.evidenceLinks} evidence links, `
    + `${result.errors.length} error(s)`,
  ];
  for (const error of result.errors) lines.push(`  error: ${error}`);
  return lines.join('\n');
}

function parseArgs(argv) {
  const args = { root: undefined, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--root') { args.root = argv[++i]; continue; }
    if (argv[i] === '--json') { args.json = true; continue; }
    throw new Error(`unknown argument: ${argv[i]}`);
  }
  return args;
}

function main() {
  let args;
  try { args = parseArgs(process.argv.slice(2)); } catch (e) {
    console.error(e.message);
    process.exit(2);
  }
  const result = checkRequirements({ root: args.root });
  if (args.json) console.log(JSON.stringify(result, null, 2));
  else console.log(formatReport(result));
  if (!result.ok) process.exit(1);
}

const isMain = process.argv[1]
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
