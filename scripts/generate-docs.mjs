#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Generates the numeric public-surface inventory embedded in the bilingual
// documentation. The script is deliberately read-only for source data and
// writes only explicitly marked GENERATED blocks in owned documentation.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  extractApiRoutes,
  extractCliVerbs,
  extractMcpToolNames,
} from '../src/core/docs-cli-drift.mjs';
import { COMMAND_SPECS } from '../src/cli/surface.mjs';
import { ROUTES as API_ROUTE_OBJECTS } from '../src/api/server.mjs';
import { loadCatalog } from '../src/core/catalog.mjs';
import { KNOWN_HOSTS } from '../src/core/config.mjs';
import { HOST_SUPPORT_TIERS, HOST_SURFACE_SUPPORT_TIERS } from '../src/hosts/native.mjs';
import { GATE_HOSTS } from '../src/hosts/gate-proposal.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WIDTH = 92;

function usage() {
  return 'usage: node scripts/generate-docs.mjs [--check]';
}

function parseArgs(argv) {
  const check = argv.includes('--check');
  const unknown = argv.filter((arg) => arg !== '--check');
  if (unknown.length > 0) {
    throw new Error(`${usage()}; unknown argument(s): ${unknown.join(', ')}`);
  }
  return { check };
}

function readText(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function readJson(rel) {
  return JSON.parse(readText(rel));
}

function invariant(condition, message) {
  if (!condition) throw new Error(`docs generation invariant failed: ${message}`);
}

function sameMembers(a, b) {
  if (a.length !== b.length) return false;
  const aa = new Set(a);
  const bb = new Set(b);
  if (aa.size !== a.length || bb.size !== b.length) return false;
  for (const item of aa) if (!bb.has(item)) return false;
  return true;
}

// The MCP server keeps the tool descriptors inside createMCPTools(). A line
// scanner is intentionally strict: every descriptor must declare its name
// before its annotation, and the extracted set is cross-checked against the
// docs-cli-drift canonical extractor below. Malformed or reordered input
// fails closed instead of producing a confident but wrong inventory.
function extractMcpDispositions(source) {
  const start = source.indexOf('  const tools = [');
  // Anchor on the descriptor array's own closing bracket: the discovery
  // meta-tool lives after it (task 753) with its own annotations line, and
  // the returned array was renamed (tools -> visible) with profiles. A
  // missing block still fails closed below.
  const end = start < 0 ? -1 : source.indexOf('\n  ];', start);
  invariant(start >= 0 && end > start, 'cannot locate the MCP tools descriptor array');
  const body = source.slice(start, end);
  const tools = [];
  let pending = null;
  for (const line of body.split('\n')) {
    const name = /^\s*name:\s*'(scopegrain_\w+)',?\s*$/.exec(line);
    if (name) {
      invariant(pending === null, `MCP tool ${pending} has no annotation before ${name[1]}`);
      pending = name[1];
      continue;
    }
    const annotation = /^\s*annotations:\s*(READ_ONLY|READ_BACKEND|WRITE_LOCAL|WRITE_DISCARD),?\s*$/.exec(line);
    if (annotation) {
      invariant(pending !== null, `MCP annotation ${annotation[1]} has no pending tool name`);
      tools.push({ name: pending, disposition: annotation[1] });
      pending = null;
    }
  }
  invariant(pending === null, `MCP tool ${pending} has no annotation`);
  return tools;
}

function extractViewerViews(source) {
  const nav = source.search(/^const NAV\b\s*=\s*/m);
  const open = nav < 0 ? -1 : source.indexOf('[', nav);
  const end = open < 0 ? -1 : (() => {
    const candidates = ['\n] as const;', '\n];']
      .map((needle) => source.indexOf(needle, open))
      .filter((index) => index >= 0);
    return candidates.length > 0 ? Math.min(...candidates) : -1;
  })();
  invariant(nav >= 0 && open > nav && end > open, 'cannot locate viewer NAV array');
  const body = source.slice(open, end);
  const entries = [...body.matchAll(/\{\s*value:\s*'([^']+)'[^\n]*labelKey:\s*'([^']+)'/g)]
    .map((m) => ({ value: m[1], labelKey: m[2] }));
  invariant(entries.length > 0, 'viewer NAV array has no value/labelKey entries');
  invariant(new Set(entries.map((entry) => entry.value)).size === entries.length,
    'viewer NAV values contain duplicates');
  return entries;
}

function extractViewerLabels(source, views) {
  const enStart = source.indexOf('  en: {');
  const esStart = source.indexOf('  es: {');
  invariant(enStart >= 0 && esStart > enStart, 'cannot locate viewer i18n en/es dictionaries');
  const regions = {
    en: source.slice(enStart, esStart),
    es: source.slice(esStart),
  };
  return views.map((view) => {
    const labels = {};
    for (const locale of ['en', 'es']) {
      const key = view.labelKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const match = new RegExp(`'${key}':\\s*'([^']+)'`).exec(regions[locale]);
      invariant(match !== null, `viewer i18n missing ${locale} label ${view.labelKey}`);
      labels[locale] = match[1];
    }
    return { ...view, labels };
  });
}

function collectSurface() {
  const cliSource = readText('src/cli.mjs');
  const cliVerbs = extractCliVerbs(cliSource);
  invariant(cliVerbs !== null, 'cannot extract the CLI dispatch table');
  const specVerbs = Object.keys(COMMAND_SPECS);
  invariant(sameMembers(cliVerbs, specVerbs),
    'src/cli.mjs dispatch keys diverge from src/cli/surface.mjs COMMAND_SPECS');
  const cliFamilies = new Set(specVerbs.map((verb) => verb.split(' ')[0]));

  const apiSource = readText('src/api/server.mjs');
  const apiRoutes = extractApiRoutes(apiSource);
  invariant(apiRoutes !== null, 'cannot extract API routes');
  const directApiRoutes = API_ROUTE_OBJECTS.map((route) => `/${route.pattern.join('/')}`);
  invariant(sameMembers(apiRoutes, directApiRoutes),
    'src/api/server.mjs ROUTES export diverges from docs-cli-drift route extraction');
  const apiWriteRoutes = API_ROUTE_OBJECTS
    .filter((route) => typeof route.put === 'function')
    .map((route) => `/${route.pattern.join('/')}`);

  const mcpSource = readText('src/mcp/server.mjs');
  const canonicalNames = [...extractMcpToolNames(mcpSource)].sort();
  const mcpDescriptors = extractMcpDispositions(mcpSource);
  invariant(sameMembers(canonicalNames, mcpDescriptors.map((tool) => tool.name)),
    'MCP descriptor scanner diverges from docs-cli-drift tool extraction');
  const mcpGroups = {
    READ_ONLY: [], READ_BACKEND: [], WRITE_LOCAL: [], WRITE_DISCARD: [],
  };
  for (const tool of mcpDescriptors) mcpGroups[tool.disposition].push(tool.name);
  for (const names of Object.values(mcpGroups)) names.sort();

  const catalog = loadCatalog({ installRoot: ROOT, verifyResources: false });
  const kinds = {};
  const tiers = {};
  for (const entry of catalog.entries) {
    kinds[entry.kind] = (kinds[entry.kind] ?? 0) + 1;
    tiers[entry.tier] = (tiers[entry.tier] ?? 0) + 1;
  }
  invariant(Object.values(kinds).reduce((a, b) => a + b, 0) === catalog.entries.length,
    'catalog kind counts do not add up to the entry count');
  invariant(Object.values(tiers).reduce((a, b) => a + b, 0) === catalog.entries.length,
    'catalog tier counts do not add up to the entry count');

  const pkg = readJson('package.json');
  const viewerPkg = readJson('viewer/package.json');
  const reactRange = viewerPkg.dependencies?.react ?? '';
  const reactMajor = /(\d+)/.exec(reactRange)?.[1] ?? null;
  invariant(reactMajor !== null, 'cannot derive the viewer React major version');

  return {
    packageVersion: pkg.version,
    manifestVersion: readJson('resources/manifest.json').version,
    cli: {
      verbs: cliVerbs.length,
      families: cliFamilies.size,
    },
    api: {
      routes: apiRoutes,
      count: apiRoutes.length,
      writeRoutes: apiWriteRoutes,
      writeCount: apiWriteRoutes.length,
    },
    mcp: {
      total: canonicalNames.length,
      groups: mcpGroups,
      writers: mcpGroups.WRITE_LOCAL.length + mcpGroups.WRITE_DISCARD.length,
    },
    viewer: {
      views: extractViewerLabels(
        readText('viewer/src/lib/i18n.ts'),
        extractViewerViews(readText('viewer/src/App.tsx'))),
      reactMajor,
    },
    catalog: {
      entries: catalog.entries,
      entryCount: catalog.entries.length,
      aliases: catalog.aliases.length,
      kinds,
      tiers,
    },
    hosts: {
      known: [...KNOWN_HOSTS],
      supported: Object.keys(HOST_SUPPORT_TIERS)
        .filter((host) => KNOWN_HOSTS.includes(host) && HOST_SUPPORT_TIERS[host] === 'supported'),
      surfaceOverrides: Object.entries(HOST_SURFACE_SUPPORT_TIERS).flatMap(([host, surfaces]) => (
        Object.entries(surfaces).map(([surface, tier]) => ({ key: `${host}:${surface}`, tier }))
      )),
      gates: [...GATE_HOSTS],
    },
  };
}

function localizedList(items, locale, { code = false } = {}) {
  const shown = items.map((item) => (code ? `\`${item}\`` : item));
  if (shown.length <= 1) return shown.join('');
  const conjunction = locale === 'es' ? 'y' : 'and';
  return `${shown.slice(0, -1).join(', ')} ${conjunction} ${shown.at(-1)}`;
}

function wrapTokens(text) {
  const tokens = [];
  let token = '';
  let inCode = false;
  for (const char of text) {
    if (char === '`') inCode = !inCode;
    if (/\s/.test(char) && !inCode) {
      if (token !== '') {
        tokens.push(token);
        token = '';
      }
      continue;
    }
    token += char;
  }
  if (token !== '') tokens.push(token);
  return tokens;
}

function wrapWords(text, width = WIDTH) {
  const words = wrapTokens(text);
  const lines = [];
  let line = '';
  for (const word of words) {
    if (line === '') {
      line = word;
    } else if (line.length + 1 + word.length <= width) {
      line += ` ${word}`;
    } else {
      lines.push(line);
      line = word;
    }
  }
  if (line !== '') lines.push(line);
  return lines.join('\n');
}

function backtickList(items, width = WIDTH) {
  return wrapWords(items.map((item) => `\`${item}\``).join(', '), width);
}

function wrapDelimitedTokens(tokens, separator, width = WIDTH) {
  const trailing = separator.trimEnd();
  const atoms = tokens.map((token, index) => (
    index < tokens.length - 1 ? `${token}${trailing}` : token));
  const lines = [];
  let line = '';
  for (const atom of atoms) {
    const candidate = line === '' ? atom : `${line} ${atom}`;
    if (line !== '' && candidate.length > width) {
      lines.push(line);
      line = atom;
    } else {
      line = candidate;
    }
  }
  if (line !== '') lines.push(line);
  return lines.join('\n');
}

function renderReadmeVisibility(locale, d) {
  if (locale === 'es') {
    return `- **Visibilidad inmediata:** un visor web local\n`
      + `  (\`scopegrain view\`, ${d.viewer.views.length} vistas, ES/EN) y un servidor MCP de ${d.mcp.total} tools\n`
      + '  mantienen alineados a operadores y agentes sin salir del repositorio.';
  }
  return `- **Instant visibility:** a local web dashboard (\`scopegrain view\`,\n`
    + `  ${d.viewer.views.length} views, EN/ES) and a ${d.mcp.total}-tool MCP server keep human operators and agents\n`
    + '  aligned without leaving the repository.';
}

function renderReferenceState(locale, d) {
  const text = locale === 'es'
    ? `Catálogo detallado de superficies, subsistemas, comandos y garantías del harness. Estado de referencia: rama \`develop\`, \`scopegrain@${d.packageVersion}\`, catálogo \`${d.catalog.entryCount}\` entradas (\`manifest.json\` v\`${d.manifestVersion}\`, organizado físicamente por tiers \`core\`, \`advanced\` y \`experimental\`); la cifra vigente de la suite de tests se registra en [verification](internal/verification.md) (cambia con cada ejecución).`
    : `Detailed catalog of surfaces, subsystems, commands and guarantees of the harness. Reference state: \`develop\` branch, \`scopegrain@${d.packageVersion}\`, catalog \`${d.catalog.entryCount}\` entries (\`manifest.json\` v\`${d.manifestVersion}\`, physically organized into the \`core\`, \`advanced\` and \`experimental\` tiers); the current test-suite figure is recorded in [verification](../internal/en/verification.md) (it changes with every run).`;
  return wrapWords(text);
}

function renderApiWriteNote(locale, d) {
  const n = d.api.writeCount;
  if (locale === 'es') {
    if (n === 0) return 'sin endpoints PUT opt-in';
    if (n === 1) return '1 endpoint admite PUT opt-in';
    return `${n} endpoints admiten PUT opt-in`;
  }
  if (n === 0) return 'no opt-in PUT endpoints';
  if (n === 1) return '1 endpoint admits opt-in PUT';
  return `${n} endpoints admit opt-in PUT`;
}

function writeOptInFlags(locale, d) {
  const flags = [];
  if (d.api.writeRoutes.includes('/api/catalog/:kind/:id')) {
    flags.push('`--allow-write`');
  }
  if (d.api.writeRoutes.includes('/api/config')) {
    flags.push('`--allow-config-write`');
  }
  if (d.api.writeRoutes.includes('/api/data')) {
    flags.push('`--allow-data-write`');
  }
  if (d.api.writeRoutes.includes('/api/global-config')) {
    flags.push('`--allow-global-config-write`');
  }
  if (flags.length <= 1) return flags[0] ?? '';
  const sep = locale === 'es' ? ' o ' : ' or ';
  return `${flags.slice(0, -1).join(', ')}${sep}${flags[flags.length - 1]}`;
}

function renderApiWriteAccess(locale, d) {
  const n = d.api.writeCount;
  if (n === 0) {
    return locale === 'es' ? 'ningún endpoint admite PUT' : 'no endpoint admits PUT';
  }
  const flags = writeOptInFlags(locale, d);
  if (locale === 'es') {
    if (n === 1) return `1 endpoint admite PUT solo con el opt-in ${flags}`;
    return `${n} endpoints admiten PUT solo con el opt-in ${flags}`;
  }
  if (n === 1) return `1 endpoint admits PUT only with the ${flags} opt-in`;
  return `${n} endpoints admit PUT only with the ${flags} opt-in`;
}

function renderSurfaceRows(locale, d) {
  const ro = d.mcp.groups.READ_ONLY.length;
  const rb = d.mcp.groups.READ_BACKEND.length;
  const wl = d.mcp.groups.WRITE_LOCAL.length;
  const wd = d.mcp.groups.WRITE_DISCARD.length;
  if (locale === 'es') {
    return [
      '| Superficie | Inventario | Acceso |',
      '|---|---|---|',
      `| CLI \`bin/scopegrain.mjs\` | ${d.cli.verbs} subcomandos registrados en ${d.cli.families} familias del dispatcher, imports perezosos por comando | Humano y agente |`,
      `| MCP \`src/mcp/server.mjs\` | ${d.mcp.total} tools \`scopegrain_*\`: ${ro} \`READ_ONLY\` + ${rb} \`READ_BACKEND\` (\`openWorldHint\`, spawn del binario VantaDB enrolado) + ${d.mcp.writers} de escritura (${wl} \`WRITE_LOCAL\` + ${wd} \`WRITE_DISCARD\`) | Hosts MCP (stdio por defecto; mcp --http loopback opt-in) |`,
      `| API local \`src/api/server.mjs\` | ${d.api.count} rutas \`/api/*\` servidas por GET | Loopback-only; solo lectura por defecto — ${renderApiWriteAccess(locale, d)} |`,
      `| Visor \`viewer/\` (\`scopegrain view\`) | ${d.viewer.views.length} vistas React ${d.viewer.reactMajor} + TS + Vite + Tailwind | Solo lectura por defecto; editores opt-in de config (proyecto/global) y datos, humano |`,
      `| Catálogo \`resources/manifest.json\` | ${d.catalog.entryCount} entradas + ${d.catalog.aliases} aliases | Proyectable al proyecto |`,
    ].join('\n');
  }
  return [
    '| Surface | Inventory | Access |',
    '|---|---|---|',
    `| CLI \`bin/scopegrain.mjs\` | ${d.cli.verbs} registered subcommands across ${d.cli.families} dispatcher families, lazy per-command imports | Human and agent |`,
    `| MCP \`src/mcp/server.mjs\` | ${d.mcp.total} \`scopegrain_*\` tools: ${ro} \`READ_ONLY\` + ${rb} \`READ_BACKEND\` (\`openWorldHint\`, spawns the enrolled VantaDB binary) + ${d.mcp.writers} writers (${wl} \`WRITE_LOCAL\` + ${wd} \`WRITE_DISCARD\`) | MCP hosts (stdio by default; opt-in loopback mcp --http) |`,
    `| Local API \`src/api/server.mjs\` | ${d.api.count} routes \`/api/*\` served over GET | Loopback-only; read-only by default — ${renderApiWriteAccess(locale, d)} |`,
    `| Viewer \`viewer/\` (\`scopegrain view\`) | ${d.viewer.views.length} views, React ${d.viewer.reactMajor} + TS + Vite + Tailwind | Read-only by default; opt-in config (project/global) and data editors, human |`,
    `| Catalog \`resources/manifest.json\` | ${d.catalog.entryCount} entries + ${d.catalog.aliases} aliases | Projectable into the project |`,
  ].join('\n');
}

function renderHostSurface(locale, d) {
  const hosts = localizedList(d.hosts.known, locale);
  const supported = localizedList(d.hosts.supported, locale, { code: true });
  const gates = localizedList(d.hosts.gates, locale, { code: true });
  const overrides = localizedList(
    d.hosts.surfaceOverrides.map(({ key, tier }) => `${key}=${tier}`), locale, { code: true });
  const overrideSentence = d.hosts.surfaceOverrides.length > 0
    ? (locale === 'es'
      ? `Overrides de surface: ${overrides}.`
      : `Surface overrides: ${overrides}.`)
    : (locale === 'es'
      ? 'No hay overrides de surface declarados.'
      : 'No surface overrides are declared.');
  if (locale === 'es') {
    return `Fragmentos nativos por host+surface; ${d.hosts.known.length} hosts conocidos: ${hosts}. Cada destino declara \`activationMode: apply\\|merge\\|manual\` (el campo legado \`manualMerge\` se conserva deprecado); los merge targets (\`.mcp.json\`, \`.codex/config.toml\`, \`opencode.jsonc\`, \`.devin/config.json\`, \`.agents/mcp_config.json\`, \`.devin/mcp_config.json\`) son machine-local, gitignored y auditados por el check \`host-merge-targets\` de \`doctor\`. Proponer ≠ activar; solo destinos project-local. Tiers de soporte host-level: ${d.hosts.supported.length} hosts son \`supported\` (${supported}); el resto es \`experimental\`. ${overrideSentence} ${d.hosts.gates.length} hosts (${gates}) también pueden instalar artefactos hook-gate explícitos para tools de clase edición y —donde está cableado— de clase ejecución (OpenCode edit+exec; Devin/Antigravity solo edit)`;
  }
  return `Native fragments per host+surface; ${d.hosts.known.length} known hosts: ${hosts}. Every destination declares \`activationMode: apply\\|merge\\|manual\` (the legacy \`manualMerge\` field is retained, deprecated); merge targets (\`.mcp.json\`, \`.codex/config.toml\`, \`opencode.jsonc\`, \`.devin/config.json\`, \`.agents/mcp_config.json\`, \`.devin/mcp_config.json\`) are machine-local, gitignored and audited by \`doctor\`'s \`host-merge-targets\` check. Proposing ≠ activating; project-local destinations only. Host-level support tiers: ${d.hosts.supported.length} hosts are \`supported\` (${supported}); the rest are \`experimental\`. ${overrideSentence} ${d.hosts.gates.length} hosts (${gates}) can also install explicit hook-gate artifacts for edit-class and —where wired— exec-class tools (OpenCode edit+exec; Devin/Antigravity edit only)`;
}

function renderApiRoutes(d) {
  const names = d.api.routes.map((route, index) => {
    if (index === 0) return route;
    return route.startsWith('/api/') ? route.slice('/api/'.length) : route;
  });
  return wrapDelimitedTokens(names.map((name) => `\`${name}\``), ' · ');
}

function renderViewerList(locale, d) {
  return wrapDelimitedTokens(d.viewer.views.map((view) => view.labels[locale]), ' · ');
}

function orderedKeys(counts, preferred) {
  const known = preferred.filter((key) => Object.hasOwn(counts, key));
  const extra = Object.keys(counts).filter((key) => !preferred.includes(key)).sort();
  return [...known, ...extra];
}

function catalogKindLabel(kind) {
  return {
    skill: 'skills', rule: 'rules', command: 'commands', agent: 'agents',
    reference: 'references', prompt: 'prompts', profile: 'profiles', mcp: 'mcp',
  }[kind] ?? kind;
}

function renderCanonicalResources(locale, d) {
  const k = d.catalog.kinds;
  const t = d.catalog.tiers;
  const inventory = orderedKeys(k, [
    'skill', 'rule', 'command', 'agent', 'reference', 'prompt', 'profile', 'mcp',
  ]).map((kind) => `${k[kind]} ${catalogKindLabel(kind)}`).join(' · ');
  const tierParts = orderedKeys(t, ['core', 'advanced', 'experimental'])
    .map((tier) => `\`${tier}/\` = ${t[tier]}`);
  const tiers = localizedList(tierParts, locale);
  const text = locale === 'es'
    ? `Las entradas canónicas del manifest se organizan físicamente por tiers: ${tiers} recursos de catálogo; \`resources/i18n/\` contiene traducciones fuera de ese conteo. Inventario por tipo: ${inventory} = **${d.catalog.entryCount} entradas** + ${d.catalog.aliases} aliases. \`manifest.json\` v\`${d.manifestVersion}\` es el catálogo con snapshots SHA (\`catalog check\` verifica drift; byte-determinista, sin \`generatedAt\`); instalación via \`init\`/\`update\`, versionado opt-in por categoría. Las claves de perfil requeridas son \`skills\`/\`rules\`/\`references\`; \`mcps\` es opcional (gating de descriptores MCP por perfil — \`core\` declara \`mcp/scopegrain\`, que suplementa todo packet).`
    : `The manifest's canonical entries are physically organized by tier: ${tiers} catalog resources; \`resources/i18n/\` holds translations outside that count. Inventory by kind: ${inventory} = **${d.catalog.entryCount} entries** + ${d.catalog.aliases} aliases. \`manifest.json\` v\`${d.manifestVersion}\` is the catalog with SHA snapshots (\`catalog check\` verifies drift; byte-deterministic, no \`generatedAt\`); installation via \`init\`/\`update\`, opt-in versioning per category. Required profile keys are \`skills\`/\`rules\`/\`references\`; \`mcps\` is optional (per-profile MCP descriptor gating — \`core\` declares \`mcp/scopegrain\`, supplementing every packet).`;
  return wrapWords(text);
}

function renderCatalogInventory(locale, d) {
  const rows = Object.keys(d.catalog.kinds).sort()
    .map((kind) => `| \`${kind}\` | ${d.catalog.kinds[kind]} |`);
  if (locale === 'es') {
    return `El inventario del manifest activo (\`resources/manifest.json\` v\`${d.manifestVersion}\`)\n`
      + `contiene **${d.catalog.entryCount} entradas**:\n\n`
      + '| Tipo | Cantidad |\n'
      + '| --- | ---: |\n'
      + `${rows.join('\n')}\n\n`
      + `Hay **${d.catalog.aliases} aliases** declarados en el manifest. El conteo de entradas y el de\n`
      + 'aliases no son equivalentes.\n'
      + `Las ${d.catalog.kinds.skill ?? 0} skills activas no certifican las skills del archivo original.\n`
      + 'La fuente del catalogo es `resources/manifest.json`; las propuestas y\n'
      + 'snapshots no constituyen autorizacion para activar herramientas.';
  }
  return `The active manifest inventory (\`resources/manifest.json\` v\`${d.manifestVersion}\`)\n`
    + `contains **${d.catalog.entryCount} entries**:\n\n`
    + '| Type | Count |\n'
    + '| --- | ---: |\n'
    + `${rows.join('\n')}\n\n`
    + `There are **${d.catalog.aliases} aliases** declared in the manifest. The entry count and the\n`
    + 'alias count are not equivalent.\n'
    + `The ${d.catalog.kinds.skill ?? 0} active skills do not certify the skills of the original archive.\n`
    + 'The catalog source is `resources/manifest.json`; proposals and snapshots\n'
    + 'do not authorize tool activation.';
}

function renderCatalogRoles(locale, d) {
  const roles = d.catalog.entries.filter((entry) => entry.kind === 'agent').map((entry) => entry.id);
  const list = localizedList(roles, locale, { code: true });
  const text = locale === 'es'
    ? `Los ${roles.length} roles son ${list}. Son responsabilidades, no identidades autenticadas ni elecciones de modelo.`
    : `The ${roles.length} roles are ${list}. They are responsibilities, not authenticated identities or model choices.`;
  return wrapWords(text);
}

function renderCatalogProfiles(locale, d) {
  const profiles = d.catalog.entries.filter((entry) => entry.kind === 'profile').map((entry) => entry.id);
  const list = localizedList(profiles, locale, { code: true });
  const text = locale === 'es'
    ? `Los ${profiles.length} perfiles son ${list}. Los perfiles optativos no instalan stacks ni autorizan herramientas.`
    : `The ${profiles.length} profiles are ${list}. Optional profiles do not install stacks or authorize tools.`;
  return wrapWords(text);
}

function renderMcpInventory(locale, d) {
  const ro = d.mcp.groups.READ_ONLY;
  const rb = d.mcp.groups.READ_BACKEND;
  const wl = d.mcp.groups.WRITE_LOCAL;
  const wd = d.mcp.groups.WRITE_DISCARD;
  const text = locale === 'es'
    ? `El servidor MCP ofrece **${d.mcp.total} herramientas** estrictamente vinculadas al proyecto y configuracion seleccionados al iniciar: **${ro.length} de solo lectura local** (\`READ_ONLY\`: ${ro.map((x) => `\`${x}\``).join(', ')}), **${wl.length} que escriben estado local** bajo la misma disciplina CAS/lock que el CLI (\`WRITE_LOCAL\`: ${wl.map((x) => `\`${x}\``).join(', ')}), **${wd.length} de descarte** (\`WRITE_DISCARD\`: ${wd.map((x) => `\`${x}\``).join(', ')}; ambas con \`destructiveHint: true\` por sus semanticas de descarte) y **${rb.length} de lectura de backend** (\`READ_BACKEND\`: ${rb.map((x) => `\`${x}\``).join(', ')}) que lanzan el binario \`vantadb-server\` enrolado y llevan \`openWorldHint: true\`. \`scopegrain_next_task\` admite \`claimBy\`; \`scopegrain_task_suggest\` es una sugerencia declarativa de skills desde metadatos de tarea y nunca escribe \`task.skills\`.`
    : `The MCP server offers **${d.mcp.total} tools**, strictly bound to the project and configuration selected at startup: **${ro.length} local read-only** (\`READ_ONLY\`: ${ro.map((x) => `\`${x}\``).join(', ')}), **${wl.length} writing local state** under the same CAS/lock discipline as the CLI (\`WRITE_LOCAL\`: ${wl.map((x) => `\`${x}\``).join(', ')}), **${wd.length} discard tools** (\`WRITE_DISCARD\`: ${wd.map((x) => `\`${x}\``).join(', ')}; both carry \`destructiveHint: true\` because of their discard semantics), and **${rb.length} backend reads** (\`READ_BACKEND\`: ${rb.map((x) => `\`${x}\``).join(', ')}) that spawn the enrolled \`vantadb-server\` binary and carry \`openWorldHint: true\`. \`scopegrain_next_task\` accepts \`claimBy\`; \`scopegrain_task_suggest\` is a declarative skill suggestion from task metadata and never writes \`task.skills\`.`;
  return wrapWords(text);
}

