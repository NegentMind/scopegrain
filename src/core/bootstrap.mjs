// SPDX-License-Identifier: Apache-2.0
// Init planning and application: renders templates, builds the full file
// plan, preflights every destination and creates files exclusively.
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { err } from './errors.mjs';
import { decodeUtf8Strict, lstatOrNull, mkdirpSync, readFileLimited, removeIfExists, writeFileExclusive, renameSyncWithRetry } from './fsx.mjs';
import {
  mkdirpVerified, portableKey, resolveInside, toCanonicalRelative,
} from './paths.mjs';
import {
  AGENTS_MD_HOSTS,
  assertAnswersMatchConfig,
  assertNoCollisions, configDirOf, createConfig,
  loadConfig, resolveConfigPath, validateAnswers,
} from './config.mjs';
import { scratchDirRels } from './scratch.mjs';
import { inspectProject } from '../discovery/inspect.mjs';
import { renderProjectSummary, structureIndexFor }
  from '../discovery/summary.mjs';
import { renderAdapters } from '../hosts/render.mjs';
import { catalogFiles, loadCatalog, resolveEccSelection } from './catalog.mjs';
import { loadLimits } from './policy.mjs';
import { buildVersioningFiles } from './versioning.mjs';
import { renderNativeAdapters } from '../hosts/native.mjs';
import { eccLifecycleReport, eccWarnings } from '../hosts/ecc.mjs';
import { wrapManaged } from './managed-section.mjs';
import {
  PERSONAL_QUESTIONS, parsePersonalRecord, personalRecordRel,
  recommendedChoice, renderPersonalRecord,
} from './personal-decisions.mjs';
import {
  personalPolicyFromAnswers, personalPolicyRel, validatePersonalPolicy,
} from './personal-policy.mjs';

export const BOOTSTRAP_POLICY_FILES = Object.freeze([
  'workflow.json', 'operation-limits.json', 'methodology.json',
  'agent-routing.json',
]);

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
export const INSTALL_ROOT = path.resolve(MODULE_DIR, '..', '..');
const TEMPLATES_DIR = path.join(INSTALL_ROOT, 'templates');
const SERVER_PATH = path.join(INSTALL_ROOT, 'src', 'mcp', 'server.mjs');
const AGENTS_HOSTS = AGENTS_MD_HOSTS;

export function templateDir(installRoot = INSTALL_ROOT) {
  return path.join(installRoot, 'templates');
}

function readTemplate(name, templatesDir = TEMPLATES_DIR) {
  const file = path.join(templatesDir, name);
  const limited = readFileLimited(file, loadLimits().maxDocumentBytes);
  if (limited.exceeded) {
    throw err('TEMPLATE_TOO_LARGE',
      `template exceeds ${loadLimits().maxDocumentBytes} bytes: ${name}`);
  }
  return decodeUtf8Strict(
    limited.content, 'TEMPLATE_MALFORMED', `template ${name}`);
}

export function renderTemplate(text, vars) {
  let out = text;
  for (const [k, v] of Object.entries(vars)) {
    out = out.split(`{{${k}}}`).join(v);
  }
  if (out.includes('{{')) {
    throw err('TEMPLATE_UNRESOLVED', 'unresolved placeholder remains after render');
  }
  return out;
}

function planFile(projectRoot, rel, content, verifiedDirs = null) {
  const abs = resolveInside(projectRoot, rel, `plan destination ${rel}`,
    verifiedDirs === null ? null : { verifiedDirs });
  return { rel, abs, content };
}

// The root entrypoint(s) init plans to write, rendered from the single
// entrypoint template source. buildInitPlan plans exactly these bytes
// and prepareInit projects exactly these bytes into the discovery
// fingerprint (task 709), so the pinned fingerprint describes the
// post-init tree with no second render source to diverge: the same
// string is hashed, planned and written. The render is a pure function
// of the resolved config path (no dates, no project name), so the
// projection is stable across the pre-init scan and the write.
export function plannedRootEntrypoints({
  hosts, configRel, templatesDir = TEMPLATES_DIR,
}) {
  const cfgRel = resolveConfigPath(null, configRel);
  const configDir = configDirOf(cfgRel);
  const prefix = configDir === '.' ? '' : configDir + '/';
  const instructionsRel = `${prefix}instructions.md`;
  const manualRel = `${prefix}agent-manual.md`;
  const entry = wrapManaged(renderTemplate(
    readTemplate('entrypoint.md', templatesDir), {
      instructionsPath: instructionsRel,
      manualPath: manualRel,
      configPath: cfgRel,
    }));
  const entrypoints = {};
  if (hosts.some((h) => AGENTS_HOSTS.has(h)) || hosts.includes('claude')) {
    entrypoints['AGENTS.md'] = entry;
  }
  if (hosts.includes('claude')) {
    entrypoints['CLAUDE.md'] = entry;
  }
  return entrypoints;
}

