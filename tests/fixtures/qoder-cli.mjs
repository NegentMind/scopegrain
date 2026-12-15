#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// FIXTURE MODEL of the documented Qoder plugin CLI subset - it is NOT Qoder.
//
// ECC's pinned `.qoder-plugin/README.md` documents exactly three commands:
// `qoder plugins validate . --strict`, `qoder plugins install .` and
// `qoder plugins list` (the IDE path is a ZIP upload and is not modelled).
// This script implements only that subset as a strict, deterministic model so
// the Scopegrain Qoder projection can be checked structurally, in a temp
// directory, with no host and no network. Passing here does NOT prove that a
// real Qoder binary accepts, discovers or enforces anything: that is the
// native pilot, which remains queued for the owner.
//
// Usage:
//   node qoder-cli.mjs plugins validate <bundleRoot> [--strict]
//   node qoder-cli.mjs plugins install <bundleRoot>
//   node qoder-cli.mjs plugins list
//
// QODER_HOME (absolute) is required by install/list and is the ONLY root this
// fixture ever writes to.
import fs from 'node:fs';
import path from 'node:path';

const MAX_BYTES = 256 * 1024;
const PLUGIN_DIR = '.qoder-plugin';
const MANIFEST_KEYS = new Set([
  'name', 'displayName', 'version', 'description', 'author', 'homepage',
  'repository', 'license', 'keywords', 'skills', 'commands', 'agents',
  'mcpServers', 'hooks',
]);
const POINTER_KEYS = ['skills', 'commands', 'agents', 'mcpServers', 'hooks'];
const EVENTS = new Set([
  'SessionStart', 'PreToolUse', 'PostToolUse', 'Stop', 'SubagentStop',
  'Notification', 'PreCompact', 'UserPromptSubmit',
]);
const NAME_RE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const SEMVER = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
const BARE_TOKEN = /^[A-Za-z0-9._-]+$/;
const SCRIPT_ARG = /\.(?:mjs|cjs|js|json)$/;

class CliError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function readJson(file, label) {
  let st;
  try {
    st = fs.lstatSync(file);
  } catch {
    throw new CliError('MISSING', `${label} does not exist: ${file}`);
  }
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new CliError('NOT_A_FILE', `${label} is not a regular file: ${file}`);
  }
  if (st.size > MAX_BYTES) {
    throw new CliError('TOO_LARGE', `${label} exceeds ${MAX_BYTES} bytes`);
  }
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    throw new CliError('MALFORMED_JSON', `${label} is not valid JSON`);
  }
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

