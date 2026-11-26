// SPDX-License-Identifier: Apache-2.0
// Declarative project-level agent routing. The table maps task/plan key
// prefixes or backlog domains to a declared agentRole plus capability
// baselines. It never dispatches anything: workflow packets expose the
// resolution for the host/orchestrator, and absent matches preserve the
// task declaration or the orchestrator default.
import fs from 'node:fs';
import path from 'node:path';
import { err } from './errors.mjs';
import { decodeUtf8Strict, readFileLimited } from './fsx.mjs';

const LIMIT_BYTES = 256 * 1024;
const MAX_RULES = 100;
const MAX_CAPABILITIES = 32;
const SLUGISH = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,120}$/;
const REL = path.join('policy', 'agent-routing.json');

function malformed(msg) {
  return err('POLICY_MALFORMED', `agent-routing policy: ${msg}`);
}

function closedKeys(obj, allowed, label) {
  for (const k of Object.keys(obj)) {
    if (!allowed.includes(k)) throw malformed(`${label} has unknown key '${k}'`);
  }
}

function nonEmptyString(v, label, pattern = null) {
  if (typeof v !== 'string' || v.trim() === ''
      || (pattern && !pattern.test(v))) {
    throw malformed(`${label} must be a non-empty bounded slug/string`);
  }
  return v;
}

export function agentRoutingPath(ctx) {
  return path.resolve(ctx.projectRoot, ctx.configDir, REL);
}

// Missing file means an empty policy. A present malformed file fails closed:
// silent fallback would hide an ownership/configuration error.
export function loadAgentRouting(ctx) {
  const file = agentRoutingPath(ctx);
  let st = null;
  try { st = fs.lstatSync(file); } catch { /* absent */ }
  if (!st) return { schemaVersion: 1, rules: [], source: null };
  if (st.isSymbolicLink() || !st.isFile()) {
    throw malformed('policy/agent-routing.json must be a real file');
  }
  let data;
  try {
    const limited = readFileLimited(file, LIMIT_BYTES);
    if (limited.exceeded) throw malformed(`exceeds ${LIMIT_BYTES} bytes`);
    data = JSON.parse(decodeUtf8Strict(
      limited.content, 'POLICY_MALFORMED', 'agent-routing policy'));
  } catch (e) {
    if (e?.code === 'POLICY_MALFORMED') throw e;
    throw malformed('is not valid JSON');
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw malformed('root must be an object');
  }
  closedKeys(data, ['schemaVersion', 'rules'], 'root');
  if (data.schemaVersion !== 1) throw malformed('schemaVersion must be 1');
  if (!Array.isArray(data.rules) || data.rules.length > MAX_RULES) {
    throw malformed(`rules must be an array of at most ${MAX_RULES}`);
  }
  const ids = new Set();
  const rules = data.rules.map((r, i) => {
    const label = `rules[${i}]`;
    if (r === null || typeof r !== 'object' || Array.isArray(r)) {
      throw malformed(`${label} must be an object`);
    }
    closedKeys(r, ['id', 'match', 'agentRole', 'requiredCapabilities'], label);
    const id = r.id === undefined ? null : nonEmptyString(r.id, `${label}.id`);
    if (id && ids.has(id)) throw malformed(`duplicate rule id '${id}'`);
    if (id) ids.add(id);
    if (r.match === null || typeof r.match !== 'object' || Array.isArray(r.match)) {
      throw malformed(`${label}.match must be an object`);
    }
    closedKeys(r.match, ['keyPrefix', 'backlog'], `${label}.match`);
    const match = {};
    if (r.match.keyPrefix !== undefined) {
      match.keyPrefix = nonEmptyString(
        r.match.keyPrefix, `${label}.match.keyPrefix`, SLUGISH);
    }
    if (r.match.backlog !== undefined) {
      match.backlog = nonEmptyString(
        r.match.backlog, `${label}.match.backlog`, SLUGISH);
    }
    if (!match.keyPrefix && !match.backlog) {
      throw malformed(`${label}.match must declare keyPrefix and/or backlog`);
    }
    const out = { id, match };
    if (r.agentRole !== undefined) {
      out.agentRole = nonEmptyString(r.agentRole, `${label}.agentRole`, SLUGISH);
    }
    if (r.requiredCapabilities !== undefined) {
      if (!Array.isArray(r.requiredCapabilities)
          || r.requiredCapabilities.length > MAX_CAPABILITIES
          || !r.requiredCapabilities.every(
            (c) => typeof c === 'string' && c.trim() !== '')) {
        throw malformed(
          `${label}.requiredCapabilities must be an array of non-empty strings`);
      }
      out.requiredCapabilities = [...new Set(r.requiredCapabilities)];
    }
    if (!out.agentRole && !out.requiredCapabilities) {
      throw malformed(`${label} must map to agentRole and/or requiredCapabilities`);
    }
    return out;
  });
  return { schemaVersion: 1, rules, source: REL.replaceAll('\\', '/') };
}

function ruleMatches(rule, task) {
  // Task slugs are numeric (`NNN-title`) in this harness. Match both the
  // stored key and the unnumbered title tail so domain prefixes such as
  // `sec-` remain usable without pretending the sequence number is semantic.
  const tail = typeof task.slug === 'string'
    ? task.slug.replace(/^\d+-/, '') : null;
  const keyCandidates = [task.slug, tail, task.planKey, task.id]
    .filter((v) => typeof v === 'string' && v !== '');
  if (rule.match.keyPrefix
      && !keyCandidates.some((k) => k.startsWith(rule.match.keyPrefix))) {
    return false;
  }
  if (rule.match.backlog && (task.backlog ?? 'default') !== rule.match.backlog) {
    return false;
  }
  return true;
}

// First matching rule wins — table order is the explicit precedence mechanism.
// agentRole is single-valued, so a mapped role supersedes the record/default;
// capabilities are additive because both rule baselines and task-specific
// declarations are meaningful. With no match nothing is invented.
export function resolveAgentRouting(ctx, task) {
  const policy = loadAgentRouting(ctx);
  const index = policy.rules.findIndex((r) => ruleMatches(r, task));
  const rule = index >= 0 ? policy.rules[index] : null;
  const effectiveRequiredCapabilities = [...new Set([
    ...(rule?.requiredCapabilities ?? []),
    ...(Array.isArray(task.requiredCapabilities) ? task.requiredCapabilities : []),
  ])];
  return {
    source: policy.source,
    matched: rule !== null,
    ruleIndex: rule ? index : null,
    ruleId: rule?.id ?? null,
    match: rule?.match ?? null,
    declaredAgentRole: task.agentRole ?? null,
    declaredRequiredCapabilities: Array.isArray(task.requiredCapabilities)
      ? task.requiredCapabilities : [],
    effectiveAgentRole: rule?.agentRole ?? task.agentRole ?? null,
    effectiveRequiredCapabilities,
    fallback: rule ? 'rule' : (task.agentRole ? 'declared' : 'orchestrator-default'),
  };
}
