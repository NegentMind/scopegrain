// SPDX-License-Identifier: Apache-2.0
import path from 'node:path';
import { err } from '../core/errors.mjs';
import { ALL_PATH_KEYS, DEFAULT_PATH_PROPOSALS, KNOWN_HOSTS, VERSIONING_KEYS, configDirOf, loadConfig, resolveConfigPath, validateMethodologyMode } from '../core/config.mjs';
import { resolveContext } from '../core/context.mjs';
import { resolveInside, resolveProjectRoot } from '../core/paths.mjs';
import { lstatOrNull, readFileLimited, decodeUtf8Strict } from '../core/fsx.mjs';
import { loadMethodologyPolicy } from '../core/policy.mjs';
import { detectHostClis } from '../core/host-cli.mjs';
import { isHostHomeToken } from '../hosts/home.mjs';
import { readInputFile, requireFlag } from './args.mjs';
import { withSelection } from './catalog.mjs';
import { initNextSteps } from './onboarding-next-steps.mjs';
import {
  PERSONAL_QUESTIONS, parsePersonalRecord, personalDefaults,
  personalPrompt, personalRecordRel, resolvePersonalReply,
} from '../core/personal-decisions.mjs';

// Init-wizard prompt strings: the locale answer is asked FIRST and drives
// the language of every subsequent question, so a project configured `en`
// never sees Spanish prompts. The locale prompt itself stays bilingual.
const WIZARD_LOCALE_PROMPT = 'Language / Idioma (es/en)';
const WIZARD_STRINGS = {
  es: {
    name: 'Nombre del proyecto',
    hosts: (list) => `Anfitriones (${list})`,
    methodology:
      'Metodologia: manual (V1), organic-sdd (proporcional), sdd (formal)',
    methodologyInvalid: 'Metodo invalido: use manual, organic-sdd o sdd.',
    configPath: 'Ruta de configuracion',
    paths: {
      plans: 'Ruta de planes',
      tasks: 'Ruta de tareas',
      reports: 'Ruta de informes',
      research: 'Ruta de investigaciones',
      decisions: 'Ruta de decisiones',
      memory: 'Ruta de memoria',
      state: 'Ruta de estado operativo',
      reviews: 'Ruta de revisiones (workspace)',
      strategy: 'Ruta de estrategia',
      avance: 'Ruta de avance',
      specs: 'Ruta de especificaciones (workspace)',
      wiki: 'Ruta de wiki',
      references: 'Ruta de referencias',
      scratch: 'Ruta del area de trabajo (scratch)',
    },
    versioning: (key) => `Versionar ${key}? (yes/no)`,
    versioningInvalid: 'responda yes o no',
    invalidValue: 'Valor invalido',
    resumeStale: 'Sesion previa de init incompatible con el esquema actual; '
      + 'reanudar respuestas compatibles? (yes/no)',
    confirmCreate: 'Crear estos archivos? (yes/no)',
    guidedScope:
      'Alcance guiado: project (andamio+hosts), local (hosts en proyecto ya '
      + 'inicializado), user (solo propuestas manuales globales)',
    guidedScopeInvalid: 'Alcance invalido: use project, local o user.',
    guidedHooks:
      'Perfil de hooks: off, minimal, standard, strict (ningun perfil '
      + 'amplia la cobertura del gate)',
    guidedHooksInvalid:
      'Perfil de hooks invalido: use off, minimal, standard o strict.',
    guidedSurface: (host, list) => `Superficie de ${host} (${list})`,
    guidedSurfaceInvalid: 'Superficie invalida',
    personalInvalid:
      'Opcion invalida: use el id o el numero de una opcion listada.',
    guidedConfirm: 'Aplicar esta configuracion guiada? (yes/no)',
  },
  en: {
    name: 'Project name',
    hosts: (list) => `Hosts (${list})`,
    methodology:
      'Methodology: manual (V1), organic-sdd (proportional), sdd (formal)',
    methodologyInvalid: 'Invalid method: use manual, organic-sdd or sdd.',
    configPath: 'Configuration path',
    paths: {
      plans: 'Plans path',
      tasks: 'Tasks path',
      reports: 'Reports path',
      research: 'Research path',
      decisions: 'Decisions path',
      memory: 'Memory path',
      state: 'Operational state path',
      reviews: 'Reviews workspace path',
      strategy: 'Strategy path',
      avance: 'Progress path',
      specs: 'Specs workspace path',
      wiki: 'Wiki path',
      references: 'References path',
      scratch: 'Scratch workspace path',
    },
    versioning: (key) => `Version ${key}? (yes/no)`,
    versioningInvalid: 'answer yes or no',
    invalidValue: 'Invalid value',
    resumeStale: 'Previous init session is incompatible with the current '
      + 'schema; resume compatible answers? (yes/no)',
    confirmCreate: 'Create these files? (yes/no)',
    guidedScope:
      'Guided scope: project (scaffold+hosts), local (hosts on an already '
      + 'initialized project), user (manual global proposals only)',
    guidedScopeInvalid: 'Invalid scope: use project, local or user.',
    guidedHooks:
      'Hook profile: off, minimal, standard, strict (no profile widens '
      + 'gate coverage)',
    guidedHooksInvalid:
      'Invalid hook profile: use off, minimal, standard or strict.',
    guidedSurface: (host, list) => `Surface for ${host} (${list})`,
    guidedSurfaceInvalid: 'Invalid surface',
    personalInvalid:
      'Invalid option: use the id or number of a listed option.',
    guidedConfirm: 'Apply this guided setup? (yes/no)',
  },
};

// --profile/--with declare the catalog preset for ANY init mode (flags win
// over a selection carried by an answers file or replayed from an existing
// config). --with without --profile resolves the default 'core' preset,
// exactly like `catalog select`. The preset is persisted in the config as
// catalog.selection and bounds the mounted catalog; no flags and no stored
// field keeps the full governed catalog (task 750).
function withCatalogFlags(answers, flags) {
  if (flags['--profile'] === undefined && flags['--with'] === undefined) {
    return answers;
  }
  return {
    ...answers,
    catalog: {
      selection: {
        profile: flags['--profile'] ?? 'core',
        with: withSelection(flags['--with']),
      },
    },
  };
}