function shellDisplayArg(value) {
  const text = String(value);
  return /^[A-Za-z0-9_./\\:-]+$/.test(text) ? text : JSON.stringify(text);
}

// Init does not install native enforcement hooks by default: it discloses
// every installable gate as an explicit offer whose activation remains an
// owner decision, whether through init --install-hooks or later activation.
// `argv` is the machine-exact command; `command` is only a
// display rendering of that argv for the operator.
function buildNativeGateOffers(activationPlan, projectRoot, configRel) {
  const grouped = new Map();
  for (const entry of activationPlan.entries) {
    if (entry.kind !== 'hook-gate' && entry.kind !== 'hook-gate-bridge') continue;
    const surface = entry.variant ?? null;
    const key = `${entry.host}\0${surface ?? ''}`;
    if (!grouped.has(key)) {
      grouped.set(key, {
        host: entry.host,
        surface,
        destinations: [],
        sharedConfigDestinations: [],
      });
    }
    const offer = grouped.get(key);
    if (!offer.destinations.includes(entry.destination)) {
      offer.destinations.push(entry.destination);
    }
    if (entry.sharedConfig === true
        && !offer.sharedConfigDestinations.includes(entry.destination)) {
      offer.sharedConfigDestinations.push(entry.destination);
    }
  }
  return [...grouped.values()].map((offer) => {
    const argv = ['scopegrain', 'host', 'activate',
      '--project', projectRoot, '--config', configRel,
      '--host', offer.host,
      ...(offer.surface === null ? [] : ['--surface', offer.surface]),
      '--gate-only', '--apply'];
    return {
      ...offer,
      consent: 'not installed by default; requires explicit init '
        + '--install-hooks consent or later host activate --gate-only approval',
      activationScope: 'native-gate-artifacts-only',
      activation: {
        argv,
        command: argv.map(shellDisplayArg).join(' '),
      },
      limits: 'edit+exec native tools where a hook surface is wired '
        + '(per-host declarations govern; reads ungated); network, MCP '
        + 'tools and host UI actions are out of scope; machine-local '
        + 'paths require review after relocation',
    };
  });
}

// Resolves the persisted catalog preset (config.catalog.selection) against a
// catalog. undefined means no preset was declared, and every caller keeps the
// pre-750 behavior: the full governed catalog. A present but unknown preset/
// capability fails closed inside resolveEccSelection (INVALID_ARGS) instead
// of silently mounting a subset.
export function resolveConfigSelection(catalog, config) {
  const selection = config?.catalog?.selection;
  if (selection === undefined) return undefined;
  return resolveEccSelection(catalog, selection);
}

// Personal onboarding decisions (f4-questions): the eight guided choices are
// persisted as config.personal (6 config families) + policy/personal.json
// (2 policy families), with the append-only JSONL record under the project's
// decisions artifact path kept as provenance. The record is first-writer-wins:
// an identical later run replays the stored bytes as a noop, while a
// disagreeing answer is an explicit INIT_CONFLICT instead of a silent rewrite
// of an owner decision.
function planPersonalRecord({
  projectRoot, config, personal, personalSource, now,
}) {
  if (personal === undefined) return null;
  const rel = personalRecordRel(config.paths.decisions);
  const abs = resolveInside(projectRoot, rel, 'personal decision record');
  const decisions = PERSONAL_QUESTIONS.map((q) => {
    const fallback = recommendedChoice(q.family);
    return {
      family: q.family,
      field: q.field,
      choice: personal[q.field],
      default: fallback,
      provenance: personal[q.field] === fallback ? 'default' : 'explicit',
      destination: rel,
    };
  });
  const existingBytes = readRegularFile(abs);
  if (existingBytes !== undefined) {
    const text = decodeUtf8Strict(
      existingBytes, 'INIT_CONFLICT', 'personal decision record');
    const parsed = parsePersonalRecord(text);
    const changed = PERSONAL_QUESTIONS.filter(
      (q) => parsed.choices[q.field] !== personal[q.field]);
    if (changed.length > 0) {
      const e = err('INIT_CONFLICT',
        `personal onboarding decisions differ from the recorded decisions `
        + `at ${rel}; the record is append-only, reconcile it manually `
        + '(or remove it to re-record)');
      /** @type {any} */ (e).record = rel;
      /** @type {any} */ (e).families = changed.map((q) => q.family);
      throw e;
    }
    return { rel, action: 'kept', content: existingBytes, decisions };
  }
  const date = (now instanceof Date ? now : new Date())
    .toISOString().slice(0, 10);
  return {
    rel,
    action: 'create',
    decisions,
    content: renderPersonalRecord(personal, { source: personalSource, date }),
  };
}

