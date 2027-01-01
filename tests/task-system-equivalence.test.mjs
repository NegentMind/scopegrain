// SPDX-License-Identifier: Apache-2.0
// Legacy task-system C0 equivalence (f4-task-system): every legacy state,
// type template, task-file section and gate has a documented covered/adapted/
// discarded status, and the documented policy values and covered record fields
// are pinned against the real policy, worklog thresholds and task record.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadLimits } from '../src/core/policy.mjs';
import { memoryRotationThresholds } from '../src/core/worklog.mjs';
import { createTask, getTask } from '../src/core/tasks.mjs';
import { bootstrappedMiniCtx, cleanup } from './helpers.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const workflow = JSON.parse(read('policy', 'workflow.json'));
const limits = loadLimits();

const STATUSES = {
  es: new Set(['cubierto', 'adaptado', 'descartado']),
  en: new Set(['covered', 'adapted', 'discarded']),
};
const STATUS_MAP = {
  cubierto: 'covered', adaptado: 'adapted', descartado: 'discarded',
};
const STATES = ['PLAN', 'ACT', 'VERIFY', 'COLLATERAL', 'RESEARCH',
  'EVALUATE', 'REVIEW', 'ACCEPT', 'CLOSE', 'STALL'];
const TEMPLATES = ['bug-fix', 'feature-add', 'refactor', 'research',
  'nine-second-saloon'];
const SECTIONS = ['metadata', 'blast-radius', 'rule-0-impact', 'contract',
  'spec', 'domain-invariants', 'recitation', 'technical-debt',
  'definition-of-done', 'required-tools', 'investigation-notes',
  'unknowns-vs-pending', 'debug-evidence', 'security-performance', 'steps',
  'dependencies', 'review-gate', 'notes', 'references', 'context-save-point'];
const GATES = ['P', 'D', 'V', 'C'];
const BUDGETS = ['maxIterations', 'maxToolCalls', 'maxSubAgents',
  'maxConsecutiveFails', 'maxDurationMinutes'];
const MEMORY = ['lessons-decisions', 'sessions', 'verify-log'];
const DOCS = [
  {
    lang: 'es',
    file: ['docs', 'internal', 'legacy-task-system-equivalence.md'],
    headings: {
      states: '## Estados C0',
      templates: '## Plantillas por tipo',
      sections: '## Secciones del task file',
      gates: '## Gates P/D/V/C',
      budgets: '## Presupuestos',
      stagnation: '## Stagnation',
      memory: '## Rotación de memoria',
      review: '## Review gate fresh',
      fields: '## Campos cubiertos en el registro',
    },
  },
  {
    lang: 'en',
    file: ['docs', 'internal', 'en', 'legacy-task-system-equivalence.md'],
    headings: {
      states: '## C0 states',
      templates: '## Per-type templates',
      sections: '## Task file sections',
      gates: '## Gates P/D/V/C',
      budgets: '## Budgets',
      stagnation: '## Stagnation',
      memory: '## Memory rotation',
      review: '## Fresh review gate',
      fields: '## Covered record fields',
    },
  },
];

function section(text, heading) {
  const i = text.indexOf(heading);
  assert.notEqual(i, -1, `missing section ${heading}`);
  const rest = text.slice(i + heading.length);
  const j = rest.indexOf('\n## ');
  return j === -1 ? rest : rest.slice(0, j);
}

