// SPDX-License-Identifier: Apache-2.0
// FP2 (task 655, deferred literal acceptance from 412): the trigger
// provenance packet validator rejects fictional malformed triggers —
// one red case per rule in backlog-format § Trigger provenance packet —
// and a well-formed packet creates a PLAN task through createTask, the
// same normalization CLI `task create --input` and MCP task create run.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { createTask, listTasks } from '../src/core/tasks.mjs';
import { prepareSession } from '../src/core/sessions.mjs';
import { validateTriggerProvenancePacket } from '../src/core/trigger-provenance.mjs';
import { VALID_ANSWERS, cleanup, makeTempDir, writeJson } from './helpers.mjs';

const REGISTERED = crypto.randomUUID();
const isRegistered = (id) => id.toLowerCase() === REGISTERED.toLowerCase();

function validPacket(overrides = {}) {
  return {
    packetVersion: 1,
    originKind: 'event',
    actor: 'issue-bot',
    actorSessionId: null,
    context: 'trigger-ctx',
    channelRef: 'issue#42',
    occurredAt: '2026-12-11T10:00:00.000Z',
    authorization: {
      status: 'authorized', actor: 'owner', reference: 'owner-session-ref',
    },
    target: {
      kind: 'task', id: null, slugOrKey: null, createKey: null, state: 'PLAN',
    },
    ...overrides,
  };
}

function expectMalformed(fn, field) {
  assert.throws(fn, (e) => e.code === 'PROVENANCE_PACKET_MALFORMED'
    && e.message.includes(field));
}

// --- Pure validator: one malformed case per §412 rule ---------------------

test('validator accepts a well-formed automatic packet', () => {
  const packet = validateTriggerProvenancePacket(validPacket(), {
    isRegisteredSession: isRegistered,
  });
  assert.equal(packet.originKind, 'event');
  assert.equal(packet.channelRef, 'issue#42');
});

test('validator rejects originKind outside the closed vocabulary', () => {
  expectMalformed(() => validateTriggerProvenancePacket(
    validPacket({ originKind: 'webhook-thing' }),
    { isRegisteredSession: isRegistered }), 'originKind');
  const missing = validPacket();
  delete missing.originKind;
  expectMalformed(() => validateTriggerProvenancePacket(missing,
    { isRegisteredSession: isRegistered }), 'originKind');
});

test('validator rejects empty actor and empty context', () => {
  expectMalformed(() => validateTriggerProvenancePacket(
    validPacket({ actor: '  ' }),
    { isRegisteredSession: isRegistered }), 'actor');
  expectMalformed(() => validateTriggerProvenancePacket(
    validPacket({ context: '' }),
    { isRegisteredSession: isRegistered }), 'context');
});

test('validator rejects missing authorization on an automatic trigger', () => {
  expectMalformed(() => validateTriggerProvenancePacket(validPacket({
    originKind: 'scheduled',
    authorization: { status: 'missing', actor: null, reference: null },
  }), { isRegisteredSession: isRegistered }), 'authorization.status');
  expectMalformed(() => validateTriggerProvenancePacket(validPacket({
    originKind: 'delegation',
    authorization: { status: 'declined', actor: 'owner', reference: 'ref-1' },
  }), { isRegisteredSession: isRegistered }), 'authorization.status');
});

test('validator rejects authorized with empty actor or reference', () => {
  expectMalformed(() => validateTriggerProvenancePacket(validPacket({
    authorization: { status: 'authorized', actor: '', reference: 'ref-1' },
  }), { isRegisteredSession: isRegistered }), 'authorization.actor');
  expectMalformed(() => validateTriggerProvenancePacket(validPacket({
    authorization: { status: 'authorized', actor: 'owner', reference: ' ' },
  }), { isRegisteredSession: isRegistered }), 'authorization.reference');
});

test('validator requires channelRef for non-human origins only', () => {
  expectMalformed(() => validateTriggerProvenancePacket(
    validPacket({ channelRef: null }),
    { isRegisteredSession: isRegistered }), 'channelRef');
  expectMalformed(() => validateTriggerProvenancePacket(
    validPacket({ originKind: 'human', channelRef: '   ' }),
    { isRegisteredSession: isRegistered }), 'channelRef');
  const human = validateTriggerProvenancePacket(
    validPacket({ originKind: 'human', channelRef: null }),
    { isRegisteredSession: isRegistered });
  assert.equal(human.channelRef, null);
});

test('validator rejects non-canonical occurredAt', () => {
  expectMalformed(() => validateTriggerProvenancePacket(
    validPacket({ occurredAt: '2026-12-11' }),
    { isRegisteredSession: isRegistered }), 'occurredAt');
  expectMalformed(() => validateTriggerProvenancePacket(
    validPacket({ occurredAt: 'yesterday' }),
    { isRegisteredSession: isRegistered }), 'occurredAt');
});

test('validator requires a registered session when one is declared', () => {
  expectMalformed(() => validateTriggerProvenancePacket(
    validPacket({ actorSessionId: 'not-a-uuid' }),
    { isRegisteredSession: isRegistered }), 'actorSessionId');
  expectMalformed(() => validateTriggerProvenancePacket(
    validPacket({ actorSessionId: crypto.randomUUID() }),
    { isRegisteredSession: isRegistered }), 'actorSessionId');
  const ok = validateTriggerProvenancePacket(
    validPacket({ actorSessionId: REGISTERED }),
    { isRegisteredSession: isRegistered });
  assert.equal(ok.actorSessionId, REGISTERED);
});