function planPersonalPolicy({ projectRoot, configDir, personal }) {
  if (personal === undefined) return null;
  const rel = personalPolicyRel(configDir);
  const abs = resolveInside(projectRoot, rel, 'personal policy');
  const expected = personalPolicyFromAnswers(personal);
  const existing = readRegularFile(abs);
  if (existing !== undefined) {
    let parsed;
    try {
      parsed = validatePersonalPolicy(JSON.parse(decodeUtf8Strict(
        existing, 'INIT_CONFLICT', 'personal policy')));
    } catch (e) {
      throw err('INIT_CONFLICT',
        `personal policy at ${rel} is malformed (${e.message}); reconcile it manually`);
    }
    if (parsed.memoryRotation !== expected.memoryRotation
        || parsed.pipelineCheckpoints !== expected.pipelineCheckpoints) {
      throw err('INIT_CONFLICT',
        `personal policy at ${rel} differs from the supplied policy choices; `
        + 'reconcile it manually');
    }
    return { rel, action: 'kept', content: existing };
  }
  return { rel, action: 'create',
    content: `${JSON.stringify(expected, null, 2)}\n` };
}

// Builds the complete init plan from an already-validated config object.
// Pure computation + reads; performs no writes. configContent and
// discoveryContent may supply preserved bytes for re-init no-ops.
export function buildInitPlan({
  projectRoot, configRel, config, configContent, discovery, discoveryContent,
  templatesDir = TEMPLATES_DIR, installRoot = null, rootEntrypoints = null,
  personal = undefined, personalSource = 'answers', now = new Date(),
}) {
  const cfgRel = resolveConfigPath(projectRoot, configRel);
  assertNoCollisions(config.paths, cfgRel, config.hosts);

  const configDir = configDirOf(cfgRel);
  const prefix = configDir === '.' ? '' : configDir + '/';
  const configAbs = resolveInside(projectRoot, cfgRel, 'config');
  const instructionsRel = `${prefix}instructions.md`;
  const manualRel = `${prefix}agent-manual.md`;
  const discoveryRel = `${prefix}discovery.json`;

  const files = [];
  const warnings = [];
  // One per-operation verifiedDirs set (P-02b): the plan resolves ~1k
  // destinations under the same few directory prefixes, so each directory
  // segment is symlink-checked once for the whole plan while every leaf is
  // still re-checked by resolveInside.
  const planVerifiedDirs = new Set();
  const planFileHere = (rel, content) =>
    planFile(projectRoot, rel, content, planVerifiedDirs);
  files.push(planFileHere(cfgRel,
    configContent !== undefined
      ? configContent
      : JSON.stringify(config, null, 2) + '\n'));
  files.push(planFileHere(instructionsRel, renderTemplate(
    readTemplate('project-instructions.md', templatesDir),
    { configPath: cfgRel, discoveryPath: discoveryRel,
      manualPath: manualRel })));
  // Internal agent manual: the canonical operational guide for agents using
  // this project (MCP-first tools, skills/prompts, workflow packets, task
  // lifecycle, gate/active-task). AGENTS.md and instructions.md declare its
  // path; update/doctor regenerate and verify it like every generated file.
  files.push(planFileHere(manualRel, renderTemplate(
    readTemplate('agent-manual.md', templatesDir),
    { configPath: cfgRel, instructionsPath: instructionsRel,
      manualPath: manualRel, discoveryPath: discoveryRel })));
  // discovery.json is ALWAYS planned: preserved bytes on a no-op re-init,
  // fresh serialization when absent (repairing a deleted file) or changed.
  files.push(planFileHere(discoveryRel,
    discoveryContent !== undefined
      ? discoveryContent
      : JSON.stringify(discovery ?? null, null, 2) + '\n'));

  // Common entrypoint for codex/opencode/devin; claude gets CLAUDE.md AND
  // AGENTS.md — the cross-agent convention 16-19 hosts read, so a
  // claude-only project is not left without the universal entrypoint.
  // Distinct filenames: no duplicates inside a single plan. The entrypoint
  // is wrapped in managed markers: bytes outside the markers belong to the
  // user, so update can refresh the section without a whole-file conflict.
  // Planned through plannedRootEntrypoints (the single render source);
  // prepareInit passes the map it already projected into discovery, so
  // the hashed bytes and the written bytes are the same strings.
  const entrypoints = rootEntrypoints ?? plannedRootEntrypoints({
    hosts: config.hosts, configRel: cfgRel, templatesDir });
  for (const [rel, content] of Object.entries(entrypoints)) {
    files.push(planFileHere(rel, content));
  }

  const rendered = renderAdapters(config, {
    projectRoot,
    configPath: configAbs,
    instructionsPath: resolveInside(projectRoot, instructionsRel),
    serverPath: SERVER_PATH,
  });
  for (const f of rendered.files) {
    files.push(planFileHere(`${prefix}${f.relativePath}`, f.content));
  }
  files.push(planFileHere(`${prefix}task-contract.md`,
    readTemplate('task-contract.md', templatesDir)));

  // Canonical workflow/limits policy copied verbatim so copied references
  // can resolve ../policy/*.json inside the projected workspace.
  for (const p of BOOTSTRAP_POLICY_FILES) {
    files.push(planFileHere(`${prefix}policy/${p}`,
      readTemplate(path.join('..', 'policy', p), templatesDir)));
  }

  // Catalog projection: every manifest entry (commands, agents, skills,
  // rules, references, profiles) plus catalog.json. The three template
  // skills arrive through the catalog mapping skills/<id>/SKILL.md.
  // ONE coherent catalog capture: catalogFiles and native adapters share
  // the same buffers/metadata so the snapshot and bridges never diverge.
  const catalog = loadCatalog({
    installRoot: installRoot || path.dirname(templatesDir),
  });
  // Task 750: a persisted preset (config.catalog.selection) bounds the
  // mounted catalog here. Absent -> undefined -> the full governed
  // catalog, exactly as before. The same resolution drives doctor and
  // update, which regenerate this plan from the stored config, so a
  // minimal project is never compared against the full catalog.
  const selection = resolveConfigSelection(catalog, config);
  const catFiles = catalogFiles({ catalog, selection });
  for (const cf of catFiles) {
    files.push(planFileHere(`${prefix}${cf.rel}`, cf.content));
  }

  // Native host proposals: thin bridges under integrations/native plus the
  // manual-review activation plan. Proposals only — no host-root writes.
  // Rendered before versioning so machine-local destinations feed the
  // gitignore proposal below.
  // The catalog selection does NOT filter this render: the policy check
  // (readOnlyAgentIds) must see every declared agent, and a mounted preset
  // removes proposals, never the host surface. Declared boundary of 750.
  const native = renderNativeAdapters(config, {
    configRel: cfgRel,
    installRoot: installRoot || path.dirname(templatesDir),
    catalog,
    projectRoot,
  });
  for (const nf of native.files) {
    files.push(planFileHere(nf.rel, Buffer.from(nf.content, 'utf8')));
  }

  // Versioning proposals: <configDir>/.gitignore (skipped at project root)
  // and integrations/gitignore-proposal.txt. Root .gitignore untouched.
  const machineLocalPaths = native.activationPlan.entries
    .filter((e) => e.machineLocal && typeof e.destination === 'string')
    .map((e) => e.destination);
  for (const vf of buildVersioningFiles({
    configDir, paths: config.paths, versioning: config.versioning,
    machineLocalPaths,
  })) {
    files.push(planFileHere(vf.rel, vf.content));
  }
  files.push(planFileHere(
    `${prefix}integrations/native/activation-plan.json`,
    JSON.stringify(native.activationPlan, null, 2) + '\n'));

  // Personal decisions (opt-in): one JSONL record under paths.decisions. It
  // joins the plan here so preflight, create-only apply, rollback and the
  // .gitattributes coverage below all treat it like any other planned file.
  const personalPlan = planPersonalRecord({
    projectRoot, config, personal, personalSource, now,
  });
  if (personalPlan !== null) {
    files.push(planFileHere(personalPlan.rel, personalPlan.content));
  }
  const personalPolicyPlan = planPersonalPolicy({
    projectRoot, configDir, personal,
  });
  if (personalPolicyPlan !== null) {
    files.push(planFileHere(personalPolicyPlan.rel,
      personalPolicyPlan.content));
  }

  // Git transport: .gitattributes INSIDE configDir pins -text for every
  // generated file under it (config, discovery, instructions, catalog,
  // integrations, and the attributes file itself) so bytes survive
  // core.autocrlf checkout. Literal paths only — no wildcards, nothing
  // outside the config dir. Skipped at project root.
  if (configDir !== '.') {
    const esc = (p) => JSON.stringify(
      `/${p.replace(/([\\*?\[\]])/g, '\\$1')}`);
    const covered = files
      .map((f) => f.rel)
      .filter((rel) => rel.startsWith(prefix))
      // The personal decision record is owner content (like every other
      // artifact under paths.decisions), not generated harness bytes: it is
      // excluded from the -text pin so `update` -- which never replays it --
      // regenerates byte-identical attributes.
      .filter((rel) => personalPlan === null || rel !== personalPlan.rel)
      .map((rel) => rel.slice(prefix.length));
    covered.push('.gitattributes');
    const lines = covered.map((rel) => `${esc(rel)} -text\n`).join('');
    files.push(planFileHere(
      `${prefix}.gitattributes`,
      '# Preserve generated harness bytes; root project attributes are '
        + `unchanged.\n${lines}`));
  } else {
    warnings.push('configDir is project root: snapshot Git transport '
      + '(line-ending conversion) requires manual review');
  }
  // Scratch subtree (f2-scratch): fixed directories under paths.scratch,
  // created by the apply step (applyPlan's `directories` option), never by
  // a preview. Optional path on read: a config that predates the key has
  // none here and nothing is invented.
  const scratchRel = config.paths?.scratch;
  const directories = typeof scratchRel === 'string'
    ? scratchDirRels(scratchRel) : [];
  return {
    config, files, directories, configDir, configRel: cfgRel, warnings,
    ...(personalPlan !== null
      ? {
        personal: {
          requested: true,
          destination: personalPlan.rel,
          action: personalPlan.action,
          decisions: personalPlan.decisions,
          ...(personalPolicyPlan !== null ? {
            policyDestination: personalPolicyPlan.rel,
            policyAction: personalPolicyPlan.action,
          } : {}),
        },
      }
      : {}),
    nativeGateOffers: buildNativeGateOffers(
      native.activationPlan, projectRoot, cfgRel),
  };
}

