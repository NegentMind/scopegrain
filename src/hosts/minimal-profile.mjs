// SPDX-License-Identifier: Apache-2.0
// Minimal host profiles for Gemini CLI and Zed (task 590), extended with
// CodeBuddy and JoyCode (task 594).
//
// Boundary consumed from the ECC integration chain, never reopened here:
//  - 560(a): only declarative Scopegrain resources may enter; executables,
//    hooks, plugins and installers stay out of the frontier.
//  - 562: Scopegrain is the only writer; no second registry and no global
//    host state.
//  - 570/592: one declarative source per host surface; every adapter follows
//    the same host pattern.
//  - 597: `.gemini` (1 file) is a host root owned by the gemini-cli adapter;
//    `.zed` (1 file) is a renderer root owned by 590. Neither root is copied.
//  - 594: `.codebuddy` (6 files, 4 executables) is a renderer root owned by
//    this task; JoyCode has no ECC hidden root in the 597 census at all
//    (declared as null, never invented).
//
// This module holds DECLARATIONS ONLY: nothing here reads or writes a host
// root, and no ECC bytes enter. Every host declared here gets the minimal
// profile by default - the surfaces a host documents are named and every
// missing surface is declared ABSENT instead of fabricated. None of them has
// a native pre-edit hook artifact or a gate command: the same absence
// policy/ecc-hook-profiles.json records as a `documented-only` row (no
// gateArtifacts, no destinations, command null) and gateProposal reports as
// documented-only.

import { err } from '../core/errors.mjs';
import { KNOWN_HOSTS } from '../core/config.mjs';

// Closed vocabulary for one surface state:
//  documented       the adapter projects the surface from a documented format
//  documented-toml  the command dialect is TOML (Gemini custom commands)
//  manual-merge     a proposal exists; the host file is merged by hand
//  host-policy      the host settings file is policy, never written
//  absent           the surface does not exist; declared, never fabricated
export const SURFACE_STATES = Object.freeze([
  'documented', 'documented-toml', 'manual-merge', 'host-policy', 'absent',
]);

// The two surfaces the contract of 590 requires every host to declare: no
// native hook artifact and no gate command. Both stay absent until a host
// gate surface is verified (605/606 and an explicit owner consent).
export const REQUIRED_ABSENCES = Object.freeze(['hooks', 'gate']);

const GEMINI_SOURCES = Object.freeze([
  'https://geminicli.com/docs/cli/using-agent-skills/',
  'https://geminicli.com/docs/cli/custom-commands/',
  'https://geminicli.com/docs/cli/gemini-md/',
  'https://geminicli.com/docs/tools/mcp-server/',
]);

