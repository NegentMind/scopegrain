// SPDX-License-Identifier: Apache-2.0
// Runtime context: binds an explicit project root and config location.
// No path is ever derived by ascending from the Scopegrain installation.
//
// Global state home (task 293): when SCOPEGRAIN_HOME is explicitly set,
// the context also carries the global root, this project's isolated
// subtree rel and its resolution under the second containment root. The
// fields are purely additive — local config (paths.state and friends)
// stays authoritative and unchanged in every case, and without the env
// var all four global fields are null (byte-identical legacy context).
import fs from 'node:fs';
import { configDirOf, loadConfig } from './config.mjs';
import {
  projectGlobalRel, resolveGlobalProjectState, resolveGlobalStateRoot,
  resolveProjectRoot,
} from './paths.mjs';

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
  return {
    projectRoot,
    projectName: config.project?.name ?? null,
    configPath: configRel,
    configDir: configDirOf(configRel),
    config,
    globalStateRoot,
    globalStateSource: explicit ? global.source : null,
    globalProjectRel: explicit ? projectGlobalRel(projectRoot) : null,
    globalStateAbs: explicit
      ? resolveGlobalProjectState(globalStateRoot, projectRoot) : null,
  };
}