// Every planned file is checked before anything is written:
// - no two planned destinations may be equal or ancestor-related
//   (case-insensitive portable comparison),
// - each leaf must be absent, a link, a non-file, identical (noop) or
//   different (conflict).
export function preflightPlan(projectRoot, files) {
  const conflicts = [];
  // O(n log n) collision check: canonical keys sort all descendants of a
  // prefix into a contiguous run right after it ('a' < 'a/*' < 'a0'), so
  // any ancestor/equal pair is detectable as an adjacent pair — no need
  // to compare every ordered pair.
  const keyed = files.map((f) => ({
    rel: f.rel,
    key: portableKey(toCanonicalRelative(f.rel, `plan destination ${f.rel}`)),
  })).sort((x, y) => (x.key < y.key ? -1 : x.key > y.key ? 1 : 0));
  for (let i = 1; i < keyed.length; i++) {
    const a = keyed[i - 1];
    const b = keyed[i];
    if (b.key === a.key || b.key.startsWith(`${a.key}/`)) {
      conflicts.push({
        path: b.rel,
        reason: `planned destination collides with ${a.rel}`,
      });
    }
  }
  const planned = files.map((f) => {
    // Re-verify containment and the no-link/no-file ancestor chain now.
    const abs = resolveInside(projectRoot, f.rel, `plan destination ${f.rel}`);
    const st = lstatOrNull(abs);
    if (!st) return { ...f, abs, action: 'create' };
    if (st.isSymbolicLink() || !st.isFile()) {
      conflicts.push({ path: f.rel, reason: 'destination is a link or directory' });
      return { ...f, abs, action: 'conflict' };
    }
    const incoming = Buffer.isBuffer(f.content) ? f.content : Buffer.from(f.content);
    // Bounded comparison read: incoming.length is the bound, so an
    // oversized/changed existing file yields conflict without a full read
    // or partial data.
    const limited = readFileLimited(abs, incoming.length);
    if (limited.exceeded) {
      conflicts.push({ path: f.rel,
        reason: 'destination exists with different content' });
      return { ...f, abs, action: 'conflict' };
    }
    if (limited.content.equals(incoming)) {
      return { ...f, abs, action: 'noop' };
    }
    conflicts.push({ path: f.rel, reason: 'destination exists with different content' });
    return { ...f, abs, action: 'conflict' };
  });
  if (conflicts.length > 0) {
    const e = err('PLAN_CONFLICT',
      'existing files block init; reconcile manually (no overwrite)');
    // TaskError is an open envelope: src/cli.mjs copies `conflicts` into the
    // error payload. Cast the target instead of declaring the field on the
    // class, which would add an always-present `undefined` property to every
    // serialised error.
    /** @type {any} */ (e).conflicts = conflicts;
    throw e;
  }
  return planned;
}

