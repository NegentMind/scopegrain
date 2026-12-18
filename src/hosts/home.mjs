// SPDX-License-Identifier: Apache-2.0
// Single source of truth for host HOME roots (task 677): which environment
// variable names a user's home on each platform, how a documented global
// host path (~/.claude, ~/.codex, ~/.config/opencode, ...) is spelled for an
// operator on that platform, and how such a token is recognized before it is
// ever treated as a project-relative destination.
//
// Why this exists on Windows:
// - os.homedir()/Node honor USERPROFILE on win32, but shells differ: Git
//   Bash and MSYS set HOME to an MSYS-style root (/c/Users/x), which joined
//   with 'AppData' produces a path win32 cannot open. USERPROFILE must win
//   on win32; HOME still wins on POSIX.
// - A global host path may be written as ~/x, ~\x, %USERPROFILE%\x,
//   $env:USERPROFILE\x, $HOME/x or ${HOME}/x. Only the first two were
//   recognized by activation before this module; any other spelling was
//   canonicalized as a PROJECT-relative destination. Recognizing every
//   spelling here is what keeps a global path out of the project tree.
// - Descriptor fields keep the canonical, platform-independent '~/...'
//   token (machine-readable metadata must not depend on the renderer's
//   platform); renderHostHome is the display boundary that turns it into
//   the platform form (%USERPROFILE%\... on win32, ~/... elsewhere).
//
// Comparison never re-derives its own rules: render.samePath delegates
// win32 path identity to portableKey from core/paths.mjs (single comparison
// canonicalization), keeping POSIX byte-exact.

import os from 'node:os';

// One alternation for every documented home spelling. Case-insensitive:
// Windows environment variable names are case-insensitive, and PowerShell
// accepts $env:USERPROFILE in any casing.
const HOME_TOKEN =
  /^(?:~|%userprofile%|\$env:userprofile|\$(?:env:)?home|\$\{home\})(?=[\\/]|$)/i;

// Is this string a global host path token (bare home or home + relative)?
// Accepts both separator styles on every platform: a win32 path token may
// reach a POSIX renderer (and vice versa) through a merged config file.
export function isHostHomeToken(value) {
  return typeof value === 'string' && HOME_TOKEN.test(value.trim());
}

// Canonical form of any recognized token: '~' or '~/<posix relative>'.
// Throws INVALID_PATH for a non-home string (never silently prefixes one).
export function canonicalHomeToken(value) {
  if (!isHostHomeToken(value)) {
    throw Object.assign(
      new Error(`not a host home token: ${String(value)}`),
      { code: 'INVALID_PATH' });
  }
  const trimmed = value.trim();
  const matched = HOME_TOKEN.exec(trimmed)[0];
  const segments = trimmed.slice(matched.length)
    .split(/[\\/]+/)
    .filter((s) => s !== '' && s !== '.');
  return segments.length === 0 ? '~' : `~/${segments.join('/')}`;
}

// The user's home directory for host-path purposes.
// Precedence:
//   injected env.home (test seam, unchanged) >
//   win32: USERPROFILE > HOMEDRIVE+HOMEPATH > HOME (MSYS/Git Bash) >
//          os.homedir()
//   POSIX: HOME > USERPROFILE > os.homedir()
// Values are returned trimmed and unmodified; callers join them with the
// path flavor of the platform they are describing.
export function resolveHostHome(env = process.env, platform = process.platform) {
  const usable = (v) => typeof v === 'string' && v.trim() !== '';
  if (usable(env.home)) return env.home.trim();
  if (platform === 'win32') {
    if (usable(env.USERPROFILE)) return env.USERPROFILE.trim();
    if (usable(env.HOMEDRIVE) && typeof env.HOMEPATH === 'string'
        && env.HOMEPATH !== '') {
      return `${env.HOMEDRIVE}${env.HOMEPATH}`;
    }
    // Git Bash/MSYS export a POSIX-looking HOME; it is only a fallback
    // after the native Windows roots above.
    if (usable(env.HOME)) return env.HOME.trim();
    return os.homedir();
  }
  if (usable(env.HOME)) return env.HOME.trim();
  if (usable(env.USERPROFILE)) return env.USERPROFILE.trim();
  return os.homedir();
}

// Platform spelling of a home token for operator-facing text.
// '~/.claude' -> '%USERPROFILE%\\.claude' on win32, unchanged on POSIX.
export function renderHostHome(token = '~', platform = process.platform) {
  const canonical = canonicalHomeToken(token);
  if (platform !== 'win32') return canonical;
  if (canonical === '~') return '%USERPROFILE%';
  return `%USERPROFILE%\\${canonical.slice(2).split('/').join('\\')}`;
}

// Absolute resolution of a home token is deliberately absent: the harness
// never writes a global host root, so no code path may open one. Callers
// that only need the user's home directory use resolveHostHome directly.

// Canonical home-root tokens documented by this repository. Descriptors,
// instructions and tests reference these instead of scattering literals; the
// values stay platform-independent ('~/...') and renderHostHome spells them
// for an operator. opencode is the documented user-global OpenCode config
// root - declared here (and never written) even though no adapter targets it.
export const HOST_HOME_ROOTS = Object.freeze({
  claude: '~/.claude',
  codex: '~/.codex',
  opencode: '~/.config/opencode',
  hermes: '~/.hermes',
  cline: '~/.cline',
  windsurf: '~/.codeium/windsurf',
  antigravityPlugin: '~/.gemini/config/plugins/scopegrain',
});
