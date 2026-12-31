// SPDX-License-Identifier: Apache-2.0
// Native host adapter PROPOSALS: thin bridge files projected under
// <configDir>/integrations/native/<host>/... mirroring the intended host
// target path. Everything here is a reviewable proposal â€” destination
// metadata never becomes a write outside the project workspace.
import path from 'node:path';
import { err } from '../core/errors.mjs';
import { decodeUtf8Strict, lstatOrNull, readFileLimited }
  from '../core/fsx.mjs';
import {
  catalogDestRel, getResource, INSTALL_ROOT, loadCatalog,
} from '../core/catalog.mjs';
import { ECC_TARGET_KINDS } from '../core/ecc-converter.mjs';
import { resolveInside, toCanonicalRelative } from '../core/paths.mjs';
import { KNOWN_HOSTS } from '../core/config.mjs';
import { loadLimits } from '../core/policy.mjs';
import {
  loadAgentRouting, resolveRoleModelLane,
} from '../core/agent-routing.mjs';
import { renderTemplate } from '../core/bootstrap.mjs';
import { wrapManaged } from '../core/managed-section.mjs';
import {
  loadEccHookProfileMatrix, renderGateArtifacts,
} from './gate-proposal.mjs';
import { ECC_BUNDLE_ID } from './ecc.mjs';
import {
  assertClaudeEccProjectionClean, buildClaudeEccProjection,
  claudeEccHookAdapter, claudeEccInstructions,
} from './claude-ecc.mjs';
import { renderCodexPlugin } from './codex.mjs';
import {
  deriveLaunch, renderOpencodeProjectConfig,
} from './render.mjs';
import { HOST_HOME_ROOTS } from './home.mjs';
import { decodeHostText, parseHostJson, stripBom } from './host-text.mjs';
import { MINIMAL_PROFILE_HOSTS, declaredAbsences } from './minimal-profile.mjs';
import {
  opencodeEccAdapter, opencodeEccInstructions,
} from './opencode-ecc.mjs';

const POLICY_REL = 'policy/native-adapters.json';
const TPL_RESOURCE = 'templates/hosts/native-resource.md';
const TPL_AGENT = 'templates/hosts/native-agent.md';

// Provenance stamp for generated host artifacts (spec-kit upstream C1):
// every projected file identifies the generator + version so a stale or
// hand-copied artifact is instantly diagnosable without re-rendering.
// Deterministic â€” no timestamps, version comes from the install package.
function harnessVersion(installRoot) {
  try {
    const l = readFileLimited(
      path.join(installRoot, 'package.json'), 64 * 1024);
    if (l.exceeded) return 'unknown';
    const doc = parseHostJson(l.content, 'MALFORMED', 'package.json');
    return typeof doc.version === 'string' && doc.version !== ''
      ? doc.version : 'unknown';
  } catch {
    return 'unknown';
  }
}

// Provisional hosts: admitted targets whose native format has NOT been
// verified against an in-repo spec (and which therefore have no
// policy/native-adapters.json block). They emit a minimal, clearly marked
// proposal - a JSON descriptor plus review instructions - never fabricated
// per-resource bridges. Every destination stays manualMerge; global host
// paths in the descriptor are documentation, never write targets.
const PROVISIONAL_HOSTS = {
  hermes: {
    mergeTarget: `${HOST_HOME_ROOTS.hermes}/config.yaml`,
    mergeKey: 'mcp_servers.scopegrain',
    skillsRoot: `${HOST_HOME_ROOTS.hermes}/skills/`,
    permissionScope: 'Provisional only: Hermes roots are global '
      + '(~/.hermes/) and are never written. No format, permission or '
      + 'discovery behavior is verified for this host.',
    sources: [
      'https://hermes-agent.nousresearch.com/docs/user-guide/configuration',
      'https://hermes-agent.nousresearch.com/docs/user-guide/features/mcp',
      'https://hermes-agent.nousresearch.com/docs/user-guide/features/skills',
      'https://hermes-agent.nousresearch.com/docs/reference/mcp-config-reference',
    ],
  },
};

// Host support tiers: machine-readable product support scope (ADR 0013,
// owner decision 2026-12-29). `supported` is reserved for the single
// primary supported host, OpenCode V2 (`opencode`, native pilot
// 2026-11-23 and later live checks - see docs/native-hosts.md).
// Every other KNOWN_HOSTS entry is `experimental` legacy: `generic` stays
// as the optional minimal adapter, and the remaining 15 hosts keep their
// projections for compatibility with no support or maintenance promise.
// Historical self-run pilots (devin 2026-11-17, antigravity app-cli
// 2026-11-19) remain recorded evidence, not a support tier. The tier is
// metadata for operators and consumers: it never changes activation
// behavior, permission scope or write authority. Every KNOWN_HOSTS entry
// is classified explicitly; the fallback for an unmapped host is
// conservative (`experimental`).
export const HOST_SUPPORT_TIERS = Object.freeze({
  // Legacy experimental (historical pilot evidence only; no support promised).
  devin: 'experimental',
  antigravity: 'experimental',
  // Single supported primary host.
  opencode: 'supported',
  claude: 'experimental',
  codex: 'experimental',
  copilot: 'experimental',
  cursor: 'experimental',
  hermes: 'experimental',
  generic: 'experimental',
  cline: 'experimental',
  roo: 'experimental',
  kilo: 'experimental',
  'gemini-cli': 'experimental',
  windsurf: 'experimental',
  zed: 'experimental',
  // Task 594: minimal-profile adapters with no native pilot yet.
  codebuddy: 'experimental',
  joycode: 'experimental',
});

// Surface-level overrides, keyed by host then by surface/variant selector.
// A host-level tier is the DEFAULT for every surface; an override replaces
// it for the named selector only. Antigravity is legacy experimental at
// host level (ADR 0013) and its IDE surface remains experimental; the map
// is retained as compatibility metadata for consumers of the precedence.
export const HOST_SURFACE_SUPPORT_TIERS = Object.freeze({
  antigravity: Object.freeze({ ide: 'experimental' }),
});

// Effective tier for a host and an optional surface/variant selector:
// the override when one is declared for that exact selector, the
// host-level tier otherwise. Unknown hosts resolve to `experimental`.
export function effectiveSupportTier(host, surface) {
  if (typeof surface === 'string' && surface !== '') {
    const override = HOST_SURFACE_SUPPORT_TIERS[host]?.[surface];
    if (override !== undefined) return override;
  }
  return HOST_SUPPORT_TIERS[host] ?? 'experimental';
}

// Antigravity reaches the same product through TWO configuration routes.
// This constant is the single declaration of the user-global one:
// - project-local: the roots in policy/native-adapters.json
//   (`.agents/...`), the only route host activation ever writes;
// - user-global: the Antigravity plugin tree under the user's
//   Gemini-family config dir; ECC's pinned plugin lives at
//   ~/.gemini/config/plugins/ecc with lifecycle hooks. Scopegrain never
//   writes it - it only renders manual steps - and the global route must
//   never restate a project root or duplicate the project's
//   `scopegrain-*` skill ids (that would shadow them at discovery time).
export const ANTIGRAVITY_GLOBAL_PLUGIN_ROOT = HOST_HOME_ROOTS.antigravityPlugin;

function antigravityGlobalInstructions(cfgPrefix) {
  return `# Antigravity - ruta global (plugin de usuario) y ruta project-local

Propuesta MANUAL de la ruta GLOBAL de Antigravity. El harness nunca escribe
fuera del proyecto: no crea, modifica ni fusiona nada en el directorio de
usuario ni en la configuracion global del host.

## Ruta project-local (la unica automatizada)

\`host activate --host antigravity --surface <app-cli|ide> --apply\` proyecta
las propuestas nativas bajo \`.agents/\` (skills, agentes de App/CLI, comandos)
y, para App/CLI, el MCP dedicado \`.agents/mcp_config.json\`, el hook del gate
\`.agents/hooks.json\` y su bridge \`.agents/scopegrain-gate-bridge.mjs\`.
Create-only: un destino existente e identico es noop; uno divergente es
CONFLICT y bloquea todo el apply.

## Ruta global (pasos manuales, nunca automatica)

Precedente ECC (inventario fijado): el plugin de Antigravity vive en el
directorio de usuario \`~/.gemini/config/plugins/ecc\`, con hooks de ciclo de
vida en su \`hooks.json\`. La raiz global propuesta para Scopegrain es
\`${ANTIGRAVITY_GLOBAL_PLUGIN_ROOT}\`.

1. Revisa lo generado en \`${cfgPrefix}integrations/native/antigravity/\` antes
   de copiar nada.
2. Crea el directorio del plugin a mano y copia solo lo revisado. NO
   dupliques ids de skill \`scopegrain-*\` ya proyectados por la ruta
   project-local: esa ruta es la canonica y un id repetido se sombrea en el
   descubrimiento (colision).
3. Manten los hooks de ciclo de vida del plugin en su archivo global propio.
   No fusiones la clave \`scopegrain-gate\` del gate project-local alli, ni
   copies hooks globales a \`.agents/hooks.json\`: ese archivo es compartido y
   create-only, y un merge a mano puede desactivar el gate en silencio.
4. No ejecutes instaladores, scripts ni hooks de ECC durante la copia; el
   contenido importado no es de confianza hasta revisarlo.
5. Regenera esta propuesta tras reubicar el proyecto o la instalacion.
`;
}

// Copilot reads several roots per surface. This note is appended INSIDE the
// managed copilot-instructions entrypoint (never a host write by itself): it
// declares which roots the adapter writes and which ones stay documented-only
// so the operator does not double-project the same ids into two roots, where
// discovery would shadow one copy with the other.
function copilotRootsNote() {
  return `
## Copilot host roots

- Skills: \`.agents/skills\` is the shared root (codex and antigravity declare
  it too) and the only skill root this harness writes. \`.github/skills\` is
  also documented by Copilot but is intentionally NOT written here: the same
  namespaced ids in two roots would shadow each other at discovery time.
  Skill content discovered under \`.agents/skills\` comes from the declared
  catalog/clone through the converter - raw clone files are never projected
  into a host root.
- Custom agents: \`.github/agents/<name>.md\`.
- Reusable prompts: \`.github/prompts/<name>.prompt.md\`, invoked as
  \`/<name>\`. Enable them with the workspace setting \`chat.promptFiles\`;
  \`.vscode/settings.json\` is user-owned, so the merge is disclosed and
  performed by hand, never written by this harness.
- MCP: merge \`servers.scopegrain\` into \`.vscode/mcp.json\` by hand.
`;
}

function provisionalInstructions(host, cfgPrefix) {
  const spec = PROVISIONAL_HOSTS[host];
  const srcs = spec.sources.map((s) => `- ${s}`).join('\n');
  return `# ${host} - provisional integration proposal

Status: PROVISIONAL and unverified. This host is an approved target but
its native format has not been verified against an in-repo specification.
Treat every path, key and behavior below as a proposal pending owner
review; nothing here certifies host behavior.

## Generated artifacts

- \`${cfgPrefix}integrations/native/${host}/${host}-proposal.json\` -
  machine-readable descriptor of this proposal.
- \`${cfgPrefix}integrations/${host}-mcp.json\` - machine-local MCP
  fragment whose \`fragment.mcp_servers\` subtree mirrors the documented
  \`mcp_servers:\` shape. Strict JSON is valid YAML 1.2, so the subtree
  can be reviewed as either.

## Manual activation (owner only)

1. Review both generated files; confirm the machine-local absolute paths
   are still current.
2. Manually merge the fragment subtree under \`mcp_servers:\` into
   \`${spec.mergeTarget}\` (key \`${spec.mergeKey}\`), or use the host's
   own configuration commands. Set \`enabled: true\` only after review.
3. Host skills live under \`${spec.skillsRoot}\` - a GLOBAL root. The
   harness never writes global host configuration; copy reviewed content
   manually if desired, or keep canonical resources inside the config
   directory of this project.

## Sources consulted (not verified against a live install)

${srcs}

A separate native pilot remains required, exactly as for every host.
`;
}

