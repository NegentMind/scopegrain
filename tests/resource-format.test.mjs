// SPDX-License-Identifier: Apache-2.0
// Per-kind file-format contract for the canonical resource bundle
// (documented in resources/README.md). Rules and references are
// deliberately flat Markdown bundled as body text; commands, skills,
// agents and prompts carry a YAML frontmatter fence with flat 'name'
// and 'description' scalars because hosts project them as individually
// selectable units.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseRuleMeta } from '../src/core/rule-meta.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const RESOURCES = path.join(ROOT, 'resources');

const FLAT_DIRS = ['rules', 'references'];
const FENCED_DIRS = ['commands', 'agents', 'prompts'];
const TIERS = ['core', 'advanced', 'experimental'];
const FENCE = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/;

function walkFiles(root, rel = '') {
  const out = [];
  const dir = path.join(root, rel);
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const next = rel === '' ? entry.name : `${rel}/${entry.name}`;
    if (entry.isDirectory()) out.push(...walkFiles(root, next));
    else if (entry.isFile()) out.push(path.join(dir, entry.name));
  }
  return out;
}

function mdFiles(dir) {
  return TIERS.flatMap((tier) => {
    const abs = path.join(RESOURCES, tier, dir);
    if (!fs.existsSync(abs)) return [];
    return walkFiles(abs).filter((f) => f.endsWith('.md'));
  });
}

function skillFiles() {
  return TIERS.flatMap((tier) => {
    const abs = path.join(RESOURCES, tier, 'skills');
    if (!fs.existsSync(abs)) return [];
    return walkFiles(abs).filter((f) => f.endsWith('/SKILL.md')
      || f.endsWith('\SKILL.md'));
  });
}

test('references stay flat Markdown; rules are flat Markdown or valid rule-meta frontmatter', () => {
  const refFiles = mdFiles('references');
  assert.ok(refFiles.length > 0, 'no .md files under resources/references');
  for (const f of refFiles) {
    const text = fs.readFileSync(f, 'utf8');
    assert.ok(!FENCE.test(text),
      `${path.relative(ROOT, f)} carries a frontmatter fence — flat ` +
      `format is deliberate (resources/README.md); descriptions live ` +
      `in manifest.json only`);
  }
  const ruleFiles = mdFiles('rules');
  assert.ok(ruleFiles.length > 0, 'no .md files under resources/rules');
  for (const f of ruleFiles) {
    const text = fs.readFileSync(f, 'utf8');
    if (FENCE.test(text)) {
      const meta = parseRuleMeta(text, path.relative(ROOT, f));
      assert.ok(meta && typeof meta.status === 'string');
    }
  }
});

test('commands, agents, prompts and skills carry name/description frontmatter', () => {
  const files = [
    ...FENCED_DIRS.flatMap(mdFiles),
    ...skillFiles(),
  ];
  assert.ok(files.length > 0);
  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8');
    const m = FENCE.exec(text);
    assert.ok(m, `${path.relative(ROOT, f)} lacks a frontmatter fence`);
    const head = m[0];
    assert.match(head, /^name:[ \t]*\S/m,
      `${path.relative(ROOT, f)} frontmatter lacks 'name'`);
    assert.match(head, /^description:[ \t]*\S/m,
      `${path.relative(ROOT, f)} frontmatter lacks 'description'`);
  }
});