// Structural model of `qoder plugins validate`. `--strict` promotes warnings
// to errors; every check below is a documented-shape check, never a claim
// about a real host.
function validate(bundleRoot, { strict }) {
  const errors = [];
  const warnings = [];
  const fail = (code, message) => errors.push({ code, message });
  const warn = (code, message) => {
    (strict ? errors : warnings).push({ code, message });
  };
  const root = path.resolve(bundleRoot);
  const pluginDir = path.join(root, PLUGIN_DIR);
  const manifestPath = path.join(pluginDir, 'plugin.json');
  const manifest = readJson(manifestPath, 'plugin manifest');

  if (!isPlainObject(manifest)) {
    fail('INVALID_MANIFEST', 'plugin.json must be an object');
    return { errors, warnings, manifest: null };
  }
  for (const key of Object.keys(manifest)) {
    if (!MANIFEST_KEYS.has(key)) {
      fail('UNKNOWN_KEY', `plugin.json has unknown key '${key}'`);
    }
  }
  if (typeof manifest.name !== 'string' || !NAME_RE.test(manifest.name)) {
    fail('INVALID_NAME', 'name must be lowercase alnum segments joined by -');
  }
  if (typeof manifest.version !== 'string' || !SEMVER.test(manifest.version)) {
    fail('INVALID_VERSION', 'version must be semver');
  }
  if (typeof manifest.description !== 'string'
      || manifest.description.trim() === '') {
    fail('INVALID_DESCRIPTION', 'description must be a non-empty string');
  }
  const author = manifest.author;
  if (!((isPlainObject(author) && typeof author.name === 'string')
      || (typeof author === 'string' && author !== ''))) {
    fail('INVALID_AUTHOR', 'author must be a string or an object with name');
  }
  for (const key of POINTER_KEYS) {
    const value = manifest[key];
    if (value === undefined) continue;
    if (typeof value !== 'string' || value === ''
        || !value.startsWith('./')) {
      fail('INVALID_POINTER', `${key} must be a './'-relative string`);
      continue;
    }
    const target = path.resolve(root, value);
    if (!target.startsWith(root + path.sep) && target !== root) {
      fail('POINTER_OUTSIDE', `${key} points outside the bundle: ${value}`);
      continue;
    }
    if (!fs.existsSync(target)) {
      fail('POINTER_MISSING', `${key} -> ${value} does not exist`);
    }
  }

  // Hooks: exec-form only. A shell string, a foreign interpolation token or a
  // non-command hook type is rejected.
  if (manifest.hooks !== undefined) {
    const hooksPath = path.resolve(root, manifest.hooks);
    let hooks;
    try {
      hooks = readJson(hooksPath, 'hooks file');
    } catch (e) {
      fail(e.code, e.message);
      hooks = null;
    }
    if (hooks !== null) {
      if (!isPlainObject(hooks) || !isPlainObject(hooks.hooks)) {
        fail('INVALID_HOOKS', 'hooks file must carry a hooks object');
      } else {
        for (const [event, groups] of Object.entries(hooks.hooks)) {
          if (!EVENTS.has(event)) {
            fail('UNKNOWN_EVENT', `unknown hook event '${event}'`);
            continue;
          }
          if (!Array.isArray(groups) || groups.length === 0) {
            fail('INVALID_HOOKS', `${event} must be a non-empty array`);
            continue;
          }
          for (const [i, group] of groups.entries()) {
            const where = `${event}[${i}]`;
            if (!isPlainObject(group)) {
              fail('INVALID_HOOKS', `${where} must be an object`);
              continue;
            }
            for (const key of Object.keys(group)) {
              if (key !== 'matcher' && key !== 'hooks') {
                fail('UNKNOWN_KEY', `${where} has unknown key '${key}'`);
              }
            }
            if (group.matcher !== undefined
                && (typeof group.matcher !== 'string'
                  || group.matcher === '')) {
              fail('INVALID_HOOKS', `${where}.matcher must be a string`);
            }
            if (!Array.isArray(group.hooks) || group.hooks.length === 0) {
              fail('INVALID_HOOKS', `${where}.hooks must be a non-empty array`);
              continue;
            }
            for (const [j, hook] of group.hooks.entries()) {
              const hw = `${where}.hooks[${j}]`;
              if (!isPlainObject(hook)) {
                fail('INVALID_HOOKS', `${hw} must be an object`);
                continue;
              }
              if (hook.type !== 'command') {
                fail('INVALID_HOOK_TYPE', `${hw}.type must be 'command'`);
              }
              if (typeof hook.command !== 'string' || hook.command === '') {
                fail('INVALID_HOOKS', `${hw}.command must be a string`);
              } else {
                // Exec form: command is ONE executable. A path-shaped value
                // must exist; a bare token is a PATH lookup and must not
                // smuggle a shell string.
                if (hook.command.includes('${')) {
                  fail('INTERPOLATION',
                    `${hw}.command carries an interpolation token`);
                }
                if (/[\r\n]/.test(hook.command)) {
                  fail('INVALID_HOOKS', `${hw}.command has a newline`);
                }
                if (/[\\/]/.test(hook.command)) {
                  if (!fs.existsSync(hook.command)) {
                    fail('COMMAND_MISSING',
                      `${hw}.command is not an existing executable: `
                      + hook.command);
                  }
                } else if (!BARE_TOKEN.test(hook.command)) {
                  fail('SHELL_STRING',
                    `${hw}.command is not a single executable token: `
                    + hook.command);
                }
              }
              if (!Array.isArray(hook.args)
                  || !hook.args.every((a) => typeof a === 'string')) {
                fail('INVALID_HOOKS',
                  `${hw}.args must be a string array (exec form)`);
              } else {
                for (const arg of hook.args) {
                  const tokens = arg.match(/\$\{[^}]*\}/g) ?? [];
                  for (const token of tokens) {
                    if (token !== '${QODER_PLUGIN_ROOT}') {
                      fail('INTERPOLATION',
                        `${hw}.args carries an unsupported token ${token}`);
                    }
                  }
                  // A script-like absolute argument must resolve: a hook
                  // pointing at a vanished file is never valid.
                  if (path.isAbsolute(arg) && SCRIPT_ARG.test(arg)
                      && !fs.existsSync(arg)) {
                    fail('ARG_MISSING',
                      `${hw}.args references a missing file: ${arg}`);
                  }
                }
              }
              if (hook.timeout !== undefined
                  && (!Number.isInteger(hook.timeout)
                    || hook.timeout < 1 || hook.timeout > 120)) {
                fail('INVALID_HOOKS', `${hw}.timeout must be 1..120 seconds`);
              }
              if (hook.statusMessage !== undefined
                  && typeof hook.statusMessage !== 'string') {
                fail('INVALID_HOOKS', `${hw}.statusMessage must be a string`);
              }
            }
          }
        }
      }
    }
  }

  // MCP: a referenced server entry with no documented disable marker would be
  // ENABLED by installing the plugin - a warning normally, an error under
  // --strict. This models Scopegrain's never-auto-enable posture, not a
  // verified Qoder behavior.
  if (manifest.mcpServers !== undefined) {
    const mcpPath = path.resolve(root, manifest.mcpServers);
    try {
      const mcp = readJson(mcpPath, 'MCP file');
      const servers = isPlainObject(mcp) && isPlainObject(mcp.mcpServers)
        ? mcp.mcpServers : null;
      if (servers === null) {
        fail('INVALID_MCP', 'MCP file must carry an mcpServers object');
      } else {
        for (const [id, entry] of Object.entries(servers)) {
          if (!isPlainObject(entry)
              || typeof entry.command !== 'string') {
            fail('INVALID_MCP', `mcpServers.${id} must carry a command`);
            continue;
          }
          if (entry.disabled !== true && entry.enabled !== false) {
            warn('MCP_AUTO_ENABLE',
              `mcpServers.${id} has no disable marker: installing the plugin `
              + 'would enable it');
          }
        }
      }
    } catch (e) {
      fail(e.code, e.message);
    }
  }

  return { errors, warnings, manifest };
}