// If the config already exists, it must be valid and match the answers;
// otherwise the run is an explicit error, never a silent overwrite.
// Returns the loaded config or null when absent.
export function checkExistingConfig(projectRoot, configRel, answers) {
  const abs = resolveInside(projectRoot, configRel, 'config');
  if (!lstatOrNull(abs)) return null;
  const { config } = loadConfig(projectRoot, configRel);
  assertAnswersMatchConfig(answers, config);
  return config;
}

function readRegularFile(abs, maxBytes = loadLimits().maxDocumentBytes) {
  const st = lstatOrNull(abs);
  if (!st || !st.isFile() || st.isSymbolicLink()) {
    return undefined;
  }
  const limited = readFileLimited(abs, maxBytes);
  if (limited.exceeded) {
    throw err('DOCUMENT_TOO_LARGE',
      `existing document exceeds ${maxBytes} bytes: ${abs}`);
  }
  return limited.content;
}

// Writes one planned destination create-only and crash-atomically. The
// bytes land in an exclusive sibling temp (same volume) and are fsync'd
// BEFORE the destination name exists, so a mid-write kill can leave at
// most an owned orphan temp — never a truncated source file.
//
// Publication is link(2)+unlink, the atomic rename that cannot
// overwrite: a foreign file materializing after preflight fails EEXIST,
// exactly like the direct 'wx' open did, so the "nothing foreign is
// ever overwritten" invariant keeps its zero-window guarantee. Node
// exposes no RENAME_NOREPLACE and plain renameSync would clobber such a
// file. Filesystems without hardlink support (FAT32, some network
// mounts) degrade to the previous direct exclusive write: identical
// create-only guarantee, pre-hardening crash semantics there only.
function writePlanFile(abs, buf) {
  const tmp = `${abs}.scopegrain-tmp-${process.pid}-${crypto.randomUUID()}.tmp`;
  try {
    writeFileExclusive(tmp, buf); // removes its own partial write
    try {
      fs.linkSync(tmp, abs);
      return;
    } catch (e) {
      if (!['EPERM', 'ENOTSUP', 'ENOSYS', 'EXDEV'].includes(e?.code)) {
        throw e;
      }
    }
    writeFileExclusive(abs, buf); // removes its own partial file
  } finally {
    removeIfExists(tmp); // our staging temp, or a leftover on failure
  }
}

