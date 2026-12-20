// SPDX-License-Identifier: Apache-2.0
// The surface catalog ({cli, mcp} name lists) belongs to the surface
// layer: core must not import the CLI/MCP registries. Both
// `metrics --usage` and the viewer's /api/metrics consume the same
// catalog, so it is assembled once here and handed across as plain data
// (arrays of strings survive the supervised view worker's workerData).
import { COMMAND_SPECS } from './surface.mjs';

export async function surfaceCatalog(ctx) {
  const { createMCPTools } = await import('../mcp/server.mjs');
  const { z } = await import('zod');
  return {
    cli: Object.keys(COMMAND_SPECS),
    // Full profile regardless of SCOPEGRAIN_MCP_TOOLS: the catalog
    // measures the whole registered surface, not the session-filtered
    // advertisement.
    mcp: createMCPTools(ctx, z, { allowWrite: false, profile: 'full' })
      .map((tool) => tool.name),
  };
}
