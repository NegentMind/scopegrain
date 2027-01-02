// SPDX-License-Identifier: Apache-2.0
// ECC -> Scopegrain resource converter (task 566).
//
// Boundary consumed from the ECC integration chain (never reopened here):
//  - 560(a): only declarative Scopegrain resource entries are produced
//    (agent/command/profile/prompt/reference/rule/skill). Executable ECC
//    payloads are classified and reported, never copied, never executed.
//  - 558: license closed lists (4880 included / 56 conditioned-NOTICE /
//    15 excluded, owner answer registered). Conditioned pieces stay out of
//    the emitted set until their NOTICE row exists.
//  - 562: the converter only produces the bundle document and its resource
//    entries; it never writes install state or host roots.
//  - 565: owner precedence answers P1-P4 (SG keeps the bare id and ECC is
//    namespaced; `ecc-` only on any-kind name collisions; canonical root
//    wins on divergent multi-root bytes with a discard report; the ECC
//    `architect` piece converts namespaced).
//  - 563 §7.3: allowed destination kinds and the closed non-convertible
//    lists this report classifies against.
//
// Everything read from the ECC snapshot is untrusted DATA: files are read
// with hard byte bounds, decoded strictly, parsed as declarative
// frontmatter/text and never imported, evaluated or executed.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { err } from './errors.mjs';
import { ID_RE, validateProfile } from './catalog.mjs';
import { findPlaceholders, scriptFromFrontmatter } from './placeholders.mjs';
import {
  decodeUtf8Strict, lstatOrNull, readDirBounded, readFileLimited,
} from './fsx.mjs';

export const ECC_CONVERTER_SCHEMA = 1;

// 560 §2 / 563 §7.3: the only destination kinds the converter may emit.
export const ECC_TARGET_KINDS = Object.freeze([
  'agent', 'command', 'profile', 'prompt', 'reference', 'rule', 'skill',
]);
const TARGET_KIND_SET = new Set(ECC_TARGET_KINDS);

// 565 §2: parameters fixed by the owner answers (a/a/a/a), registered in the
// 565 record. They are explicit configuration, never silent defaults.
export const ECC_PARAM_VALUES = Object.freeze({
  P1_PRECEDENCE: Object.freeze([
    'SG_GANA_NAMESPACIA', 'ECC_GANA_BUNDLE', 'FUSION_CASO_A_CASO']),
  P2_NAMESPACE_SCOPE: Object.freeze([
    'SOLO_COLISION_CUALQUIER_KIND', 'SIEMPRE_IDEMPOTENTE',
    'SOLO_EXACTO_MISMO_KIND']),
  P3_ROOT_DIVERGENT: Object.freeze([
    'CANONICA_CON_INFORME', 'ALFABETICA_PRIMERA', 'NINGUNA_HASTA_597']),
  P4_PIEZA_ARCHITECT_ECC: Object.freeze([
    'CONVERTIR_NAMESPACE', 'EXCLUIR_PIEZA']),
});
export const ECC_PARAM_DEFAULTS = Object.freeze({
  P1_PRECEDENCE: 'SG_GANA_NAMESPACIA',
  P2_NAMESPACE_SCOPE: 'SOLO_COLISION_CUALQUIER_KIND',
  P3_ROOT_DIVERGENT: 'CANONICA_CON_INFORME',
  P4_PIEZA_ARCHITECT_ECC: 'CONVERTIR_NAMESPACE',
});

// 564 §1.4 classes of a primary id against the live Scopegrain catalog.
export const ECC_ID_CLASSES = Object.freeze([
  'EXACT-CANONICAL', 'EXACT-ALIAS', 'CROSS-KIND', 'HUECO',
]);

export const ECC_CATALOG_TIERS = Object.freeze([
  'core', 'advanced', 'experimental',
]);

// 558 §1 states (final after the owner answer in §9).
export const ECC_LICENSE_STATES = Object.freeze([
  'incluida', 'incluida-condicionada-NOTICE', 'excluida',
]);

// ---- 558 §4 closed lists (final; owner answers registered 2026-12-13) ----
// Paths are POSIX, relative to the pinned ECC root, exactly as the 557 audit
// indexes them. They are pinned to ECC@4adeee67: a re-pin re-runs 557/558.
export const ECC_EXCLUDED_PATHS = Object.freeze([
  '.github/workflows/generator-generic-ossf-slsa3-publish.yml',
  'assets/images/community/discord.svg',
  'assets/images/sponsors/atlascloud-dark.svg',
  'assets/images/sponsors/atlascloud.svg',
  'assets/images/sponsors/coderabbit.png',
  'assets/images/sponsors/greptile.png',
  'assets/images/sponsors/ito-transparent-light.png',
  'assets/images/sponsors/ito-transparent.png',
  'assets/images/sponsors/moonshot-dark.png',
  'assets/images/sponsors/moonshot.png',
  'assets/images/sponsors/moonshot.svg',
  'assets/images/sponsors/serpapi-logo-dark-mode.svg',
  'assets/images/sponsors/serpapi-logo-light-mode.svg',
  'skills/osint-investigation/LICENSE.txt',
  'skills/osint-investigation/SKILL.md',
]);

export const ECC_CONDITIONED_PATHS = Object.freeze([
  'skills/context-and-decisions/LICENSE',
  'skills/context-and-decisions/SKILL.md',
  'skills/context-and-decisions/references/source.md',
  'skills/context-and-decisions/templates/context.example.md',
  '.agents/skills/context-and-decisions/LICENSE',
  '.agents/skills/context-and-decisions/SKILL.md',
  '.agents/skills/context-and-decisions/agents/openai.yaml',
  '.agents/skills/context-and-decisions/references/source.md',
  '.agents/skills/context-and-decisions/templates/context.example.md',
  'pi/core/skills/context-and-decisions/LICENSE',
  'pi/core/skills/context-and-decisions/SKILL.md',
  'pi/core/skills/context-and-decisions/references/source.md',
  'pi/core/skills/context-and-decisions/templates/context.example.md',
  '.kiro/agents/database-reviewer.json',
  '.kiro/agents/database-reviewer.md',
  '.kiro/skills/postgres-patterns/SKILL.md',
  'agents/database-reviewer.md',
  'docs/es/agents/database-reviewer.md',
  'docs/es/skills/postgres-patterns/SKILL.md',
  'docs/ja-JP/agents/database-reviewer.md',
  'docs/ja-JP/skills/postgres-patterns/SKILL.md',
  'docs/ko-KR/agents/database-reviewer.md',
  'docs/ko-KR/skills/postgres-patterns/SKILL.md',
  'docs/pt-BR/agents/database-reviewer.md',
  'docs/tr/agents/database-reviewer.md',
  'docs/tr/skills/postgres-patterns/SKILL.md',
  'docs/zh-CN/agents/database-reviewer.md',
  'docs/zh-CN/skills/postgres-patterns/SKILL.md',
  'docs/zh-TW/agents/database-reviewer.md',
  'docs/zh-TW/skills/postgres-patterns/SKILL.md',
  'pi/core/skills/postgres-patterns/SKILL.md',
  'skills/postgres-patterns/SKILL.md',
  'skills/react-performance/SKILL.md',
  'pi/core/skills/react-performance/SKILL.md',
  'skills/carrier-relationship-management/SKILL.md',
  'skills/customs-trade-compliance/SKILL.md',
  'skills/energy-procurement/SKILL.md',
  'skills/inventory-demand-planning/SKILL.md',
  'skills/logistics-exception-management/SKILL.md',
  'skills/production-scheduling/SKILL.md',
  'skills/quality-nonconformance/SKILL.md',
  'skills/returns-reverse-logistics/SKILL.md',
  'docs/ja-JP/skills/carrier-relationship-management/SKILL.md',
  'docs/ja-JP/skills/customs-trade-compliance/SKILL.md',
  'docs/ja-JP/skills/energy-procurement/SKILL.md',
  'docs/ja-JP/skills/inventory-demand-planning/SKILL.md',
  'docs/ja-JP/skills/returns-reverse-logistics/SKILL.md',
  'docs/zh-CN/skills/carrier-relationship-management/SKILL.md',
  'docs/zh-CN/skills/customs-trade-compliance/SKILL.md',
  'docs/zh-CN/skills/energy-procurement/SKILL.md',
  'docs/zh-CN/skills/inventory-demand-planning/SKILL.md',
  'docs/zh-CN/skills/logistics-exception-management/SKILL.md',
  'docs/zh-CN/skills/production-scheduling/SKILL.md',
  'docs/zh-CN/skills/quality-nonconformance/SKILL.md',
  'docs/zh-CN/skills/returns-reverse-logistics/SKILL.md',
  'scripts/hooks/insaits-security-monitor.py',
]);

const EXCLUDED_SET = new Set(ECC_EXCLUDED_PATHS);
const CONDITIONED_SET = new Set(ECC_CONDITIONED_PATHS);

// NOTICE group of a conditioned path (558 §3.2-§3.6 / §4.2). The group is
// what a future NOTICE row is keyed by; until the row exists the group is
// blocked. Matching is by the audited path families, not by re-licensing.
export function eccNoticeGroup(rel) {
  const p = String(rel);
  if (!CONDITIONED_SET.has(p)) return null;
  if (p === 'scripts/hooks/insaits-security-monitor.py') return 'insaits';
  if (p.includes('context-and-decisions')) return 'matt-pocock';
  if (p.includes('postgres-patterns') || p.includes('database-reviewer')) {
    return 'supabase';
  }
  if (p.includes('react-performance')) return 'vercel';
  return 'evos';
}