// Applies a preflighted plan. Re-verifies the whole preflight immediately
// before writing (covering anything changed since the plan was shown).
// Each file is staged to an fsync'd temp and published atomically;
// ownership is recorded AFTER the publish succeeds, so a mid-apply
// failure still rolls back exactly the files this operation created —
// never foreign files and never directories.
//
// `directories` (optional, f2-scratch) are the inert directory entries of
// the plan (the scratch subtree). They are created BEFORE the first file
// write with segment-wise verification, so a blocked chain aborts the
// apply while nothing has been written; a later file failure rolls files
// back but leaves already-created empty directories in place (they are
// inert and the next apply reuses them).
export function applyPlan(projectRoot, files, { directories = [] } = {}) {
  const planned = preflightPlan(projectRoot, files);
  const dirs = { created: [], existing: [] };
  for (const rel of directories) {
    const abs = resolveInside(projectRoot, rel, `plan directory ${rel}`);
    const st = lstatOrNull(abs);
    if (st && !st.isSymbolicLink() && st.isDirectory()) {
      dirs.existing.push(rel);
      continue;
    }
    mkdirpVerified(projectRoot, abs);
    dirs.created.push(rel);
  }
  const created = [];
  try {
    for (const f of planned) {
      if (f.action === 'noop') continue;
      mkdirpSync(path.dirname(f.abs));
      const buf = Buffer.isBuffer(f.content)
        ? f.content : Buffer.from(f.content);
      writePlanFile(f.abs, buf);
      created.push(f.abs); // we own this file from the successful publish
    }
  } catch (e) {
    for (const p of created) removeIfExists(p);
    throw e;
  }
  // `files` lists only destinations this call actually wrote; `noop`
  // lists the ones already holding identical bytes. Reporting the full
  // planned set as written made pure-noop applies look like writes.
  return {
    created: created.length,
    files: planned.filter((f) => f.action === 'create').map((f) => f.rel),
    noop: planned.filter((f) => f.action === 'noop').map((f) => f.rel),
    ...(directories.length > 0 ? { directories: dirs } : {}),
  };
}

// Reverts exactly the files a prior applyPlan created (its `files` list) and
// prunes the directories left empty, so a command whose later stage fails
// never leaves a half-applied tree. Pre-existing files were classified noop
// and are never listed, so they are never touched. Returns what could not be
// removed instead of hiding it.
export function rollbackPlan(projectRoot, createdRels) {
  const rels = Array.isArray(createdRels) ? createdRels : [];
  const kept = [];
  const dirs = new Set();
  let removed = 0;
  for (const rel of rels) {
    const abs = resolveInside(projectRoot, rel, `rollback target ${rel}`);
    try {
      fs.unlinkSync(abs);
      removed += 1;
    } catch (e) {
      if (e?.code !== 'ENOENT') { kept.push(rel); continue; }
      continue; // already gone: nothing to remove, nothing to prune for it
    }
    let d = path.posix.dirname(rel);
    while (d !== '.' && d !== '/') {
      dirs.add(d);
      d = path.posix.dirname(d);
    }
  }
  // Deepest first: a directory is only removable once its children are gone.
  const ordered = [...dirs].sort(
    (a, b) => b.split('/').length - a.split('/').length);
  for (const d of ordered) {
    try {
      fs.rmdirSync(resolveInside(projectRoot, d, `rollback dir ${d}`));
    } catch { /* not empty (pre-existing content) or already gone */ }
  }
  return { removed, kept };
}

