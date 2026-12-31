// SPDX-License-Identifier: Apache-2.0
// Runtime context: binds an explicit project root and config location.
// No path is ever derived by ascending from the Scopegrain installation.
//
// Global state home (tasks 293 + 716): when SCOPEGRAIN_HOME is explicitly
// set, the context also carries the global root, this project's isolated
// subtree rel and its resolution under the second containment root. Since
// 716 the context additionally carries `operationalState`, the frozen
// snapshot from resolveOperationalState (paths.mjs): with an explicit home
// + registration + mirror baseline it declares the GLOBAL subtree as the
// operational state root (baseline-arbitrated, see paths.mjs); every
// fallback (unregistered, local-ahead stale mirror, both-sides divergence)
// declares its reason instead of silently staying local. Without an
// explicit env var all four global fields AND operationalState are null
// (byte-identical legacy context).
import fs from 'node:fs';
import { configDirOf, loadConfig } from './config.mjs';
import {
  projectGlobalRel, resolveGlobalProjectState, resolveGlobalStateRoot,
  resolveOperationalState, resolveProjectRoot,
} from './paths.mjs';

/**
 * @param {{ project?: string, config?: string, env?: NodeJS.ProcessEnv }} options
 */
export function resolveContext({ project, config: configPath, env }) {
  const projectRoot = resolveProjectRoot(project);
  const { config, configPath: configRel } = loadConfig(projectRoot, configPath);
  const global = resolveGlobalStateRoot(env);
  const explicit = global.explicit && global.path !== null;
  let globalStateRoot = null;
  if (explicit) {
    // Canonicalize an existing root so containment checks and registry
    // joins share one spelling; a not-yet-created root stays lexical.
    try {
      globalStateRoot = fs.realpathSync(global.path);
    } catch {
      globalStateRoot = global.path;
    }
  }
  const globalProjectRel = explicit ? projectGlobalRel(projectRoot) : null;
  return {
    projectRoot,
    projectName: config.project?.name ?? null,
    configPath: configRel,
    configDir: configDirOf(configRel),
    config,
    globalStateRoot,
    globalStateSource: explicit ? global.source : null,
    globalProjectRel,
    globalStateAbs: explicit
      ? resolveGlobalProjectState(globalStateRoot, projectRoot) : null,
    // 716 snapshot (see header). Null without explicit env: legacy shape.
    operationalState: explicit
      ? resolveOperationalState({
        projectRoot,
        stateRel: config.paths.state,
        globalStateRoot,
        globalProjectRel,
      })
      : null,
  };
}
