// SPDX-License-Identifier: Apache-2.0
import fs from 'node:fs';
import { err } from '../core/errors.mjs';
import { resolveGlobalStateRoot } from '../core/paths.mjs';
import { readInputFile, requireFlag } from './args.mjs';

export async function cmdUserConfig(sub, flags) {
  const {
    loadUserConfig, resolveUserConfigPath, saveUserConfig,
  } = await import('../core/user-config.mjs');
  if (sub === 'path') {
    const info = resolveUserConfigPath();
    const home = resolveGlobalStateRoot();
    return {
      ...info,
      exists: info.path ? fs.existsSync(info.path) : false,
      // Aligned with resolveContext: only an explicitly configured home
      // is disclosed as a root; derived defaults stay null here.
      globalStateRoot: home.explicit ? home.path : null,
      globalStateSource: home.source,
      globalExplicit: home.explicit,
    };
  }
  if (sub === 'show') {
    return {
      ...loadUserConfig(),
      precedence: ['workspace', 'answers', 'repo-signals', 'user-global', 'policy-defaults'],
    };
  }
  if (sub === 'set') {
    const input = readInputFile(requireFlag(flags, '--input'), 'user config');
    return saveUserConfig(input, { apply: !!flags['--apply'] });
  }
  throw err('INVALID_ARGS', `unknown config subcommand '${sub}'`);
}