test('validator rejects birth outside PLAN', () => {
  expectMalformed(() => validateTriggerProvenancePacket(validPacket({
    target: { kind: 'task', id: null, slugOrKey: null, createKey: null, state: 'ACT' },
  }), { isRegisteredSession: isRegistered }), 'target.state');
});

test('validator rejects secrets embedded in free fields', () => {
  expectMalformed(() => validateTriggerProvenancePacket(
    validPacket({ channelRef: 'issue#42 ghp_1234567890abcdefghij' }),
    { isRegisteredSession: isRegistered }), 'channelRef');
  expectMalformed(() => validateTriggerProvenancePacket(
    validPacket({ context: 'trigger password=hunter2' }),
    { isRegisteredSession: isRegistered }), 'context');
});

test('validator rejects unknown packetVersion and unknown keys', () => {
  expectMalformed(() => validateTriggerProvenancePacket(
    validPacket({ packetVersion: 2 }),
    { isRegisteredSession: isRegistered }), 'packetVersion');
  expectMalformed(() => validateTriggerProvenancePacket(
    validPacket({ surprise: true }),
    { isRegisteredSession: isRegistered }), 'surprise');
});

// --- Creation path: malformed creates nothing, valid creates PLAN ---------

function setup() {
  const dir = makeTempDir('trigger-provenance');
  const config = createConfig(dir, VALID_ANSWERS, {});
  writeJson(dir, '.scopegrain/config.json', config);
  const ctx = resolveContext({ project: dir });
  return { dir, ctx };
}

function baseInput(overrides = {}) {
  return {
    title: 'From trigger',
    contract: 'Created from a fictional trigger packet',
    authorContext: 'trigger-ctx',
    scope: ['src/x'],
    provenancePacket: validPacket(),
    ...overrides,
  };
}

test('valid packet creates a PLAN task with provenance transcribed', () => {
  const { dir, ctx } = setup();
  try {
    const task = createTask(ctx, baseInput());
    assert.equal(task.state, 'PLAN');
    assert.equal(task.authorContext, 'trigger-ctx');
    // channelRef is transcribed into the stored source anchor; the packet
    // itself is a create-time envelope, never a stored field (§412).
    assert.equal(task.source, 'issue#42');
    assert.equal(task.provenancePacket, undefined);
  } finally { cleanup(dir); }
});

test('malformed packets create nothing (one case per rule)', () => {
  const { dir, ctx } = setup();
  try {
    const before = listTasks(ctx).tasks.length;
    const mutations = [
      ['originKind', validPacket({ originKind: 'carrier-pigeon' })],
      ['actor', validPacket({ actor: '' })],
      ['context', validPacket({ context: ' ' })],
      ['authorization.status', validPacket({
        originKind: 'scheduled',
        authorization: { status: 'missing', actor: null, reference: null },
      })],
      ['channelRef', validPacket({ channelRef: null })],
      ['occurredAt', validPacket({ occurredAt: '2026-12-11 10:00' })],
      ['actorSessionId', validPacket({ actorSessionId: crypto.randomUUID() })],
      ['channelRef', validPacket({ channelRef: 'issue#42 ghp_1234567890abcdefghij' })],
      ['target.state', validPacket({
        target: { kind: 'task', id: null, slugOrKey: null, createKey: null, state: 'ACT' },
      })],
    ];
    for (const [field, packet] of mutations) {
      expectMalformed(() => createTask(ctx, baseInput({ provenancePacket: packet })), field);
      assert.equal(listTasks(ctx).tasks.length, before,
        `nothing created for malformed ${field}`);
    }
  } finally { cleanup(dir); }
});

test('packet context must equal the input authorContext', () => {
  const { dir, ctx } = setup();
  try {
    expectMalformed(() => createTask(ctx, baseInput({
      provenancePacket: validPacket({ context: 'someone-else' }),
    })), 'context');
    assert.equal(listTasks(ctx).tasks.length, 0);
  } finally { cleanup(dir); }
});

test('registered session id passes through the real sessions path', () => {
  const { dir, ctx } = setup();
  try {
    const anchor = createTask(ctx, {
      title: 'Anchor', contract: 'C', authorContext: 'trigger-ctx',
      scope: ['src/x'],
    });
    const prepared = prepareSession(ctx, { taskId: anchor.id, limit: 5 });
    fs.mkdirSync(path.dirname(prepared.file.abs), { recursive: true });
    fs.writeFileSync(prepared.file.abs, prepared.file.content);
    const task = createTask(ctx, baseInput({
      provenancePacket: validPacket({ actorSessionId: prepared.session.id }),
    }));
    assert.equal(task.state, 'PLAN');
  } finally { cleanup(dir); }
});

test('creation without a packet keeps the human path intact', () => {
  const { dir, ctx } = setup();
  try {
    const task = createTask(ctx, {
      title: 'Human', contract: 'C', authorContext: 'human-ctx',
      scope: ['src/x'],
    });
    assert.equal(task.state, 'PLAN');
    assert.equal(task.source ?? null, null);
  } finally { cleanup(dir); }
});