// Interactive defaults prefer an existing valid config over generic
// proposals, so re-init never conflicts with saved preferences. When a
// resumable init session is supplied, already-answered questions are
// replayed from the session and new answers are recorded as they come —
// an interrupted run resumes at the first unanswered question.
async function askInteractive(io, projectRoot, configFlag, existing,
    session = null) {
  const { answer: sessionAnswer, status: sessionStatus } = await import('../core/init-session.mjs');
  const { investigateProject, suggestAnswers } = await import('../discovery/semantic.mjs');
  let userCfg = null;
  if (!existing) {
    try {
      const { loadUserConfig } = await import('../core/user-config.mjs');
      userCfg = loadUserConfig().config;
    } catch { userCfg = null; }
  }
  // Adaptive defaults: run the repository investigation once so detected
  // host signals / project name seed the interactive defaults (the user
  // can still override). Investigation is read-only and failure-safe.
  let suggestions = null;
  if (!existing) {
    try {
      suggestions = suggestAnswers(investigateProject(projectRoot, {}));
    } catch { suggestions = null; }
  }
  const st = session === null ? null : sessionStatus(session);
  const answered = new Set(st === null ? [] : st.answered);
  const leaf = (id) => id.split('.').reduce((o, k) => o?.[k], st.answers);
  // Prompt language: an existing config or the user global supplies a hint
  // for messages emitted before the locale answer arrives; the answered
  // locale then takes over for every subsequent question.
  let t = WIZARD_STRINGS[existing?.locale ?? userCfg?.locale]
    ?? WIZARD_STRINGS.en;
  // askOrReplay returns the stored value for answered questions and runs
  // `ask` otherwise, recording the outcome in the session. With
  // retryOnInvalid a rejected value re-prompts instead of aborting the
  // wizard (session validation is eager for paths).
  const askOrReplay = async (id, ask, retryOnInvalid = false) => {
    if (session !== null && answered.has(id)) return leaf(id);
    for (;;) {
      const value = await ask();
      if (session === null) return value;
      try {
        sessionAnswer(session, id, value);
        return value;
      } catch (e) {
        if (!retryOnInvalid) throw e;
        io.stderr(`${t.invalidValue}: ${e.message}`);
      }
    }
  };
  const answers = {};
  // Locale is asked first (bilingual prompt) so it can localize the rest.
  answers.locale = await askOrReplay('locale', () => io.ask(
    WIZARD_LOCALE_PROMPT,
    existing ? existing.locale : (userCfg?.locale ?? 'es')));
  t = WIZARD_STRINGS[answers.locale] ?? WIZARD_STRINGS.en;
  answers.name = await askOrReplay('name', () => io.ask(t.name,
    existing ? existing.project.name
      : (suggestions?.name?.value ?? path.basename(projectRoot))));
  const hostList = KNOWN_HOSTS.join(',');
  answers.hosts = await askOrReplay('hosts', async () => {
    const detected = suggestions?.hosts?.value;
    const defaultHosts = existing
      ? existing.hosts.join(',')
      : (detected && detected.length ? detected.join(',')
        : (userCfg?.hosts ? userCfg.hosts.join(',') : hostList));
    const hostsRaw = await io.ask(t.hosts(hostList), defaultHosts);
    return hostsRaw.split(',').map((h) => h.trim()).filter(Boolean);
  });
  // Methodology question: existing normalized mode wins, otherwise the
  // user global default (when set) or authored interactive default.
  const existingMode = existing
    ? validateMethodologyMode(existing.methodology) : null;
  const modeDefault = existingMode
    ?? userCfg?.methodology
    ?? loadMethodologyPolicy().interactiveDefault;
  answers.methodology = await askOrReplay('methodology', async () => {
    for (;;) {
      const reply = (await io.ask(t.methodology, modeDefault)).trim();
      if (loadMethodologyPolicy().modes.includes(reply)) return reply;
      io.stderr(t.methodologyInvalid);
    }
  });
  const configRel = await io.ask(t.configPath, configFlag);
  answers.paths = {};
  for (const key of ALL_PATH_KEYS) {
    answers.paths[key] = await askOrReplay(`paths.${key}`,
      () => io.ask(t.paths[key],
        existing ? existing.paths[key] : DEFAULT_PATH_PROPOSALS[key]),
      true);
  }
  // Optional versioning: eight yes/no questions, never guessed defaults.
  answers.versioning = {};
  for (const key of VERSIONING_KEYS) {
    const def = existing
      ? (existing.versioning[key] ? 'yes' : 'no')
      : (userCfg?.versioning?.[key] ? 'yes' : 'no');
    answers.versioning[key] = await askOrReplay(`versioning.${key}`,
      async () => {
        for (;;) {
          const reply = (await io.ask(t.versioning(key), def))
            .trim().toLowerCase();
          if (reply === 'yes' || reply === 'no') return reply === 'yes';
          io.stderr(t.versioningInvalid);
        }
      });
  }
  // A persisted catalog preset has no wizard question: it is replayed
  // verbatim so an interactive re-init never silently widens a minimal
  // project (task 750). --profile/--with still override it afterwards.
  if (existing?.catalog !== undefined) {
    answers.catalog = structuredClone(existing.catalog);
  }
  return { answers, configRel };
}

function planJson(prepared) {
  return {
    files: prepared.files.map((f) => ({ path: f.rel, action: f.action })),
    // Directory entries of the plan (f2-scratch): inert structure the apply
    // creates; a preview only lists them.
    directories: prepared.directories ?? [],
    discovery: {
      stacks: prepared.discovery.stacks,
      commands: prepared.discovery.commands,
      fingerprint: prepared.discovery.fingerprint,
    },
    methodology: prepared.config.methodology,
    ...(prepared.personal ? { personal: prepared.personal } : {}),
    nativeGateOffers: prepared.nativeGateOffers ?? [],
    warnings: [
      ...(prepared.warnings ?? []),
      ...(prepared.discovery.warnings ?? []),
    ],
  };
}

// Truthful apply reporting: `applied` reflects whether bytes were
// actually written (or planned directories actually created), `files`
// lists only written destinations and `counts` mirrors the update verb's
// {create,noop,conflict} shape — a re-init that created nothing reports
// applied:false instead of listing the plan.
function appliedInitResult(result, extra = {}) {
  return {
    mode: 'applied',
    applied: result.created > 0
      || (result.directories?.created.length ?? 0) > 0,
    ...extra,
    ...result,
    counts: {
      create: result.created,
      noop: result.noop.length,
      conflict: 0,
    },
    // Bounded follow-up commands (task f37ebb5b): the operator sees what to
    // run next without reading the quickstart end to end. Additive field.
    nextSteps: initNextSteps(),
  };
}

// After a successful init apply, seed the structural index so the first
// agent request already has code metrics. Best-effort: a scan failure
// must never fail an already-applied init.
async function initStructureIndex(projectRoot) {
  try {
    const { scanStructure, writeStructureIndex } = await import('../discovery/structure.mjs');
    const ctx = resolveContext({ project: projectRoot });
    const index = scanStructure(ctx.projectRoot);
    const rel = writeStructureIndex(ctx, index);
    return { written: rel, files: index.totals.files };
  } catch (e) {
    return { written: null, error: `${e.code ?? 'INTERNAL'}: ${e.message}` };
  }
}

// Declared minimum host set for `init --defaults` when nothing detected
// this machine: `generic` is the MCP-stdio scaffold host (it reads the
// universal AGENTS.md entrypoint and assumes no vendor CLI), so a fresh
// project always seeds a valid, doctor-clean host list — but only the
// declared minimum, never every known host (task 540; measured baseline:
// all 14 hosts seeded 1471 planned files, 1304 under integrations/).
const MINIMAL_DEFAULT_HOSTS = ['generic'];