export const MINIMAL_PROFILE_HOSTS = Object.freeze({
  'gemini-cli': Object.freeze({
    profile: 'minimal',
    eccRoot: '.gemini',
    eccFiles: 1,
    eccVerdict: 'host',
    settingsFile: '.gemini/settings.json',
    settingsPolicy: 'never-written',
    surfaces: Object.freeze({
      skills: 'documented',
      commands: 'documented-toml',
      agents: 'absent',
      hooks: 'absent',
      mcp: 'manual-merge',
      gate: 'absent',
    }),
    projection: 'The ECC `.gemini` root carries the GEMINI.md context only. '
      + 'The gemini-cli adapter owns GEMINI.md as a managed entrypoint '
      + 'bridge; the ECC file is never copied. Skills and TOML custom '
      + 'commands project from the canonical catalog; MCP stays a manual '
      + 'merge into .gemini/settings.json with trust never emitted.',
    permissionScope: 'No agent bridges are emitted (no documented '
      + 'project-level agent root). Workspace skills require a trusted '
      + 'folder. MCP `trust` is never set: server approval stays '
      + 'interactive. No hook artifact or gate command exists.',
    sources: GEMINI_SOURCES,
  }),
  zed: Object.freeze({
    profile: 'minimal',
    eccRoot: '.zed',
    eccFiles: 1,
    eccVerdict: 'renderer',
    settingsFile: '.zed/settings.json',
    settingsPolicy: 'never-written',
    surfaces: Object.freeze({
      skills: 'absent',
      commands: 'absent',
      agents: 'absent',
      hooks: 'absent',
      mcp: 'absent',
      gate: 'absent',
    }),
    projection: 'The ECC `.zed` root is one settings file carrying agent '
      + 'tool permissions - host policy, never copied. No project-level '
      + 'skill, command, agent, hook or MCP format is verified for Zed in '
      + 'this repository, so none is fabricated.',
    permissionScope: 'Host policy only: the project settings file is '
      + 'documented as host policy and is never written, merged or read as '
      + 'authority. No hook artifact or gate command exists.',
    sources: Object.freeze(['https://zed.dev/docs/']),
  }),
  // Task 594. Neither host has a verified project-level format in this
  // repository (offline task: no vendor documentation was consulted live),
  // so every surface is declared absent instead of guessed. The `.codebuddy`
  // ECC root carries installer executables that are never run; no settings
  // file is verified, so none is named.
  codebuddy: Object.freeze({
    profile: 'minimal',
    eccRoot: '.codebuddy',
    eccFiles: 6,
    eccVerdict: 'renderer',
    settingsFile: null,
    settingsPolicy: 'never-written',
    surfaces: Object.freeze({
      skills: 'absent',
      commands: 'absent',
      agents: 'absent',
      hooks: 'absent',
      mcp: 'absent',
      gate: 'absent',
    }),
    projection: 'The ECC `.codebuddy` root (6 files, 4 executables) is a '
      + 'renderer root owned by this task: the install/uninstall '
      + 'executables are never run and no ECC byte is copied. No '
      + 'project-level skill, command, agent, hook or MCP format is '
      + 'verified for CodeBuddy in this repository, so none is fabricated.',
    permissionScope: 'No settings file is verified for CodeBuddy, so none '
      + 'is named or written. No hook artifact, gate command, agent bridge '
      + 'or MCP server is emitted; every unverified surface fails closed.',
    sources: Object.freeze(['https://github.com/affaan-m/ECC']),
  }),
  joycode: Object.freeze({
    profile: 'minimal',
    eccRoot: null,
    eccFiles: 0,
    eccVerdict: null,
    settingsFile: null,
    settingsPolicy: 'never-written',
    surfaces: Object.freeze({
      skills: 'absent',
      commands: 'absent',
      agents: 'absent',
      hooks: 'absent',
      mcp: 'absent',
      gate: 'absent',
    }),
    projection: 'JoyCode has no ECC hidden root in the 597 census, so '
      + 'there is nothing to project or reconcile. No project-level skill, '
      + 'command, agent, hook or MCP format is verified for JoyCode in this '
      + 'repository, so none is fabricated.',
    permissionScope: 'No settings file is verified for JoyCode, so none is '
      + 'named or written. No hook artifact, gate command, agent bridge or '
      + 'MCP server is emitted; every unverified surface fails closed.',
    sources: Object.freeze(['https://github.com/affaan-m/ECC']),
  }),
});

// The declared minimal profile of one admitted host. Unknown hosts fail
// closed exactly like every other closed host table.
export function minimalProfile(host) {
  if (typeof host !== 'string' || !KNOWN_HOSTS.includes(host)
      || !Object.hasOwn(MINIMAL_PROFILE_HOSTS, host)) {
    throw err('UNKNOWN_HOST',
      `unknown minimal-profile host '${String(host)}'; known: `
      + `${Object.keys(MINIMAL_PROFILE_HOSTS).join(', ')}`);
  }
  return MINIMAL_PROFILE_HOSTS[host];
}

// Surface names declared absent for a host, sorted. Never empty: hooks and
// the gate command are absent by contract for both hosts.
export function declaredAbsences(host) {
  const { surfaces } = minimalProfile(host);
  return Object.keys(surfaces).filter((k) => surfaces[k] === 'absent').sort();
}