export function prepareInit({
  projectRoot, configRel, answers, personalSource = 'answers',
  now = new Date(),
}) {
  const checkedAnswers = validateAnswers(answers); // early validation
  const cfgRel = resolveConfigPath(projectRoot, configRel);
  const existing = checkExistingConfig(projectRoot, cfgRel, answers);
  // Task 709: pin the POST-init fingerprint. The root entrypoints are
  // rendered once by plannedRootEntrypoints (the same bytes
  // buildInitPlan plans and applyPlan writes below) and projected into
  // discovery for destinations not yet on disk, so AGENTS.md/CLAUDE.md
  // are content-tracked like every other instruction file: an
  // untouched re-init reproduces the pinned fingerprint from disk and
  // stays a byte noop, while editing a root entrypoint after init
  // moves the fingerprint and marks discovery changed.
  const rootEntrypoints = plannedRootEntrypoints({
    hosts: (existing ?? checkedAnswers).hosts, configRel: cfgRel });
  const cfgDir = configDirOf(cfgRel);
  const discovery = inspectProject(projectRoot, {
    projectedInstructions: rootEntrypoints,
    configDir: cfgDir,
  });

  let config;
  let configContent;
  let discoveryContent;
  if (existing && existing.discovery.fingerprint === discovery.fingerprint) {
    // True no-op re-init: preserve the entire stored config object AND the
    // original config/discovery bytes (whitespace, ordering, custom
    // verification.commands, original evidence). Fresh discovery remains
    // preview/doctor information only.
    config = existing;
    const configAbs = resolveInside(projectRoot, cfgRel, 'config');
    const discoveryAbs = resolveInside(projectRoot,
      cfgDir === '.' ? 'discovery.json' : `${cfgDir}/discovery.json`);
    configContent = readRegularFile(configAbs);
    discoveryContent = readRegularFile(discoveryAbs);
  } else {
    // An answers file (or a wizard run) without catalog keeps an existing
    // persisted preset: a re-init must never silently widen a minimal
    // project to the full catalog. Declaring a preset (for example
    // profile 'full') is the explicit way to change it.
    const effectiveAnswers = existing?.catalog !== undefined
      && answers.catalog === undefined
      ? { ...answers, catalog: existing.catalog }
      : answers;
    config = createConfig(projectRoot, effectiveAnswers, discovery);
    // Changed manifests produce new config/discovery bytes; when a config
    // already exists that difference is reported as an explicit conflict.
    discoveryContent = JSON.stringify(discovery, null, 2) + '\n';
  }
  const plan = buildInitPlan({
    projectRoot, configRel: cfgRel, config,
    configContent, discovery, discoveryContent, rootEntrypoints,
    personal: checkedAnswers.personal, personalSource, now,
  });
  const planned = preflightPlan(projectRoot, plan.files);
  // ECC content already living in Scopegrain's own planes is DETECTED here,
  // never re-registered: init keeps the single bundle/mounted registry and
  // reports it. A preexisting ECC install-state is diagnosed read-only and
  // never adopted (562 §4). No ECC byte is planned, written or migrated.
  const ecc = eccLifecycleReport({
    projectRoot, configDir: configDirOf(cfgRel), configPath: cfgRel,
  });
  // CONFLICT before any write if a planned destination would land on a file
  // the ECC ownership manifest already governs: the second writer never
  // stacks silently (562 §5). Unreachable today BY DESIGN, kept as a guard:
  // governed files live only under <configDir>/bundles/<id>/ -- bundleRel is
  // configRel(ctx, `bundles/${bundleId}`) (ecc.mjs detectGovernedEccContent
  // :517-532) and provenanceFileEntry rejects any pin outside the bundle dir
  // (ecc.mjs:456-471); governed.files holds only those pins, mounted entries
  // are reported separately (ecc.mjs:689-695) -- while init only plans
  // configDir-root names that never start with
  // `bundles/` (buildInitPlan bootstrap.mjs:157-283; generatedFilePaths
  // config.mjs:231-267) plus root AGENTS.md/CLAUDE.md. `bundles` is not a
  // declared artifact path (PATH_KEYS config.mjs:43-45; it is always
  // <configDir>/bundles, lifecycle.mjs configRel), so assertNoCollisions
  // does not cover it: the disjointness is by the shape of the generated
  // set. Relaxing either side must not silently reintroduce the double
  // write.
  const plannedKeys = new Set(planned.map((f) => portableKey(f.rel)));
  const collisions = ecc.governed.files.filter(
    (f) => plannedKeys.has(portableKey(f.rel)));
  if (collisions.length > 0) {
    const e = err('PLAN_CONFLICT',
      'ECC-governed files block init; reconcile manually (no overwrite)');
    /** @type {any} */ (e).conflicts = collisions.map(
      (f) => ({ path: f.rel, reason: 'destination is governed by ECC bundle' }));
    throw e;
  }
  return {
    ...plan, discovery, files: planned, ecc,
    warnings: [...(plan.warnings ?? []), ...eccWarnings(ecc)],
  };
}

