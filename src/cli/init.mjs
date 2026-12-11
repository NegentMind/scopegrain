// SPDX-License-Identifier: Apache-2.0
import path from 'node:path';
import { err } from '../core/errors.mjs';
import { DEFAULT_PATH_PROPOSALS, KNOWN_HOSTS, PATH_KEYS, VERSIONING_KEYS, configDirOf, loadConfig, resolveConfigPath, validateMethodologyMode } from '../core/config.mjs';
import { resolveContext } from '../core/context.mjs';
import { resolveProjectRoot } from '../core/paths.mjs';
import { loadMethodologyPolicy } from '../core/policy.mjs';
import { detectHostClis } from '../core/host-cli.mjs';
import { readInputFile, requireFlag } from './args.mjs';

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
    },
    versioning: (key) => `Versionar ${key}? (yes/no)`,
    versioningInvalid: 'responda yes o no',
    invalidValue: 'Valor invalido',
    resumeStale: 'Sesion previa de init incompatible con el esquema actual; '
      + 'reanudar respuestas compatibles? (yes/no)',
    confirmCreate: 'Crear estos archivos? (yes/no)',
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
    },
    versioning: (key) => `Version ${key}? (yes/no)`,
    versioningInvalid: 'answer yes or no',
    invalidValue: 'Invalid value',
    resumeStale: 'Previous init session is incompatible with the current '
      + 'schema; resume compatible answers? (yes/no)',
    confirmCreate: 'Create these files? (yes/no)',
  },
};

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
  for (const key of PATH_KEYS) {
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
  return { answers, configRel };
}

function planJson(prepared) {
  return {
    files: prepared.files.map((f) => ({ path: f.rel, action: f.action })),
    discovery: {
      stacks: prepared.discovery.stacks,
      commands: prepared.discovery.commands,
      fingerprint: prepared.discovery.fingerprint,
    },
    methodology: prepared.config.methodology,
    nativeGateOffers: prepared.nativeGateOffers ?? [],
    warnings: [
      ...(prepared.warnings ?? []),
      ...(prepared.discovery.warnings ?? []),
    ],
  };
}

// Truthful apply reporting: `applied` reflects whether bytes were
// actually written, `files` lists only written destinations and `counts`
// mirrors the update verb's {create,noop,conflict} shape — a re-init that
// created nothing reports applied:false instead of listing the plan.
function appliedInitResult(result, extra = {}) {
  return {
    mode: 'applied',
    applied: result.created > 0,
    ...extra,
    ...result,
    counts: {
      create: result.created,
      noop: result.noop.length,
      conflict: 0,
    },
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
      PATH_KEYS.map((key) => [key, suggestions.paths[key].value])),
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
        applied: result.applied ?? [],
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
  if (flags['--repin'] === true) {
    if (flags['--answers'] || flags['--defaults']) {
      throw err('INVALID_ARGS',
        '--repin re-derives nothing: it conflicts with --answers/--defaults');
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
    answers = got.answers;
    configRel = got.configRel;
  } else if (flags['--defaults']) {
    answers = await defaultAnswers(projectRoot, configRel,
      { allHosts: flags['--all-hosts'] === true });
  } else {
    answers = readInputFile(flags['--answers'], 'answers file');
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
    const result = applyPlan(projectRoot, prepared.files);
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
    const result = applyPlan(projectRoot, prepared.files);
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
