// SPDX-License-Identifier: Apache-2.0
// Viewer build staleness check for `view` startup (task 546).
//
// Defect (smoke 386): a checkout can carry a stale `viewer/dist` (or
// none at all) while `viewer/src` moved on; `view` then served the old
// SPA — or only the API with 404s outside /api — with no signal.
//
// Contract: compare the built artifact's index (`viewer/dist/index.html`)
// against the newest mtime anywhere under the `viewer/src` tree.
// - dist index absent              -> 'missing'
// - any src file strictly newer    -> 'stale'
// - otherwise (incl. no src tree — packaged installs ship dist without
//   sources)                       -> 'fresh'
// Missing/stale carry a warning naming the exact build command
// (`npm run build:viewer`); fresh carries none. This module never
// throws: unreadable entries contribute nothing, so a filesystem hiccup
// can degrade to a spurious warning at worst — never block `view`.
import fs from 'node:fs';
import path from 'node:path';
import { INSTALL_ROOT } from './stamp.mjs';

export const VIEWER_BUILD_COMMAND = 'npm run build:viewer';

const MAX_FILES = 4096;
const SKIP_DIRS = new Set(['node_modules', '.git']);

function safeStat(abs) {
  try {
    return fs.statSync(abs);
  } catch {
    return null;
  }
}

// Newest mtimeMs among regular files under dirAbs (symlinked dirs are
// not followed, so a link cycle cannot hang startup). Null when the
// tree is absent, empty, or unreadable.
function newestMtimeMs(dirAbs) {
  let newest = null;
  let seen = 0;
  const stack = [dirAbs];
  while (stack.length > 0 && seen < MAX_FILES) {
    const dir = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (seen >= MAX_FILES) break;
      const abs = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) stack.push(abs);
      } else if (entry.isFile()) {
        seen += 1;
        const st = safeStat(abs);
        if (st !== null && (newest === null || st.mtimeMs > newest)) {
          newest = st.mtimeMs;
        }
      }
    }
  }
  return newest;
}

export function viewerBuildStatus(installRoot = INSTALL_ROOT) {
  const distIndex = path.join(installRoot, 'viewer', 'dist', 'index.html');
  const distStat = safeStat(distIndex);
  const distIndexMtimeMs = distStat !== null && distStat.isFile()
    ? distStat.mtimeMs : null;
  const newestSrcMtimeMs = newestMtimeMs(
    path.join(installRoot, 'viewer', 'src'));

  if (distIndexMtimeMs === null) {
    return {
      status: 'missing',
      distIndexMtimeMs: null,
      newestSrcMtimeMs,
      buildCommand: VIEWER_BUILD_COMMAND,
      warning: 'viewer build missing (viewer/dist/index.html not found): '
        + `the API serves /api only and / answers 404; build it with: ${VIEWER_BUILD_COMMAND}`,
    };
  }
  if (newestSrcMtimeMs !== null && newestSrcMtimeMs > distIndexMtimeMs) {
    return {
      status: 'stale',
      distIndexMtimeMs,
      newestSrcMtimeMs,
      buildCommand: VIEWER_BUILD_COMMAND,
      warning: 'viewer build stale (viewer/src is newer than '
        + `viewer/dist/index.html): serving the old SPA; rebuild with: ${VIEWER_BUILD_COMMAND}`,
    };
  }
  return {
    status: 'fresh',
    distIndexMtimeMs,
    newestSrcMtimeMs,
    buildCommand: null,
    warning: null,
  };
}
