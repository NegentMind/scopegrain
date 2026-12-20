// SPDX-License-Identifier: Apache-2.0
// Project scratch area: the fixed subtree layout.
// The path itself is paths.scratch (default in policy/onboarding-defaults
// .json, validated with every other declared path and created by the init/
// update apply step as a plan directory entry). This module owns the CLOSED
// inner layout so no caller hardcodes a subdirectory string. The cleanup
// convention is documented in docs/lifecycle.md.
export const SCRATCH_SUBDIRS = Object.freeze(['tmp', 'logs', 'scripts']);

export function scratchDirRels(scratchRel) {
  return SCRATCH_SUBDIRS.map((sub) => `${scratchRel}/${sub}`);
}