function marker(name) {
  return {
    open: `<!-- GENERATED:${name} -->`,
    close: `<!-- /GENERATED:${name} -->`,
  };
}

function replaceBlock(text, name, content, { inline = false } = {}) {
  const { open, close } = marker(name);
  if (text.split(open).length !== 2 || text.split(close).length !== 2) {
    throw new Error(`generated block '${name}' must exist exactly once`);
  }
  const start = text.indexOf(open) + open.length;
  const end = text.indexOf(close, start);
  invariant(end > start, `generated block '${name}' is malformed`);
  const replacement = inline ? content : `\n${content}\n`;
  return `${text.slice(0, start)}${replacement}${text.slice(end)}`;
}

function updateReadme(text, locale, d) {
  let out = replaceBlock(text, 'readme-visibility', renderReadmeVisibility(locale, d));
  out = replaceBlock(out, 'readme-viewer-count', String(d.viewer.views.length), { inline: true });
  return out;
}

function updateCapabilityMap(text, locale, d) {
  let out = replaceBlock(text, 'reference-state', renderReferenceState(locale, d));
  out = replaceBlock(out, 'entry-surface-rows', renderSurfaceRows(locale, d));
  out = replaceBlock(out, 'host-surface', renderHostSurface(locale, d), { inline: true });
  out = replaceBlock(out, 'mcp-total-heading', String(d.mcp.total), { inline: true });
  out = replaceBlock(out, 'mcp-readonly-count', String(d.mcp.groups.READ_ONLY.length), { inline: true });
  out = replaceBlock(out, 'mcp-backend-count', String(d.mcp.groups.READ_BACKEND.length), { inline: true });
  out = replaceBlock(out, 'mcp-write-count', String(d.mcp.writers), { inline: true });
  out = replaceBlock(out, 'mcp-readonly-list', backtickList(
    d.mcp.groups.READ_ONLY.map((name) => name.slice('scopegrain_'.length))));
  out = replaceBlock(out, 'mcp-backend-list', backtickList(
    d.mcp.groups.READ_BACKEND.map((name) => name.slice('scopegrain_'.length))));
  out = replaceBlock(out, 'api-route-count', String(d.api.count), { inline: true });
  out = replaceBlock(out, 'api-write-note', renderApiWriteNote(locale, d), { inline: true });
  out = replaceBlock(out, 'api-route-list', renderApiRoutes(d));
  out = replaceBlock(out, 'viewer-count', String(d.viewer.views.length), { inline: true });
  out = replaceBlock(out, 'viewer-list', renderViewerList(locale, d));
  out = replaceBlock(out, 'canonical-resources', renderCanonicalResources(locale, d));
  return out;
}

