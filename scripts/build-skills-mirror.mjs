#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Builds the ready-to-push mirror tree for the Agent Skills ecosystem
// (option B of docs/internal/skills-distribution-eval.md) without touching
// the network or publishing anything.
//
// Curated set: core-tier skills under resources/core/skills/ whose SKILL.md
// carries no harness coupling (no scopegrain/.scopegrain/scopegrain_ or
// resources/* references). Advanced-tier ECC imports and coupled core skills
// are excluded. Each shipped skill gets `license: Apache-2.0` added to its
// frontmatter; the generated repo includes README, LICENSE/NOTICE/AUTHORS, a
// dependency-free validator and a CI workflow that runs it.
//
// Deterministic: output depends only on the repository tree and --version.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIRROR_REPO = 'NegentMind/scopegrain-skills';
const COUPLING_RE = /scopegrain|resources\/(?:core|advanced|experimental|references|rules|commands|skills)\b/i;

function readText(root, rel) {
  return fs.readFileSync(path.join(root, ...rel.split('/')), 'utf8');
}

function parseFrontMatter(text) {
  const match = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  if (!match) return null;
  const fields = {};
  for (const line of match[1].split('\n')) {
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    fields[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
  }
  return { raw: match[1], fields, body: text.slice(match[0].length) };
}

function withLicense(text) {
  const parsed = parseFrontMatter(text);
  if (!parsed) return null;
  const lines = parsed.raw.split('\n').filter((line) => !/^license\s*:/.test(line));
  lines.push('license: Apache-2.0');
  return `---\n${lines.join('\n')}\n---\n${parsed.body}`;
}

function isCoupled(text) {
  return COUPLING_RE.test(text);
}

export function listCoreSkills(root = DEFAULT_ROOT) {
  const dir = path.join(root, 'resources', 'core', 'skills');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

export function inspectCoreSkills(root = DEFAULT_ROOT) {
  const selected = [];
  const excluded = [];
  const invalid = [];
  for (const id of listCoreSkills(root)) {
    const rel = `resources/core/skills/${id}/SKILL.md`;
    const abs = path.join(root, ...rel.split('/'));
    if (!fs.existsSync(abs)) {
      invalid.push(`${id}: missing SKILL.md`);
      continue;
    }
    const text = fs.readFileSync(abs, 'utf8');
    const parsed = parseFrontMatter(text);
    if (!parsed) { invalid.push(`${id}: missing YAML frontmatter`); continue; }
    if (parsed.fields.name !== id) {
      invalid.push(`${id}: frontmatter name ${JSON.stringify(parsed.fields.name)} does not match directory`);
      continue;
    }
    if (!parsed.fields.description || parsed.fields.description.length > 1024) {
      invalid.push(`${id}: description missing or over 1024 chars`);
      continue;
    }
    if (isCoupled(text)) {
      excluded.push({ id, reason: 'harness coupling' });
      continue;
    }
    selected.push({
      id,
      description: parsed.fields.description,
      rel,
      source: text,
      mirrored: withLicense(text),
    });
  }
  return { selected, excluded, invalid };
}

function mirrorReadme({ version, skills }) {
  const lines = [
    '# Scopegrain skills',
    '',
    'Portable, standalone Agent Skills curated from the Scopegrain core catalog',
    `(package version ${version}). These skills are methodology-only: they do not`,
    'reference the Scopegrain harness, CLI or resource catalog.',
    '',
    '## Installation',
    '',
    '```bash',
    `npx skills add ${MIRROR_REPO} --skill <skill-name>`,
    '```',
    '',
    'Replace `<skill-name>` with one of the skills listed below. You can also',
    'install a skill by its in-repo path:',
    '',
    '```bash',
    `npx skills add https://github.com/${MIRROR_REPO}/tree/main/skills/<skill-name>`,
    '```',
    '',
    '## Skills',
    '',
    ...skills.map((skill) => `- \`${skill.id}\` - ${skill.description}`),
    '',
    '## Scope and provenance',
    '',
    '- Source: `NegentMind/scopegrain` core catalog (`resources/core/skills/`),',
    `  package version ${version}.`,
    '- Selection rule: core-tier skills with no Scopegrain harness coupling',
    '  (no `.scopegrain`, `scopegrain` CLI or `resources/*` references).',
    '- License: Apache-2.0 (see `LICENSE`, `NOTICE`, `AUTHORS`).',
    '- The advanced-tier ECC-imported skills and the harness-coupled core skills',
    '  are intentionally not mirrored here.',
    '',
  ];
  return lines.join('\n');
}

const VALIDATE_SCRIPT = `#!/usr/bin/env node
// Dependency-free validator for the skills mirror.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKILLS = path.join(ROOT, 'skills');
const COUPLING = /scopegrain|resources\\/(?:core|advanced|experimental|references|rules|commands|skills)\\b/i;

function parse(text) {
  const match = /^---\\n([\\s\\S]*?)\\n---\\n?/.exec(text);
  if (!match) return null;
  const fields = {};
  for (const line of match[1].split('\\n')) {
    const idx = line.indexOf(':');
    if (idx !== -1) fields[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
  }
  return fields;
}

const problems = [];
const ids = fs.existsSync(SKILLS)
  ? fs.readdirSync(SKILLS, { withFileTypes: true })
    .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort()
  : [];
if (ids.length === 0) problems.push('no skills found under skills/');
for (const id of ids) {
  const file = path.join(SKILLS, id, 'SKILL.md');
  if (!fs.existsSync(file)) { problems.push(id + ': missing SKILL.md'); continue; }
  const text = fs.readFileSync(file, 'utf8');
  const fields = parse(text);
  if (!fields) { problems.push(id + ': missing frontmatter'); continue; }
  if (fields.name !== id) problems.push(id + ': name does not match directory');
  if (!fields.description) problems.push(id + ': missing description');
  if (fields.license !== 'Apache-2.0') problems.push(id + ': license must be Apache-2.0');
  if (COUPLING.test(text)) problems.push(id + ': harness coupling reference found');
}
if (problems.length > 0) {
  console.error(problems.join('\\n'));
  process.exit(1);
}
console.log('skills mirror ok: ' + ids.length + ' skills');
`;

const VALIDATE_WORKFLOW = `# SPDX-License-Identifier: Apache-2.0
name: Validate skills

on:
  push:
  pull_request:

permissions:
  contents: read

jobs:
  validate:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - name: Check out repository
        uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - name: Set up Node
        uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0
        with:
          node-version: '24'
          package-manager-cache: false
      - name: Validate skills
        run: node scripts/validate-skills.mjs
`;

export function buildMirror({ root = DEFAULT_ROOT, version = null } = {}) {
  const pkg = JSON.parse(readText(root, 'package.json'));
  const mirrorVersion = version ?? pkg.version;
  const { selected, excluded, invalid } = inspectCoreSkills(root);
  if (invalid.length > 0) {
    throw new Error(`invalid core skill input:\n${invalid.map((line) => `- ${line}`).join('\n')}`);
  }
  if (selected.length === 0) throw new Error('no portable core skills selected');
  const files = new Map();
  for (const skill of selected) {
    files.set(`skills/${skill.id}/SKILL.md`, skill.mirrored);
    const dirRel = `resources/core/skills/${skill.id}`;
    const absDir = path.join(root, ...dirRel.split('/'));
    for (const entry of fs.readdirSync(absDir, { withFileTypes: true })
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      if (entry.name === 'SKILL.md' || !entry.isFile()) continue;
      files.set(`skills/${skill.id}/${entry.name}`,
        fs.readFileSync(path.join(absDir, entry.name)));
    }
  }
  files.set('README.md', mirrorReadme({ version: mirrorVersion, skills: selected }));
  for (const rel of ['LICENSE', 'NOTICE', 'AUTHORS']) {
    if (fs.existsSync(path.join(root, rel))) {
      files.set(rel, fs.readFileSync(path.join(root, rel)));
    }
  }
  files.set('scripts/validate-skills.mjs', VALIDATE_SCRIPT);
  files.set('.github/workflows/validate.yml', VALIDATE_WORKFLOW);
  files.set('.gitignore', 'node_modules/\n');
  const sorted = new Map([...files.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  return {
    files: sorted,
    skills: selected.map(({ id, description }) => ({ id, description })),
    excluded,
    version: mirrorVersion,
  };
}

function assertSafeOutDir(outDir, root) {
  const absOut = path.resolve(outDir);
  const absRoot = path.resolve(root);
  const parsed = path.parse(absOut);
  if (absOut === parsed.root) throw new Error(`refusing to use filesystem root as --out: ${absOut}`);
  if (absOut === absRoot || absRoot.startsWith(`${absOut}${path.sep}`)) {
    throw new Error(`--out must not contain the repository root: ${absOut}`);
  }
  return absOut;
}

export function writeMirror(files, outDir, root = DEFAULT_ROOT) {
  const absOut = assertSafeOutDir(outDir, root);
  fs.rmSync(absOut, { recursive: true, force: true });
  fs.mkdirSync(absOut, { recursive: true });
  for (const [rel, content] of files.entries()) {
    const abs = path.join(absOut, ...rel.split('/'));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  }
  return absOut;
}

function usage() {
  return [
    'usage: node scripts/build-skills-mirror.mjs [options]',
    '  --out DIR        write the mirror tree to DIR (default: skills-mirror-dist)',
    '  --check          inspect the curated selection; do not write output',
    '  --version X.Y.Z  version recorded in the mirror README (default: package.json)',
    '  --root DIR       repository root (default: this checkout)',
  ].join('\n');
}

function parseArgs(argv) {
  const args = { root: DEFAULT_ROOT, out: null, check: false, version: null, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === '--check') { args.check = true; continue; }
    if (flag === '--help' || flag === '-h') { args.help = true; continue; }
    if (flag === '--out' || flag === '--root' || flag === '--version') {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) {
        throw new Error(`${flag} requires a value`);
      }
      if (flag === '--out') args.out = value;
      if (flag === '--root') args.root = path.resolve(value);
      if (flag === '--version') args.version = value;
      i += 1;
      continue;
    }
    throw new Error(`unknown argument: ${flag}`);
  }
  return args;
}

function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error.message}\n${usage()}\n`);
    process.exit(2);
  }
  if (args.help) {
    process.stdout.write(`${usage()}\n`);
    return;
  }
  if (args.check) {
    const { selected, excluded, invalid } = inspectCoreSkills(args.root);
    if (invalid.length > 0) {
      process.stderr.write(`invalid core skills:\n${invalid.map((line) => `- ${line}`).join('\n')}\n`);
      process.exit(1);
    }
    process.stdout.write(`skills mirror check ok: ${selected.length} portable core skills, `
      + `${excluded.length} excluded for harness coupling\n`);
    return;
  }
  let result;
  try {
    result = buildMirror({ root: args.root, version: args.version });
  } catch (error) {
    process.stderr.write(`skills mirror build failed: ${error.message}\n`);
    process.exit(1);
  }
  const out = args.out ?? path.join(args.root, 'skills-mirror-dist');
  const absOut = writeMirror(result.files, out, args.root);
  process.stdout.write(`skills mirror built: ${absOut} (${result.skills.length} skills, `
    + `${result.excluded.length} excluded, version ${result.version})\n`);
}

const isMain = process.argv[1]
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