function report(errors, warnings) {
  for (const w of warnings) {
    process.stderr.write(`WARN ${w.code}: ${w.message}\n`);
  }
  if (errors.length > 0) {
    for (const e of errors) {
      process.stderr.write(`ERROR ${e.code}: ${e.message}\n`);
    }
    return 1;
  }
  return 0;
}

function qoderHome() {
  const home = process.env.QODER_HOME;
  if (!home || !path.isAbsolute(home)) {
    throw new CliError('NO_HOME',
      'QODER_HOME must be an absolute path (the fixture never writes elsewhere)');
  }
  return path.resolve(home);
}

// Bounded copy that refuses links and non-regular files, and never leaves the
// destination tree.
function copyTree(src, dest) {
  const st = fs.lstatSync(src);
  if (st.isSymbolicLink()) {
    throw new CliError('LINK_REFUSED', `refusing to copy a link: ${src}`);
  }
  if (st.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const name of fs.readdirSync(src).sort()) {
      copyTree(path.join(src, name), path.join(dest, name));
    }
  } else if (st.isFile()) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  } else {
    throw new CliError('NOT_REGULAR', `refusing a non-regular file: ${src}`);
  }
}

function treeDigest(root) {
  const out = [];
  const walk = (abs) => {
    for (const name of fs.readdirSync(abs).sort()) {
      const p = path.join(abs, name);
      const st = fs.lstatSync(p);
      if (st.isDirectory()) walk(p);
      else out.push(`${path.relative(root, p).split(path.sep).join('/')}:`
        + `${fs.readFileSync(p).toString('base64')}`);
    }
  };
  walk(root);
  return out;
}

