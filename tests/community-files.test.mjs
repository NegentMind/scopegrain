// SPDX-License-Identifier: Apache-2.0
// Support channel (task 469) and contributor program (task 474) guards:
// community files exist, route to real channels, keep the honest no-SLA
// response policy and leave the good-first-issue queue ready to create.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));

const COMMUNITY_FILES = [
  '.github/SUPPORT.md',
  '.github/ISSUE_TEMPLATE/config.yml',
  '.github/ISSUE_TEMPLATE/bug_report.md',
  '.github/ISSUE_TEMPLATE/feature_request.md',
  '.github/ISSUE_TEMPLATE/good_first_issue.md',
  'CONTRIBUTING.md',
  'docs/internal/good-first-issues.md',
  'docs/internal/en/good-first-issues.md',
];

test('community files exist and are non-empty', () => {
  for (const rel of COMMUNITY_FILES) {
    assert.ok(exists(rel), `${rel} must exist`);
    assert.ok(read(rel).trim().length > 0, `${rel} must not be empty`);
  }
});

test('SUPPORT routes real channels and declares the honest response policy', () => {
  const support = read('.github/SUPPORT.md');
  for (const marker of [
    'Discussions', 'SECURITY.md', 'CONTRIBUTING.md', 'bug report template',
    'feature request template', 'best effort', 'no SLA', 'Duplicates',
    'good first issue', 'needs-info', 'duplicate', 'question',
  ]) {
    assert.ok(support.includes(marker), `SUPPORT.md missing ${marker}`);
  }
  const config = read('.github/ISSUE_TEMPLATE/config.yml');
  assert.match(config, /^blank_issues_enabled:\s*(?:true|false)$/m);
  assert.match(config, /https:\/\/github\.com\/NegentMind\/scopegrain\/discussions/);
  assert.match(config, /\/blob\/develop\/\.github\/SUPPORT\.md/);
  for (const m of config.matchAll(/^\s+url:\s*(\S+)\s*$/gm)) {
    assert.match(m[1], /^https:\/\/github\.com\/NegentMind\/scopegrain\//,
      `contact link must point at the repository: ${m[1]}`);
  }
});

test('issue templates carry the labels the review policy names', () => {
  const labelsOf = (rel) => {
    const front = read(rel).split('---')[1] || '';
    const m = /^labels:\s*"?([^"\n]+)"?\s*$/m.exec(front);
    return m ? m[1].trim() : null;
  };
  assert.equal(labelsOf('.github/ISSUE_TEMPLATE/bug_report.md'), 'bug');
  assert.equal(labelsOf('.github/ISSUE_TEMPLATE/feature_request.md'), 'enhancement');
  assert.equal(labelsOf('.github/ISSUE_TEMPLATE/good_first_issue.md'), 'good first issue');
  const good = read('.github/ISSUE_TEMPLATE/good_first_issue.md');
  for (const heading of ['## Task', '## Scope', '## Acceptance criteria', '## Verification']) {
    assert.ok(good.includes(heading), `good_first_issue.md missing ${heading}`);
  }
  const contributing = read('CONTRIBUTING.md');
  assert.ok(contributing.includes('## First contribution'));
  assert.ok(contributing.includes('.github/ISSUE_TEMPLATE/good_first_issue.md'));
  assert.ok(contributing.includes('Maintainer checklist for a starter issue'));
});

test('README and documentation index link support and contribution', () => {
  for (const rel of ['README.md', 'README.en.md', 'docs/index.md', 'docs/en/index.md']) {
    const doc = read(rel);
    assert.ok(doc.includes('CONTRIBUTING.md'), `${rel} must link CONTRIBUTING.md`);
    assert.ok(doc.includes('.github/SUPPORT.md'), `${rel} must link .github/SUPPORT.md`);
  }
  for (const rel of ['docs/internal/README.md', 'docs/internal/en/README.md']) {
    assert.ok(read(rel).includes('good-first-issues.md'),
      `${rel} must index the good-first-issue queue`);
  }
});

test('good-first-issue queue is bilingual, sealed and holds several candidates', () => {
  const es = read('docs/internal/good-first-issues.md');
  const en = read('docs/internal/en/good-first-issues.md');
  assert.match(en, /^<!-- translated-from: docs\/internal\/good-first-issues\.md @ 2027-01-01 -->/);
  const esHeadings = es.match(/^### GFI-\d+ /gm) || [];
  const enHeadings = en.match(/^### GFI-\d+ /gm) || [];
  assert.ok(esHeadings.length >= 5, `expected >=5 candidates, got ${esHeadings.length}`);
  assert.equal(enHeadings.length, esHeadings.length,
    'ES and EN candidate headings must match');
  for (const doc of [es, en]) {
    assert.ok(doc.includes('good first issue'), 'queue must name the label');
    assert.ok(doc.includes('help wanted'), 'queue must name the help wanted label');
  }
  assert.ok(es.includes('no se ha'), 'ES queue must state nothing was created');
  assert.ok(en.includes('has been created'), 'EN queue must state nothing was created');
});

test('relative links in the community pages resolve to files in the repo', () => {
  const pages = [
    '.github/SUPPORT.md',
    'CONTRIBUTING.md',
    'docs/internal/good-first-issues.md',
    'docs/internal/en/good-first-issues.md',
  ];
  for (const rel of pages) {
    const dir = path.posix.dirname(rel);
    const text = read(rel).replace(/```[\s\S]*?```/g, '');
    for (const m of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      const raw = m[1];
      if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(raw)) continue;
      const target = raw.split('#')[0].split('?')[0];
      if (!target) continue;
      const resolved = path.posix.normalize(path.posix.join(dir, target));
      assert.ok(exists(resolved),
        `${rel}: relative link '${raw}' resolves to missing ${resolved}`);
    }
  }
});