// --defaults: non-interactive answers at the same trust level as
// accepting every interactive proposal. A valid existing config is the
// preferred source — its values are replayed so a re-init stays a noop;
// otherwise the semantic investigation suggests values and the wizard's
// own defaults fill what detection left unanswered. Hosts narrow in this
// order (task 540): --all-hosts opt-in (every known host), repo host
// signals, user-global hosts, CLIs detected on this machine
// (detectHostClis, the same pure PATH probe doctor reports), and finally
// the declared minimum above. The interactive wizard is unchanged: it
// still proposes its editable default list and shows the plan.
async function defaultAnswers(projectRoot, configRel, { allHosts = false } = {}) {
  const { investigateProject, suggestAnswers } = await import('../discovery/semantic.mjs');
  let existing = null;
  try {
    existing = loadConfig(projectRoot, configRel).config;
  } catch (e) {
    if (e.code !== 'CONFIG_NOT_FOUND') throw e;
  }
  if (existing !== null) {
    if (allHosts
      && !(existing.hosts.length === KNOWN_HOSTS.length
        && KNOWN_HOSTS.every((h) => existing.hosts.includes(h)))) {
      throw err('INIT_CONFLICT',
        '--all-hosts conflicts with the existing config hosts; '
        + 'reconcile manually with --answers');
    }
    return {
      name: existing.project.name,
      locale: existing.locale,
      hosts: [...existing.hosts],
      paths: structuredClone(existing.paths),
      versioning: structuredClone(existing.versioning),
      methodology: existing.methodology,
      // Replayed so a re-init stays a byte no-op; --profile/--with override.
      ...(existing.catalog !== undefined
        ? { catalog: structuredClone(existing.catalog) } : {}),
    };
  }
  const suggestions = suggestAnswers(investigateProject(projectRoot, {}));
  let userCfg = null;
  try {
    const { loadUserConfig } = await import('../core/user-config.mjs');
    userCfg = loadUserConfig().config;
  } catch { userCfg = null; }
  let hosts;
  if (allHosts) {
    hosts = [...KNOWN_HOSTS];
  } else if (suggestions.hosts.value.length > 0) {
    hosts = [...suggestions.hosts.value];
  } else if (userCfg?.hosts) {
    hosts = [...userCfg.hosts];
  } else {
    const detected = detectHostClis(KNOWN_HOSTS);
    const cliHosts = KNOWN_HOSTS.filter((h) => detected[h].found);
    hosts = cliHosts.length > 0 ? cliHosts : [...MINIMAL_DEFAULT_HOSTS];
  }
  return {
    name: suggestions.name.value,
    locale: userCfg?.locale ?? 'es',
    hosts,
    paths: Object.fromEntries(
      ALL_PATH_KEYS.map((key) => [key, suggestions.paths[key].value])),
    versioning: {
      ...suggestions.versioning.value,
      ...(userCfg?.versioning ?? {}),
    },
    methodology: userCfg?.methodology
      ?? loadMethodologyPolicy().interactiveDefault,
  };
}


// --install-hooks is the owner's explicit consent to project the native
// gate artifacts after init. Without --apply it previews only; with
// --apply it installs gate-only files per configured host. Failures are
// reported per host and never silently converted into success.
async function nativeGateInstallation(projectRoot, configRel, config, apply) {
  const { prepareActivation, applyActivation } =
    await import('../hosts/activation.mjs');
  const ctx = apply
    ? resolveContext({ project: projectRoot, config: configRel })
    : {
      projectRoot,
      configRel,
      configPath: configRel,
      config,
      configDir: configDirOf(configRel),
    };
  const hosts = [];
  for (const host of config.hosts ?? []) {
    try {
      const result = apply
        ? applyActivation(ctx, { host, gateOnly: true })
        : prepareActivation(ctx, { host, gateOnly: true });
      const files = result.files ?? [];
      const skipped = result.skipped ?? [];
      const unsupported = files.length === 0 && skipped.length === 0;
      hosts.push({
        host,
        mode: result.mode,
        applied: /** @type {any} */ (result).applied ?? [],
        files,
        skipped,
        warnings: result.warnings ?? [],
        ...(unsupported ? {
          status: 'unsupported',
          reason: 'host has no installable hook-gate artifacts',
        } : {}),
      });
    } catch (e) {
      hosts.push({
        host,
        error: { code: e.code ?? 'INTERNAL', message: e.message },
      });
    }
  }
  return { mode: apply ? 'applied' : 'dry-run', hosts };
}

// --- Guided multi-host setup (task 600) ------------------------------------
// Scopegrain equivalent of the ecc-universal `setup` / `install --guided`
// wizard: prior inventory, total preflight without writes, ONE confirmation
// gate, then a create-only apply bounded by scope and hook profile.
//
// Scope mapping is Scopegrain-native (declared in every result, not a claim
// of byte parity with ecc-universal scope semantics):
// - project: init scaffold (prepareInit/applyPlan) plus project-local host
//   activation for the selected hosts;
// - local: already-initialized projects only; host activation refresh with
//   the init scaffold untouched (the idempotent re-run / change-scope path);
// - user: inventory and manual global proposals only. The wizard writes
//   NOTHING automatic in user scope: `~/...` destinations, shared-config
//   merges and host plugin installs are printed as manual proposals for the
//   operator, because global routes are never automatic writes here.
//
// Reuse boundary: this flow owns no writer of its own. Scaffold writes go
// through bootstrap applyPlan (create-only, re-preflighted), host writes
// through hosts/activation prepare/apply (or buildActivation filtered by
// hook profile, still published by applyPlan), hook meaning through the 606
// eccHookProjection matrix, and catalog selection through the 570
// resolveEccSelection read path. The wizard never executes a host CLI
// (detection is the pure PATH probe) and never installs a host plugin.
// Catalog --profile/--with bounds the scaffold too (task 750): the preset is
// persisted as catalog.selection through prepareInit, exactly like a plain
// init, and local/user scopes (which never plan the scaffold) stay
// inventory-only.
const GUIDED_SCOPES = ['user', 'project', 'local'];
const GUIDED_GATE_KINDS = new Set(['hook-gate', 'hook-gate-bridge']);
// Stacking prohibition, in the language the host ECC projections already
// use (585 configure-ecc step 1, 562): one writer per content, never both.
const GUIDED_STACKING_NOTICE = 'Stacking is prohibited: never enable a host '
  + 'plugin (for example ecc@ecc in Claude) or a full manual ECC install '
  + 'for the same content next to Scopegrain fragments or host activation. '
  + 'One writer only: either the host plugin/manual install or Scopegrain '
  + 'activation, never both (562). The guided wizard never installs host '
  + 'plugins, never runs host CLIs and never edits user-global host '
  + 'configuration (~/.claude, ~/.codex, plugin state): confirm plugin '
  + 'state by hand before applying.';

function parseGuidedHosts(raw) {
  if (raw === undefined) return null;
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw err('INVALID_ARGS', '--hosts expects a non-empty comma-separated list');
  }
  const hosts = [];
  for (const part of raw.split(',')) {
    const host = part.trim();
    if (host === '') {
      throw err('INVALID_ARGS', '--hosts expects comma-separated host names');
    }
    if (!KNOWN_HOSTS.includes(host)) {
      throw err('UNKNOWN_HOST',
        `unknown host '${host}'; known: ${KNOWN_HOSTS.join(', ')}`);
    }
    if (!hosts.includes(host)) hosts.push(host);
  }
  return hosts;
}