const strip = (cell) => cell.replace(/`/g, '').trim();

function tableRows(block, label) {
  const rows = new Map();
  for (const line of block.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('| `')) continue;
    const cells = trimmed.slice(1, -1).split('|').map((c) => c.trim());
    const id = /^`([^`]+)`/.exec(cells[0])?.[1];
    if (id === undefined) continue;
    assert.equal(rows.has(id), false, `${label}: duplicate row '${id}'`);
    rows.set(id, cells);
  }
  return rows;
}

function assertStatus(doc, cells, index, label) {
  const status = strip(cells[index]);
  assert.ok(STATUSES[doc.lang].has(status),
    `${doc.file.join('/')} ${label}: invalid status '${status}'`);
  for (let i = 0; i < cells.length; i += 1) {
    if (i !== index) assert.ok(cells[i].length > 0, `${label}: empty cell ${i}`);
  }
  return status;
}

const parsed = new Map();
for (const doc of DOCS) {
  const text = read(...doc.file);
  const tables = {};
  for (const [name, heading] of Object.entries(doc.headings)) {
    tables[name] = tableRows(section(text, heading), `${doc.file.join('/')} ${name}`);
  }
  parsed.set(doc.lang, { doc, tables });
}

test('the state table lists all legacy states mapped to real workflow states', () => {
  for (const { doc, tables } of parsed.values()) {
    const rows = tables.states;
    assert.deepEqual([...rows.keys()].sort(), [...STATES].sort(),
      `${doc.file.join('/')} states`);
    for (const [legacy, cells] of rows) {
      const target = strip(cells[1]);
      assert.ok(Object.hasOwn(workflow.transitions, target),
        `${doc.file.join('/')} ${legacy} -> unknown state '${target}'`);
      assertStatus(doc, cells, 2, `state ${legacy}`);
      assert.ok(cells[3].length > 10, `state ${legacy}: empty note`);
    }
  }
});

test('the template, section and gate tables cover every legacy row', () => {
  const expectations = {
    templates: TEMPLATES, sections: SECTIONS, gates: GATES,
  };
  for (const { doc, tables } of parsed.values()) {
    for (const [table, expected] of Object.entries(expectations)) {
      const rows = tables[table];
      assert.deepEqual([...rows.keys()].sort(), [...expected].sort(),
        `${doc.file.join('/')} ${table}`);
      for (const [id, cells] of rows) {
        assertStatus(doc, cells, 2, `${table} ${id}`);
        assert.ok(cells[3].length > 10, `${table} ${id}: empty note`);
      }
    }
  }
});

test('documented budgets match policy/operation-limits.json', () => {
  for (const { doc, tables } of parsed.values()) {
    const rows = tables.budgets;
    assert.deepEqual([...rows.keys()].sort(), [...BUDGETS].sort(),
      `${doc.file.join('/')} budgets`);
    for (const [legacy, cells] of rows) {
      const field = strip(cells[1]);
      assert.match(field, /^budgetDefaults\./);
      const key = field.split('.').pop();
      assert.equal(Number(strip(cells[2])), limits.budgetDefaults[key],
        `${doc.file.join('/')} ${legacy}: documented value != policy ${key}`);
      assertStatus(doc, cells, 3, `budget ${legacy}`);
    }
  }
});

test('stagnation threshold matches policy and memory rotation matches thresholds', () => {
  const thresholds = memoryRotationThresholds(limits);
  const expectedMemory = [
    thresholds.maxDocumentBytes,
    thresholds.maxActiveLines,
    thresholds.sessionTtlMs / 60000,
  ];
  for (const { doc, tables } of parsed.values()) {
    const stag = tables.stagnation;
    assert.deepEqual([...stag.keys()], ['stagnation']);
    const stagCells = stag.get('stagnation');
    assert.equal(Number(strip(stagCells[2])),
      workflow.constraints.consecutiveStallThreshold,
      `${doc.file.join('/')} stagnation threshold`);
    assertStatus(doc, stagCells, 3, 'stagnation');

    const memory = tables.memory;
    assert.deepEqual([...memory.keys()].sort(), [...MEMORY].sort(),
      `${doc.file.join('/')} memory`);
    for (const [id, cells] of memory) {
      assertStatus(doc, cells, 3, `memory ${id}`);
      if (id === 'lessons-decisions') {
        const value = strip(cells[2]);
        const nums = [...value.matchAll(/\d+/g)].map((m) => Number(m[0]));
        assert.deepEqual(nums, expectedMemory,
          `${doc.file.join('/')} memory thresholds: '${value}'`);
      } else {
        assert.match(strip(cells[2]), /^\(.+\)$/,
          `${doc.file.join('/')} memory ${id}: expected explicit no-equivalent marker`);
      }
    }
  }
});

test('the fresh review gate documents the enforced context separation', () => {
  assert.equal(workflow.acceptance.freshContextsMustDiffer, true);
  for (const { doc, tables } of parsed.values()) {
    const rows = tables.review;
    assert.deepEqual([...rows.keys()], ['review-gate']);
    const cells = rows.get('review-gate');
    assertStatus(doc, cells, 2, 'review-gate');
    assert.match(cells[1], /authorContext/);
    assert.match(cells[1], /reviewerContext/);
    assert.match(cells[1], /freshContextsMustDiffer/);
  }
});

test('English tables mirror the Spanish rows and translated statuses', () => {
  const es = parsed.get('es').tables;
  const en = parsed.get('en').tables;
  for (const name of Object.keys(es)) {
    assert.deepEqual([...en[name].keys()].sort(), [...es[name].keys()].sort(),
      `table ${name} keys differ between ES and EN`);
    if (name === 'fields') continue;
    const statusIndex = ['budgets', 'stagnation', 'memory'].includes(name)
      ? 3 : 2;
    for (const id of es[name].keys()) {
      const esStatus = strip(es[name].get(id)[statusIndex]);
      const enStatus = strip(en[name].get(id)[statusIndex]);
      assert.equal(enStatus, STATUS_MAP[esStatus],
        `table ${name} ${id}: EN status '${enStatus}' != ES '${esStatus}'`);
    }
  }
});

test('every covered record field exists on a real task created with those fields', () => {
  const esFields = [...parsed.get('es').tables.fields.keys()].sort();
  assert.deepEqual([...parsed.get('en').tables.fields.keys()].sort(), esFields);
  assert.ok(esFields.length >= 40, 'field table unexpectedly small');
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const task = createTask(ctx, {
      title: 'Task-system equivalence', contract: 'C', authorContext: 'a',
      scope: ['src/x'], backlog: 'core', priority: 'p1', severity: 'high',
      type: 'bug', effort: 'day', estimate: { turns: 4, appetite: 'day' },
      source: 'FIND-1', dependsOn: [crypto.randomUUID()],
      relations: { see: ['ref-1'] }, goalIds: [crypto.randomUUID()],
      tags: ['x'], budget: { maxIterations: 5 },
      blastRadius: { summary: 's', affectedPaths: ['src/x'], riskNote: 'n' },
      analysis: { blastRadius: 'b', impact: 'i', invariants: 'inv',
        debt: 'd', debugEvidence: 'e', security: 's', performance: 'p' },
      steps: [{ name: 'step', verify: 'node -v', files: ['src/x'], action: 'edit' }],
      notes: ['n'], skills: ['systematic-debugging'],
      uncertainty: { uphill: 1, downhill: 2 },
      allowedTools: ['shell'], requiredCapabilities: ['python'],
      agentRole: 'implementer',
      expectedOutputs: [{ path: 'out.md', mustExist: false }],
      sideEffects: 'reversible', executionType: 'atomic',
      outputContract: 'tpl', reviewRubric: 'rubric',
      fallback: { onFail: 'needs-human', note: 'n' },
      contextInheritance: 'summary', modelTier: 'standard',
      directives: ['d'], sharedContext: { k: 'v' },
      dataClassification: 'internal',
    });
    const stored = getTask(ctx, task.id);
    for (const field of esFields) {
      assert.ok(Object.hasOwn(stored, field),
        `documented covered field '${field}' is missing from the stored task`);
    }
  } finally {
    cleanup(dir);
  }
});