// Minimal-profile hosts (task 590): the profile, every absent surface and
// the never-written host settings file, as a review document. No resource
// bridge is fabricated - the host has no verified project-level format for
// one.
function minimalProfileInstructions(host, cfgPrefix) {
  const spec = MINIMAL_PROFILE_HOSTS[host];
  const absent = declaredAbsences(host);
  const rows = Object.entries(spec.surfaces)
    .map(([k, v]) => `- \`${k}\`: \`${v}\``).join('\n');
  const srcs = spec.sources.map((s) => `- ${s}`).join('\n');
  const eccSection = spec.eccRoot === null
    ? `Este host no aparece en el censo de raices host-ocultas de ECC (597):
no hay raiz ECC que proyectar ni reconciliar, y ningun byte ECC entra.
`
    : `\`${spec.eccRoot}\` (${spec.eccFiles} fichero(s); veredicto \`${spec.eccVerdict}\`
en la tabla 597 de raices host-ocultas): ${spec.projection}
`;
  const settingsSection = spec.settingsFile === null
    ? `No hay fichero de settings verificado para ${host} en este
repositorio: no se nombra ninguno y nada del host se escribe.
`
    : `\`${spec.settingsFile}\` es politica del host (permisos de herramientas
del agente): nunca se copia, fusiona ni escribe.
`;
  return `# ${host} - perfil minimo (propuesta)

Perfil minimo por defecto: ninguna superficie ausente se fabrica. El
descriptor machine-readable vive en
\`${cfgPrefix}integrations/native/${host}/${host}-proposal.json\`.

## Superficies declaradas

${rows}

Ausentes declaradas: ${absent.map((a) => `\`${a}\``).join(', ')}. En
particular no existe artefacto de hook nativo ni comando de gate para este
host: la fila \`documented-only\` de \`policy/ecc-hook-profiles.json\` lo
declara (sin \`gateArtifacts\`, sin destinos y \`command: null\`).

## Raiz ECC

${eccSection}
${settingsSection}
## Activacion

\`host activate --host ${host} --apply\` solo materializa esta propuesta
dentro de \`${cfgPrefix}integrations/native/${host}/\` (create-only: un destino
identico es noop; uno divergente es CONFLICT y bloquea todo el apply).
Ninguna ruta global se toca.

## Fuentes consultadas (no verificadas contra una instalacion viva)

${srcs}

Un piloto nativo sigue siendo necesario antes de cualquier graduacion.
`;
}

function minimalProfileDescriptor(host, version) {
  const spec = MINIMAL_PROFILE_HOSTS[host];
  return JSON.stringify({
    format: 'minimal-profile',
    profile: spec.profile,
    verified: false,
    host,
    generatedBy: `scopegrain v${version}`,
    eccRoot: spec.eccRoot,
    settingsFile: spec.settingsFile,
    settingsPolicy: spec.settingsPolicy,
    surfaces: { ...spec.surfaces },
    declaredAbsent: declaredAbsences(host),
    permissionScope: spec.permissionScope,
    sources: [...spec.sources],
    note: 'Review document only. '
      + (spec.settingsFile === null
        ? 'No settings file is verified for this host, so none is named or '
        : `The settings file (${spec.settingsFile}) is host policy and `)
      + 'never copied, merged or written; no hook artifact, gate command, '
      + 'skill, command, agent or MCP server is proposed for an absent '
      + 'surface.',
  }, null, 2) + '\n';
}

export function loadNativePolicy({ installRoot = INSTALL_ROOT } = {}) {
  const abs = resolveInside(installRoot, POLICY_REL, 'native policy');
  const st = lstatOrNull(abs);
  if (!st || st.isSymbolicLink() || !st.isFile()) {
    throw err('POLICY_MALFORMED', 'policy/native-adapters.json missing');
  }
  const limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
  if (limited.exceeded) {
    throw err('POLICY_MALFORMED', 'native policy exceeds document limit');
  }
  const text = decodeHostText(
    limited.content, 'POLICY_MALFORMED', 'native adapters policy');
  let p;
  try {
    p = JSON.parse(text);
  } catch {
    throw err('POLICY_MALFORMED', 'native adapters policy is not valid JSON');
  }
  validateNativePolicy(p);
  return p;
}

const POLICY_KEYS = new Set([
  'schemaVersion', 'namespace', 'activation', 'writeHostRoots',
  'installHooks', 'installPlugins', 'readOnlyAgentIds', 'hosts',
]);
const HOST_KEYS = new Set([
  'skillRoot', 'commandRoot', 'commandFormat', 'agentRoot', 'agentFormat',
  'commandFrontmatter', 'agentFrontmatter', 'readOnlyAgentFrontmatter',
  'invocation', 'permissionScope', 'sources',
]);
const CMD_FORMATS = new Set(['skill', 'markdown', 'toml']);
const AGENT_FORMATS = new Set(['markdown', 'toml-with-declarations']);
const FORBIDDEN_SEGMENT = new Set(['.git', 'node_modules', 'legacy']);
const HTTPS_URL = /^https:\/\/[^\s]+$/;
const bad = (msg) => err('POLICY_MALFORMED', `native policy: ${msg}`);

// Canonical relative dir via the shared normalizer: rejects absolute,
// traversal, double-slash, dot-prefixed paths; the value must be a
// non-root relative dir whose FIRST segment is not forbidden. '.opencode'
// is allowed (documented native proposal destination).
function assertCanonicalRoot(value, label) {
  if (typeof value !== 'string' || value === '' || value === '.'
      || value.endsWith('/')) {
    throw bad(`${label} must be a non-root canonical relative dir`);
  }
  let rel;
  try {
    rel = toCanonicalRelative(value, label);
  } catch {
    throw bad(`${label} is not a canonical relative path: '${value}'`);
  }
  if (rel !== value) {
    throw bad(`${label} must be canonical (got '${value}', normalized '${rel}')`);
  }
  for (const seg of rel.split('/')) {
    if (FORBIDDEN_SEGMENT.has(seg.toLowerCase())) {
      throw bad(`${label} contains forbidden segment '${seg}'`);
    }
  }
  return rel;
}

function validateNativePolicy(p) {
  if (p === null || typeof p !== 'object' || Array.isArray(p)) {
    throw bad('root must be an object');
  }
  for (const k of Object.keys(p)) {
    if (!POLICY_KEYS.has(k)) throw bad(`unknown key '${k}'`);
  }
  for (const k of POLICY_KEYS) {
    if (!(k in p)) throw bad(`missing required key '${k}'`);
  }
  if (p.schemaVersion !== 1) throw bad('schemaVersion must be 1');
  // lowercase alnum segments joined by single hyphens + trailing hyphen;
  // '--' disallowed by the segment pattern.
  if (typeof p.namespace !== 'string'
      || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*-$/.test(p.namespace)) {
    throw bad('namespace must start with a letter and end in one hyphen');
  }
  if (p.activation !== 'manual-review-only') {
    throw bad("activation must be 'manual-review-only'");
  }
  for (const f of ['writeHostRoots', 'installHooks', 'installPlugins']) {
    if (p[f] !== false) throw bad(`${f} must be exactly false`);
  }
  if (!Array.isArray(p.readOnlyAgentIds) || p.readOnlyAgentIds.length === 0
      || !p.readOnlyAgentIds.every((x) => typeof x === 'string' && x !== '')
      || new Set(p.readOnlyAgentIds).size !== p.readOnlyAgentIds.length) {
    throw bad('readOnlyAgentIds must be unique non-empty strings');
  }
  const knownHosts = new Set(KNOWN_HOSTS);
  if (p.hosts === null || typeof p.hosts !== 'object' || Array.isArray(p.hosts)
      || Object.keys(p.hosts).length === 0) {
    throw bad('hosts must be a non-empty object');
  }
  for (const [name, h] of Object.entries(p.hosts)) {
    if (!knownHosts.has(name)) throw bad(`unknown host '${name}'`);
    if (h === null || typeof h !== 'object' || Array.isArray(h)) {
      throw bad(`hosts.${name} must be an object`);
    }
    for (const k of Object.keys(h)) {
      if (!HOST_KEYS.has(k)) throw bad(`hosts.${name} unknown key '${k}'`);
    }
    if (!CMD_FORMATS.has(h.commandFormat)) {
      throw bad(`hosts.${name}.commandFormat must be skill|markdown|toml`);
    }
    if (h.commandFormat !== 'skill' && typeof h.commandRoot !== 'string') {
      throw bad(`hosts.${name}.commandRoot required for `
        + `${h.commandFormat} commands`);
    }
    assertCanonicalRoot(h.skillRoot, `hosts.${name}.skillRoot`);
    // agentRoot is OPTIONAL: hosts without a documented markdown agent
    // surface omit it and emit no agent bridges (the alternative â€” a
    // fabricated root â€” is worse than structural absence, which parity
    // already classifies as a documented host limitation).
    if (h.agentRoot !== undefined) {
      assertCanonicalRoot(h.agentRoot, `hosts.${name}.agentRoot`);
      if (!AGENT_FORMATS.has(h.agentFormat)) {
        throw bad(`hosts.${name}.agentFormat must be markdown`
          + '|toml-with-declarations');
      }
    } else if (h.agentFormat !== undefined) {
      throw bad(`hosts.${name}.agentFormat requires agentRoot`);
    }
    if (h.commandFormat !== 'skill') {
      assertCanonicalRoot(h.commandRoot, `hosts.${name}.commandRoot`);
    }
    for (const tk of ['invocation', 'permissionScope']) {
      if (typeof h[tk] !== 'string' || h[tk] === '') {
        throw bad(`hosts.${name}.${tk} must be a non-empty string`);
      }
    }
    for (const fk of ['commandFrontmatter', 'agentFrontmatter',
      'readOnlyAgentFrontmatter']) {
      if (h[fk] !== undefined && typeof h[fk] !== 'string') {
        throw bad(`hosts.${name}.${fk} must be a string`);
      }
    }
    if (!Array.isArray(h.sources) || h.sources.length === 0
        || !h.sources.every((s) => typeof s === 'string' && HTTPS_URL.test(s))
        || new Set(h.sources).size !== h.sources.length) {
      throw bad(`hosts.${name}.sources must be unique https URLs`);
    }
  }
}

function readTemplate(installRoot, rel) {
  const abs = resolveInside(installRoot, rel, `native template ${rel}`);
  const st = lstatOrNull(abs);
  if (!st || st.isSymbolicLink() || !st.isFile()) {
    throw err('TEMPLATE_MISSING', `native template missing: ${rel}`);
  }
  const limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
  if (limited.exceeded) {
    throw err('TEMPLATE_MISSING', `native template too large: ${rel}`);
  }
  return limited.content;
}

// One complete YAML header: declared scalars (JSON.stringify keeps colons/
// newlines/quotes safe) plus the host's raw frontmatter lines, all INSIDE
// the --- fence so permissions are never rendered as body text.
const frontmatter = (pairs, extras = '') =>
  `---\n${pairs.map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join('\n')}\n${extras}---\n\n`;

// Canonical skill/command/agent/prompt resources carry their own flat
// 'description' scalar (the richer 'Use when...' text); the file
// frontmatter is the single source and the manifest mirrors it (task
// 258: 57 of the 90 frontmatter-bearing entries had drifted and the
// bridges silently preferred the file text for skill/command while
// agents were emitted from the manifest). Drift is now a typed error
// at projection time â€” never a silent preference for either text. The
// manifest stays the source for every other kind and metadata field,
// and for frontmatter-bearing files that carry no description scalar
// (flat fixtures/bundles) or cannot be read through the catalog's own
// containment/integrity checks.
const FENCE = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const DESC_LINE = /^description:[ \t]*(\S.*)?$/;
const BLOCK_SCALAR = /^[>|][+-]?$/;

// Flat top-level 'description' scalar from a leading --- fence, or
// undefined when the document does not carry one (no fence, nested or
// block-scalar value, unparseable quote). Quoted scalars are unquoted;
// anything else is taken verbatim.
function frontmatterDescription(text) {
  // A Windows-authored file may open with a UTF-8 BOM before the fence;
  // CRLF inside the fence is already handled by FENCE and the line split.
  const m = FENCE.exec(stripBom(text));
  if (!m) return undefined;
  for (const line of m[1].split(/\r?\n/)) {
    const kv = DESC_LINE.exec(line);
    if (!kv) continue;
    const raw = (kv[1] ?? '').trim();
    if (raw === '' || BLOCK_SCALAR.test(raw)) return undefined;
    const q = raw[0];
    if (raw.length >= 2 && (q === '"' || q === "'") && raw.endsWith(q)) {
      if (q === "'") return raw.slice(1, -1).replace(/''/g, "'");
      try {
        const v = JSON.parse(raw);
        return typeof v === 'string' && v !== '' ? v : undefined;
      } catch {
        return undefined;
      }
    }
    return raw;
  }
  return undefined;
}

// The resource file's own frontmatter description â€” the canonical
// text the manifest must mirror â€” or the manifest text when the file
// carries no description scalar (or cannot be read through the
// catalog's own containment/integrity checks). Both texts present but
// different is CATALOG_DESCRIPTION_MISMATCH, never a silent fallback
// to either side (task 258).
function canonicalDescription(catalog, e, verifiedDirs = null) {
  let fm;
  try {
    const { content } = getResource(e.kind, e.id, {
      catalog,
      ...(verifiedDirs === null ? {} : { verifiedDirs }),
    });
    const text = decodeUtf8Strict(content, 'CATALOG_MALFORMED',
      `catalog resource ${e.kind}/${e.id}`);
    fm = frontmatterDescription(text);
  } catch {
    return e.description;
  }
  if (fm === undefined) return e.description;
  if (fm !== e.description) {
    throw err('CATALOG_DESCRIPTION_MISMATCH',
      `${e.kind}/${e.id} manifest description differs from the canonical `
      + `frontmatter description in ${e.path}; align the manifest `
      + `description to the file text (frontmatter is the source)`);
  }
  return fm;
}