function guidedShellArg(value) {
  const text = String(value);
  return /^[A-Za-z0-9_./\\:-]+$/.test(text) ? text : JSON.stringify(text);
}

// Declared surfaces for one host, read from an activation-plan entries list
// (the prepared scaffold plan for scope project, the on-disk proposal for
// local/user). Multi-variant hosts mark every variant selectionRequired.
function declaredSurfacesFor(entries, host) {
  const out = [];
  for (const e of entries ?? []) {
    if (e.host !== host || e.selectionRequired !== true) continue;
    for (const s of [e.variant, ...(e.surfaces ?? [])]) {
      if (typeof s === 'string' && s !== '' && !out.includes(s)) out.push(s);
    }
  }
  return out;
}

function activationEntriesFromPrepared(prepared) {
  const file = prepared?.files?.find((f) => f.rel.endsWith('activation-plan.json'));
  if (!file) return [];
  try {
    const doc = JSON.parse(Buffer.isBuffer(file.content)
      ? file.content.toString('utf8') : String(file.content));
    return Array.isArray(doc?.entries) ? doc.entries : [];
  } catch { return []; }
}

function activationEntriesFromDisk(projectRoot, configRel) {
  try {
    const dir = configDirOf(configRel);
    const rel = dir === '.' ? 'integrations/native/activation-plan.json'
      : `${dir}/integrations/native/activation-plan.json`;
    const abs = resolveInside(projectRoot, rel, 'activation plan');
    const st = lstatOrNull(abs);
    if (!st || !st.isFile() || st.isSymbolicLink()) return [];
    const limited = readFileLimited(abs, 4 * 1024 * 1024);
    if (limited.exceeded) return [];
    const doc = JSON.parse(limited.content.toString('utf8'));
    return Array.isArray(doc?.entries) ? doc.entries : [];
  } catch { return []; }
}

function countActions(files) {
  const counts = { create: 0, noop: 0, conflict: 0 };
  for (const f of files) if (counts[f.action] !== undefined) counts[f.action] += 1;
  return counts;
}

// Previously recorded personal choices, used as the wizard's proposed
// defaults so pressing enter on a re-run never disagrees with the stored
// record. Absent record -> null (the catalog recommendation is proposed).
// A malformed or partial record fails closed here, before any question.
function recordedPersonalChoices(projectRoot, decisionsPath) {
  const rel = personalRecordRel(decisionsPath);
  const abs = resolveInside(projectRoot, rel, 'personal decision record');
  const st = lstatOrNull(abs);
  if (!st) return null;
  if (!st.isFile() || st.isSymbolicLink()) {
    throw err('INIT_CONFLICT',
      `personal decision record is not a regular file: ${rel}`);
  }
  const limited = readFileLimited(abs, 4 * 1024 * 1024);
  if (limited.exceeded) {
    throw err('INIT_CONFLICT',
      `personal decision record exceeds the document limit: ${rel}`);
  }
  const text = decodeUtf8Strict(
    limited.content, 'INIT_CONFLICT', 'personal decision record');
  return parsePersonalRecord(text).choices;
}

