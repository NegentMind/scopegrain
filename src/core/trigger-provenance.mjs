// SPDX-License-Identifier: Apache-2.0
// Trigger provenance packet validator (backlog-format § Trigger provenance
// packet, tasks 412/FP2 and 655). Pure: no I/O, no ctx — session existence
// is injected as `isRegisteredSession(id)` by the creation path, which
// keeps this module free of the sessions/tasks import cycle. A malformed
// packet throws PROVENANCE_PACKET_MALFORMED naming the offending field;
// callers must create nothing in that case.
import { err } from './errors.mjs';
import { isCanonicalTime } from './artifacts.mjs';

export const PROVENANCE_PACKET_CODE = 'PROVENANCE_PACKET_MALFORMED';

// Closed packet vocabulary (§412). `human` is the only non-automatic
// origin; every other origin is automatic/delegated for the
// authorization and channelRef rules below.
export const ORIGIN_KINDS = new Set([
  'human', 'loop-command', 'delegation', 'scheduled', 'event', 'derived',
]);
const PACKET_KEYS = new Set([
  'packetVersion', 'originKind', 'actor', 'actorSessionId', 'context',
  'channelRef', 'occurredAt', 'authorization', 'target',
]);
const AUTH_KEYS = new Set(['status', 'actor', 'reference']);
const AUTH_STATUSES = new Set(['authorized', 'missing', 'declined']);
const TARGET_KEYS = new Set(['kind', 'id', 'slugOrKey', 'createKey', 'state']);
const TARGET_KINDS = new Set(['task', 'plan']);
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Declared secret heuristic (§412: "refs and requests are persisted, so
// they must be redacted first"). Deliberately NOT a scanner: only
// credential-shaped substrings in free fields are rejected — private-key
// blocks, known token prefixes, and `name=value` credential assignments.
// Shape only; a clean result never proves a value is not a secret.
const SECRET_PATTERNS = [
  /BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY/,
  /\b(?:sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|xox[bpas]-[A-Za-z0-9-]{10,})\b/,
  /\b(?:password|passwd|secret|api[_-]?key|access[_-]?token|client[_-]?secret)\s*[:=]\s*\S+/i,
];

const bad = (field, message) => {
  throw err(PROVENANCE_PACKET_CODE, `provenancePacket.${field}: ${message}`);
};
const nonEmpty = (v) => typeof v === 'string' && v.trim() !== '';

function rejectSecret(value, field) {
  for (const pattern of SECRET_PATTERNS) {
    if (pattern.test(value)) {
      bad(field, 'embeds a credential-shaped secret; redact it before intake');
    }
  }
}

function validateAuthorization(auth, originKind) {
  if (auth === null || typeof auth !== 'object' || Array.isArray(auth)) {
    bad('authorization', 'must be an object');
  }
  for (const k of Object.keys(auth)) {
    if (!AUTH_KEYS.has(k)) bad(`authorization.${k}`, 'unknown authorization key');
  }
  if (!AUTH_STATUSES.has(auth.status)) {
    bad('authorization.status',
      `must be one of ${[...AUTH_STATUSES].join('|')}`);
  }
  if (auth.status === 'missing') {
    if (auth.actor !== null || auth.reference !== null) {
      bad('authorization',
        'actor/reference must be null when status is missing');
    }
  } else {
    if (!nonEmpty(auth.actor)) {
      bad('authorization.actor', 'must be a non-empty string');
    }
    if (!nonEmpty(auth.reference)) {
      bad('authorization.reference', 'must be a non-empty string');
    }
    rejectSecret(auth.actor, 'authorization.actor');
    rejectSecret(auth.reference, 'authorization.reference');
  }
  if (originKind !== 'human'
      && (auth.status === 'missing' || auth.status === 'declined')) {
    bad('authorization.status',
      `must be authorized for a ${originKind} trigger (got ${auth.status})`);
  }
  return {
    status: auth.status,
    actor: auth.actor ?? null,
    reference: auth.reference ?? null,
  };
}

function validateTarget(target) {
  if (target === undefined || target === null) return undefined;
  if (typeof target !== 'object' || Array.isArray(target)) {
    bad('target', 'must be an object');
  }
  for (const k of Object.keys(target)) {
    if (!TARGET_KEYS.has(k)) bad(`target.${k}`, 'unknown target key');
  }
  if (target.kind !== undefined && !TARGET_KINDS.has(target.kind)) {
    bad('target.kind', `must be one of ${[...TARGET_KINDS].join('|')}`);
  }
  if (target.createKey !== undefined && target.createKey !== null
      && !nonEmpty(target.createKey)) {
    bad('target.createKey', 'must be a non-empty string or null');
  }
  if (target.state !== undefined && target.state !== 'PLAN') {
    bad('target.state',
      `packet may only request birth in PLAN (got ${String(target.state)})`);
  }
  return { ...target };
}

// Validate a trigger provenance packet and return its normalized form.
// `isRegisteredSession(id)` is consulted only when the packet declares a
// non-null actorSessionId; without a predicate, any declared session is
// unverifiable and therefore malformed. Birth outside PLAN is rejected
// here when the packet asks for it; creation itself always births PLAN.
/**
 * @param {any} packet
 * @param {{isRegisteredSession?: (id: string) => boolean}} [options]
 */
export function validateTriggerProvenancePacket(packet,
    { isRegisteredSession } = {}) {
  if (packet === null || typeof packet !== 'object' || Array.isArray(packet)) {
    bad('packet', 'must be an object');
  }
  for (const k of Object.keys(packet)) {
    if (!PACKET_KEYS.has(k)) bad(k, 'unknown packet key');
  }
  if (packet.packetVersion !== 1) {
    bad('packetVersion', 'must be 1');
  }
  if (!ORIGIN_KINDS.has(packet.originKind)) {
    bad('originKind',
      `must be one of ${[...ORIGIN_KINDS].join('|')}`);
  }
  const originKind = packet.originKind;
  if (!nonEmpty(packet.actor)) {
    bad('actor', 'must be a non-empty string');
  }
  rejectSecret(packet.actor, 'actor');
  if (!nonEmpty(packet.context)) {
    bad('context', 'must be a non-empty string');
  }
  rejectSecret(packet.context, 'context');

  const authorization = validateAuthorization(packet.authorization, originKind);

  const channelRef = packet.channelRef === undefined ? null : packet.channelRef;
  if (channelRef !== null) {
    if (!nonEmpty(channelRef)) {
      bad('channelRef', 'must be a non-empty string or null');
    }
    rejectSecret(channelRef, 'channelRef');
  } else if (originKind !== 'human') {
    bad('channelRef', `required for a ${originKind} origin`);
  }

  if (!isCanonicalTime(packet.occurredAt)) {
    bad('occurredAt', 'must be a canonical ISO timestamp');
  }

  const actorSessionId = packet.actorSessionId === undefined
    ? null : packet.actorSessionId;
  if (actorSessionId !== null) {
    if (typeof actorSessionId !== 'string' || !UUID_RE.test(actorSessionId)) {
      bad('actorSessionId', 'must be a registered session UUID or null');
    }
    if (typeof isRegisteredSession !== 'function'
        || !isRegisteredSession(actorSessionId)) {
      bad('actorSessionId', 'is not a registered session');
    }
  }

  const target = validateTarget(packet.target);

  return {
    packetVersion: 1,
    originKind,
    actor: packet.actor,
    actorSessionId,
    context: packet.context,
    channelRef,
    occurredAt: packet.occurredAt,
    authorization,
    ...(target !== undefined ? { target } : {}),
  };
}