// Crash-atomic overwrite for harness-owned files: exclusive fsync'd temp
// published by rename. Unlike the create-only plan writer this CAN replace
// the destination — acceptable exactly here because repin only ever targets
// the two harness-owned bookkeeping files and the owner asked explicitly.
function overwriteAtomic(abs, buf) {
  const tmp = `${abs}.scopegrain-tmp-${process.pid}-${crypto.randomUUID()}.tmp`;
  try {
    writeFileExclusive(tmp, buf); // removes its own partial write
    renameSyncWithRetry(tmp, abs);
  } finally {
    removeIfExists(tmp);
  }
}

// Re-pins discovery evidence after legitimate repository evolution
// (manifests added/changed since init). `init --apply` cannot serve this
// case: its create-only plan conflicts on every customized destination —
// AGENTS.md/CLAUDE.md carrying owner content outside the managed region
// is the normal adopter shape, so the documented repair never worked for
// the case it was needed. repin is the surgical alternative: only the
// harness-owned bookkeeping bytes are rewritten — the discovery block
// embedded in config.json and discovery.json itself — preserving every
// other byte of the owner configuration (verification.commands, hosts,
// paths, versioning, custom settings) exactly as stored. Dry-run by
// default; --apply writes. Plain inspection is correct here: repin
// runs on the post-init tree, so root entrypoints already on disk are
// content-tracked like every other instruction file (task 709).
export function repinDiscovery({ projectRoot, configRel, apply = false }) {
  const cfgRel = resolveConfigPath(projectRoot, configRel);
  const { config } = loadConfig(projectRoot, cfgRel);
  const cfgDir = configDirOf(cfgRel);
  // The stored structure index feeds the persisted project summary when it
  // exists; an absent or malformed cache falls back to the bounded walk.
  const discovery = inspectProject(projectRoot, {
    configDir: cfgDir,
    structureIndex: structureIndexFor(projectRoot, config),
  });
  const before = config.discovery?.fingerprint ?? null;
  const after = typeof discovery.fingerprint === 'string'
    ? discovery.fingerprint : null;
  const discoveryRel = cfgDir === '.' ? 'discovery.json'
    : `${cfgDir}/discovery.json`;
  const discoveryAbs = resolveInside(projectRoot, discoveryRel, 'discovery');
  const repinned = {
    ...config,
    discovery: {
      fingerprint: after ?? '',
      stacks: Array.isArray(discovery.stacks) ? discovery.stacks : [],
      evidence: Array.isArray(discovery.evidence) ? discovery.evidence : [],
    },
  };
  const configBytes = Buffer.from(
    JSON.stringify(repinned, null, 2) + '\n', 'utf8');
  const discoveryBytes = Buffer.from(
    JSON.stringify(discovery, null, 2) + '\n', 'utf8');
  // A matching fingerprint is not enough for a no-op: an upgraded project
  // keeps its pre-summary discovery.json until the stored bytes match the
  // fresh record. Only declared/derived summary data is written; nothing is
  // invented when the summary is absent.
  let discoveryChanged = true;
  if (before !== null && before === after) {
    try {
      const stored = readFileLimited(
        discoveryAbs, loadLimits().maxDocumentBytes);
      discoveryChanged = stored.exceeded
        || !stored.content.equals(discoveryBytes);
    } catch {
      discoveryChanged = true; // absent or unreadable: repin rewrites it
    }
  }
  const noop = before !== null && before === after && !discoveryChanged;
  const out = {
    repin: noop ? 'noop' : (apply ? 'applied' : 'preview'),
    fingerprint: { before, after },
    files: [
      { path: cfgRel, bytes: configBytes.length },
      { path: discoveryRel, bytes: discoveryBytes.length },
    ],
    summary: discovery.projectSummary,
    summaryLines: renderProjectSummary(discovery.projectSummary),
  };
  if (noop || !apply) return out;
  // The config block is only rewritten when the fingerprint moved: a
  // discovery-only refresh (new summary section) never normalizes the
  // owner's config bytes.
  const written = [];
  try {
    if (before !== after) {
      overwriteAtomic(resolveInside(projectRoot, cfgRel, 'config'), configBytes);
      written.push(cfgRel);
    }
    overwriteAtomic(discoveryAbs, discoveryBytes);
    written.push(discoveryRel);
  } catch (e) {
    // Never hide a half-published repair: the caller can report which
    // bookkeeping file(s) were already written before the failure.
    if (e !== null && typeof e === 'object') e.partialWrites = written;
    throw e;
  }
  return out;
}