// License state of one ECC path: 558 closed lists, everything else included.
export function eccLicenseState(rel) {
  if (EXCLUDED_SET.has(rel)) return 'excluida';
  if (CONDITIONED_SET.has(rel)) return 'incluida-condicionada-NOTICE';
  return 'incluida';
}

// ---- bounded snapshot defaults ------------------------------------------
export const ECC_DEFAULT_LIMITS = Object.freeze({
  maxFiles: 20000,        // 4951 tracked today; headroom without unbounded walk
  maxDepth: 40,
  maxDirEntries: 5000,
  maxFileBytes: 1024 * 1024, // largest convertible ECC doc is far below this
  maxFrontmatterChars: 16 * 1024,
  maxDescriptionChars: 300,
});

// 556 §2 nature sets, reused verbatim as the classification vocabulary.
const BINARY_EXT = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'mp4', 'mov', 'avi', 'pdf', 'zip',
  'tar', 'gz', 'wasm', 'ico', 'woff', 'woff2', 'ttf', 'eot', 'bmp',
]);
const EXEC_EXT = new Set([
  'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py', 'rb', 'sh', 'bash', 'ps1',
  'psm1', 'bat', 'cmd', 'rs', 'go', 'swift', 'lua', 'php', 'pl',
]);

// Scopegrain component folder per destination kind (catalog.mjs KIND_DIR).
const KIND_DIR = Object.freeze({
  agent: 'agents', skill: 'skills', command: 'commands', rule: 'rules',
  reference: 'references', profile: 'profiles', prompt: 'prompts',
});

const LOCALE_RE = /^[a-z]{2,3}(?:-[A-Za-z]{2,4})?$/;

// ---- small helpers -------------------------------------------------------
function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function posix(rel) {
  return rel.split(path.sep).join('/');
}

function stripQuotes(v) {
  const s = String(v).trim();
  if (s.length >= 2 && ((s[0] === '"' && s.at(-1) === '"')
      || (s[0] === '\'' && s.at(-1) === '\''))) {
    return s.slice(1, -1);
  }
  return s;
}

function normDescription(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim();
}

// Locale-independent ordering (task 736): ICU collation via localeCompare
// depends on the runtime locale, so every sorted surface of the plan uses
// plain code-unit comparison instead. Array#sort's default already does.
export function compareEccStrings(a, b) {
  const x = String(a);
  const y = String(b);
  return x < y ? -1 : (x > y ? 1 : 0);
}

function capDescription(text, max) {
  const d = normDescription(text);
  if (d.length <= max) return d;
  return `${d.slice(0, max - 1).trimEnd()}…`;
}

function firstHeading(body) {
  const m = /^#{1,6}[ \t]+(.+)$/m.exec(String(body));
  return m ? normDescription(m[1]) : '';
}

function firstNonEmptyLine(body) {
  for (const line of String(body).split(/\r?\n/)) {
    if (line.trim() !== '') return normDescription(line);
  }
  return '';
}

// ---- frontmatter: bounded, strict, declarative --------------------------
// Minimal YAML subset sufficient for ECC frontmatter as measured on the
// pinned snapshot: `key: scalar`, one nested map level (`metadata:`),
// `- item` lists and `>`/`|` block scalars. Anything outside that grammar
// fails closed (ECC_FRONTMATTER_MALFORMED): a half-parsed block is never
// applied silently (same posture as rule-meta.mjs).
export function parseEccFrontmatter(text, label = 'resource',
  { maxChars = ECC_DEFAULT_LIMITS.maxFrontmatterChars } = {}) {
  const src = String(text ?? '').replace(/^\uFEFF/, '');
  if (!src.startsWith('---')) return { data: null, body: src, raw: '' };
  const head = src.length > maxChars ? src.slice(0, maxChars) : src;
  const fence = /^---\r?\n([\s\S]*?)\r?\n---(?=\r?\n|$)/.exec(head);
  if (!fence) {
    throw err('ECC_FRONTMATTER_MALFORMED',
      `${label}: frontmatter fence does not close within ${maxChars} chars`);
  }
  const lines = fence[1].split(/\r?\n/);
  const data = {};
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === '' || line.trim().startsWith('#')) { i += 1; continue; }
    if (/^\t/.test(line)) {
      throw err('ECC_FRONTMATTER_MALFORMED',
        `${label}: tab indentation is not accepted`);
    }
    const kv = /^([A-Za-z][A-Za-z0-9_.-]*)\s*:(.*)$/.exec(line);
    if (!kv) {
      throw err('ECC_FRONTMATTER_MALFORMED',
        `${label}: malformed frontmatter line '${line.trim().slice(0, 60)}'`);
    }
    const key = kv[1];
    const value = kv[2].trim();
    if (Object.prototype.hasOwnProperty.call(data, key)) {
      throw err('ECC_FRONTMATTER_MALFORMED',
        `${label}: duplicate frontmatter key '${key}'`);
    }
    if (value === '>' || value === '>-' || value === '|' || value === '|-') {
      const fold = value.startsWith('>');
      const block = [];
      i += 1;
      while (i < lines.length
          && (lines[i].trim() === '' || /^\s+/.test(lines[i]))) {
        block.push(lines[i].replace(/^\s+/, ''));
        i += 1;
      }
      while (block.length > 0 && block.at(-1) === '') block.pop();
      data[key] = fold ? block.join(' ').trim() : block.join('\n');
      continue;
    }
    if (value === '') {
      const children = [];      let j = i + 1;
      while (j < lines.length
          && (lines[j].trim() === '' || /^\s+/.test(lines[j]))) {
        children.push(lines[j]);
        j += 1;
      }
      const meaningful = children.filter(
        (l) => l.trim() !== '' && !l.trim().startsWith('#'));
      if (meaningful.length === 0) {
        data[key] = '';
      } else if (meaningful[0].trim().startsWith('- ')) {
        const list = [];
        for (const l of meaningful) {
          const item = /^\s*-\s+(.*)$/.exec(l);
          if (!item) {
            throw err('ECC_FRONTMATTER_MALFORMED',
              `${label}: malformed list item under '${key}'`);
          }
          list.push(stripQuotes(item[1]));
        }
        data[key] = list;
      } else {
        const map = {};
        for (const l of meaningful) {
          const child = /^\s+([A-Za-z][A-Za-z0-9_.-]*)\s*:(.*)$/.exec(l);
          if (!child) {
            throw err('ECC_FRONTMATTER_MALFORMED',
              `${label}: malformed nested value under '${key}'`);
          }
          if (Object.prototype.hasOwnProperty.call(map, child[1])) {
            throw err('ECC_FRONTMATTER_MALFORMED',
              `${label}: duplicate nested key '${key}.${child[1]}'`);
          }
          map[child[1]] = stripQuotes(child[2]);
        }
        data[key] = map;
      }
      i = j;
      continue;
    }
    if (value.startsWith('[') && value.endsWith(']')) {
      const inner = value.slice(1, -1).trim();
      data[key] = inner === '' ? []
        : inner.split(',').map((s) => stripQuotes(s));
    } else {
      data[key] = stripQuotes(value);
    }
    i += 1;
  }
  return {
    data,
    body: src.slice(fence[0].length).replace(/^\r?\n/, ''),
    raw: fence[1],
  };
}

