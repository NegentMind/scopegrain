// SPDX-License-Identifier: Apache-2.0
// Read-only inspection of whether the optional project-local OpenCode gate
// artifacts are installed: the native plugin (`.opencode/plugins/
// scopegrain-gate.js`) and the runtime bridge it invokes
// (`.opencode/scopegrain-gate-bridge.mjs`). Doctor and the CLI context
// packet surface this state so a project can tell "gate installed" from
// "gate pending" without executing or repairing anything. The check never
// writes, never asserts isolation, and the files remain non-adversarial
// workflow control rather than a sandbox.
import { lstatOrNull } from './fsx.mjs';
import { resolveInside } from './paths.mjs';

export const OPENCODE_GATE_PATHS = Object.freeze({
  plugin: '.opencode/plugins/scopegrain-gate.js',
  bridge: '.opencode/scopegrain-gate-bridge.mjs',
});

export const OPENCODE_GATE_INSTALL_COMMAND =
  'scopegrain host activate --project . --host opencode --gate-only --apply';

function regularFile(projectRoot, rel, label) {
  try {
    const abs = resolveInside(projectRoot, rel, label);
    const st = lstatOrNull(abs);
    return !!(st && st.isFile() && !st.isSymbolicLink());
  } catch {
    return false;
  }
}

// Called by doctor (with the resolved projectRoot) and by context assembly.
export function inspectOpencodeGate(projectRoot) {
  const files = [];
  const missing = [];
  let present = 0;
  for (const [role, rel] of Object.entries(OPENCODE_GATE_PATHS)) {
    const ok = regularFile(projectRoot, rel, `opencode gate ${role}`);
    files.push({ role, rel, present: ok });
    if (ok) present += 1;
    else missing.push(rel);
  }
  const status = present === files.length
    ? 'installed'
    : present === 0 ? 'not-installed' : 'partial';
  return {
    host: 'opencode',
    installed: status === 'installed',
    status,
    plugin: OPENCODE_GATE_PATHS.plugin,
    bridge: OPENCODE_GATE_PATHS.bridge,
    files,
    missing,
    installCommand: OPENCODE_GATE_INSTALL_COMMAND,
  };
}

export function inspectHostGates(ctx) {
  const hosts = Array.isArray(ctx?.config?.hosts) ? ctx.config.hosts : [];
  const opencode = inspectOpencodeGate(ctx.projectRoot);
  return {
    opencode: {
      configured: hosts.includes('opencode'),
      ...opencode,
    },
  };
}