function updateSystemReport(text, locale, d) {
  let out = replaceBlock(text, 'catalog-inventory', renderCatalogInventory(locale, d));
  out = replaceBlock(out, 'catalog-command-count', String(d.catalog.kinds.command ?? 0), { inline: true });
  out = replaceBlock(out, 'catalog-roles', renderCatalogRoles(locale, d));
  out = replaceBlock(out, 'catalog-profiles', renderCatalogProfiles(locale, d));
  out = replaceBlock(out, 'mcp-inventory', renderMcpInventory(locale, d));
  return out;
}

function targets(d) {
  return [
    ['README.md', (text) => updateReadme(text, 'es', d)],
    ['README.en.md', (text) => updateReadme(text, 'en', d)],
    ['docs/capability-map.md', (text) => updateCapabilityMap(text, 'es', d)],
    ['docs/en/capability-map.md', (text) => updateCapabilityMap(text, 'en', d)],
    ['docs/system-report.md', (text) => updateSystemReport(text, 'es', d)],
    ['docs/en/system-report.md', (text) => updateSystemReport(text, 'en', d)],
  ];
}

function renderDocument(before, update) {
  // Markdown in this repository is LF, but a Windows checkout may materialize
  // CRLF. Generate canonically with LF and then restore the document's dominant
  // line ending so --check is stable across the CI OS matrix instead of
  // reporting pure line-ending drift inside generated blocks.
  const crlfCount = (before.match(/\r\n/g) ?? []).length;
  const lfCount = (before.match(/(?<!\r)\n/g) ?? []).length;
  const eol = crlfCount > lfCount ? '\r\n' : '\n';
  const normalized = before.replace(/\r\n/g, '\n');
  const rendered = update(normalized);
  return eol === '\r\n' ? rendered.replace(/\n/g, '\r\n') : rendered;
}

function main() {
  const { check } = parseArgs(process.argv.slice(2));
  const surface = collectSurface();
  const changed = [];
  const outputs = [];
  // Render every target before writing anything: a missing marker or malformed
  // block in one document must not leave a half-updated bilingual set.
  for (const [rel, update] of targets(surface)) {
    const abs = path.join(ROOT, rel);
    const before = fs.readFileSync(abs, 'utf8');
    const after = renderDocument(before, update);
    outputs.push({ rel, abs, before, after });
    if (after !== before) changed.push(rel);
  }
  if (!check) {
    for (const output of outputs) {
      if (output.after !== output.before) fs.writeFileSync(output.abs, output.after, 'utf8');
    }
  }
  if (check) {
    if (changed.length > 0) {
      console.error(`generated documentation is stale: ${changed.join(', ')}`);
      process.exitCode = 1;
      return;
    }
    console.log('generated documentation is up to date');
    return;
  }
  console.log(changed.length === 0
    ? 'generated documentation already up to date'
    : `generated documentation updated: ${changed.join(', ')}`);
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