function nativeName(policy, id) {
  const name = `${policy.namespace}${id.toLowerCase()}`;
  if (name.length > 64 || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(name)) {
    throw err('POLICY_MALFORMED',
      `native name '${name}' invalid (lower-alnum single-hyphen, <=64)`);
  }
  return name;
}

// Closed loader for policy/native-variants.json (lead-authored data).
export function loadNativeVariants({ installRoot = INSTALL_ROOT } = {}) {
  const abs = path.join(installRoot, 'policy/native-variants.json');
  const st = lstatOrNull(abs);
  // REQUIRED: a variant-bearing installation must ship the file; silently
  // falling back to base policy would emit empty permissions.
  if (!st) {
    throw err('POLICY_MALFORMED', 'policy/native-variants.json is required');
  }
  if (!st.isFile() || st.isSymbolicLink()) {
    throw err('POLICY_MALFORMED', 'native-variants.json is not a regular file');
  }
  const limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
  if (limited.exceeded) {
    throw err('POLICY_MALFORMED', 'native-variants.json exceeds document limit');
  }
  const text = decodeHostText(
    limited.content, 'POLICY_MALFORMED', 'native-variants.json');
  let v;
  try {
    v = JSON.parse(text);
  } catch {
    throw err('POLICY_MALFORMED', 'native-variants.json is not valid JSON');
  }
  const SURFACES = new Set(['app', 'cli', 'ide']);
  const ROOT_KEYS = new Set(['schemaVersion', 'hosts']);
  const VARIANT_KEYS = new Set(['id', 'surfaces', 'selectionRequired',
    'emitAgents', 'agentFrontmatter', 'readOnlyAgentFrontmatter',
    'readOnlyMcpDeny', 'compatibility', 'modelSelection', 'permissionScope',
    'sources']);
  const MCP_DENY_ACTION_RE = /^[a-z][a-z0-9_]{1,63}$/;
  if (v === null || typeof v !== 'object' || Array.isArray(v)
      || v.schemaVersion !== 1
      || v.hosts === null || typeof v.hosts !== 'object'
      || Array.isArray(v.hosts)) {
    throw err('POLICY_MALFORMED', 'native-variants.json is malformed');
  }
  for (const k of Object.keys(v)) {
    if (!ROOT_KEYS.has(k)) {
      throw err('POLICY_MALFORMED', `variants root has unknown key '${k}'`);
    }
  }
  for (const [host, list] of Object.entries(v.hosts)) {
    if (!KNOWN_HOSTS.includes(host)) {
      throw err('POLICY_MALFORMED', `variants host '${host}' unknown`);
    }
    if (!Array.isArray(list) || list.length === 0) {
      throw err('POLICY_MALFORMED',
        `variants.${host} must be a non-empty array`);
    }
    const seen = new Set();
    for (const va of list) {
      if (va === null || typeof va !== 'object' || Array.isArray(va)) {
        throw err('POLICY_MALFORMED', `variants.${host} entry not an object`);
      }
      for (const k of Object.keys(va)) {
        if (!VARIANT_KEYS.has(k)) {
          throw err('POLICY_MALFORMED',
            `variants.${host} has unknown key '${k}'`);
        }
      }
      const lid = typeof va.id === 'string' ? va.id.toLowerCase() : '';
      if (!/^[a-z0-9][a-z0-9-]*$/.test(lid) || va.id !== lid
          || seen.has(lid)) {
        throw err('POLICY_MALFORMED',
          `variants.${host} id '${va.id}' unsafe or duplicated`);
      }
      seen.add(lid);
      if (!Array.isArray(va.surfaces) || va.surfaces.length === 0) {
        throw err('POLICY_MALFORMED',
          `variants.${host}.${va.id}.surfaces must be a non-empty array`);
      }
      const sset = new Set(va.surfaces.map((s) =>
        typeof s === 'string' ? s.toLowerCase() : ''));
      if (sset.size !== va.surfaces.length
          || !va.surfaces.every((s) => SURFACES.has(s))
          || (typeof va.selectionRequired !== 'boolean'
            || (list.length > 1 && va.selectionRequired !== true))
          || typeof va.emitAgents !== 'boolean'
          || typeof va.agentFrontmatter !== 'string'
          || typeof va.readOnlyAgentFrontmatter !== 'string'
          || va.compatibility !== 'documented-only'
          || va.modelSelection !== 'host-policy'
          || typeof va.permissionScope !== 'string'
          || va.permissionScope === '') {
        throw err('POLICY_MALFORMED',
          `variants.${host}.${va.id} shape invalid`);
      }
      // Optional exact MCP action denies rendered into the read-only agent
      // frontmatter after the base rules (last matching rule wins in the
      // OpenCode V2 permission list). Closed shape: unique bounded action
      // names only, never wildcards or host interpolation.
      if (va.readOnlyMcpDeny !== undefined) {
        if (!Array.isArray(va.readOnlyMcpDeny)
            || va.readOnlyMcpDeny.length === 0
            || va.readOnlyMcpDeny.length > 128
            || !va.readOnlyMcpDeny.every((a) => typeof a === 'string'
              && MCP_DENY_ACTION_RE.test(a))
            || new Set(va.readOnlyMcpDeny).size !== va.readOnlyMcpDeny.length) {
          throw err('POLICY_MALFORMED',
            `variants.${host}.${va.id}.readOnlyMcpDeny must be unique `
            + 'lowercase action tokens (1..128)');
        }
      }
      // Sources: unique, trimmed HTTPS URLs with a real hostname.
      if (!Array.isArray(va.sources) || va.sources.length === 0) {
        throw err('POLICY_MALFORMED',
          `variants.${host}.${va.id}.sources must be a non-empty array`);
      }
      const srcSet = new Set();
      for (const s of va.sources) {
        let u = null;
        try { u = new URL(s); } catch { /* rejected below */ }
        if (typeof s !== 'string' || s !== s.trim()
            || u === null || u.protocol !== 'https:' || u.hostname === ''
            || srcSet.has(s)) {
          throw err('POLICY_MALFORMED',
            `variants.${host}.${va.id} has invalid source '${s}'`);
        }
        srcSet.add(s);
      }
    }
  }
  // Hosts with emptied base permissions MUST have explicit variants â€”
  // no silent fallback to empty frontmatter.
  for (const required of ['opencode', 'antigravity']) {
    if (!v.hosts[required]) {
      throw err('POLICY_MALFORMED',
        `native-variants.json requires a '${required}' host block`);
    }
  }
  return v;
}

// configRel -> config-dir prefix ('cfg space/x.json' -> 'cfg space/',
// 'config.json' -> ''). Structured rejection of non-file config paths.
export function configDirPrefix(configRel) {
  assertSafeLiteral(configRel, 'configRel'); // precedes path validation
  const rel = toCanonicalRelative(configRel, 'configRel');
  const idx = rel.lastIndexOf('/');
  if (idx === -1) return '';
  return `${rel.slice(0, idx + 1)}`;
}

// Hosts preprocess interpolations before permission flow (OpenCode expands
// !`...` shell blocks; commands expand $ARGUMENTS/$N). A literal containing
// such a marker must abort generation â€” never auto-execute or 'escape'
// uncertain host syntax. Authored templates/policy contain none by design.
const UNSAFE_LITERAL = /!`|\$ARGUMENTS|\$\d+/;
function assertSafeLiteral(value, label) {
  if (typeof value === 'string' && UNSAFE_LITERAL.test(value)) {
    throw err('NATIVE_UNSAFE_LITERAL',
      `${label} contains a host-interpolated sequence: ${value}`);
  }
  return value;
}

// ---- Cursor ECC adapter (task 589) ---------------------------------------
// ECC content enters only through the converter's fixed bundle id (562/566),
// so an entry is ECC-derived exactly when its mounted `bundle` is that id.
// The adapter projects that content onto Cursor's project-local surfaces
// (.cursor/agents, .cursor/skills, .cursor/rules) and translates ECC's Cursor
// hook declarations into a declarative descriptor - never a hook. The root
// AGENTS.md entrypoint stays at the project root (Cursor reads it there), so
// a second copy inside .cursor is never installed.
export const CURSOR_ECC_NEVER_DESTINATIONS = Object.freeze([
  '.cursor/AGENTS.md',
]);

// Cursor's loading behavior varies by build: rules are the stable surface,
// skills/agents are newer optional ones. Declared, never assumed verified.
export const CURSOR_LOADING_VARIABILITY = Object.freeze([
  '.cursor/rules/*.mdc is the stable documented rule surface',
  '.cursor/skills and .cursor/agents are newer optional surfaces and may not load in every Cursor build',
  'no loading behavior is verified against a live Cursor build here; a native pilot remains required',
]);

// Declarative translation of ECC's Cursor hook declarations (604 matrix)
// into what Scopegrain would accept: event names and classes only. No ECC
// command, matcher or timeout crosses the boundary, and nothing is installed.
export function cursorEccHookAdapter(matrix) {
  const group = matrix.events.cursor;
  const events = Object.entries(group.events).map(([name, e]) => ({
    event: name,
    entries: e.entries,
    class: e.class,
    sgCounterpart: e.sgCounterpart,
    command: 'never-copied',
  }));
  const gateEvents = events
    .filter((e) => e.class === 'gate-edit-class')
    .map((e) => e.event);
  return {
    schemaVersion: 1,
    format: 'cursor-hook-adapter.v1',
    host: 'cursor',
    authority: 'scopegrain',
    eccSource: {
      repo: matrix.source.repo,
      ref: matrix.source.ref,
      trust: matrix.source.trust,
      execution: matrix.source.execution,
    },
    eventsFile: '.cursor/hooks.json',
    installed: false,
    runtime: 'never',
    preEditEvent: 'not-exposed-by-cursor',
    gateEvents,
    events,
    loadingVariability: [...CURSOR_LOADING_VARIABILITY],
    note: 'Declarative mapping only: no ECC hook command, matcher or timeout '
      + 'is copied, installed or executed, and .cursor/hooks.json is never '
      + 'written. Cursor exposes no pre-edit interception event, so no Cursor '
      + 'event is wired to the edit-class gate; hook runtime coverage stays '
      + 'pending 605/606.',
  };
}

// Human-readable declaration for the Cursor ECC adapter proposal. It states
// the build-variable loading behavior, the root-AGENTS.md boundary and the
// declarative-only hook scope instead of implying any of them.
export function cursorEccInstructions(cfgPrefix) {
  return [
    '# Cursor - ECC adapter (project-local, experimental)',
    '',
    'Tier: experimental. No native Cursor pilot has validated this',
    'projection, so nothing here claims `supported`.',
    '',
    '## Loading behavior varies by Cursor build (declared, not verified)',
    ...CURSOR_LOADING_VARIABILITY.map((v) => `- ${v}.`),
    '',
    '## Projected surfaces',
    '- ECC-derived resources keep the one native naming rule',
    '  (`scopegrain-ecc-<raw>`: policy namespace + converter id): agents in',
    '  `.cursor/agents/`, skills in `.cursor/skills/` and each ECC rule as',
    '  `.cursor/rules/<name>.mdc` with `alwaysApply: false` (agent-requested;',
    '  add globs only by owner decision).',
    '- Agents honor the policy `readonly` frontmatter for the read-only agent',
    '  ids; `readonly` is not a tool allowlist and does not isolate MCP from',
    '  the parent.',
    '',
    '## Root AGENTS.md stays at the project root',
    'Cursor reads the project-root `AGENTS.md`. This adapter never installs',
    '`AGENTS.md` inside `.cursor` (`.cursor/AGENTS.md` is a forbidden',
    'destination): a second copy would duplicate or shadow the root',
    'entrypoint. The Cursor rule bridge is `.cursor/rules/scopegrain.mdc`.',
    '',
    '## Hooks are declarative only',
    '- `.cursor/hooks.json` is never written. The generated',
    `  \`${cfgPrefix}integrations/native/cursor/hooks-adapter.json\` maps every`,
    '  ECC Cursor hook event to its Scopegrain class and counterpart without',
    '  copying a single command.',
    '- Cursor exposes no pre-edit interception event (its file-edit hook is',
    '  post-edit), so no Cursor event is wired to the edit-class gate. The',
    '  only gate-capable ECC event is Claude PreToolUse. Hook runtime',
    '  coverage is decided by 605/606; ECC hook consent is never Scopegrain',
    '  consent.',
    '',
    '## MCP and global roots',
    '- MCP stays a manual merge into `.cursor/mcp.json` (machine-local',
    '  absolute paths; keep it unversioned).',
    '- Global Cursor configuration is never written.',
    '',
  ].join('\n');
}