// Placeholders are unresolved template markers: converted content must not
// carry them (record acceptance). Detection ignores `{{` inside CommonMark
// fenced code blocks and inline code spans (so JSX/Vue code examples are not
// misclassified), while still catching any `{{` in YAML frontmatter or prose.
export const ECC_PLACEHOLDER_RE = /\{\{/;

function maskInlineCode(line) {
  let out = '';
  let i = 0;
  while (i < line.length) {
    if (line[i] === '`') {
      let n = 0;
      while (i + n < line.length && line[i + n] === '`') n += 1;
      const run = '`'.repeat(n);
      const close = line.indexOf(run, i + n);
      if (close >= 0) {
        out += ' '.repeat(close + n - i);
        i = close + n;
        continue;
      }
      out += line.slice(i, i + n);
      i += n;
      continue;
    }
    out += line[i];
    i += 1;
  }
  return out;
}

function maskMarkdownCode(text) {
  const lines = String(text ?? '').split(/(\r?\n)/);
  let fence = null;
  let out = '';
  for (let i = 0; i < lines.length; i += 2) {
    const line = lines[i];
    const eol = lines[i + 1] ?? '';
    if (fence === null) {
      const m = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (m && !(m[1][0] === '`' && m[2].includes('`'))) {
        fence = { ch: m[1][0], len: m[1].length };
        out += ' '.repeat(line.length) + eol;
      } else {
        out += maskInlineCode(line) + eol;
      }
    } else {
      const c = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
      if (c && c[1][0] === fence.ch && c[1].length >= fence.len) {
        fence = null;
      }
      out += ' '.repeat(line.length) + eol;
    }
  }
  return out;
}

export function findEccPlaceholder(text) {
  const t = String(text ?? '');
  const masked = maskMarkdownCode(t);
  const at = masked.search(ECC_PLACEHOLDER_RE);
  if (at < 0) return null;
  const snippet = t.slice(at, at + 80).split(/\r?\n/)[0];
  return { index: at, snippet };
}

// ---- snapshot path classification (556 §2 vocabulary, 563 §4 surfaces) --
const FIRST_TYPE = Object.freeze({
  agents: 'agent', skills: 'skill', commands: 'command', rules: 'rule',
  hooks: 'hook', scripts: 'script', tests: 'test', docs: 'doc',
  ecc2: 'ecc2', docker: 'docker', examples: 'example', assets: 'asset',
  scaffolds: 'scaffold', 'legacy-command-shims': 'legacy-command-shim',
  'mcp-configs': 'mcp-config', workflows: 'workflow', contexts: 'context',
  manifests: 'manifest', schemas: 'schema', config: 'config',
  plugins: 'plugin',
});

const CANONICAL_ROOTS = new Set([
  'agents', 'skills', 'commands', 'legacy-command-shims', 'rules', 'contexts',
]);

export function classifyEccPath(rel) {
  const p = posix(String(rel)).replace(/^\/+/, '');
  const segs = p.split('/');
  const first = segs[0];
  let type;
  if (segs.length === 1) type = 'root-file';
  else if (first === 'src') type = segs[1] === 'llm' ? 'src-llm' : 'src';
  else if (first === 'pi') type = segs[1] === 'core' ? 'pi-core' : 'pi';
  else if (first === 'integrations') {
    type = segs[1] === 'aura' ? 'integration-aura' : 'integration';
  } else if (first.startsWith('.')) type = 'host-hidden';
  else type = FIRST_TYPE[first] ?? 'other';
  let root = 'other';
  if (CANONICAL_ROOTS.has(first)) root = 'canonical';
  else if (first === 'pi' && segs[1] === 'core') root = 'pi-core';
  else if (first === 'docs') root = 'docs';
  else if (first.startsWith('.')) root = 'host-hidden';
  const locale = /^docs\/([a-z]{2,3}(?:-[A-Za-z]{2,4})?)\//.exec(p)?.[1] ?? null;
  return { rel: p, type, root, locale };
}

// 556 §2 nature rule, minus git mode bits (a filesystem walk has none):
// extension sets, plus a bounded header sniff for extensionless files so a
// shebang script stays executable instead of being silently downgraded.
export function classifyEccNature(rel, header = null) {
  const ext = path.posix.extname(rel).slice(1).toLowerCase();
  if (BINARY_EXT.has(ext)) return 'binario';
  if (EXEC_EXT.has(ext)) return 'ejecutable';
  if (ext === '') {
    if (typeof header === 'string' && header.startsWith('#!')) {
      return 'ejecutable';
    }
    return 'declarativo';
  }
  return 'declarativo';
}

// ---- live catalog sets (565 phase 0: re-measured from the manifest) -----
export function catalogIdSets(manifest) {
  if (manifest === null || typeof manifest !== 'object'
      || !Array.isArray(manifest.entries) || !Array.isArray(manifest.aliases)) {
    throw err('ECC_CATALOG_INVALID',
      'catalog manifest requires entries[] and aliases[]');
  }
  const canon = new Set();
  const alias = new Set();
  const anyIds = new Map(); // lowercase id -> Set(kind)
  const byKind = new Map(); // kind -> Set(lowercase canonical id)
  const note = (kind, id) => {
    if (typeof kind !== 'string' || typeof id !== 'string') return;
    const lower = id.toLowerCase();
    if (!anyIds.has(lower)) anyIds.set(lower, new Set());
    anyIds.get(lower).add(kind);
  };
  for (const e of manifest.entries) {
    if (!e || typeof e !== 'object') continue;
    canon.add(`${e.kind}/${e.id}`.toLowerCase());
    note(e.kind, e.id);
    if (!byKind.has(e.kind)) byKind.set(e.kind, new Set());
    byKind.get(e.kind).add(e.id.toLowerCase());
  }
  for (const a of manifest.aliases) {
    if (!a || typeof a !== 'object') continue;
    alias.add(`${a.kind}/${a.id}`.toLowerCase());
    note(a.kind, a.id);
  }
  return { canon, alias, anyIds, byKind };
}

// 565 §2 phase 5: idempotent namespace prefix. Compared case-insensitively
// so the case-insensitive catalog key can never see `ecc-ecc-` by accident
// (observation registered by the 565 review).
export function eccNamespaceId(raw) {
  const s = String(raw);
  return s.toLowerCase().startsWith('ecc-') ? s : `ecc-${s}`;
}

// ---- bounded, symlink-refusing walk -------------------------------------
function walkEccTree(rootAbs, limits) {
  const files = [];
  const links = [];
  const dirs = [{ abs: rootAbs, rel: '', depth: 0 }];
  while (dirs.length > 0) {
    const dir = dirs.pop();
    const { entries, truncated } = readDirBounded(dir.abs, limits.maxDirEntries);
    if (truncated) {
      throw err('ECC_SNAPSHOT_TOO_LARGE',
        `directory ${dir.rel || '.'} exceeds ${limits.maxDirEntries} entries`);
    }
    for (const ent of entries) {
      const abs = path.join(dir.abs, ent.name);
      const rel = dir.rel === '' ? ent.name : `${dir.rel}/${ent.name}`;
      if (ent.isSymbolicLink()) { links.push(rel); continue; }
      if (ent.isDirectory()) {
        if (ent.name === '.git') continue;
        if (dir.depth + 1 > limits.maxDepth) {
          throw err('ECC_SNAPSHOT_TOO_LARGE',
            `snapshot exceeds max depth ${limits.maxDepth} at ${rel}`);
        }
        dirs.push({ abs, rel, depth: dir.depth + 1 });
      } else if (ent.isFile()) {
        files.push(rel);
        if (files.length > limits.maxFiles) {
          throw err('ECC_SNAPSHOT_TOO_LARGE',
            `snapshot exceeds max files ${limits.maxFiles}`);
        }
      }
    }
  }
  files.sort();
  links.sort();
  return { files, links };
}

function resolveLimits(limits) {
  const out = { ...ECC_DEFAULT_LIMITS };
  for (const [k, v] of Object.entries(limits ?? {})) {
    if (!Object.prototype.hasOwnProperty.call(ECC_DEFAULT_LIMITS, k)) {
      throw err('INVALID_VALUE', `unknown ECC converter limit '${k}'`);
    }
    if (!Number.isSafeInteger(v) || v <= 0) {
      throw err('INVALID_VALUE',
        `ECC converter limit '${k}' must be a positive integer`);
    }
    out[k] = v;
  }
  return out;
}

/**
 * @param {Record<string, string>|undefined} params
 * @returns {Record<string, string>}
 */
function resolveParams(params) {
  const out = { ...ECC_PARAM_DEFAULTS };
  for (const [k, v] of Object.entries(params ?? {})) {
    if (!Object.prototype.hasOwnProperty.call(ECC_PARAM_VALUES, k)) {
      throw err('ECC_INVALID_PARAM', `unknown converter parameter '${k}'`);
    }
    if (!ECC_PARAM_VALUES[k].includes(v)) {
      throw err('ECC_INVALID_PARAM',
        `parameter ${k} must be one of: ${ECC_PARAM_VALUES[k].join(', ')}`);
    }
    out[k] = v;
  }
  return Object.freeze(out);
}

function sourceAbs(rootAbs, rel) {
  return path.join(rootAbs, ...rel.split('/'));
}

function readSourceFile(rootAbs, rel, limits) {
  const abs = sourceAbs(rootAbs, rel);
  const st = lstatOrNull(abs);
  if (!st || st.isSymbolicLink() || !st.isFile()) {
    throw err('ECC_FILE_MALFORMED', `${rel}: not a regular file`);
  }
  const limited = readFileLimited(abs, limits.maxFileBytes);
  if (limited.exceeded) {
    throw err('ECC_FILE_TOO_LARGE',
      `${rel}: ${limited.size} bytes exceeds ${limits.maxFileBytes}`);
  }
  return limited.content;
}

// Bounded first-128-bytes peek for extensionless files: decides shebang
// scripts vs plain text without ever loading the whole file. Exported so
// the ECC packer re-verification (distribution.mjs) applies the identical
// sniff instead of a divergent local copy.
export function sniffHeader(rootAbs, rel) {
  const abs = sourceAbs(rootAbs, rel);
  const st = lstatOrNull(abs);
  if (!st || st.isSymbolicLink() || !st.isFile()) return '';
  const fd = fs.openSync(abs, 'r');
  try {
    const buf = Buffer.alloc(Math.min(st.size, 128));
    fs.readSync(fd, buf, 0, buf.length, 0);
    return buf.toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}

// ---- per-surface destination mapping (converter-owned, not content) ----
// Destination kind per primary surface, fixed by the converter (never by
// imported content: 559 §4.9/T12). Context prose -> prompt; a JSON context
// document -> profile (declarative composition, SG profile contract);
// workflows/README.md -> reference (workflow documentation has no id of its
// own, 564 §4.6, and a reference is the non-executable destination).
function destinationKind(type, ext) {
  switch (type) {
    case 'agent': return 'agent';
    case 'skill': return 'skill';
    case 'command': return 'command';
    case 'legacy-command-shim': return 'command';
    case 'rule': return 'rule';
    case 'context': return ext === '.json' ? 'profile' : 'prompt';
    case 'workflow': return 'reference';
    default: return null;
  }
}

// Raw id from a canonical path (565 §2 phase 2: path-derived, never from
// frontmatter; rules use the composite <subdir>-<topic> form of 565 F7).
export function eccRawId(rel, type) {
  const segs = posix(rel).split('/');
  const base = segs.at(-1);
  switch (type) {
    case 'agent': return base.replace(/\.md$/i, '');
    case 'skill': return segs.at(-2);
    case 'command':
    case 'legacy-command-shim': return base.replace(/\.md$/i, '');
    case 'rule': {
      const inner = segs.slice(1, -1);
      const topic = base.replace(/\.md$/i, '');
      return [...inner, topic].join('-');
    }
    case 'context': return base.replace(/\.[^.]+$/, '');
    case 'workflow': return base === 'README.md'
      ? 'workflows-readme' : base.replace(/\.[^.]+$/, '');
    default: return null;
  }
}

// Id-bearing pattern for copy accounting across non-canonical roots.
function eccIdPattern(rel) {
  const segs = posix(rel).split('/');
  const base = segs.at(-1);
  if (base === 'README.md') return null;
  if (base === 'SKILL.md') return { kind: 'skill', raw: segs.at(-2) };
  const ai = segs.lastIndexOf('agents');
  if (ai >= 0 && ai === segs.length - 2 && base.endsWith('.md')) {
    const si = segs.lastIndexOf('skills');
    if (si >= 0 && si < ai) {
      return { kind: 'packaged-subagent', raw: base.replace(/\.md$/, '') };
    }
    return { kind: 'agent', raw: base.replace(/\.md$/, '') };
  }
  const ci = segs.lastIndexOf('commands');
  if (ci >= 0 && ci === segs.length - 2 && base.endsWith('.md')) {
    return { kind: 'command', raw: base.replace(/\.md$/, '') };
  }
  return null;
}

// ---- classification of everything the converter does not convert -------
// Closed vocabulary used by the report; every walked path lands in exactly
// one bucket. The 563 §7.3 closed lists map onto these labels.
export const ECC_NON_CONVERTIBLE_CATEGORIES = Object.freeze([
  'excluded-558', 'skill-embedded-executable', 'host-hidden-executable',
  'script-payload', 'workflow-executable', 'hook-runtime', 'hook-profile',
  'aura-executable', 'pi-core-executable', 'src-llm-payload', 'src-payload',
  'ecc2-payload', 'docker-payload', 'test-payload', 'asset-binary',
  'asset-declarative', 'mcp-config', 'plugin-extension',
  'scaffold-conditional', 'contract-mapping', 'external-reference',
  'pi-file', 'host-hidden-file', 'pi-core-file', 'other',
]);

function nonConvertibleCategory(c, nature) {
  if (eccLicenseState(c.rel) === 'excluida') return 'excluded-558';
  switch (c.type) {
    case 'workflow':
      return c.rel === 'workflows/README.md' ? null : 'workflow-executable';
    case 'hook': return nature === 'ejecutable' ? 'hook-runtime' : 'hook-profile';
    case 'script': return 'script-payload';
    case 'test': return 'test-payload';
    case 'docker': return 'docker-payload';
    case 'asset': return nature === 'binario' ? 'asset-binary' : 'asset-declarative';
    case 'ecc2': return 'ecc2-payload';
    case 'src-llm': return 'src-llm-payload';
    case 'src': return 'src-payload';
    case 'host-hidden':
      return nature === 'ejecutable' ? 'host-hidden-executable' : 'host-hidden-file';
    case 'pi-core':
      return nature === 'ejecutable' ? 'pi-core-executable' : 'pi-core-file';
    case 'pi': return 'pi-file';
    case 'doc':
    case 'example':
    case 'integration':
      return 'external-reference';
    case 'integration-aura':
      return nature === 'ejecutable' ? 'aura-executable' : 'external-reference';
    case 'plugin': return 'plugin-extension';
    case 'scaffold': return 'scaffold-conditional';
    case 'mcp-config': return 'mcp-config';
    case 'schema':
    case 'manifest':
    case 'config':
      return 'contract-mapping';
    case 'root-file':
      return c.rel === '.mcp.json' ? 'mcp-config' : 'external-reference';
    default: return 'other';
  }
}

// ---- semantic candidates (565 §7: report only, never fused) -------------
const SEMANTIC_STOPWORDS = new Set([
  'code', 'with', 'test', 'tests', 'data', 'agent', 'agents', 'skill',
  'skills', 'core', 'review', 'read',
]);
const SEMANTIC_MIN_TOKEN = 4;

function semanticTokens(id) {
  return new Set(String(id).toLowerCase().split('-')
    .filter((t) => t.length >= SEMANTIC_MIN_TOKEN && !SEMANTIC_STOPWORDS.has(t)));
}

function semanticMatches(raw, kind, sets) {
  const mine = semanticTokens(raw);
  if (mine.size === 0) return [];
  const out = [];
  for (const sg of sets.byKind.get(kind) ?? []) {
    const theirs = semanticTokens(sg);
    if (theirs.size === 0) continue;
    if ([...mine].some((t) => theirs.has(t))) out.push(sg);
  }
  return out.sort();
}

// ---- main entry ---------------------------------------------------------
/**
 * Convert a pinned ECC snapshot into declarative Scopegrain resource
 * entries plus a classified report. Pure and deterministic: no writes,
 * no clock, no randomness; the ECC tree is read as data only.
 *
 * @param {{
 *   sourceRoot?: string,
 *   catalog?: {entries: Array<any>, aliases: Array<any>}|null,
 *   params?: Record<string, string>,
 *   noticeGroups?: string[],
 *   pinnedSha?: string|null,
 *   limits?: Record<string, number>,
 *   tierDefault?: 'core'|'advanced'|'experimental',
 *   tierByKind?: Record<string, string>,
 * }} [options]
 */
export function convertEccSnapshot(options = {}) {
  const {
    sourceRoot, catalog = null, params = {}, noticeGroups = [],
    pinnedSha = null, limits = {}, tierDefault = 'advanced',
    tierByKind = {},
  } = options;
  const rootAbs = path.resolve(String(sourceRoot ?? ''));
  const st = lstatOrNull(rootAbs);
  if (!st || st.isSymbolicLink() || !st.isDirectory()) {
    throw err('ECC_SOURCE_INVALID',
      `sourceRoot must be an existing real directory: ${rootAbs}`);
  }
  const lim = resolveLimits(limits);
  const p = resolveParams(params);
  const sets = catalog === null
    ? { canon: new Set(), alias: new Set(), anyIds: new Map(), byKind: new Map() }
    : catalogIdSets(catalog);
  if (!ECC_CATALOG_TIERS.includes(tierDefault)) {
    throw err('INVALID_VALUE',
      `tierDefault must be one of ${ECC_CATALOG_TIERS.join(', ')}`);
  }
  for (const [k, v] of Object.entries(tierByKind)) {
    if (!TARGET_KIND_SET.has(k) || !ECC_CATALOG_TIERS.includes(v)) {
      throw err('INVALID_VALUE', `tierByKind.${k} is not a valid kind/tier`);
    }
  }
  const noticeSet = new Set(noticeGroups);
  const { files, links } = walkEccTree(rootAbs, lim);

  // Per-path classification (no content read yet).
  const paths = new Map();
  for (const rel of files) paths.set(rel, classifyEccPath(rel));

  const nonConvertibles = [];
  const errors = [];
  const packagedSubagents = new Map(); // lowercase id -> paths
  const noIds = [];
  const onlyNonCanonical = new Map(); // `${kind}/${rawLower}` -> copies by id
  const excludedSection = [];
  const conditionedSection = [];
  const translationsSection = [];
  const divergences = [];
  const identityMultiRoot = [];

  const pushNonConvertible = (rel, category, nature = null) => {
    if (!category) return;
    nonConvertibles.push({
      path: rel,
      category,
      licenseState: eccLicenseState(rel),
      nature: nature ?? classifyEccNature(rel),
    });
  };

  // Id-bearing files across every root (copy accounting, 565 §5).
  const groups = new Map(); // `${kind}/${rawLower}` -> group
  const addGroupOccurrence = (rel, kind, raw, root, locale) => {
    const key = `${kind}/${raw.toLowerCase()}`;
    if (!groups.has(key)) groups.set(key, { kind, raw, occ: [] });
    groups.get(key).occ.push({ rel, root, locale });
  };
  for (const [rel, c] of paths) {
    let nat = classifyEccNature(rel);
    if (path.posix.extname(rel) === '') {
      nat = classifyEccNature(rel, sniffHeader(rootAbs, rel));
    }
    const pattern = eccIdPattern(rel);
    if (pattern && pattern.kind === 'packaged-subagent') {
      packagedSubagents.set(pattern.raw.toLowerCase(), [
        ...(packagedSubagents.get(pattern.raw.toLowerCase()) ?? []), rel,
      ]);
      continue;
    }
    if (pattern) {
      addGroupOccurrence(rel, pattern.kind, pattern.raw, c.root, c.locale);
      // Copies are dedup inputs; only executable copies are payload.
      if (c.root !== 'canonical' && nat === 'ejecutable') {
        pushNonConvertible(rel,
          c.type === 'pi-core' ? 'pi-core-executable' : 'host-hidden-executable',
          nat);
      }
      continue;
    }
    if (c.type === 'skill') {
      // Files inside a skill directory: declarative support files travel
      // with the id (README included); embedded executables are payload.
      if (nat === 'ejecutable') pushNonConvertible(rel, 'skill-embedded-executable', nat);
      continue;
    }
    // Primary surfaces without copies: grouped after the walk.
    if (c.type === 'rule' && rel !== 'rules/README.md') continue;
    if (c.type === 'context') continue;
    if (rel === 'workflows/README.md') continue;
    if (path.posix.basename(rel) === 'README.md'
        && ['agent', 'command', 'rule', 'legacy-command-shim'].includes(c.type)) {
      noIds.push(rel);
      continue;
    }
    pushNonConvertible(rel, nonConvertibleCategory(c, nat), nat);
  }
  // Canonical primaries that have no copy layer: rules (composite id, 565
  // F7), contexts (prompt/profile by extension) and the workflow reference.
  for (const [rel, c] of paths) {
    const ext = path.posix.extname(rel).toLowerCase();
    if (rel === 'workflows/README.md') {
      addGroupOccurrence(rel, 'reference', 'workflows-readme', 'canonical', null);
      continue;
    }
    if (c.root !== 'canonical') continue;
    if (c.type === 'rule' && rel !== 'rules/README.md') {
      addGroupOccurrence(rel, 'rule', eccRawId(rel, 'rule'), 'canonical', null);
    } else if (c.type === 'context') {
      addGroupOccurrence(rel, destinationKind('context', ext),
        eccRawId(rel, 'context'), 'canonical', null);
    }
  }

  // Hash every id occurrence once. A read failure fails that id closed
  // instead of aborting the whole conversion.
  const bytesCache = new Map();
  const bytesOf = (rel) => {
    if (!bytesCache.has(rel)) bytesCache.set(rel, readSourceFile(rootAbs, rel, lim));
    return bytesCache.get(rel);
  };
  const shaOf = (rel) => sha256(bytesOf(rel));

  const rows = [];
  const sortedGroups = [...groups.values()].sort((a, b) =>
    compareEccStrings(`${a.kind}/${a.raw.toLowerCase()}`,
      `${b.kind}/${b.raw.toLowerCase()}`));

  for (const group of sortedGroups) {
    const canons = group.occ.filter((o) => o.root === 'canonical')
      .sort((a, b) => compareEccStrings(a.rel, b.rel));
    const copies = group.occ.filter((o) => o.root !== 'canonical')
      .sort((a, b) => compareEccStrings(a.rel, b.rel));
    try {
      for (const o of group.occ) o.sha256 = shaOf(o.rel);
    } catch (e) {
      const rel = canons[0]?.rel ?? copies[0]?.rel ?? `${group.kind}/${group.raw}`;
      rows.push({
        kind: group.kind, raw: group.raw,
        sourceType: classifyEccPath(rel).type,
        finalId: null, class: classOfId(group.raw, group.kind, sets),
        licenseState: canons[0] ? eccLicenseState(canons[0].rel) : null,
        sourcePath: rel, sourceSha256: null, winnerRoot: null,
        discarded: [], translations: [], supportFiles: [],
        rendered: null, reason: 'read-error',
        error: { code: e.code ?? 'READ_FAILED', message: e.message },
      });
      errors.push({ path: rel, code: e.code ?? 'READ_FAILED', message: e.message });
      continue;
    }
    if (canons.length === 0) {
      const key = `${group.kind}/${group.raw.toLowerCase()}`;
      if (!onlyNonCanonical.has(key)) {
        onlyNonCanonical.set(key, { kind: group.kind, raw: group.raw, copies: [] });
      }
      for (const o of copies) {
        onlyNonCanonical.get(key).copies.push({
          path: o.rel, root: o.root, locale: o.locale, sha256: o.sha256,
        });
      }
      if (p.P3_ROOT_DIVERGENT !== 'ALFABETICA_PRIMERA') continue;
    }
    if (canons.length > 1) {
      divergences.push({
        kind: group.kind, raw: group.raw,
        reason: 'multiple-canonical-occurrences',
        paths: canons.map((o) => o.rel),
      });
    }
    // P3: canonical root (the registered answer) unless the owner chose the
    // alphabetical or the hold-all variants.
    let winner = canons[0] ?? null;
    if (p.P3_ROOT_DIVERGENT === 'ALFABETICA_PRIMERA') {
      winner = group.occ.slice().sort((a, b) => compareEccStrings(a.rel, b.rel))[0];
    }
    const others = group.occ.filter((o) => o !== winner);
    const translations = others.filter((o) => o.root === 'docs');
    const competitors = others.filter((o) => o.root !== 'docs');
    const divergent = competitors.filter((o) => o.sha256 !== winner.sha256);
    if (divergent.length > 0) {
      divergences.push({
        kind: group.kind, raw: group.raw, reason: 'divergent-copies',
        winner: winner.rel, winnerSha256: winner.sha256,
        discarded: divergent.map((o) => ({ path: o.rel, sha256: o.sha256 })),
      });
    } else if (competitors.length > 0) {
      identityMultiRoot.push(
        { kind: group.kind, raw: group.raw, copies: competitors.length });
    }
    if (translations.length > 0) {
      translationsSection.push({
        kind: group.kind, raw: group.raw,
        copies: translations.map((o) => ({ path: o.rel, locale: o.locale })),
      });
    }
    if (p.P3_ROOT_DIVERGENT === 'NINGUNA_HASTA_597' && divergent.length > 0) {
      rows.push({
        kind: group.kind, raw: group.raw, sourceType: classifyEccPath(winner.rel).type,
        finalId: null, class: classOfId(group.raw, group.kind, sets),
        licenseState: eccLicenseState(winner.rel),
        sourcePath: winner.rel, sourceSha256: winner.sha256,
        winnerRoot: winner.root,
        discarded: others.map((o) => ({
          path: o.rel, root: o.root, locale: o.locale, sha256: o.sha256,
          licenseState: eccLicenseState(o.rel),
        })),
        translations: translations.map((o) => ({ path: o.rel, locale: o.locale })),
        supportFiles: [], references: [], locale: null, nameMismatch: false,
        entry: null, rendered: null, reason: 'divergent-root-held',
        error: {
          code: 'ECC_DIVERGENT_ROOT_HELD',
          message: `${winner.rel}: divergent copies held until 597 (P3)`,
        },
      });
      continue;
    }

    const row = convertOne({
      rootAbs, group, winner, others, translations, p, sets, lim,
      tier: tierByKind[group.kind] ?? tierDefault, noticeSet, bytesOf,
    });
    rows.push(row);
    if (row.error && row.reason !== 'conditioned-NOTICE') {
      errors.push({
        path: row.sourcePath, code: row.error.code, message: row.error.message,
      });
    }
    for (const d of row.discarded) {
      const state = eccLicenseState(d.path);
      if (state === 'excluida') excludedSection.push(d.path);
      if (state === 'incluida-condicionada-NOTICE') {
        conditionedSection.push({
          kind: group.kind, raw: group.raw, path: d.path, group: eccNoticeGroup(d.path),
        });
      }
    }
  }

  // Every 558-listed path in the snapshot appears in its section, whether it
  // reached an id group or not (assets, workflow, support files).
  const excludedSeen = new Set(excludedSection);
  for (const rel of ECC_EXCLUDED_PATHS) {
    if (paths.has(rel) && !excludedSeen.has(rel)) {
      excludedSection.push(rel);
      excludedSeen.add(rel);
    }
  }
  const conditionedSeen = new Set(conditionedSection.map((x) => x.path));
  for (const rel of ECC_CONDITIONED_PATHS) {
    if (paths.has(rel) && !conditionedSeen.has(rel)) {
      conditionedSection.push({
        kind: null, raw: null, path: rel, group: eccNoticeGroup(rel),
      });
      conditionedSeen.add(rel);
    }
  }
  excludedSection.sort();
  conditionedSection.sort((a, b) =>
    compareEccStrings(String(a.path), String(b.path)));

  // Declared references resolve against catalog + converted set, or the
  // piece fails closed (no dangling dependency is emitted).
  resolveDeclaredReferences(rows, sets);

  // Post-transform duplicates (565 phase 5): never emitted silently.
  const finalKeys = new Map(); // `${kind}/${finalLower}` -> rows
  for (const row of rows) {
    if (!row.rendered || row.error) continue;
    const key = `${row.kind}/${String(row.finalId).toLowerCase()}`;
    if (!finalKeys.has(key)) finalKeys.set(key, []);
    finalKeys.get(key).push(row);
  }
  const postDup = [];
  for (const [key, list] of [...finalKeys]
    .sort((a, b) => compareEccStrings(a[0], b[0]))) {
    if (list.length < 2) continue;
    postDup.push({ id: key, pieces: list.map((r) => `${r.kind}/${r.raw}`) });
    for (const row of list) {
      row.rendered = null;
      row.error = {
        code: 'ECC_POST_TRANSFORM_DUPLICATE',
        message: `${key}: post-transform id collides with ${list
          .filter((r) => r !== row).map((r) => r.raw).join(', ')}`,
      };
      row.reason = 'post-transform-duplicate';
      errors.push({ path: row.sourcePath, code: row.error.code, message: row.error.message });
    }
  }

  // Assemble manifest-shaped entries and rendered files from surviving rows.
  const entries = [];
  const renderedFiles = [];
  for (const row of rows) {
    if (!row.rendered) continue;
    entries.push(row.entry);
    renderedFiles.push({
      rel: row.entry.path, content: row.rendered.content, sourcePath: row.sourcePath,
    });
  }

  // Cross-kind pairs among emitted entries (565 §4.3: report only), plus
  // the raw-primary view the 564 §6.3 map counts (36 with the composite
  // rule form) so both views stay inspectable.
  const byLowerId = new Map();
  for (const e of entries) {
    const k = e.id.toLowerCase();
    if (!byLowerId.has(k)) byLowerId.set(k, new Set());
    byLowerId.get(k).add(e.kind);
  }
  let crossKindPairs = 0;
  const crossKind = [];
  for (const [id, kinds] of [...byLowerId]
    .sort((a, b) => compareEccStrings(a[0], b[0]))) {
    if (kinds.size < 2) continue;
    const list = [...kinds].sort();
    crossKindPairs += (list.length * (list.length - 1)) / 2;
    crossKind.push({ id, kinds: list });
  }
  const rawKinds = new Map();
  for (const row of rows) {
    if (row.reason === 'excluded-558' || !row.raw) continue;
    const k = String(row.raw).toLowerCase();
    if (!rawKinds.has(k)) rawKinds.set(k, new Set());
    rawKinds.get(k).add(row.kind);
  }
  let crossKindRawPairs = 0;
  for (const kinds of rawKinds.values()) {
    const n = kinds.size;
    if (n > 1) crossKindRawPairs += (n * (n - 1)) / 2;
  }

  // Semantic candidates: report-only lexical overlaps (never fused). The
  // sweep covers agent/skill/command primaries from canonical roots; legacy
  // command shims are the same command namespace and are not swept twice
  // (matches the 564 §7 method: 35 agents + 50 skills + 12 commands = 97).
  const semantic = [];
  for (const row of rows) {
    if (row.reason === 'excluded-558') continue;
    if (row.sourceType === 'legacy-command-shim') continue;
    if (!['agent', 'skill', 'command'].includes(row.kind)) continue;
    const matches = semanticMatches(row.raw, row.kind, sets);
    if (matches.length > 0) semantic.push({ kind: row.kind, raw: row.raw, sg: matches });
  }
  // The two pairs named by the 564 contract are registered separately: they
  // are semantic hypotheses, not lexical matches, and are never fused here.
  const contractSemanticPairs = [
    { ecc: 'agent/planner', sg: 'agent/lead', basis: 'contract named pair' },
    { ecc: 'agent/code-reviewer', sg: 'skill/unified-review', basis: 'contract named pair' },
  ];

  entries.sort((a, b) =>
    compareEccStrings(`${a.kind}/${a.id}`, `${b.kind}/${b.id}`));
  renderedFiles.sort((a, b) => compareEccStrings(a.rel, b.rel));
  rows.sort((a, b) => compareEccStrings(`${a.kind}/${a.raw.toLowerCase()}`,
    `${b.kind}/${b.raw.toLowerCase()}`));
  nonConvertibles.sort((a, b) => compareEccStrings(a.path, b.path));

  const byCategory = {};
  for (const n of nonConvertibles) byCategory[n.category] = (byCategory[n.category] ?? 0) + 1;
  const byClass = {};
  for (const row of rows) {
    if (row.class && row.reason !== 'excluded-558') {
      byClass[row.class] = (byClass[row.class] ?? 0) + 1;
    }
  }
  const byKind = {};
  for (const row of rows) byKind[row.kind] = (byKind[row.kind] ?? 0) + 1;
  // License partition over the walked snapshot: proves the 558 closed lists
  // apply to exactly the pinned 4951 paths (4880/56/15 expected).
  const license = {};
  for (const rel of files) {
    const state = eccLicenseState(rel);
    license[state] = (license[state] ?? 0) + 1;
  }

  const counts = {
    walkedFiles: files.length,
    symlinks: links.length,
    candidateIds: rows.length,
    primaryIds: rows.filter((r) => r.reason !== 'excluded-558').length,
    emitted: entries.length,
    retainedConditioned: rows.filter((r) => r.reason === 'conditioned-NOTICE').length,
    excludedPrimary: rows.filter((r) => r.reason === 'excluded-558').length,
    renamed: rows.filter((r) => r.rendered && r.finalId !== r.raw).length,
    multiRootIds: [...groups.values()].filter((g) => g.occ.length > 1).length,
    divergentIds: divergences.filter((d) => d.reason === 'divergent-copies').length,
    identicalMultiRootIds: identityMultiRoot.length,
    semanticCandidates: semantic.length,
    crossKindPairs,
    crossKindRawPairs,
    postTransformDuplicates: postDup.reduce((n, d) => n + d.pieces.length, 0),
    packagedSubagents: packagedSubagents.size,
    noIds: noIds.length,
    supportFilesSkipped: rows
      .reduce((n, r) => n + (r.supportSkipped?.length ?? 0), 0),
    onlyNonCanonical: onlyNonCanonical.size,
    contractSemanticPairs: contractSemanticPairs.length,
    byClass,
    byKind,
    license,
    nonConvertibles: byCategory,
  };

  return {
    schemaVersion: ECC_CONVERTER_SCHEMA,
    source: { root: rootAbs, uri: `file://${posix(rootAbs)}`, pinnedSha },
    params: p,
    bundle: {
      id: 'ecc-integration',
      version: '0.1.0',
      source: { uri: `file://${posix(rootAbs)}`, sha256: null },
      requires: [],
      contributes: entries.map((e) => `${e.kind}/${e.id}`),
    },
    entries,
    files: renderedFiles,
    rows,
    report: {
      counts,
      sections: {
        excluded: excludedSection,
        conditionedRetained: conditionedSection,
        translations: translationsSection,
        divergences,
        identityMultiRoot,
        onlyNonCanonical: [...onlyNonCanonical.values()]
          .sort((a, b) => compareEccStrings(`${a.kind}/${a.raw}`,
            `${b.kind}/${b.raw}`)),
        noIds: noIds.sort(),
        packagedSubagents: [...packagedSubagents]
          .sort((a, b) => compareEccStrings(a[0], b[0]))
          .map(([id, subPaths]) => ({ id, paths: subPaths.sort() })),
        crossKind,
        semanticCandidates: semantic,
        contractSemanticPairs,
        postTransformDuplicates: postDup,
      },
    },
    nonConvertibles,
    errors,
  };
}

// Convert one deduplicated primary id through every gate, in order:
// license 558 -> kind frontier 560 -> frontmatter/placeholders -> id
// precedence 565 -> uniqueness. A failing gate never emits.
function convertOne({
  rootAbs, group, winner, others, translations, p, sets, lim, tier, noticeSet,
  bytesOf,
}) {
  const licenseState = eccLicenseState(winner.rel);
  const sourceType = classifyEccPath(winner.rel).type;
  const ext = path.posix.extname(winner.rel).toLowerCase();
  // The id group already names what the piece is. A P3-promoted copy only
  // changes which bytes win, never the destination kind or the raw id:
  // deriving them from a host-hidden/docs winning path would make the
  // alphabetical variant convert nothing (task 736 gap).
  const kind = TARGET_KIND_SET.has(group.kind)
    ? group.kind : destinationKind(sourceType, ext);
  const raw = eccRawId(winner.rel, sourceType) ?? group.raw;
  const base = {
    kind: kind ?? group.kind,
    raw,
    sourceType,
    finalId: null,
    class: raw ? classOfId(raw, kind ?? group.kind, sets) : null,
    licenseState,
    sourcePath: winner.rel,
    sourceSha256: winner.sha256,
    winnerRoot: winner.root,
    discarded: others.map((o) => ({
      path: o.rel, root: o.root, locale: o.locale, sha256: o.sha256,
      licenseState: eccLicenseState(o.rel),
    })),
    translations: translations.map((o) => ({ path: o.rel, locale: o.locale })),
    supportFiles: [],
    supportSkipped: [],
    references: [],
    locale: null,
    nameMismatch: false,
    entry: null,
    rendered: null,
    reason: null,
    error: null,
  };
  if (licenseState === 'excluida') return { ...base, reason: 'excluded-558' };

  // Kind frontier: only the seven declarative destination kinds.
  if (kind === null || !TARGET_KIND_SET.has(kind)) {
    return {
      ...base,
      reason: 'outside-frontier',
      error: {
        code: 'ECC_KIND_NOT_PERMITTED',
        message: `${winner.rel}: destination kind is outside the 560(a) frontier`,
      },
    };
  }
  base.kind = kind;

  // License condition: retained until the group's NOTICE row exists; with
  // the row present the piece continues through the remaining gates.
  if (licenseState === 'incluida-condicionada-NOTICE') {
    const noticeGroup = eccNoticeGroup(winner.rel);
    if (!noticeSet.has(noticeGroup)) {
      const finalId = resolveFinalId(raw, kind, p, sets, base);
      return {
        ...base,
        finalId,
        reason: 'conditioned-NOTICE',
        error: {
          code: 'ECC_CONDITIONED_RETAINED',
          message: `${winner.rel}: NOTICE row for group '${noticeGroup}' not present`,
        },
      };
    }
  }

  // Read + parse + validate as untrusted declarative data.
  let text;
  try {
    text = decodeUtf8Strict(
      bytesOf(winner.rel), 'ECC_FILE_MALFORMED', winner.rel);
  } catch (e) {
    return {
      ...base, reason: 'read-error',
      error: { code: e.code ?? 'READ_FAILED', message: e.message },
    };
  }
  let parsed;
  try {
    parsed = parseEccFrontmatter(text, winner.rel,
      { maxChars: lim.maxFrontmatterChars });
  } catch (e) {
    return {
      ...base, reason: 'frontmatter-invalid',
      error: { code: e.code, message: e.message },
    };
  }
  const fm = parsed.data ?? {};
  const placeholderFm = parsed.raw ? findEccPlaceholder(parsed.raw) : null;
  const placeholderBody = findEccPlaceholder(parsed.body);
  if (placeholderFm || placeholderBody) {
    const where = placeholderFm ? 'frontmatter' : 'body';
    const hit = placeholderFm ?? placeholderBody;
    return {
      ...base,
      reason: 'placeholder',
      error: {
        code: 'ECC_PLACEHOLDER_UNRESOLVED',
        message: `${winner.rel}: unresolved '{{' in ${where}: '${hit.snippet.trim()}'`,
      },
    };
  }
  if (kind === 'command') {
    const cmdPlaceholders = findPlaceholders(parsed.body);
    if (cmdPlaceholders.script && !scriptFromFrontmatter(text)) {
      return {
        ...base,
        reason: 'placeholder',
        error: {
          code: 'ECC_PLACEHOLDER_UNRESOLVED',
          message: `${winner.rel}: unresolved '{SCRIPT}' without declared script`,
        },
      };
    }
  }

  // A JSON context is a declarative composition: it must already be an
  // authored profile document, converted by rewriting its id (validated by
  // the existing catalog contract, never by content-chosen kind).
  let profileDoc = null;
  let bodyText = parsed.body;
  let meta = fm;
  if (kind === 'profile') {
    let doc;
    try {
      doc = JSON.parse(parsed.body);
    } catch {
      doc = null;
    }
    if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) {
      return {
        ...base,
        reason: 'profile-invalid',
        error: {
          code: 'ECC_PROFILE_MALFORMED',
          message: `${winner.rel}: JSON context is not a profile document`,
        },
      };
    }
    profileDoc = doc;
    meta = doc;
    bodyText = '';
  }

  const declaredName = typeof meta.name === 'string' ? meta.name : null;
  const nameMismatch = declaredName !== null
    && declaredName.toLowerCase() !== String(raw).toLowerCase();
  const description = capDescription(
    (typeof meta.description === 'string' && meta.description.trim() !== ''
      ? meta.description : '')
    || firstHeading(parsed.body)
    || firstNonEmptyLine(parsed.body),
    lim.maxDescriptionChars);
  if (description === '') {
    return {
      ...base,
      reason: 'description-missing',
      error: {
        code: 'ECC_DESCRIPTION_MISSING',
        message: `${winner.rel}: no description or heading`,
      },
    };
  }

  // Declared Scopegrain dependency keys -> resolved references. Anything
  // declared but unresolved fails closed instead of dangling.
  const depKeys = ['agents', 'skills', 'rules', 'references', 'prompts', 'mcps'];
  const references = [];
  for (const key of depKeys) {
    if (meta[key] === undefined) continue;
    const list = Array.isArray(meta[key]) ? meta[key] : [meta[key]];
    for (const item of list) references.push({ key, id: String(item) });
  }
  const locale = typeof meta.locale === 'string' && LOCALE_RE.test(meta.locale)
    ? meta.locale : 'en';

  // Id precedence (565 P1-P4).
  const finalId = resolveFinalId(raw, kind, p, sets, base);
  if (base.error) return { ...base, finalId, locale, nameMismatch, references };

  // Support files travel with a skill id. They pass the same gates as the
  // primary: declarative nature, license 558, unresolved placeholders and
  // bounded reads. Policy-classified files are skipped with a reason; a
  // read failure fails this id closed instead of aborting the conversion.
  const support = [];
  const supportSkipped = [];
  const supportFail = (reason, error) => ({
    ...base,
    finalId,
    locale,
    nameMismatch,
    references,
    supportSkipped,
    reason,
    error,
  });
  if (kind === 'skill') {
    const dirRel = path.posix.dirname(winner.rel);
    let supportPaths;
    try {
      supportPaths = listSkillSupport(rootAbs, dirRel, lim)
        .sort(compareEccStrings);
    } catch (e) {
      return supportFail('support-invalid',
        { code: e.code ?? 'ECC_SUPPORT_FAILED', message: e.message });
    }
    for (const rel of supportPaths) {
      if (rel === winner.rel) continue;
      let nat = classifyEccNature(rel);
      if (path.posix.extname(rel) === '') nat = classifyEccNature(rel, sniffHeader(rootAbs, rel));
      if (nat !== 'declarativo') continue;
      const supportLicense = eccLicenseState(rel);
      if (supportLicense === 'excluida') {
        supportSkipped.push({ sourcePath: rel, reason: 'excluded-558' });
        continue;
      }
      if (supportLicense === 'incluida-condicionada-NOTICE'
          && !noticeSet.has(eccNoticeGroup(rel))) {
        supportSkipped.push({ sourcePath: rel, reason: 'conditioned-NOTICE' });
        continue;
      }
      let bytes;
      let supportText;
      try {
        bytes = bytesOf(rel);
        supportText = decodeUtf8Strict(bytes, 'ECC_FILE_MALFORMED', rel);
      } catch (e) {
        return supportFail('support-invalid',
          { code: e.code ?? 'ECC_SUPPORT_FAILED', message: e.message });
      }
      if (findEccPlaceholder(supportText) !== null) {
        supportSkipped.push({ sourcePath: rel, reason: 'placeholder' });
        continue;
      }
      support.push({
        sourcePath: rel,
        rel: `resources/${tier}/skills/${finalId}/${path.posix.relative(dirRel, rel)}`,
        sha256: sha256(bytes),
      });
    }
  }

  let rendered;
  try {
    rendered = renderConverted({
      kind, finalId, description, body: bodyText, fm, tier, profileDoc,
      sourcePath: winner.rel,
    });
  } catch (e) {
    return {
      ...base,
      finalId,
      locale,
      nameMismatch,
      references,
      reason: 'render-invalid',
      error: { code: e.code ?? 'ECC_RENDER_FAILED', message: e.message },
    };
  }
  const entry = {
    kind, id: finalId, path: rendered.rel, description, tier,
    ...(kind === 'command' ? { modes: ['default'] } : {}),
    sha256: sha256(Buffer.from(rendered.content, 'utf8')),
  };
  return {
    ...base,
    finalId,
    locale,
    nameMismatch,
    references,
    supportFiles: support,
    supportSkipped,
    entry,
    rendered,
  };
}

const REFERENCE_KIND = Object.freeze({
  agents: 'agent', skills: 'skill', rules: 'rule', references: 'reference',
  prompts: 'prompt', mcps: 'mcp',
});

// Resolve declared dependency references against the live catalog or the
// converted set itself. Resolution runs to a fixpoint so a chain that points
// at a piece which is itself dropped fails closed instead of dangling.
function resolveDeclaredReferences(rows, sets) {
  let changed = true;
  while (changed) {
    changed = false;
    const emitted = new Set(rows
      .filter((r) => r.rendered && !r.error && r.finalId)
      .map((r) => `${r.kind}/${String(r.finalId).toLowerCase()}`));
    for (const row of rows) {
      if (!row.rendered || !Array.isArray(row.references)
          || row.references.length === 0) continue;
      const unresolved = row.references.filter((ref) => {
        const targetKind = REFERENCE_KIND[ref.key];
        if (!targetKind) return false;
        const key = `${targetKind}/${String(ref.id).toLowerCase()}`;
        return !sets.canon.has(key) && !sets.alias.has(key) && !emitted.has(key);
      });
      if (unresolved.length === 0) continue;
      row.rendered = null;
      row.entry = null;
      row.reason = 'reference-unresolved';
      row.error = {
        code: 'ECC_REFERENCE_UNRESOLVED',
        message: `${row.sourcePath}: unresolved references ${unresolved
          .map((r) => `${r.key}:${r.id}`).join(', ')}`,
      };
      changed = true;
    }
  }
}

function listSkillSupport(rootAbs, dirRel, lim) {
  const out = [];
  const stack = [{ abs: sourceAbs(rootAbs, dirRel), rel: dirRel }];
  while (stack.length > 0) {
    const dir = stack.pop();
    const { entries, truncated } = readDirBounded(dir.abs, lim.maxDirEntries);
    if (truncated) {
      throw err('ECC_SNAPSHOT_TOO_LARGE',
        `skill directory ${dir.rel} exceeds ${lim.maxDirEntries} entries`);
    }
    for (const ent of entries) {
      const rel = `${dir.rel}/${ent.name}`;
      if (ent.isSymbolicLink()) continue;
      if (ent.isDirectory()) {
        stack.push({ abs: path.join(dir.abs, ent.name), rel });
      } else if (ent.isFile()) out.push(rel);
    }
  }
  return out;
}

// 564 §1.4: identity class of a raw id against the live catalog. Computed
// before any gate so the histogram stays comparable to the 564 map even for
// pieces a later gate holds back.
export function classOfId(raw, kind, sets) {
  const key = `${kind}/${String(raw).toLowerCase()}`;
  if (sets.canon.has(key)) return 'EXACT-CANONICAL';
  if (sets.alias.has(key)) return 'EXACT-ALIAS';
  if (sets.anyIds.has(String(raw).toLowerCase())) return 'CROSS-KIND';
  return 'HUECO';
}

function resolveFinalId(raw, kind, p, sets, base) {
  const key = `${kind}/${String(raw).toLowerCase()}`;
  const rawLower = String(raw).toLowerCase();
  const cls = base.class ?? classOfId(raw, kind, sets);

  if (p.P1_PRECEDENCE === 'ECC_GANA_BUNDLE'
      && (cls === 'EXACT-CANONICAL' || cls === 'EXACT-ALIAS')) {
    base.error = {
      code: 'ECC_PRECEDENCE_REQUIRES_CHANGE',
      message: `${key}: ECC-wins requires a recorded change outside the converter (565 §4.1)`,
    };
    base.reason = 'precedence-requires-change';
    return String(raw);
  }
  if (p.P1_PRECEDENCE === 'FUSION_CASO_A_CASO') {
    base.error = {
      code: 'ECC_FUSION_REQUIRES_VERDICT',
      message: `${key}: case-by-case fusion needs a closed pair list plus 674 verdict`,
    };
    base.reason = 'fusion-pending';
    return String(raw);
  }

  const exact = cls === 'EXACT-CANONICAL' || cls === 'EXACT-ALIAS';
  let prefix = false;
  if (p.P1_PRECEDENCE === 'SG_GANA_NAMESPACIA') {
    if (exact) prefix = true;
    else if (cls === 'CROSS-KIND') {
      prefix = p.P2_NAMESPACE_SCOPE === 'SOLO_COLISION_CUALQUIER_KIND';
    } else prefix = p.P2_NAMESPACE_SCOPE === 'SIEMPRE_IDEMPOTENTE';
  }
  const architect = kind === 'agent' && rawLower === 'architect';
  if (architect && p.P4_PIEZA_ARCHITECT_ECC === 'EXCLUIR_PIEZA') {
    base.reason = 'excluded-by-P4';
    base.error = {
      code: 'ECC_PIECE_EXCLUDED',
      message: `${key}: excluded by P4_PIEZA_ARCHITECT_ECC`,
    };
    return String(raw);
  }
  let finalId = prefix ? eccNamespaceId(raw) : String(raw);
  if (prefix && finalId.toLowerCase() === rawLower
      && (cls === 'EXACT-CANONICAL'
        || (cls === 'CROSS-KIND' && p.P2_NAMESPACE_SCOPE === 'SOLO_COLISION_CUALQUIER_KIND'))) {
    finalId = `${finalId}-${kind}`;
  }
  if (!ID_RE.test(finalId)) {
    base.error = {
      code: 'ECC_ID_INVALID',
      message: `${key}: final id '${finalId}' does not satisfy ID_RE`,
    };
    base.reason = 'id-invalid';
    return finalId;
  }
  // Anti-shadowing (565 F3): an emitted canonical may never equal a
  // same-kind alias (the alias would become unreachable).
  const finalKey = `${kind}/${finalId.toLowerCase()}`;
  if (sets.alias.has(finalKey)) {
    base.error = {
      code: 'ECC_ALIAS_SHADOW',
      message: `${finalKey}: would shadow a Scopegrain alias`,
    };
    base.reason = 'alias-shadow';
    return finalId;
  }
  return finalId;
}

const ECC_RULE_LANGUAGES = new Set([
  'arkts', 'cpp', 'csharp', 'dart', 'fsharp', 'golang', 'java', 'kotlin',
  'perl', 'php', 'python', 'ruby', 'rust', 'swift', 'typescript',
]);
const ECC_RULE_STACKS = new Set([
  'angular', 'nuxt', 'react', 'react-native', 'vue', 'web',
]);
const ECC_RULE_STATUS_MAP = new Map([
  ['active', 'active'],
  ['proposed', 'proposed'],
  ['in review', 'proposed'],
  ['draft', 'proposed'],
  ['archived', 'archived'],
  ['deprecated', 'archived'],
]);

function inferEccRuleStatus(fm, body) {
  const raw = typeof fm?.status === 'string' && fm.status.trim() !== ''
    ? fm.status.trim().toLowerCase()
    : (/\*\*Status:\*\*\s*([A-Za-z][A-Za-z -]{0,29})/.exec(String(body ?? ''))?.[1] ?? '')
      .trim().toLowerCase();
  if (raw !== '') {
    for (const [key, val] of ECC_RULE_STATUS_MAP) {
      if (raw === key || raw.startsWith(`${key} `) || raw.startsWith(`${key}-`)) {
        return val;
      }
    }
  }
  return 'active';
}

function inferEccRuleCategory(topic) {
  switch (topic) {
    case 'coding-style': return 'code-style';
    case 'testing': return 'testing';
    case 'security': return 'security';
    case 'git-workflow': return 'git-workflow';
    case 'patterns':
    case 'architecture': return 'architecture';
    case 'communication': return 'communication';
    default: return 'other';
  }
}

// Render one converted resource following the existing per-kind convention:
// prompts/agents/skills/commands carry `name`+`description` frontmatter;
// rules emit rule-meta frontmatter (`status`, `origin.source`, `category`,
// `activation.languages|stacks|globs`); references stay plain markdown;
// profiles are JSON validated by catalog.validateProfile.
function renderConverted({ kind, finalId, description, body, fm, tier, profileDoc, sourcePath }) {
  const dir = KIND_DIR[kind];
  if (kind === 'profile') {
    const profile = {
      ...(profileDoc ?? {}),
      schemaVersion: 1,
      id: finalId,
      description,
    };
    const text = `${JSON.stringify(profile, null, 2)}\n`;
    validateProfile(finalId, text);
    return { rel: `resources/${tier}/${dir}/${finalId}.json`, content: text };
  }
  if (kind === 'skill') {
    return {
      rel: `resources/${tier}/${dir}/${finalId}/SKILL.md`,
      content: withFrontmatter(finalId, description, body),
    };
  }
  if (kind === 'rule') {
    const segs = posix(String(sourcePath ?? '')).split('/');
    const ruleDir = segs[0] === 'rules' && segs.length >= 3 ? segs[1].toLowerCase() : '';
    const topic = path.posix.basename(segs.at(-1) || finalId, '.md').toLowerCase();
    const status = inferEccRuleStatus(fm, body);
    const category = inferEccRuleCategory(topic);
    const paths = Array.isArray(fm.paths) ? fm.paths
      : (typeof fm.paths === 'string' && fm.paths !== '' ? [fm.paths] : []);
    const metaLines = [
      `status: ${status}`,
      'origin.source: imported',
      `category: ${category}`,
    ];
    if (ECC_RULE_LANGUAGES.has(ruleDir)) {
      metaLines.push(`activation.languages: ${ruleDir}`);
    } else if (ECC_RULE_STACKS.has(ruleDir)) {
      metaLines.push(`activation.stacks: ${ruleDir}`);
    }
    if (paths.length > 0) {
      metaLines.push(`activation.globs: ${paths.join(', ')}`);
    }
    const meta = `---\n${metaLines.join('\n')}\n---\n`;
    return { rel: `resources/${tier}/${dir}/${finalId}.md`, content: `${meta}${body}` };
  }
  if (kind === 'reference') {
    return { rel: `resources/${tier}/${dir}/${finalId}.md`, content: body };
  }
  const extra = kind === 'command' && typeof fm?.script === 'string' && fm.script.trim() !== ''
    ? `script: ${normDescription(fm.script)}\n` : '';
  return {
    rel: `resources/${tier}/${dir}/${finalId}.md`,
    content: withFrontmatter(finalId, description, body, extra),
  };
}

function withFrontmatter(name, description, body, extra = '') {
  const desc = normDescription(description);
  const prose = String(body ?? '');
  const sep = prose === '' || prose.startsWith('\n') ? '' : '\n';
  return `---\nname: ${name}\ndescription: ${desc}\n${extra}---\n${sep}${prose}`;
}

// Convenience summary for a caller that wants the plan's shape without
// walking the report.
export function summarizeEccConversion(plan) {
  if (!plan || plan.schemaVersion !== ECC_CONVERTER_SCHEMA) {
    throw err('INVALID_VALUE', 'not an ECC conversion plan');
  }
  return {
    entries: plan.entries.length,
    files: plan.files.length,
    emitted: plan.report.counts.emitted,
    retained: plan.report.counts.retainedConditioned,
    nonConvertibles: plan.nonConvertibles.length,
    errors: plan.errors.length,
  };
}