function install(bundleRoot) {
  const home = qoderHome();
  const root = path.resolve(bundleRoot);
  const { errors, warnings, manifest } = validate(root, { strict: false });
  const status = report(errors, warnings);
  if (status !== 0) return status;
  const target = path.join(home, 'plugins', manifest.name);
  if (fs.existsSync(target)) {
    const same = JSON.stringify(treeDigest(target))
      === JSON.stringify(treeDigest(path.join(root, PLUGIN_DIR)));
    if (!same) {
      throw new CliError('ALREADY_INSTALLED',
        `${manifest.name}@${manifest.version} already installed with different `
        + `content at ${target}; the fixture never overwrites`);
    }
    process.stdout.write(
      `already installed ${manifest.name}@${manifest.version}\n`);
    return 0;
  }
  copyTree(path.join(root, PLUGIN_DIR), target);
  process.stdout.write(
    `installed ${manifest.name}@${manifest.version} -> ${target}\n`);
  return 0;
}

function list() {
  const home = qoderHome();
  const plugins = path.join(home, 'plugins');
  if (!fs.existsSync(plugins)) {
    process.stdout.write('no plugins installed\n');
    return 0;
  }
  const rows = [];
  for (const name of fs.readdirSync(plugins).sort()) {
    const dir = path.join(plugins, name);
    if (!fs.statSync(dir).isDirectory()) continue;
    const manifest = readJson(path.join(dir, 'plugin.json'), 'installed manifest');
    rows.push(`${manifest.name} ${manifest.version} ${dir}`);
  }
  process.stdout.write(rows.length === 0
    ? 'no plugins installed\n' : `${rows.join('\n')}\n`);
  return 0;
}

function main(argv) {
  const [group, verb, ...rest] = argv;
  if (group !== 'plugins') {
    throw new CliError('UNKNOWN_COMMAND', 'expected: plugins <validate|install|list>');
  }
  if (verb === 'validate') {
    const flags = rest.filter((a) => a.startsWith('--'));
    const targets = rest.filter((a) => !a.startsWith('--'));
    if (targets.length !== 1) {
      throw new CliError('INVALID_ARGS', 'validate takes exactly one bundle root');
    }
    for (const f of flags) {
      if (f !== '--strict') throw new CliError('UNKNOWN_FLAG', f);
    }
    const { errors, warnings, manifest } = validate(targets[0],
      { strict: flags.includes('--strict') });
    const status = report(errors, warnings);
    if (status === 0) {
      process.stdout.write(`OK ${manifest.name}@${manifest.version}\n`);
    }
    return status;
  }
  if (verb === 'install') {
    if (rest.length !== 1) {
      throw new CliError('INVALID_ARGS', 'install takes exactly one bundle root');
    }
    return install(rest[0]);
  }
  if (verb === 'list') {
    if (rest.length !== 0) {
      throw new CliError('INVALID_ARGS', 'list takes no arguments');
    }
    return list();
  }
  throw new CliError('UNKNOWN_COMMAND', `unknown plugins verb '${verb}'`);
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (e) {
  process.stderr.write(`ERROR ${e.code ?? 'FAILED'}: ${e.message}\n`);
  process.exitCode = 1;
}