async function guidedSetup(flags, io, projectRoot) {
  for (const flag of ['--answers', '--defaults', '--all-hosts', '--repin', '--install-hooks']) {
    if (flags[flag]) {
      throw err('INVALID_ARGS',
        `--guided conflicts with ${flag}; the guided wizard derives its own answers`);
    }
  }
  const configRel = resolveConfigPath(projectRoot, flags['--config']);
  let existing = null;
  try {
    existing = loadConfig(projectRoot, configRel).config;
  } catch (e) {
    if (e.code !== 'CONFIG_NOT_FOUND') throw e;
  }
  const interactive = io.isTTY === true;
  let userLocale = null;
  if (!existing) {
    try {
      const { loadUserConfig } = await import('../core/user-config.mjs');
      userLocale = loadUserConfig().config?.locale ?? null;
    } catch { userLocale = null; }
  }
  const wizardLocale = existing?.locale ?? userLocale ?? 'es';
  const t = WIZARD_STRINGS[wizardLocale] ?? WIZARD_STRINGS.en;
  const scopeFlag = flags['--scope'];
  if (scopeFlag !== undefined && !GUIDED_SCOPES.includes(scopeFlag)) {
    throw err('INVALID_ARGS',
      `--scope must be one of ${GUIDED_SCOPES.join(', ')}; got '${scopeFlag}'`);
  }
  const hookFlag = flags['--hook-profile'];
  const hostsFlag = parseGuidedHosts(flags['--hosts']);
  const surfaceFlag = flags['--surface'];
  const bootstrap = await import('../core/bootstrap.mjs');
  const { prepareActivation, applyActivation, buildActivation } =
    await import('../hosts/activation.mjs');
  const { ECC_HOOK_PROFILES, eccHookProjection } =
    await import('../hosts/gate-proposal.mjs');
  const { eccLifecycleReport, eccWarnings } = await import('../hosts/ecc.mjs');
  const { loadCatalog, resolveEccSelection } =
    await import('../core/catalog.mjs');
  if (hookFlag !== undefined && !ECC_HOOK_PROFILES.includes(hookFlag)) {
    throw err('INVALID_ARGS',
      `--hook-profile must be one of ${ECC_HOOK_PROFILES.join(', ')}; got '${hookFlag}'`);
  }
  const catalogWith = withSelection(flags['--with']);

  // Answers/hosts defaults are the --defaults derivation (read-only): an
  // existing config replays, otherwise investigation suggestions fill in.
  // The guided questions only override hosts/scope/hook profile/surface.
  const needsAnswers = scopeFlag === undefined || scopeFlag === 'project' || interactive;
  const baseAnswers = needsAnswers
    ? await defaultAnswers(projectRoot, configRel, {}) : null;
  // Guarded derivation (task 600 review R1): in non-interactive
  // local/user scope without --hosts and without a prior config,
  // baseAnswers and existing are both null; falling through to []
  // lets the declared CONFIG_NOT_FOUND check below fire instead of a
  // TypeError crash on `existing.hosts`.
  const defaultHosts = hostsFlag ?? baseAnswers?.hosts ?? existing?.hosts ?? [];
  let selectedHosts = [...defaultHosts];
  let scope = scopeFlag ?? 'project';
  let hookProfile = hookFlag ?? 'off';
  if (interactive) {
    for (;;) {
      const raw = await io.ask(t.hosts(KNOWN_HOSTS.join(',')), selectedHosts.join(','));
      try {
        selectedHosts = parseGuidedHosts(raw);
        break;
      } catch (e) {
        io.stderr(`${t.invalidValue}: ${e.message}`);
      }
    }
    for (;;) {
      const reply = (await io.ask(t.guidedScope, scope)).trim();
      if (GUIDED_SCOPES.includes(reply)) { scope = reply; break; }
      io.stderr(t.guidedScopeInvalid);
    }
    for (;;) {
      const reply = (await io.ask(t.guidedHooks, hookProfile)).trim();
      if (ECC_HOOK_PROFILES.includes(reply)) { hookProfile = reply; break; }
      io.stderr(t.guidedHooksInvalid);
    }
  }
  if (scope !== 'project') {
    if (!existing) {
      throw err('CONFIG_NOT_FOUND',
        `guided setup --scope ${scope} requires an existing config at `
        + `${configRel}; run --guided --scope project first`);
    }
    const outside = selectedHosts.filter((h) => !existing.hosts.includes(h));
    if (outside.length > 0) {
      throw err('HOST_NOT_SELECTED',
        `host(s) ${outside.join(', ')} are not in config.hosts `
        + `(${existing.hosts.join(', ')}); guided --scope ${scope} activates `
        + 'selected configured hosts only');
    }
  }
  // Personal decisions (f4-questions + f4-task-system), opt-in: one
  // explained question per family, defaulting to the catalog recommendation
  // or the already recorded choice. They persist as config.personal (6),
  // policy/personal.json (2) and the provenance JSONL record; the record is
  // part of the scaffold, so local/user scopes (which never plan it) reject it.
  const personalFlag = flags['--personal'] === true;
  if (personalFlag && scope !== 'project') {
    throw err('INVALID_ARGS',
      '--personal requires --guided --scope project: the decision record '
      + 'is written by the init scaffold');
  }
  let personalAnswers = null;
  if (personalFlag) {
    const decisionsPath = existing?.paths?.decisions
      ?? baseAnswers?.paths?.decisions
      ?? DEFAULT_PATH_PROPOSALS.decisions;
    const proposed = recordedPersonalChoices(projectRoot, decisionsPath)
      ?? personalDefaults();
    personalAnswers = {};
    for (const q of PERSONAL_QUESTIONS) {
      if (!interactive) {
        personalAnswers[q.field] = proposed[q.field];
        continue;
      }
      for (;;) {
        const raw = await io.ask(
          personalPrompt(q.family, wizardLocale), proposed[q.field]);
        const resolved = resolvePersonalReply(q.family, raw);
        if (resolved === undefined) {
          // Empty reply / escape: the proposal is kept verbatim.
          personalAnswers[q.field] = proposed[q.field];
          break;
        }
        if (resolved !== null) {
          personalAnswers[q.field] = resolved;
          break;
        }
        io.stderr(t.personalInvalid);
      }
    }
  }
  let answers = null;
  if (scope === 'project') {
    if (existing) {
      const same = existing.hosts.length === selectedHosts.length
        && selectedHosts.every((h) => existing.hosts.includes(h));
      if (!same) {
        throw err('INIT_CONFLICT',
          'guided setup cannot change config.hosts on an initialized '
          + 'project; reconcile the host list manually with init --answers');
      }
    }
    answers = withCatalogFlags({
      ...(baseAnswers ?? await defaultAnswers(projectRoot, configRel, {})),
      hosts: [...selectedHosts],
      ...(personalAnswers !== null ? { personal: personalAnswers } : {}),
    }, flags);
  }

  // Catalog selection (570 read path, wired into the scaffold by 750).
  // Presets are declared by INSTALLATION profiles, so the inventory resolves
  // against the installation catalog even on an initialized project: the
  // workspace snapshot may be a partial mount and must never silently
  // intersect a preset. --profile/--with now bound the scaffold projection
  // (scope project) and are persisted in the config.
  const selectionCatalog = loadCatalog({});
  const availableProfiles = selectionCatalog.selection
    ? [...selectionCatalog.selection.profiles.keys()].sort() : [];
  const selectionRequested = flags['--profile'] !== undefined
    || catalogWith.length > 0;
  let catalogSelection = {
    source: 'installation',
    requested: selectionRequested,
    profile: flags['--profile'] ?? null,
    with: catalogWith,
    availableProfiles,
    // local/user scopes never plan the scaffold, so they never persist.
    appliedToScaffold: selectionRequested && scope === 'project',
  };
  if (selectionRequested) {
    const selection = resolveEccSelection(selectionCatalog, {
      profile: flags['--profile'] ?? 'core',
      with: catalogWith,
    });
    catalogSelection = {
      ...catalogSelection,
      profile: selection.profile,
      tiers: selection.tiers,
      counts: selection.counts,
      bytes: selection.bytes,
    };
  }

  // Total preflight, part 1: the scaffold plan. prepareInit preflights
  // every destination and throws PLAN_CONFLICT/INIT_CONFLICT before any
  // write; nothing in this flow has written yet.
  const prepared = scope === 'project'
    ? bootstrap.prepareInit({
      projectRoot, configRel, answers, personalSource: 'guided',
    }) : null;
  const ctxPreview = prepared ? {
    projectRoot,
    configPath: configRel,
    config: prepared.config,
    configDir: configDirOf(configRel),
  } : resolveContext({ project: projectRoot, config: configRel });
  const ecc = prepared ? prepared.ecc
    : eccLifecycleReport({ projectRoot, configPath: configRel,
        configDir: configDirOf(configRel) });
  const planEntries = prepared ? activationEntriesFromPrepared(prepared)
    : activationEntriesFromDisk(projectRoot, configRel);

  const detected = detectHostClis(KNOWN_HOSTS);
  const inventory = {
    projectRoot,
    config: existing ? {
      path: configRel, exists: true, hosts: [...existing.hosts],
      locale: existing.locale, methodology: existing.methodology,
    } : { path: configRel, exists: false },
    detectedHostClis: KNOWN_HOSTS.filter((h) => detected[h].found),
    selectedHosts: [...selectedHosts],
    ...(answers ? { scaffoldAnswers: answers } : {}),
    ecc: {
      warnings: eccWarnings(ecc),
      governedInstalled: ecc.governed.installed === true,
      installationStates: ecc.installation.states.length,
    },
  };

  // Surfaces: an explicit --surface wins for every host; interactive runs
  // ask per multi-variant host; otherwise the host preview fails closed
  // into the preflight error lists below (never a partial apply).
  const surfacesByHost = new Map();
  if (interactive && !surfaceFlag) {
    for (const host of selectedHosts) {
      const declared = declaredSurfacesFor(planEntries, host);
      if (declared.length === 0) continue;
      for (;;) {
        const reply = (await io.ask(t.guidedSurface(host, declared.join(', ')),
          declared[0])).trim();
        if (declared.includes(reply)) { surfacesByHost.set(host, reply); break; }
        io.stderr(t.guidedSurfaceInvalid);
      }
    }
  }
  const surfaceFor = (host) => surfacesByHost.get(host) ?? surfaceFlag ?? undefined;

  // Total preflight, part 2: per-host activation previews (read-only).
  // Conflicts are collected across ALL hosts before anything is written,
  // so a blocked host can never leave a half-applied wizard behind.
  // INVALID_ARGS preview failures (e.g. a missing --surface) are argv
  // problems, not destination conflicts: they are collected separately
  // in argvErrors and, outside user scope, re-thrown as-is on apply
  // instead of being aggregated into PLAN_CONFLICT (task 600 O-C).
  const conflicts = [];
  const argvErrors = [];
  const manualProposals = [];
  const hostPreviews = [];
  for (const host of selectedHosts) {
    let preview = null;
    let hostError = null;
    try {
      preview = prepareActivation(ctxPreview,
        { host, ...(surfaceFor(host) ? { surface: surfaceFor(host) } : {}) });
    } catch (e) {
      hostError = e;
      // Interactive fallback: a multi-variant host whose declared surfaces
      // the disk/prepared plan did not carry still gets its one question.
      const declared = /declared surfaces: ([^)]+)\)/
        .exec(String(e.message))?.[1]?.split(',').map((s) => s.trim()).filter(Boolean);
      if (interactive && !surfaceFlag && declared?.length) {
        for (;;) {
          const reply = (await io.ask(t.guidedSurface(host, declared.join(', ')),
            declared[0])).trim();
          if (declared.includes(reply)) { surfacesByHost.set(host, reply); break; }
          io.stderr(t.guidedSurfaceInvalid);
        }
        try {
          preview = prepareActivation(ctxPreview,
            { host, surface: surfacesByHost.get(host) });
          hostError = null;
        } catch (e2) { hostError = e2; }
      }
    }
    const hook = hookProfile === 'off' ? {
      profile: 'off', gate: 'none', activation: 'not-requested',
      materializes: false, destinations: {},
    } : eccHookProjection({ profile: hookProfile, host, consent: true });
    if (hookProfile !== 'off' && !hook.materializes) {
      if (hook.activation === 'manual') {
        manualProposals.push({
          host, destination: null, scopeClass: 'project',
          reason: 'manual gate proposal only: review '
            + `\`scopegrain host gate --project ${guidedShellArg(projectRoot)} --host ${host}\` `
            + 'and merge the fragment by hand under its own consent flow',
        });
      } else if (hook.activation === 'documented-only') {
        manualProposals.push({
          host, destination: null, scopeClass: 'project',
          reason: 'documented-only: this host declares no native gate '
            + 'surface (606); no hook artifact exists to install',
        });
      }
    }
    if (hostError) {
      if (hostError.code === 'INVALID_ARGS') {
        argvErrors.push({ host, error: hostError });
      } else {
        conflicts.push({ host, path: host,
          reason: `${hostError.code ?? 'INTERNAL'}: ${hostError.message}` });
      }
      if (scope === 'user') {
        // User scope delivers inventory/manual proposals only, so a
        // failed preview must not silently drop that host's global
        // proposals (task 600 O-B): harvest the skipped entries by
        // previewing each declared surface (the activation's own
        // classification, never a guessed destination). The original
        // error stays declared in argvErrors/conflicts and the host
        // preview below; retries that also fail add nothing.
        const seenProposal = new Set(manualProposals.map((m) =>
          `${m.host}\n${m.source ?? ''}\n${m.destination ?? ''}\n${m.reason ?? ''}`));
        for (const surface of declaredSurfacesFor(planEntries, host)) {
          let retry = null;
          try {
            retry = prepareActivation(ctxPreview, { host, surface });
          } catch { retry = null; }
          if (!retry) continue;
          for (const s of retry.skipped) {
            const proposal = {
              host, source: s.source ?? null,
              destination: s.destination ?? null,
              scopeClass: isHostHomeToken(s.destination) ? 'user' : 'project',
              reason: s.reason,
            };
            const key = `${proposal.host}\n${proposal.source ?? ''}\n`
              + `${proposal.destination ?? ''}\n${proposal.reason ?? ''}`;
            if (seenProposal.has(key)) continue;
            seenProposal.add(key);
            manualProposals.push(proposal);
          }
        }
      }
      hostPreviews.push({ host, surface: surfaceFor(host) ?? null, error: {
        code: hostError.code ?? 'INTERNAL', message: hostError.message,
      }, hook });
      continue;
    }
    const files = hookProfile === 'off'
      ? preview.files.filter((f) => !GUIDED_GATE_KINDS.has(f.kind))
      : preview.files;
    for (const f of files) {
      if (f.action === 'conflict') {
        conflicts.push({ host, path: f.rel,
          reason: f.reason ?? 'destination exists with different content' });
      }
    }
    for (const s of preview.skipped) {
      manualProposals.push({
        host, source: s.source ?? null, destination: s.destination ?? null,
        scopeClass: isHostHomeToken(s.destination) ? 'user' : 'project',
        reason: s.reason,
      });
    }
    hostPreviews.push({
      host,
      surface: surfaceFor(host) ?? null,
      supportTier: preview.supportTier,
      format: preview.format,
      counts: countActions(files),
      files,
      skipped: preview.skipped,
      warnings: preview.warnings,
      hook,
    });
  }
  // Scaffold and activation must never claim the same path with different
  // bytes. Identical bytes are a documented dedupe (the scaffold proposal
  // and the activation whole file render the same source, e.g. the
  // antigravity global-plugin instructions): the activation then lands as
  // a create-only noop after the scaffold write. Divergent bytes are a
  // total-preflight conflict, caught here before anything is written.
  if (prepared) {
    const scaffoldByRel = new Map(prepared.files.map((f) => [f.rel,
      Buffer.isBuffer(f.content) ? f.content : Buffer.from(f.content)]));
    for (const hp of hostPreviews) {
      if (hp.error) continue;
      let built;
      try {
        built = buildActivation(ctxPreview, { host: hp.host,
          ...(surfaceFor(hp.host) ? { surface: surfaceFor(hp.host) } : {}) });
      } catch { continue; }
      for (const f of built.applyable) {
        if (hookProfile === 'off' && GUIDED_GATE_KINDS.has(f.kind)) continue;
        const scaffoldBytes = scaffoldByRel.get(f.rel);
        if (!scaffoldBytes) continue;
        const incoming = Buffer.isBuffer(f.content)
          ? f.content : Buffer.from(f.content);
        if (!scaffoldBytes.equals(incoming)) {
          conflicts.push({ host: hp.host, path: f.rel,
            reason: 'destination planned with divergent bytes by both '
              + 'the init scaffold and host activation' });
        }
      }
    }
  }

  const notices = [
    scope === 'project'
      ? 'scope project: init scaffold (create-only) plus project-local host activation'
      : scope === 'local'
        ? 'scope local: existing project only; host activation refresh, init scaffold untouched'
        : 'scope user: inventory and manual global proposals only; the wizard writes nothing automatic in user scope',
    'global (user) destinations are manual proposals, never automatic writes',
    'hook profile never widens gate coverage; ECC hooks are never copied or executed',
    'the wizard never executes host CLIs and never installs host plugins',
    // Declared divergence from cmdInit (task 600 O-A): the guided apply
    // intentionally does not seed the structure index -- seeding stays
    // out so guided re-runs stay byte-identical. Say so in the output
    // instead of leaving the operator to discover a missing index.
    'guided apply does not seed the structure index; run '
      + `\`scopegrain structure refresh --project ${guidedShellArg(projectRoot)} --apply\` `
      + 'to seed it if wanted',
    ...(catalogSelection.requested
      ? [catalogSelection.appliedToScaffold
        ? 'catalog --profile/--with is persisted as catalog.selection and bounds the scaffold projection (task 750)'
        : 'catalog --profile/--with is inventory-only in this scope: no scaffold is planned, so the preset is not persisted']
      : []),
    ...(prepared?.personal
      ? [`personal onboarding answers are recorded as decisions at `
        + `${prepared.personal.destination} (${prepared.personal.action}) and `
        + `applied as config.personal + ${prepared.personal.policyDestination ?? 'policy/personal.json'} `
        + `(${prepared.personal.policyAction ?? 'unchanged'}); the record is append-only`]
      : []),
  ];
  const plan = {
    guided: true,
    scope,
    hookProfile,
    surface: surfaceFlag ?? null,
    inventory,
    notices,
    stackingProhibition: GUIDED_STACKING_NOTICE,
    catalogSelection,
    ...(prepared?.personal ? { personal: prepared.personal } : {}),
    scaffold: prepared ? {
      counts: countActions(prepared.files),
      files: prepared.files.map((f) => ({ path: f.rel, action: f.action })),
      directories: prepared.directories ?? [],
    } : {
      skipped: true,
      reason: `scope ${scope} never plans the init scaffold`,
    },
    hosts: hostPreviews,
    manualProposals,
    preflight: {
      ok: conflicts.length === 0 && argvErrors.length === 0,
      conflicts,
      argvErrors: argvErrors.map(({ host, error }) => ({
        host, code: error.code ?? 'INTERNAL', message: error.message,
      })),
    },
  };
  const failConflicts = (list = conflicts) => {
    const e = err('PLAN_CONFLICT',
      'guided setup preflight conflicts; nothing was written — reconcile '
      + 'each destination by hand, then re-run (re-runs are idempotent)');
    /** @type {any} */ (e).conflicts = list;
    return e;
  };

  let confirmed;
  if (interactive) {
    io.stdout(JSON.stringify({ mode: 'plan', ...plan }, null, 2));
    io.stderr(GUIDED_STACKING_NOTICE);
    io.stderr(`${manualProposals.length} manual proposal(s) are listed in `
      + 'the plan; global routes are never written automatically');
    // User scope writes nothing automatic, so local conflicts and
    // preview argv errors do not fail it: the manual proposals are
    // the deliverable and stay visible in the plan (task 600 O-B).
    // Project/local scopes fail closed before the confirmation gate.
    if (scope !== 'user') {
      if (argvErrors.length > 0) throw argvErrors[0].error;
      if (conflicts.length > 0) throw failConflicts();
    }
    const reply = await io.ask(t.guidedConfirm, 'no');
    confirmed = reply.trim().toLowerCase() === 'yes';
    if (!confirmed) return { mode: 'dry-run', applied: false, confirmed: false, ...plan };
  } else {
    // Same user-scope exemption as the interactive path (O-B): with
    // --apply the manual proposals survive in the manual-only result
    // instead of dying inside a PLAN_CONFLICT error payload, and the
    // local/preview failures stay declared in plan.preflight. For
    // project/local, an INVALID_ARGS preview error is re-thrown as-is
    // (exit 2, operator-fixable argv) ahead of the conflict aggregate.
    if (flags['--apply'] && scope !== 'user') {
      if (argvErrors.length > 0) throw argvErrors[0].error;
      if (conflicts.length > 0) throw failConflicts();
    }
    confirmed = flags['--apply'] === true;
    if (!confirmed) return { mode: 'dry-run', applied: false, confirmed: false, ...plan };
  }

  // Single confirmation passed. User scope stops here by contract: manual
  // proposals above are the deliverable, and no byte is written.
  if (scope === 'user') {
    return { mode: 'manual-only', applied: false, confirmed: true, writes: 0, ...plan };
  }

  const scaffoldResult = prepared
    ? bootstrap.applyPlan(projectRoot, prepared.files,
      { directories: prepared.directories }) : null;
  const ctxLive = resolveContext({ project: projectRoot, config: configRel });
  // The total preflight above ran against ctxPreview: on a fresh project that
  // context has no workspace snapshot, while ctxLive now sees the mounted
  // (possibly preset-bounded) catalog. Re-run the SAME per-host preflight
  // against the live context before any host byte is written; on failure the
  // scaffold is rolled back, so a confirmed apply is never half-applied and
  // the preflight total stays true.
  if (prepared) {
    const liveConflicts = [];
    const liveArgv = [];
    const scaffoldByRel = new Map(prepared.files.map((f) => [f.rel,
      Buffer.isBuffer(f.content) ? f.content : Buffer.from(f.content)]));
    for (const host of selectedHosts) {
      const opts = {
        host, ...(surfaceFor(host) ? { surface: surfaceFor(host) } : {}),
      };
      try {
        const preview = prepareActivation(ctxLive, opts);
        const previewFiles = hookProfile === 'off'
          ? preview.files.filter((f) => !GUIDED_GATE_KINDS.has(f.kind))
          : preview.files;
        for (const f of previewFiles) {
          if (f.action === 'conflict') {
            liveConflicts.push({ host, path: f.rel,
              reason: f.reason ?? 'destination exists with different content' });
          }
        }
        const built = buildActivation(ctxLive, opts);
        for (const f of built.applyable) {
          if (hookProfile === 'off' && GUIDED_GATE_KINDS.has(f.kind)) continue;
          const planned = scaffoldByRel.get(f.rel);
          if (planned === undefined) continue;
          const incoming = Buffer.isBuffer(f.content)
            ? f.content : Buffer.from(f.content);
          if (!planned.equals(incoming)) {
            liveConflicts.push({ host, path: f.rel,
              reason: 'destination planned with divergent bytes by both '
                + 'the init scaffold and host activation' });
          }
        }
      } catch (e) {
        if (e.code === 'INVALID_ARGS') liveArgv.push({ host, error: e });
        else liveConflicts.push({ host, path: host,
          reason: `${e.code ?? 'INTERNAL'}: ${e.message}` });
      }
    }
    if (liveArgv.length > 0 || liveConflicts.length > 0) {
      const rollback = bootstrap.rollbackPlan(
        projectRoot, scaffoldResult.files);
      if (liveArgv.length > 0) throw liveArgv[0].error;
      const e = failConflicts(liveConflicts);
      /** @type {any} */ (e).rollback = rollback;
      throw e;
    }
  }
  const hostResults = [];
  const errors = [];
  let createdTotal = scaffoldResult?.created ?? 0;
  for (const host of selectedHosts) {
    try {
      let result;
      if (hookProfile === 'off') {
        // Bounded apply: the 606 activation is filtered to non-gate kinds
        // and still published by bootstrap applyPlan (create-only, total
        // re-preflight inside), so `off` installs no gate artifact while
        // sharing/conflict semantics stay the activation contract.
        const built = buildActivation(ctxLive,
          { host, ...(surfaceFor(host) ? { surface: surfaceFor(host) } : {}) });
        const files = built.applyable
          .filter((f) => !GUIDED_GATE_KINDS.has(f.kind));
        const applied = bootstrap.applyPlan(projectRoot,
          files.map((f) => ({ rel: f.rel, content: f.content })));
        result = {
          host, applied: applied.created, files: applied.files,
          noop: applied.noop, skipped: built.skipped, warnings: built.warnings,
          readOnlyOmitted: built.readOnlyOmitted,
        };
      } else {
        result = applyActivation(ctxLive,
          { host, ...(surfaceFor(host) ? { surface: surfaceFor(host) } : {}) });
      }
      hostResults.push(result);
      createdTotal += result.applied ?? 0;
    } catch (e) {
      // A mid-apply failure (race after total preflight) is reported per
      // host, never converted into success. Create-only applies make the
      // re-run converge: already-written identical files are noop.
      errors.push({ host, code: e.code ?? 'INTERNAL', message: e.message });
      hostResults.push({ host, error: {
        code: e.code ?? 'INTERNAL', message: e.message,
      } });
    }
  }
  return {
    mode: 'applied',
    applied: createdTotal > 0,
    confirmed: true,
    createdTotal,
    scaffoldResult,
    hostResults,
    errors,
    ...plan,
    nextSteps: initNextSteps(),
  };
}