// renderNativeAdapters(config, {configRel, installRoot}) ->
//   {files: [{rel, content}], activationPlan}
// configRel is the project-relative config path (e.g. '.scopegrain/config.json').
/**
 * @param {any} config
 * @param {{configRel?: string, installRoot?: string, catalog?: any,
 *   projectRoot?: string, serverPath?: string, agentRouting?: any,
 *   toolRisk?: any,
 *   launch?: any, resolveScopegrainShim?: any, useScopegrainShim?: any,
 *   env?: any, platform?: any}} options
 *   agentRouting optionally supplies an already-loaded project routing
 *   policy (loadAgentRouting shape); when omitted and the opencode host
 *   is selected, the project policy is loaded from
 *   <projectRoot>/<configDir>/policy/agent-routing.json.
 *   launch/resolveScopegrainShim (and its resolver aliases)/
 *   useScopegrainShim/env/platform are the render.mjs launch options,
 *   forwarded verbatim to deriveLaunch for
 *   the Devin/Antigravity whole-file MCP descriptors (task 529 parity
 *   with task 404): only keys the caller actually passed are forwarded,
 *   so omitting them keeps the default PATH-shim derivation.
 */
export function renderNativeAdapters(config, {
  configRel, installRoot = INSTALL_ROOT, catalog: givenCatalog,
  projectRoot, serverPath, agentRouting: givenAgentRouting, toolRisk,
  ...launchOpts
} = {}) {
  const policy = loadNativePolicy({ installRoot });
  const catalog = givenCatalog ?? loadCatalog({ installRoot });
  // Devin/Antigravity MCP descriptors and all legacy native gate hooks
  // embed real machine-local paths â€” never placeholders.
  const pathHost = config.hosts.find(
    (h) => h === 'devin' || h === 'antigravity' || h === 'opencode');
  // Whole-file launch derivation (task 529, parity with task 404 in
  // render.mjs): the Devin/Antigravity descriptors reuse deriveLaunch
  // verbatim â€” injected resolver / explicit launch / useScopegrainShim
  // win, otherwise the default PATH resolver decides. Global (shim)
  // mode emits the bare `scopegrain` token with machineLocal:false and
  // ignores serverPath entirely; dev mode (launch null) stays
  // byte-identical to the pre-529 descriptors (node + effective
  // serverPath, machineLocal:true) and still requires an absolute
  // serverPath. An omitted serverPath defaults to the install-root
  // server, exactly as the descriptor blocks did before; any other
  // provided value (relative string, null, non-string) is validated
  // only on the dev path, mirroring renderAdapters.
  const wholeFileHost = config.hosts.find(
    (h) => h === 'devin' || h === 'antigravity');
  let effectiveServerPath;
  let wholeFileLaunch = null;
  let opencodeLaunch = null;
  if (pathHost !== undefined) {
    if (typeof projectRoot !== 'string' || !path.isAbsolute(projectRoot)) {
      throw err('INVALID_ADAPTER_INPUT',
        `${pathHost} requires an absolute projectRoot`);
    }
    if (wholeFileHost !== undefined) {
      effectiveServerPath = serverPath === undefined
        ? path.resolve(installRoot, 'src/mcp/server.mjs')
        : serverPath;
      wholeFileLaunch = deriveLaunch(launchOpts, effectiveServerPath);
      if (!wholeFileLaunch.shim && wholeFileLaunch.launch === null
          && (typeof effectiveServerPath !== 'string'
            || !path.isAbsolute(effectiveServerPath))) {
        throw err('INVALID_ADAPTER_INPUT',
          'serverPath must be an absolute path string');
      }
    } else if (serverPath !== undefined
        && (typeof serverPath !== 'string' || !path.isAbsolute(serverPath))) {
      throw err('INVALID_ADAPTER_INPUT',
        `${pathHost} requires an absolute serverPath when provided`);
    }
    if (config.hosts.includes('opencode')) {
      if (wholeFileLaunch !== null) {
        opencodeLaunch = wholeFileLaunch.launch
          ?? ['node', effectiveServerPath];
      } else {
        const ocServerPath = serverPath === undefined
          ? path.resolve(installRoot, 'src/mcp/server.mjs')
          : serverPath;
        const derived = deriveLaunch(launchOpts, ocServerPath);
        if (!derived.shim && derived.launch === null
            && (typeof ocServerPath !== 'string'
              || !path.isAbsolute(ocServerPath))) {
          throw err('INVALID_ADAPTER_INPUT',
            'serverPath must be an absolute path string');
        }
        opencodeLaunch = derived.launch ?? ['node', ocServerPath];
      }
    }
  }
  // Policy-declared read-only agents are validated against the INSTALLATION
  // catalog: the policy is installation authority, and a workspace catalog may
  // be a partial mount (catalog preset, task 750) that legitimately carries no
  // agent at all. A snapshot is never allowed to invalidate the policy, but an
  // id the workspace does not mount is omitted from the read-only set WITH a
  // declared warning (its bridge does not exist either) -- never silently
  // treated as writable. The installation catalog is only loaded when the
  // workspace actually lacks an id, so the full-catalog path pays nothing.
  // Effective read-only roster: absent personal settings preserve the
  // canonical policy byte-for-byte. `rosterPermissions` owns the native
  // read-only set; `sandbox` is enforced independently at action evaluation
  // (methodology.evaluateTaskActions), so one never neutralizes the other.
  let readOnlyPolicyIds = policy.readOnlyAgentIds;
  if (config.personal !== undefined && config.personal !== null
      && config.personal.rosterPermissions !== undefined) {
    const agentIdsAll = catalog.entries
      .filter((e) => e.kind === 'agent').map((e) => e.id);
    const ownerRoles = new Set(['lead', 'implementer']);
    const specialists = agentIdsAll.filter((id) => !ownerRoles.has(id));
    let effective = new Set(policy.readOnlyAgentIds);
    if (config.personal.rosterPermissions === 'owner-led') {
      effective = new Set(specialists);
    } else if (config.personal.rosterPermissions === 'domain-scoped') {
      // Advisory/analysis roles stay read-only; implementation roles write
      // inside the task scope and cross-domain changes still require the
      // owner/fresh review gate.
      effective = new Set(policy.readOnlyAgentIds);
    } else if (config.personal.rosterPermissions === 'shared-surface') {
      effective = new Set();
    }
    readOnlyPolicyIds = [...effective];
  }
  const agentIds = new Set(catalog.entries
    .filter((e) => e.kind === 'agent').map((a) => a.id));
  const readOnlyOmitted = readOnlyPolicyIds
    .filter((id) => !agentIds.has(id));
  const readOnlyWarnings = [];
  if (readOnlyOmitted.length > 0) {
    const installedAgentIds = new Set(loadCatalog({ installRoot }).entries
      .filter((e) => e.kind === 'agent').map((a) => a.id));
    for (const id of readOnlyPolicyIds) {
      if (!installedAgentIds.has(id)) {
        throw err('POLICY_MALFORMED',
          `readOnlyAgentIds '${id}' has no agent in the installation catalog`);
      }
    }
    for (const id of readOnlyOmitted) {
      readOnlyWarnings.push(`readOnlyAgentIds '${id}' is not mounted in this `
        + 'workspace catalog; its bridge is omitted (the installation policy '
        + 'still declares it read-only)');
    }
  }
  const cfgPrefix = configDirPrefix(configRel);

  // Project model lanes (tasks 359/360; single-source decision 397):
  // the one live routing source is the project
  // policy/agent-routing.json â€” there is no parallel models.json.
  // Lanes resolve per agent role for the OpenCode markdown projection
  // only. Every other host is a deliberate no-op (documented in
  // docs/native-hosts.md): those formats carry no per-agent model field
  // in this projection, so their bytes stay exactly as before, and
  // activation entries keep modelSelection 'host-policy' untouched.
  // An absent or lane-free routing policy resolves to no lane per role,
  // leaving the OpenCode output byte-equivalent to the pre-lane
  // rendering. A malformed project routing policy fails closed
  // (POLICY_MALFORMED) instead of silently dropping declared lanes, and
  // an injected policy is re-validated through the same lane resolver â€”
  // the adapter never emits a model the policy did not declare.
  const roleModelLanes = new Map();
  if (config.hosts.includes('opencode')) {
    let routingPolicy = givenAgentRouting;
    if (routingPolicy === undefined) {
      const configDir = cfgPrefix === '' ? '.' : cfgPrefix.slice(0, -1);
      routingPolicy = loadAgentRouting({ projectRoot, configDir });
    }
    if (routingPolicy !== null && routingPolicy !== undefined) {
      for (const e of catalog.entries.filter((x) => x.kind === 'agent')) {
        const modelLane = resolveRoleModelLane(routingPolicy, e.id);
        if (modelLane !== null) {
          const emitted = modelLane.model ?? modelLane.chain?.[0]?.model ?? '';
          assertSafeLiteral(emitted, 'model');
          roleModelLanes.set(e.id, modelLane);
        }
      }
    }
  }

  const tplResource = readTemplate(installRoot, TPL_RESOURCE);
  const tplAgent = readTemplate(installRoot, TPL_AGENT);
  const version = harnessVersion(installRoot);
  const provComment = `# generated-by: scopegrain v${version}\n`;
  const provFm = (kind, id) =>
    'metadata:\n  generated-by: "scopegrain"\n'
    + `  scopegrain-version: ${JSON.stringify(version)}\n`
    + `  source: ${JSON.stringify(`${kind}/${id}`)}\n`;
  // Body-carried form of the same provenance stamp, for hosts whose
  // loader rejects the `metadata` frontmatter key (Devin subagents:
  // CFG005, tasks 383/538). Same three facts, no frontmatter key.
  const provBodyComment = (kind, id) =>
    `<!-- generated-by: scopegrain v${version}; `
    + `source: ${JSON.stringify(`${kind}/${id}`)} -->\n\n`;
  const files = [];
  const seenDest = new Set();
  const entries = [];

  const vars = (kind, id, destRel) => {
    const v = {
      instructionsPath: `${cfgPrefix}instructions.md`,
      manualPath: `${cfgPrefix}agent-manual.md`,
      configPath: configRel,
      kind, id,
      resourcePath: `${cfgPrefix}${destRel}`,
      catalogPath: `${cfgPrefix}catalog.json`,
    };
    for (const [k, val] of Object.entries(v)) assertSafeLiteral(val, k);
    return v;
  };
  // Local resource overrides live under <configDir>/overrides/<dest>; a
  // native bridge points at the override path when one exists so a host
  // reading the projected path directly still lands on the owner's bytes.
  const effectiveDest = (entry) => {
    const canon = catalogDestRel(entry);
    const key = `${entry.kind}/${entry.id}`.toLowerCase();
    return catalog.overridesByKey?.has(key) ? `overrides/${canon}` : canon;
  };

  const readOnly = new Set(readOnlyPolicyIds);
  const variants = loadNativeVariants({ installRoot });
  // ECC-derived entries: mounted through the converter's fixed bundle id
  // (562/566) OR through the per-domain packs cut by the 568 packer and
  // mounted by 569 (`ecc-<kind>`, then `ecc-<kind>-N` for chunks; kinds
  // are exactly ECC_TARGET_KINDS). mountBundle records the pack id
  // verbatim in `bundle`, and the catalog dedups by kind/id, so a pack
  // entry projects exactly like the equivalent bundle-unique entry for
  // every host block below (Claude rules, Cursor rules, Codex plugin,
  // OpenCode map) with no double emission. Nothing else is ECC content.
  const eccPackId = new RegExp(
    `^ecc-(?:${ECC_TARGET_KINDS.join('|')})(?:-\\d+)?$`);
  const eccDerived = catalog.entries.filter(
    (e) => e.bundle === ECC_BUNDLE_ID || eccPackId.test(e.bundle ?? ''));

  // Canonical file descriptions are resolved once per entry and reused
  // across hosts and variants; only kinds that carry frontmatter
  // (skills, commands) read the resource file â€” everything else keeps
  // the manifest text. One verifiedDirs set covers this render operation
  // (P-02b): shared directory prefixes are lstat'ed once per render while
  // each resource leaf is still re-checked on every read.
  const verifiedDirs = new Set();
  const descCache = new Map();
  const descFor = (e) => {
    if (e.kind !== 'skill' && e.kind !== 'command') return e.description;
    const key = `${e.kind}/${e.id}`.toLowerCase();
    if (!descCache.has(key)) {
      descCache.set(key, canonicalDescription(catalog, e, verifiedDirs));
    }
    return descCache.get(key);
  };

  // Description-equality gate (task 258): skill/command bridges re-check
  // lazily through descFor, but agents are emitted from the manifest
  // text and prompts are not emitted here at all, so validate every
  // frontmatter-bearing kind up front. Flat kinds (rule, reference,
  // mcp, profile) carry no frontmatter description â€” the manifest is
  // their only text and there is nothing to differ from.
  for (const e of catalog.entries) {
    if (e.kind === 'skill' || e.kind === 'command') {
      // Reuse descFor so the gate read populates descCache and later host
      // emission for the same entry reuses the description instead of
      // reading the resource file a second time.
      descFor(e);
      continue;
    }
    if (e.kind === 'agent' || e.kind === 'prompt') {
      canonicalDescription(catalog, e, verifiedDirs);
    }
  }

  for (const host of config.hosts) {
    // Minimal-profile hosts (task 590): declare the profile, every absent
    // surface and the never-written host settings file. Gemini CLI keeps its
    // documented adapter below; Zed has no policy block, so the declaration
    // is its whole projection.
    if (host in MINIMAL_PROFILE_HOSTS) {
      const spec = MINIMAL_PROFILE_HOSTS[host];
      const base = `${cfgPrefix}integrations/native/${host}`;
      const proposalRel = `${base}/${host}-proposal.json`;
      files.push({
        rel: proposalRel,
        content: minimalProfileDescriptor(host, version),
      });
      const instructionsRel = `${base}/instructions.md`;
      files.push({
        rel: instructionsRel,
        content: wrapManaged(`<!-- generated-by: scopegrain v${version} -->\n`
          + minimalProfileInstructions(host, cfgPrefix)),
      });
      const meta = {
        compatibility: 'documented-only', modelSelection: 'host-policy',
        permissionScope: spec.permissionScope,
        manualMerge: true, activationMode: 'apply',
      };
      entries.push({
        host, kind: 'proposal', id: 'profile', ...meta,
        source: proposalRel, destination: proposalRel,
      });
      entries.push({
        host, kind: 'instructions', id: 'activation', ...meta,
        source: instructionsRel, destination: instructionsRel,
      });
      if (!(host in policy.hosts)) continue;
    }
    // Provisional hosts: minimal marked proposal only. Skipping the
    // per-resource bridge machinery avoids fabricating an unverified
    // format; the descriptor points at the machine-local MCP fragment.
    if (host in PROVISIONAL_HOSTS) {
      const spec = PROVISIONAL_HOSTS[host];
      const base = `${cfgPrefix}integrations/native/${host}`;
      const descriptor = {
        format: 'provisional',
        verified: false,
        host,
        fragment: `${cfgPrefix}integrations/${host}-mcp.json`,
        mergeTarget: spec.mergeTarget,
        mergeKey: spec.mergeKey,
        skillsRoot: spec.skillsRoot,
        sources: [...spec.sources],
        note: 'Global host paths are documentation; the harness never '
          + 'writes outside the project. Manual merge and review only.',
      };
      files.push({
        rel: `${base}/${host}-proposal.json`,
        content: JSON.stringify(descriptor, null, 2) + '\n',
      });
      files.push({
        rel: `${base}/instructions.md`,
        content: `<!-- generated-by: scopegrain v${version} -->\n`
          + provisionalInstructions(host, cfgPrefix),
      });
      const meta = {
        format: 'provisional', compatibility: 'provisional',
        modelSelection: 'host-policy', permissionScope: spec.permissionScope,
        manualMerge: true, activationMode: 'manual',
      };
      entries.push({
        host, kind: 'fragment', id: 'scopegrain', ...meta,
        source: `${base}/${host}-proposal.json`,
        destination: spec.mergeTarget,
      });
      entries.push({
        host, kind: 'instructions', id: 'activation', ...meta,
        source: `${base}/instructions.md`,
        destination: `${base}/instructions.md`,
      });
      continue;
    }
    const hp = policy.hosts[host];
    if (!hp) {
      throw err('UNKNOWN_HOST', `no native adapter policy for host '${host}'`);
    }
    // Hosts with declared variants emit once per variant under
    // <host>/<variantId>/; variant frontmatter is the permission source.
    const units = variants?.hosts?.[host]
      ?? [{ id: null, emitAgents: true, agentFrontmatter: null,
        readOnlyAgentFrontmatter: null }];
    for (const va of units) {
      const agentFm = va.agentFrontmatter ?? (hp.agentFrontmatter || '');
      const roBase = va.readOnlyAgentFrontmatter
        ?? (hp.readOnlyAgentFrontmatter || '');
      const roDenyRules = Array.isArray(va.readOnlyMcpDeny)
        ? va.readOnlyMcpDeny.map((action) => `  - action: ${action}\n`
          + '    resource: "*"\n    effect: deny\n').join('')
        : '';
      let roFm = roBase;
      if (roDenyRules !== '') {
        if (roBase === '') roFm = `permissions:\n${roDenyRules}`;
        else roFm = `${roBase.endsWith('\n') ? roBase : `${roBase}\n`}${roDenyRules}`;
      }
      const variantDir = va.id === null ? '' : `${va.id}/`;
      const meta = va.id === null ? {} : {
        variant: va.id, surfaces: va.surfaces,
        selectionRequired: va.selectionRequired,
        compatibility: va.compatibility,
        permissionScope: va.permissionScope,
      };
      const emitV = (kind, id, hostRel, content) => {
        const rel = `${cfgPrefix}integrations/native/${host}/${variantDir}${hostRel}`;
        // Native-name collisions (skill vs command vs alias sharing a
        // namespaced id) are rejected before emitting, not by preflight.
        if (seenDest.has(rel.toLowerCase())) {
          throw err('POLICY_MALFORMED',
            `native output collision at ${rel}`);
        }
        seenDest.add(rel.toLowerCase());
        files.push({ rel, content });
        entries.push({
          host, kind, id, ...meta,
          compatibility: 'documented-only', modelSelection: 'host-policy',
          permissionScope: va.permissionScope ?? hp.permissionScope,
          source: rel,
          destination: hostRel,
          manualMerge: true,
          activationMode: 'apply',
        });
      };
      const tplText = (b) =>
        decodeUtf8Strict(b, 'TEMPLATE_MALFORMED', 'native template');
      for (const e of catalog.entries) {
      const canon = effectiveDest(e);
      const v = vars(e.kind, e.id, canon);
      const name = nativeName(policy, e.id);
      if (e.kind === 'skill') {
        const body = renderTemplate(tplText(tplResource), v);
        emitV('skill', e.id,
          `${hp.skillRoot}/${name}/SKILL.md`,
          frontmatter([['name', name], ['description', descFor(e)]],
            provFm('skill', e.id)) + body);
      } else if (e.kind === 'command') {
        const body = renderTemplate(tplText(tplResource), v);
        if (hp.commandFormat === 'skill') {
          // Host command frontmatter is INSIDE the YAML fence.
          emitV('command', e.id,
            `${hp.skillRoot}/${name}/SKILL.md`,
            frontmatter([['name', name], ['description', descFor(e)]],
              (hp.commandFrontmatter || '') + provFm('command', e.id)) + body);
        } else if (hp.commandFormat === 'toml') {
          // Gemini CLI custom command (.gemini/commands/<name>.toml):
          // `prompt` is required, `description` optional. The bridge body
          // becomes the prompt text; JSON.stringify is TOML-basic-string
          // compatible (same escaping as codex developer_instructions).
          emitV('command', e.id,
            `${hp.commandRoot}/${name}.toml`,
            `${provComment}# source: ${JSON.stringify(`command/${e.id}`)}\n`
              + `description = ${JSON.stringify(descFor(e))}\n`
              + `prompt = ${JSON.stringify(body)}\n`);
        } else {
          emitV('command', e.id,
            `${hp.commandRoot}/${name}.md`,
            frontmatter([['description', descFor(e)]],
              (hp.commandFrontmatter || '') + provFm('command', e.id)) + body);
        }
      } else if (e.kind === 'agent' && va.emitAgents !== false
        && hp.agentRoot !== undefined) {
        const extras = agentFm + (readOnly.has(e.id) ? roFm : '');
        const body = renderTemplate(tplText(tplAgent), v);
        if (hp.agentFormat === 'toml-with-declarations') {
          const toml = [
            `name = ${JSON.stringify(name)}`,
            `description = ${JSON.stringify(e.description)}`,
            `developer_instructions = ${JSON.stringify(body)}`,
            ...(readOnly.has(e.id) ? [roFm.trim()] : []),
            '',
          ].join('\n');
          emitV('agent', e.id,
            `${hp.agentRoot}/${name}.toml`,
            `${provComment}# source: ${JSON.stringify(`agent/${e.id}`)}\n`
              + toml);
        } else {
          // OpenCode markdown agents emit the role's resolved project
          // lane as model/variant frontmatter pairs when the routing
          // policy declares one. A chain lane emits only its first
          // entry (model + that entry's variant): the remaining chain
          // entries stay declared data in the policy â€” no host executes
          // a fallback chain by field. Hosts/forms without a documented
          // per-agent model field are a deliberate no-op: `modelLane` stays
          // undefined and the emitted bytes are exactly the pre-lane
          // ones (modelSelection remains 'host-policy' in the plan).
          const modelLane = host === 'opencode' ? roleModelLanes.get(e.id) : undefined;
          const pairs = [['name', name], ['description', e.description]];
          if (modelLane !== undefined) {
            const primary = modelLane.model !== null
              ? { model: modelLane.model, variant: modelLane.variant }
              : modelLane.chain[0];
            pairs.push(['model', primary.model]);
            if (primary.variant) pairs.push(['variant', primary.variant]);
          }
          // Devin subagents reject `metadata` frontmatter (CFG005 per
          // profile in `devin doctor`); their provenance stamp moves to
          // a body comment. Devin skills keep `metadata:` â€” that loader
          // accepts it and doctor warns only about agents.
          const devinAgent = host === 'devin';
          emitV('agent', e.id,
            `${hp.agentRoot}/${name}.md`,
            frontmatter(pairs,
              extras + (devinAgent ? '' : provFm('agent', e.id)))
            + (devinAgent ? provBodyComment('agent', e.id) : '')
            + body);
        }
      }
      }
      // Alias bridges: one per command alias id so requested IDs resolve
      // through the snapshot (not a static default body).
      const aliasById = new Map();
      for (const a of catalog.aliases.filter((x) => x.kind === 'command')) {
        const key = a.id.toLowerCase();
        if (!aliasById.has(key) || a.default === true) {
          aliasById.set(key, a);
        }
      }
      const aliasIds = [...aliasById.values()];
      for (const a of aliasIds) {
        const an = nativeName(policy, a.id);
        const targetEntry = catalog.byKey.get(
          `command/${a.target}`.toLowerCase());
        const av = vars('command', a.id,
          targetEntry ? effectiveDest(targetEntry) : `catalog.json`);
        const body = renderTemplate(tplText(tplResource), av);
        if (hp.commandFormat === 'toml') {
          emitV('command-alias', a.id,
            `${hp.commandRoot}/${an}.toml`,
            `${provComment}# source: ${JSON.stringify(`command/${a.id}`)}\n`
              + `description = ${JSON.stringify(
                  `Compatibility alias: ${a.id}`)}\n`
              + `prompt = ${JSON.stringify(body)}\n`);
          continue;
        }
        emitV('command-alias', a.id,
          hp.commandFormat === 'skill'
            ? `${hp.skillRoot}/${an}/SKILL.md`
            : `${hp.commandRoot}/${an}.md`,
          frontmatter([['name', an],
            ['description', `Compatibility alias: ${a.id}`]],
            (hp.commandFrontmatter || '') + provFm('command', a.id)) + body);
      }
    }
    // Codex: ONE declaration fragment outside the agent dir â€” it must not
    // autodiscover as a role. `host activate` synthesizes it together
    // with the MCP fragment into the project .codex/config.toml when
    // that file does not exist yet (activation.mjs, task 537); against
    // an existing divergent file it remains a manual merge.
    if (hp.agentFormat === 'toml-with-declarations') {
      const decls = catalog.entries
        .filter((e) => e.kind === 'agent')
        .map((e) => {
          const name = nativeName(policy, e.id);
          return [
            `[agents."${name}"]`,
            `description = ${JSON.stringify(e.description)}`,
            `config_file = "agents/${name}.toml"`,
          ].join('\n');
        }).join('\n\n');
      files.push({
        rel: `${cfgPrefix}integrations/native/${host}/agents-fragment.toml`,
        content: provComment
          + `# manual merge into .codex/config.toml\n${decls}\n`,
      });
      entries.push({
        host, kind: 'agent-declaration', id: '*',
        compatibility: 'documented-only', modelSelection: 'host-policy',
        permissionScope: hp.permissionScope,
        source: `${cfgPrefix}integrations/native/${host}/agents-fragment.toml`,
        destination: '.codex/config.toml',
        manualMerge: true,
        activationMode: 'merge',
      });
    }
    if (host === 'copilot') {
      const v = vars('instructions', 'entrypoint', 'catalog.json');
      const body = renderTemplate(decodeUtf8Strict(
        readTemplate(installRoot, 'templates/entrypoint.md'),
        'TEMPLATE_MALFORMED', 'entrypoint template'), v);
      const rel = `${cfgPrefix}integrations/native/copilot/`
        + '.github/copilot-instructions.md';
      files.push({ rel, content: wrapManaged(body + copilotRootsNote()) });
      entries.push({
        host, kind: 'instructions', id: 'entrypoint',
        compatibility: 'documented-only', modelSelection: 'host-policy',
        permissionScope: hp.permissionScope,
        source: rel, destination: '.github/copilot-instructions.md',
        manualMerge: true, activationMode: 'apply',
      });
      // Reusable prompt files (.github/prompts/<name>.prompt.md): the Copilot
      // CLI/IDE prompt surface, enabled by the workspace setting
      // `chat.promptFiles`. Every catalog `prompt` resource gets one bridge;
      // ids stay namespaced like every other native name, so an existing user
      // prompt file is never shadowed (the bridge would CONFLICT instead).
      const promptTpl = decodeUtf8Strict(
        tplResource, 'TEMPLATE_MALFORMED', 'native template');
      for (const e of catalog.entries) {
        if (e.kind !== 'prompt') continue;
        const name = nativeName(policy, e.id);
        const hostRel = `.github/prompts/${name}.prompt.md`;
        const promptRel = `${cfgPrefix}integrations/native/copilot/${hostRel}`;
        const pv = vars(e.kind, e.id, catalogDestRel(e));
        files.push({
          rel: promptRel,
          content: frontmatter([['description', descFor(e)]],
            provFm('prompt', e.id)) + renderTemplate(promptTpl, pv),
        });
        entries.push({
          host, kind: 'prompt', id: e.id,
          compatibility: 'documented-only', modelSelection: 'host-policy',
          permissionScope: hp.permissionScope,
          source: promptRel, destination: hostRel,
          manualMerge: true, activationMode: 'apply',
        });
      }
      // Settings merge fragment: `chat.promptFiles` turns the prompt files on.
      // .vscode/settings.json is user-owned shared configuration - activation
      // discloses it as a manual merge and never writes it.
      const sRel = `${cfgPrefix}integrations/native/copilot/`
        + '.vscode/settings.json';
      files.push({
        rel: sRel,
        content: JSON.stringify({ 'chat.promptFiles': true }, null, 2) + '\n',
      });
      entries.push({
        host, kind: 'settings', id: 'prompt-files',
        compatibility: 'documented-only', modelSelection: 'host-policy',
        permissionScope: hp.permissionScope,
        source: sRel, destination: '.vscode/settings.json',
        manualMerge: true, activationMode: 'merge',
      });
    }
    if (host === 'cursor') {
      const v = vars('rules', 'scopegrain', 'catalog.json');
      const body = renderTemplate(decodeUtf8Strict(
        readTemplate(installRoot, 'templates/entrypoint.md'),
        'TEMPLATE_MALFORMED', 'entrypoint template'), v);
      const rel = `${cfgPrefix}integrations/native/cursor/`
        + '.cursor/rules/scopegrain.mdc';
      files.push({
        rel,
        content: frontmatter([
          ['description', 'Scopegrain workflow rules'],
          ['alwaysApply', true],
        ], provFm('rules', 'scopegrain')) + body,
      });
      entries.push({
        host, kind: 'rules', id: 'scopegrain',
        compatibility: 'documented-only', modelSelection: 'host-policy',
        permissionScope: hp.permissionScope,
        source: rel, destination: '.cursor/rules/scopegrain.mdc',
        manualMerge: true, activationMode: 'apply',
      });
    }
    // Cursor ECC adapter (task 589): only when ECC content is actually
    // mounted in this workspace - a bare Cursor project keeps its pre-589
    // projection byte for byte. Agents and skills already flow through the
    // generic per-resource loop above (their ids carry the converter's
    // ecc- prefix); ECC rules and the hook declaration do not exist there.
    if (host === 'cursor' && eccDerived.length > 0) {
      for (const e of eccDerived.filter((x) => x.kind === 'rule')) {
        const name = nativeName(policy, e.id);
        const rel = `${cfgPrefix}integrations/native/cursor/`
          + `.cursor/rules/${name}.mdc`;
        if (seenDest.has(rel.toLowerCase())) {
          throw err('POLICY_MALFORMED',
            `native output collision at ${rel}`);
        }
        seenDest.add(rel.toLowerCase());
        const v = vars(e.kind, e.id, catalogDestRel(e));
        const body = renderTemplate(
          decodeUtf8Strict(tplResource, 'TEMPLATE_MALFORMED', 'native template'),
          v);
        files.push({
          rel,
          content: frontmatter([
            ['description', descFor(e) ?? `ECC ${e.kind}/${e.id}`],
            ['alwaysApply', false],
          ], provFm('rule', e.id)) + body,
        });
        entries.push({
          host, kind: 'rule', id: e.id,
          compatibility: 'documented-only', modelSelection: 'host-policy',
          permissionScope: hp.permissionScope,
          source: rel, destination: `.cursor/rules/${name}.mdc`,
          manualMerge: true, activationMode: 'apply',
        });
      }
      const adapterRel = `${cfgPrefix}integrations/native/cursor/`
        + 'hooks-adapter.json';
      files.push({
        rel: adapterRel,
        content: JSON.stringify(cursorEccHookAdapter(
          loadEccHookProfileMatrix({ installRoot })), null, 2) + '\n',
      });
      entries.push({
        host, kind: 'hook-adapter', id: 'ecc',
        compatibility: 'documented-only', modelSelection: 'host-policy',
        permissionScope: hp.permissionScope,
        source: adapterRel, destination: adapterRel,
        manualMerge: true, activationMode: 'manual',
        note: 'declarative hook mapping only; .cursor/hooks.json is never '
          + 'written and no ECC hook command is copied or executed',
      });
      const instrRel = `${cfgPrefix}integrations/native/cursor/`
        + 'instructions.md';
      files.push({
        rel: instrRel,
        content: wrapManaged(cursorEccInstructions(cfgPrefix)),
      });
      entries.push({
        host, kind: 'instructions', id: 'ecc-adapter',
        compatibility: 'documented-only', modelSelection: 'host-policy',
        permissionScope: hp.permissionScope,
        source: instrRel, destination: instrRel,
        manualMerge: true, activationMode: 'manual',
        note: 'declares Cursor build-variable loading behavior, the '
          + 'root-AGENTS.md boundary and the declarative-only hook scope',
      });
    }
    // Claude ECC projection (task 585): the `ecc@ecc` plugin rendered as
    // equivalent native fragments. Skills, agents and commands already
    // flow through the generic per-resource loop above; this block adds
    // only what that loop cannot express: ECC rules from the SEPARATE
    // ecc-rule pack (as skill-form bridges - no Claude rules directory is
    // documented in this repository), a declarative hook adapter (never
    // the plugin hooks.json; 606 owns the executable gate), the machine-
    // readable projection descriptor and configure-ecc instructions. The
    // guard fails the render closed if a plugin manifest path or an ECC
    // hooks.json copy ever leaks in (stacking prohibition, 562 §5). A
    // bare Claude project keeps its pre-585 projection byte for byte.
    if (host === 'claude' && eccDerived.length > 0) {
      for (const e of eccDerived.filter((x) => x.kind === 'rule')) {
        const name = nativeName(policy, e.id);
        const hostRel = `${hp.skillRoot}/${name}/SKILL.md`;
        const rel = `${cfgPrefix}integrations/native/claude/${hostRel}`;
        if (seenDest.has(rel.toLowerCase())) {
          throw err('POLICY_MALFORMED',
            `native output collision at ${rel}`);
        }
        seenDest.add(rel.toLowerCase());
        const v = vars(e.kind, e.id, catalogDestRel(e));
        const body = renderTemplate(
          decodeUtf8Strict(tplResource, 'TEMPLATE_MALFORMED', 'native template'),
          v);
        files.push({
          rel,
          content: frontmatter([
            ['name', name],
            ['description', descFor(e) ?? `ECC ${e.kind}/${e.id}`],
          ], provFm('rule', e.id)) + body,
        });
        entries.push({
          host, kind: 'rule', id: e.id,
          compatibility: 'documented-only', modelSelection: 'host-policy',
          permissionScope: hp.permissionScope,
          source: rel, destination: hostRel,
          manualMerge: true, activationMode: 'apply',
          note: 'ECC rule from the separate ecc-rule pack, projected as a '
            + 'description-matched skill bridge; not always-on memory',
        });
      }
      const matrix = loadEccHookProfileMatrix({ installRoot });
      const counts = {};
      for (const e of eccDerived) {
        counts[e.kind] = (counts[e.kind] ?? 0) + 1;
      }
      const adapterRel = `${cfgPrefix}integrations/native/claude/`
        + 'hooks-adapter.json';
      files.push({
        rel: adapterRel,
        content: JSON.stringify(claudeEccHookAdapter(matrix), null, 2) + '\n',
      });
      entries.push({
        host, kind: 'hook-adapter', id: 'ecc',
        compatibility: 'documented-only', modelSelection: 'host-policy',
        permissionScope: hp.permissionScope,
        source: adapterRel, destination: adapterRel,
        manualMerge: true, activationMode: 'manual',
        note: 'declarative hook mapping only; ECC plugin hooks.json is '
          + 'never copied (606) and no ECC hook command is executed',
      });
      const projectionRel = `${cfgPrefix}integrations/native/claude/`
        + 'claude-ecc-projection.json';
      files.push({
        rel: projectionRel,
        content: JSON.stringify(
          buildClaudeEccProjection({ counts, matrix }), null, 2) + '\n',
      });
      entries.push({
        host, kind: 'projection', id: 'ecc',
        compatibility: 'documented-only', modelSelection: 'host-policy',
        permissionScope: hp.permissionScope,
        source: projectionRel, destination: projectionRel,
        manualMerge: true, activationMode: 'manual',
        note: 'ecc@ecc equivalence via native fragments; plugin+fragment '
          + 'stacking prohibited; tier experimental pending a live pilot',
      });
      const instrRel = `${cfgPrefix}integrations/native/claude/`
        + 'instructions.md';
      files.push({
        rel: instrRel,
        content: wrapManaged(claudeEccInstructions(cfgPrefix)),
      });
      entries.push({
        host, kind: 'instructions', id: 'ecc-projection',
        compatibility: 'documented-only', modelSelection: 'host-policy',
        permissionScope: hp.permissionScope,
        source: instrRel, destination: instrRel,
        manualMerge: true, activationMode: 'manual',
        note: 'declares plugin/fragment equivalence, the stacking '
          + 'prohibition, the separate ecc-rule pack, the declarative-only '
          + 'hook scope and the pending-pilot tier',
      });
      assertClaudeEccProjectionClean({
        files: files.filter((f) => f.rel.includes('/integrations/native/claude/')),
        entries: entries.filter((e) => e.host === 'claude'),
      });
    }
    // Codex ECC marketplace plugin (task 586): only when ECC content is
    // actually mounted in this workspace - a bare Codex project keeps its
    // pre-586 projection byte for byte. The renderer (./codex.mjs) emits
    // the native marketplace plugin manifest + index fragments, the
    // ownership manifest, and review instructions declaring the explicit
    // hook-trust boundary (606: Codex stays declarative, no hook wired),
    // the managed-cache verification scope and the compatibility-only
    // legacy sync. Activation stays create-only via host activate; the
    // harness never installs into Codex or its cache.
    if (host === 'codex' && eccDerived.length > 0) {
      const plugin = renderCodexPlugin(
        { projectRoot, configPath: configRel },
        { installRoot, version });
      for (const f of plugin.files) {
        if (seenDest.has(f.rel.toLowerCase())) {
          throw err('POLICY_MALFORMED',
            `native output collision at ${f.rel}`);
        }
        seenDest.add(f.rel.toLowerCase());
        files.push(f);
      }
      entries.push(...plugin.entries);
    }
    // OpenCode ECC adapter (task 588): only when ECC content is actually
    // mounted in this workspace - a bare OpenCode project keeps its
    // pre-588 projection byte for byte (V2 pilot regression). ECC skills,
    // commands and agents already flow through the generic loop above;
    // this block adds the declarative map (opencode-ecc.mjs) declaring
    // projected vs not-projected kinds, skill-root precedence and the
    // gate-plugin boundary. The 606 gate plugin entries are untouched.
    if (host === 'opencode' && eccDerived.length > 0) {
      const eccMapped = eccDerived.map((e) => {
        const hit = entries.find((x) => x.host === 'opencode'
          && x.kind === e.kind && x.id === e.id);
        return { kind: e.kind, id: e.id, destination: hit?.destination ?? null };
      });
      const adapterRel = `${cfgPrefix}integrations/native/opencode/`
        + 'ecc-adapter.json';
      files.push({
        rel: adapterRel,
        content: JSON.stringify(opencodeEccAdapter(eccMapped), null, 2) + '\n',
      });
      entries.push({
        host, kind: 'ecc-adapter', id: 'ecc',
        variant: 'v2', selectionRequired: false,
        compatibility: 'documented-only', modelSelection: 'host-policy',
        permissionScope: hp.permissionScope,
        source: adapterRel, destination: adapterRel,
        manualMerge: true, activationMode: 'manual',
        note: 'declarative ECC projection map only; no ECC plugin, tool '
          + 'or hook is copied and the 606 gate plugin is untouched',
      });
      const instrRel = `${cfgPrefix}integrations/native/opencode/`
        + 'instructions.md';
      files.push({
        rel: instrRel,
        content: wrapManaged(opencodeEccInstructions(cfgPrefix)),
      });
      entries.push({
        host, kind: 'instructions', id: 'ecc-adapter',
        variant: 'v2', selectionRequired: false,
        compatibility: 'documented-only', modelSelection: 'host-policy',
        permissionScope: hp.permissionScope,
        source: instrRel, destination: instrRel,
        manualMerge: true, activationMode: 'manual',
        note: 'declares OpenCode skill-root precedence, ECC subagent '
          + 'naming and the not-projected ECC kinds',
      });
    }
    // Plain-markdown rule bridges (no documented frontmatter): one
    // managed-block file per host rules directory, mirroring the cursor
    // .mdc mechanism. Kilo uses the documented backward-compat auto-load
    // directory (.kilocode/rules/) because .kilo/rules files only load
    // through an `instructions` glob in kilo.jsonc â€” a shared-config merge
    // the harness never writes.
    const RULES_BRIDGE = {
      cline: '.cline/rules/scopegrain.md',
      roo: '.roo/rules/scopegrain.md',
      kilo: '.kilocode/rules/scopegrain.md',
      windsurf: '.windsurf/rules/scopegrain.md',
    };
    const rulesDest = RULES_BRIDGE[host];
    if (rulesDest !== undefined) {
      const v = vars('rules', 'scopegrain', 'catalog.json');
      const body = renderTemplate(decodeUtf8Strict(
        readTemplate(installRoot, 'templates/entrypoint.md'),
        'TEMPLATE_MALFORMED', 'entrypoint template'), v);
      const rel = `${cfgPrefix}integrations/native/${host}/${rulesDest}`;
      files.push({ rel, content: wrapManaged(body) });
      entries.push({
        host, kind: 'rules', id: 'scopegrain',
        compatibility: 'documented-only', modelSelection: 'host-policy',
        permissionScope: hp.permissionScope,
        source: rel, destination: rulesDest,
        manualMerge: true, activationMode: 'apply',
      });
    }
    // Gemini CLI context file: the documented default is GEMINI.md at the
    // project root (AGENTS.md only loads through a context.fileName opt-in
    // the harness never writes). Managed-block markdown, same contract as
    // the copilot entrypoint.
    if (host === 'gemini-cli') {
      const v = vars('instructions', 'entrypoint', 'catalog.json');
      const body = renderTemplate(decodeUtf8Strict(
        readTemplate(installRoot, 'templates/entrypoint.md'),
        'TEMPLATE_MALFORMED', 'entrypoint template'), v);
      const rel = `${cfgPrefix}integrations/native/gemini-cli/GEMINI.md`;
      files.push({ rel, content: wrapManaged(body) });
      entries.push({
        host, kind: 'instructions', id: 'entrypoint',
        compatibility: 'documented-only', modelSelection: 'host-policy',
        permissionScope: hp.permissionScope,
        source: rel, destination: 'GEMINI.md',
        manualMerge: true, activationMode: 'apply',
      });
    }
  }

  // Root-AGENTS.md boundary (task 589): Cursor reads AGENTS.md at the project
  // root, so the adapter must never install it inside .cursor. A tripwire for
  // future edits, not a runtime condition today: both the generated files and
  // the activation entries are checked.
  const cursorAgentsMd = (rel) => {
    const segs = String(rel).replace(/\\/g, '/').toLowerCase().split('/');
    return segs.length >= 2 && segs.at(-2) === '.cursor'
      && segs.at(-1) === 'agents.md';
  };
  for (const rel of [...files.map((f) => f.rel),
    ...entries.filter((e) => e.host === 'cursor').map((e) => e.destination)]) {
    if (cursorAgentsMd(rel)) {
      throw err('INVALID_ADAPTER_INPUT',
        `cursor adapter must never install ${rel}`);
    }
  }

  // MCP merge targets: unlike Devin and Antigravity there is NO dedicated
  // whole file for these hosts â€” each `integrations/<host>-mcp.*` fragment
  // (emitted by render.mjs at init) declares an MCP server block that is
  // merged by hand into the shared project host config. Declaring the merge
  // target here keeps the manual review visible instead of silent:
  // `host manifest` reports it as `shared`, `host activate` discloses it in
  // `skipped` (MERGE_KINDS) and never writes it, and the machine-local
  // absolute paths it embeds reach the gitignore proposal via `machineLocal`.
  if (config.hosts.includes('claude')) {
    const rel = `${cfgPrefix}integrations/claude-mcp.json`;
    entries.push({
      host: 'claude', kind: 'mcp', id: 'scopegrain',
      compatibility: 'documented-only', modelSelection: 'host-policy',
      permissionScope: policy.hosts.claude.permissionScope,
      source: rel, destination: '.mcp.json',
      manualMerge: true, activationMode: 'merge', machineLocal: true,
      note: 'machine-local absolute paths; merge mcpServers.scopegrain into '
        + 'the project Claude MCP config (.mcp.json) and keep that file '
        + 'unversioned; regenerate per machine with `host activate --host '
        + 'claude --apply` after relocating the project or installation',
    });
  }
  if (config.hosts.includes('codex')) {
    const rel = `${cfgPrefix}integrations/codex-mcp.toml`;
    entries.push({
      host: 'codex', kind: 'mcp', id: 'scopegrain',
      compatibility: 'documented-only', modelSelection: 'host-policy',
      permissionScope: policy.hosts.codex.permissionScope,
      source: rel, destination: '.codex/config.toml',
      manualMerge: true, activationMode: 'merge', machineLocal: true,
      note: 'machine-local absolute paths; merge [mcp_servers.scopegrain] '
        + 'into the project Codex config (.codex/config.toml, which also '
        + 'carries the [agents.*] declarations) and keep that file '
        + 'unversioned; regenerate per machine with `host activate --host '
        + 'codex --apply` after relocating the project or installation',
    });
  }
  if (config.hosts.includes('opencode')) {
    const rel = `${cfgPrefix}integrations/opencode-mcp.json`;
    entries.push({
      host: 'opencode', kind: 'mcp', id: 'scopegrain',
      variant: 'v2', selectionRequired: false,
      compatibility: 'documented-only', modelSelection: 'host-policy',
      permissionScope: policy.hosts.opencode.permissionScope,
      source: rel, destination: 'opencode.jsonc',
      manualMerge: true, activationMode: 'merge', machineLocal: true,
      note: 'machine-local absolute paths; merge mcp.servers.scopegrain into '
        + 'the project OpenCode config (opencode.jsonc, or opencode.json when '
        + 'the project uses that name) and keep that file unversioned; '
        + 'regenerate per machine with `host activate --host opencode --apply` '
        + 'after relocating the project or installation',
    });
    // Active project-local OpenCode config: OpenCode loads
    // `.opencode/opencode.json` as an additional project config document
    // that deep-merges with root opencode.json/opencode.jsonc (verified
    // against opencode v2.6.7). Writing it whole-file under the project
    // `.opencode` host root enables the MCP server out of the box without
    // touching the user-owned root config (which stays a disclosed
    // manual-merge target above). Create-only: an existing divergent file
    // is a conflict, never merged or overwritten.
    const projectConfigRel =
      `${cfgPrefix}integrations/native/opencode/.opencode/opencode.json`;
    files.push({
      rel: projectConfigRel,
      content: renderOpencodeProjectConfig(
        opencodeLaunch, projectRoot, configRel),
    });
    entries.push({
      host: 'opencode', kind: 'mcp-config', id: 'scopegrain',
      variant: 'v2', selectionRequired: false,
      compatibility: 'documented-only', modelSelection: 'host-policy',
      permissionScope: policy.hosts.opencode.permissionScope,
      source: projectConfigRel,
      destination: '.opencode/opencode.json',
      manualMerge: true, activationMode: 'apply', machineLocal: true,
      note: 'active project-local OpenCode config (.opencode/opencode.json) '
        + 'with mcp.servers.scopegrain enabled (disabled:false); OpenCode '
        + 'deep-merges it next to any root opencode.json/opencode.jsonc, '
        + 'which stays untouched; machine-local absolute paths; regenerate '
        + 'per machine with `host activate --host opencode --apply` after '
        + 'relocating the project or installation',
    });
  }

  if (config.hosts.includes('copilot')) {
    const rel = `${cfgPrefix}integrations/copilot-mcp.json`;
    entries.push({
      host: 'copilot', kind: 'mcp', id: 'scopegrain',
      compatibility: 'documented-only', modelSelection: 'host-policy',
      permissionScope: policy.hosts.copilot.permissionScope,
      source: rel, destination: '.vscode/mcp.json',
      manualMerge: true, activationMode: 'merge', machineLocal: true,
      note: 'machine-local absolute paths; merge servers.scopegrain into '
        + 'the workspace VS Code MCP config (.vscode/mcp.json) and keep '
        + 'that file unversioned; Copilot CLI also reads project .mcp.json '
        + 'or .github/mcp.json (mcpServers shape); regenerate per machine '
        + 'after relocating the project or installation',
    });
  }
  if (config.hosts.includes('cursor')) {
    const rel = `${cfgPrefix}integrations/cursor-mcp.json`;
    entries.push({
      host: 'cursor', kind: 'mcp', id: 'scopegrain',
      compatibility: 'documented-only', modelSelection: 'host-policy',
      permissionScope: policy.hosts.cursor.permissionScope,
      source: rel, destination: '.cursor/mcp.json',
      manualMerge: true, activationMode: 'merge', machineLocal: true,
      note: 'machine-local absolute paths; merge mcpServers.scopegrain '
        + 'into the project Cursor MCP config (.cursor/mcp.json) and keep '
        + 'that file unversioned; regenerate per machine after relocating '
        + 'the project or installation',
    });
  }
  // Tier-2b MCP merge targets. Project-level destinations (roo, kilo,
  // gemini-cli) use kind 'mcp' â€” disclosed merge fragments like every
  // other shared host config. Cline and Windsurf have NO project-level
  // MCP config: their settings files are global (~), so their entries
  // use kind 'mcp-global' â€” it is NOT in activation's MERGE_KINDS, so the
  // GLOBAL_DEST skip classifies it manual-only and doctor never tries to
  // resolve a `~` destination as a project merge target (mirroring the
  // hermes global-root contract).
  if (config.hosts.includes('cline')) {
    const rel = `${cfgPrefix}integrations/cline-mcp.json`;
    entries.push({
      host: 'cline', kind: 'mcp-global', id: 'scopegrain',
      compatibility: 'documented-only', modelSelection: 'host-policy',
      permissionScope: policy.hosts.cline.permissionScope,
      source: rel,
      destination: `${HOST_HOME_ROOTS.cline}/data/settings/cline_mcp_settings.json`,
      manualMerge: true, activationMode: 'merge',
      note: 'GLOBAL file, never written: Cline has no project-level MCP '
        + 'config. CLI users merge mcpServers.scopegrain into '
        + '~/.cline/data/settings/cline_mcp_settings.json (or the file '
        + 'named by CLINE_MCP_SETTINGS_PATH); the VS Code extension edits '
        + 'its own cline_mcp_settings.json under globalStorage via the '
        + 'MCP Servers panel. Fragment embeds machine-local absolute '
        + 'paths â€” regenerate per machine after relocating the project '
        + 'or installation',
    });
  }
  if (config.hosts.includes('roo')) {
    const rel = `${cfgPrefix}integrations/roo-mcp.json`;
    entries.push({
      host: 'roo', kind: 'mcp', id: 'scopegrain',
      compatibility: 'documented-only', modelSelection: 'host-policy',
      permissionScope: policy.hosts.roo.permissionScope,
      source: rel, destination: '.roo/mcp.json',
      manualMerge: true, activationMode: 'merge', machineLocal: true,
      note: 'machine-local absolute paths; merge mcpServers.scopegrain '
        + 'into the project Roo MCP config (.roo/mcp.json) and keep that '
        + 'file unversioned; regenerate per machine after relocating the '
        + 'project or installation',
    });
  }
  if (config.hosts.includes('kilo')) {
    const rel = `${cfgPrefix}integrations/kilo-mcp.json`;
    entries.push({
      host: 'kilo', kind: 'mcp', id: 'scopegrain',
      compatibility: 'documented-only', modelSelection: 'host-policy',
      permissionScope: policy.hosts.kilo.permissionScope,
      source: rel, destination: 'kilo.jsonc',
      manualMerge: true, activationMode: 'merge', machineLocal: true,
      note: 'machine-local absolute paths; merge mcp.scopegrain into the '
        + 'project Kilo config (kilo.jsonc at the project root, or '
        + '.kilo/kilo.jsonc which takes precedence) and keep that file '
        + 'unversioned; regenerate per machine after relocating the '
        + 'project or installation',
    });
  }
  if (config.hosts.includes('gemini-cli')) {
    const rel = `${cfgPrefix}integrations/gemini-cli-mcp.json`;
    entries.push({
      host: 'gemini-cli', kind: 'mcp', id: 'scopegrain',
      compatibility: 'documented-only', modelSelection: 'host-policy',
      permissionScope: policy.hosts['gemini-cli'].permissionScope,
      source: rel, destination: '.gemini/settings.json',
      manualMerge: true, activationMode: 'merge', machineLocal: true,
      note: 'machine-local absolute paths; merge mcpServers.scopegrain '
        + 'into the project Gemini CLI settings (.gemini/settings.json) '
        + 'and keep that file unversioned; regenerate per machine after '
        + 'relocating the project or installation',
    });
  }
  if (config.hosts.includes('windsurf')) {
    const rel = `${cfgPrefix}integrations/windsurf-mcp.json`;
    entries.push({
      host: 'windsurf', kind: 'mcp-global', id: 'scopegrain',
      compatibility: 'documented-only', modelSelection: 'host-policy',
      permissionScope: policy.hosts.windsurf.permissionScope,
      source: rel,
      destination: `${HOST_HOME_ROOTS.windsurf}/mcp_config.json`,
      manualMerge: true, activationMode: 'merge',
      note: 'GLOBAL file, never written: Windsurf (legacy Cascade / '
        + 'Devin Desktop) keeps MCP servers in the per-user '
        + '~/.codeium/windsurf/mcp_config.json â€” merge '
        + 'mcpServers.scopegrain manually or use the MCP panel. Fragment '
        + 'embeds machine-local absolute paths â€” regenerate per machine '
        + 'after relocating the project or installation',
    });
  }

  // Generic: the scaffold fragment exists (render.mjs emits it at init)
  // but no canonical merge target is defined for an unknown host â€” the
  // entry is registered with a null destination so `host manifest`
  // discloses the merge target as `shared` instead of staying silent.
  if (config.hosts.includes('generic')) {
    const rel = `${cfgPrefix}integrations/generic-mcp.json`;
    entries.push({
      host: 'generic', kind: 'mcp', id: 'scopegrain',
      compatibility: 'documented-only', modelSelection: 'host-policy',
      permissionScope: policy.hosts.generic.permissionScope,
      source: rel, destination: null,
      manualMerge: true, activationMode: 'merge', machineLocal: true,
      note: 'generic scaffold: merge mcpServers.scopegrain into the '
        + 'host\'s own MCP configuration â€” no canonical destination file '
        + 'exists for an unspecified host. The fragment embeds '
        + 'machine-local absolute paths; keep the merged file unversioned '
        + 'and regenerate per machine after relocating the project or '
        + 'installation',
    });
  }

  // Antigravity project-scope MCP (.agents/mcp_config.json): dedicated whole
  // file under the .agents harness root â€” create-only applyable with the same
  // conflict semantics as every projected file. Launch parity with
  // render.mjs (task 529): dev mode embeds node + absolute serverPath
  // (regenerate per machine after relocating project/installation);
  // global mode emits the bare `scopegrain` shim with no absolute server
  // path embedded. The fragment in
  // `integrations/antigravity-mcp.json` stays a disabled manual-merge proposal.
  if (config.hosts.includes('antigravity')) {
    const launch = wholeFileLaunch.launch
      ?? ['node', effectiveServerPath];
    const rel = `${cfgPrefix}integrations/native/antigravity/.agents/mcp_config.json`;
    files.push({
      rel,
      content: JSON.stringify({
        'x-scopegrain-version': version,
        mcpServers: {
          scopegrain: {
            command: launch[0],
            args: [...launch.slice(1),
              '--project', projectRoot,
              '--config', configRel],
          },
        },
      }, null, 2) + '\n',
    });
    entries.push({
      host: 'antigravity', kind: 'mcp-config', id: 'scopegrain',
      compatibility: 'documented-only', modelSelection: 'host-policy',
      permissionScope: policy.hosts.antigravity.permissionScope,
      source: rel, destination: '.agents/mcp_config.json',
      manualMerge: true, activationMode: 'apply',
      machineLocal: !wholeFileLaunch.shim,
      note: wholeFileLaunch.shim
        ? 'launch via the bare `scopegrain` shim found on PATH (no '
          + 'absolute server path embedded); regenerate with host '
          + 'activate --host antigravity --surface <app-cli|ide> --apply '
          + 'after relocating the project or uninstalling the global '
          + 'scopegrain installation'
        : 'machine-local absolute paths; regenerate per machine with '
          + 'host activate --host antigravity --surface <app-cli|ide> --apply '
          + 'after relocating the project or installation',
    });
    // Global Antigravity plugin route (same product, user-level scope).
    // The project-local entries above are the only ones ever written; the
    // global root is disclosed as a manual-only destination with its exact
    // steps, never merged and never a second copy of the project's
    // `scopegrain-*` ids (which would shadow them at discovery time).
    const globalRel =
      `${cfgPrefix}integrations/native/antigravity/global-plugin.md`;
    files.push({
      rel: globalRel,
      content: wrapManaged(antigravityGlobalInstructions(cfgPrefix)),
    });
    entries.push({
      host: 'antigravity', kind: 'instructions', id: 'global-plugin',
      compatibility: 'documented-only', modelSelection: 'host-policy',
      permissionScope: policy.hosts.antigravity.permissionScope,
      source: globalRel, destination: globalRel,
      manualMerge: true, activationMode: 'manual',
    });
    entries.push({
      host: 'antigravity', kind: 'plugin-global', id: 'scopegrain',
      compatibility: 'documented-only', modelSelection: 'host-policy',
      permissionScope: policy.hosts.antigravity.permissionScope,
      source: globalRel, destination: ANTIGRAVITY_GLOBAL_PLUGIN_ROOT,
      manualMerge: true, activationMode: 'manual',
      note: 'GLOBAL plugin root, never written: review the generated steps '
        + 'and install the Antigravity plugin by hand; the project-local '
        + '.agents route stays canonical',
    });
  }

  // Devin project-scope MCP. Devin v3000.3+ reads the dedicated
  // `.devin/mcp_config.json`; older versions read `mcpServers` inside the
  // shared `.devin/config.json` and migrate it automatically on startup.
  // The dedicated file is a WHOLE new file â€” create-only applyable with
  // the same conflict semantics as every projected file â€” while the
  // legacy destination stays a manual-merge proposal (kind 'mcp'). Launch
  // parity with render.mjs (task 529): dev mode embeds node + absolute
  // serverPath in both files (regenerate per machine after relocating the
  // project or installation); global mode emits the bare `scopegrain`
  // shim with no absolute server path embedded. Devin does not expand env
  // vars in this file, so no templating is possible.
  if (config.hosts.includes('devin')) {
    const launch = wholeFileLaunch.launch
      ?? ['node', effectiveServerPath];
    const mcpContent = JSON.stringify({
      'x-scopegrain-version': version,
      mcpServers: {
        scopegrain: {
          command: launch[0],
          args: [...launch.slice(1),
            '--project', projectRoot,
            '--config', configRel],
        },
      },
    }, null, 2) + '\n';
    const meta = {
      compatibility: 'documented-only', modelSelection: 'host-policy',
      permissionScope: policy.hosts.devin.permissionScope,
    };
    const mcpRel =
      `${cfgPrefix}integrations/native/devin/.devin/mcp_config.json`;
    files.push({ rel: mcpRel, content: mcpContent });
    entries.push({
      host: 'devin', kind: 'mcp-config', id: 'scopegrain', ...meta,
      source: mcpRel, destination: '.devin/mcp_config.json',
      manualMerge: true, activationMode: 'apply',
      machineLocal: !wholeFileLaunch.shim,
      note: wholeFileLaunch.shim
        ? 'launch via the bare `scopegrain` shim found on PATH (no '
          + 'absolute server path embedded); regenerate with host '
          + 'activate --host devin --apply after relocating the project '
          + 'or uninstalling the global scopegrain installation'
        : 'machine-local absolute paths; regenerate per machine with '
          + 'host activate --host devin --apply after relocating the '
          + 'project or installation',
    });
    const legacyRel =
      `${cfgPrefix}integrations/native/devin/.devin/config.json`;
    files.push({ rel: legacyRel, content: mcpContent });
    entries.push({
      host: 'devin', kind: 'mcp', id: 'scopegrain', ...meta,
      source: legacyRel, destination: '.devin/config.json',
      manualMerge: true, activationMode: 'merge',
      machineLocal: !wholeFileLaunch.shim,
      note: 'legacy pre-v3000.3 path: manually merge the mcpServers '
        + 'subtree into the shared Devin config file',
    });
  }

  // Native pre-edit gate hooks for the validated pilot hosts. These are
  // still proposals inside the harness-owned integrations tree; only the
  // explicit host activation opt-in can materialize their project-local
  // destinations. The bridge and hook/plugin files embed machine-local
  // absolute paths, so their entries are machineLocal like the MCP files.
  const gateArtifacts = renderGateArtifacts({
    configRel, projectRoot, installRoot, hosts: config.hosts,
    ...(toolRisk === undefined ? {} : { toolRisk }),
  });
  files.push(...gateArtifacts.files);
  entries.push(...gateArtifacts.entries);

  // Support-tier normalization: every entry carries the effective tier for
  // its host+variant. Entries without a variant carry the host-level tier;
  // entries shared across surfaces (e.g. the antigravity mcp-config) keep
  // the host-level default â€” the effective tier for a SELECTED surface is
  // resolved at activation time (prepareActivation/applyActivation).
  for (const e of entries) {
    e.supportTier = effectiveSupportTier(e.host, e.variant);
  }

  const perHost = {};
  for (const host of config.hosts) {
    const base = host in PROVISIONAL_HOSTS ? {
      sources: [...PROVISIONAL_HOSTS[host].sources],
      permissionScope: PROVISIONAL_HOSTS[host].permissionScope,
      compatibility: 'provisional', modelSelection: 'host-policy',
      format: 'provisional',
    } : host in MINIMAL_PROFILE_HOSTS && !(host in policy.hosts) ? {
      sources: [...MINIMAL_PROFILE_HOSTS[host].sources],
      permissionScope: MINIMAL_PROFILE_HOSTS[host].permissionScope,
      compatibility: 'documented-only', modelSelection: 'host-policy',
      format: 'minimal-profile',
    } : {
      sources: policy.hosts[host].sources,
      permissionScope: policy.hosts[host].permissionScope,
      compatibility: 'documented-only', modelSelection: 'host-policy',
    };
    // Host-level tier is the default for every surface; surface overrides
    // are exposed only when the host declares one (antigravity ide).
    perHost[host] = { supportTier: effectiveSupportTier(host), ...base };
    const overrides = HOST_SURFACE_SUPPORT_TIERS[host];
    if (overrides !== undefined) {
      perHost[host].surfaceSupportTiers = { ...overrides };
    }
  }
  return {
    files,
    // Declared omissions of the read-only policy (never silent): the
    // workspace catalog does not mount these agents, so no bridge exists
    // for them. Consumers surface both the strings and the structured ids.
    warnings: readOnlyWarnings,
    readOnlyOmitted,
    activationPlan: {
      // v2 adds hook-gate/hook-gate-bridge entries and the optional
      // sharedConfig marker that bars wholesale host-config reconcile.
      schemaVersion: 2,
      activation: policy.activation,
      hooksInstalled: false,
      nativeHostTested: false,
      writeHostRoots: policy.writeHostRoots,
      hosts: perHost,
      entries,
      note: 'reviewable proposals; activationMode decides the contract per '
        + 'entry â€” "apply" destinations may be written by the explicit '
        + '`host activate --apply` opt-in, "merge"/"manual" destinations are '
        + 'never written. `manualMerge` is retained only for consumers of '
        + 'the legacy schema and is deprecated in favor of activationMode.',
    },
  };
}