export async function cmdInit(flags, io) {
  const { prepareInit, applyPlan } = await import('../core/bootstrap.mjs');
  const { openInitSession, status: sessionStatus, discard: discardInitSession } = await import('../core/init-session.mjs');
  const projectRoot = resolveProjectRoot(
    requireFlag(flags, '--project'));
  if (flags['--answers'] && flags['--defaults']) {
    throw err('INVALID_ARGS',
      '--answers and --defaults are mutually exclusive');
  }
  if (flags['--all-hosts'] && !flags['--defaults']) {
    throw err('INVALID_ARGS',
      '--all-hosts requires --defaults (it widens the --defaults host '
      + 'selection; use --answers to choose hosts explicitly)');
  }
  if (flags['--guided'] === true) {
    return guidedSetup(flags, io, projectRoot);
  }
  if (flags['--scope'] !== undefined || flags['--hosts'] !== undefined
      || flags['--hook-profile'] !== undefined || flags['--surface'] !== undefined
      || flags['--personal'] === true) {
    throw err('INVALID_ARGS',
      '--scope/--hosts/--hook-profile/--surface/--personal require --guided');
  }
  if (flags['--repin'] === true) {
    if (flags['--answers'] || flags['--defaults']
        || flags['--profile'] !== undefined || flags['--with'] !== undefined) {
      throw err('INVALID_ARGS',
        '--repin re-derives nothing: it conflicts with '
        + '--answers/--defaults/--profile/--with');
    }
    const { repinDiscovery } = await import('../core/bootstrap.mjs');
    return repinDiscovery({
      projectRoot,
      configRel: flags['--config'],
      apply: flags['--apply'] === true,
    });
  }
  let answers;
  let configRel = resolveConfigPath(projectRoot, flags['--config']);
  const interactive = !flags['--answers'] && !flags['--defaults'];
  let existing = null;
  let session = null;
  // Whether this run created the session file (vs resuming a prior one):
  // a declined plan owes the tree a discard only for its own writes.
  let sessionCreated = false;
  if (interactive) {
    if (!io.isTTY) {
      throw err('INTERACTIVE_REQUIRED',
        'init without --answers requires a terminal; no implicit writes');
    }
    try {
      existing = loadConfig(projectRoot, configRel).config;
    } catch (e) {
      if (e.code !== 'CONFIG_NOT_FOUND') throw e;
    }
    // Resumable wizard: answers persist under <stateDir>/init-session.json
    // so an interrupted init resumes at the first unanswered question. A
    // session written against a different answers-schema fingerprint is
    // stale; resuming it is explicit opt-in, never implicit adoption.
    let opened = openInitSession({ projectRoot });
    session = opened.session;
    // The session file is created eagerly so mid-wizard interruption can
    // resume; a run that creates it owes the tree a discard if the plan is
    // declined ('cancel leaves no writes'), while a pre-existing session
    // belongs to an earlier run and is kept either way.
    sessionCreated = opened.created;
    if (sessionStatus(session).stale) {
      // The locale question has not run yet: fall back to the existing
      // config locale, then the user global, then English.
      let priorLocale = existing?.locale ?? null;
      if (priorLocale === null) {
        try {
          const { loadUserConfig } =
            await import('../core/user-config.mjs');
          priorLocale = loadUserConfig().config?.locale ?? null;
        } catch { priorLocale = null; }
      }
      const resume = await io.ask(
        (WIZARD_STRINGS[priorLocale] ?? WIZARD_STRINGS.en).resumeStale,
        'no');
      if (resume.trim().toLowerCase() === 'yes') {
        opened = openInitSession({ projectRoot }, { resumeStale: true });
        session = opened.session;
        sessionCreated = opened.created;
      } else {
        discardInitSession(session);
        opened = openInitSession({ projectRoot });
        session = opened.session;
        sessionCreated = opened.created;
      }
    }
    const got = await askInteractive(io, projectRoot, configRel, existing,
      session);
    answers = withCatalogFlags(got.answers, flags);
    configRel = got.configRel;
  } else if (flags['--defaults']) {
    answers = withCatalogFlags(await defaultAnswers(projectRoot, configRel,
      { allHosts: flags['--all-hosts'] === true }), flags);
  } else {
    answers = withCatalogFlags(readInputFile(flags['--answers'], 'answers file'),
      flags);
  }
  const prepared = prepareInit({ projectRoot, configRel, answers });
  if (interactive) {
    io.stdout(JSON.stringify({ mode: 'plan', ...planJson(prepared) }, null, 2));
    const confirm = await io.ask(
      (WIZARD_STRINGS[answers.locale] ?? WIZARD_STRINGS.en).confirmCreate,
      'no');
    if (confirm.trim().toLowerCase() !== 'yes') {
      // Declining the plan is an abort: drop the session this run created
      // (plus its now-empty stateDir dirs) so cancel leaves no writes.
      if (sessionCreated) discardInitSession(session);
      return { mode: 'dry-run', applied: false };
    }
    const result = applyPlan(projectRoot, prepared.files,
      { directories: prepared.directories });
    if (session !== null) discardInitSession(session);
    const structureIndex = await initStructureIndex(projectRoot);
    const nativeGateInstall = flags['--install-hooks']
      ? await nativeGateInstallation(projectRoot, configRel,
        prepared.config, true)
      : undefined;
    return appliedInitResult(result, {
      structureIndex,
      nativeGateOffers: prepared.nativeGateOffers ?? [],
      ...(nativeGateInstall ? { nativeGateInstall } : {}),
    });
  }
  // --defaults echoes the machine-chosen answers so the operator can audit
  // exactly what consent produced; --answers stays quiet (user-supplied).
  const extra = flags['--defaults'] ? { answers } : {};
  if (flags['--apply']) {
    const result = applyPlan(projectRoot, prepared.files,
      { directories: prepared.directories });
    const structureIndex = await initStructureIndex(projectRoot);
    const nativeGateInstall = flags['--install-hooks']
      ? await nativeGateInstallation(projectRoot, configRel,
        prepared.config, true)
      : undefined;
    return appliedInitResult(result, {
      ...extra,
      structureIndex,
      nativeGateOffers: prepared.nativeGateOffers ?? [],
      ...(nativeGateInstall ? { nativeGateInstall } : {}),
    });
  }
  const nativeGateInstall = flags['--install-hooks']
    ? await nativeGateInstallation(projectRoot, configRel,
      prepared.config, false)
    : undefined;
  return {
    mode: 'dry-run', applied: false, ...extra, ...planJson(prepared),
    ...(nativeGateInstall ? { nativeGateInstall } : {}),
  };
}
