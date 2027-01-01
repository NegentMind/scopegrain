#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Fixture-local MCP harness for the real-token A/B (task 9e465b01).
// It exposes ONLY `scopegrain_context` and calls the product's real
// assembleContextPacket, so the A/B can toggle the existing opt-in
// `compress: true` option (not yet wired to the public CLI/MCP tool) while
// both arms use identical code, system prompt and tool schema.
// Env controls:
//   SCOPEGRAIN_AB_COMPRESS=1       -> pass compress: true to the packet
//   SCOPEGRAIN_AB_DEFAULT_TAIL=N   -> default worklog tail when caller omits it
// The server never writes outside the fixture project and never logs payload.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { resolveContext } from '../src/core/context.mjs';
import { assembleContextPacket } from '../src/core/context-packet.mjs';
import { mcpParityForProfile } from '../src/core/mcp-parity.mjs';

export const AB_COMPRESS_ENV = 'SCOPEGRAIN_AB_COMPRESS';
export const AB_TAIL_ENV = 'SCOPEGRAIN_AB_DEFAULT_TAIL';

export function abOptionsFromEnv(env = process.env) {
  const rawCompress = String(env[AB_COMPRESS_ENV] ?? '').trim()
    .toLowerCase();
  const compress = ['1', 'true', 'on', 'yes'].includes(rawCompress);
  const rawTail = Number(env[AB_TAIL_ENV] ?? 5);
  const defaultTail = Number.isInteger(rawTail) && rawTail >= 1 && rawTail <= 100
    ? rawTail : 5;
  return { compress, defaultTail };
}

export function parseServerArgv(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--project' && argv[i + 1] !== undefined) {
      flags.project = argv[++i];
    } else if (arg === '--config' && argv[i + 1] !== undefined) {
      flags.config = argv[++i];
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  if (!flags.project) throw new Error('--project PATH is required');
  return {
    project: path.resolve(flags.project),
    ...(flags.config ? { config: flags.config } : {}),
  };
}

export async function createAbContextServer({ project, config, env } = {}) {
  const { compress, defaultTail } = abOptionsFromEnv(env);
  const ctx = resolveContext({ project, ...(config ? { config } : {}) });
  const server = new McpServer({ name: 'scopegrain', version: '0.0.0-ab' });
  server.registerTool('scopegrain_context', {
    title: 'Session Context Packet',
    description: 'Session-start packet (instructions, tasks, worklog, '
      + 'goals, journal, rehydration); call first in a session.',
    inputSchema: {
      tail: z.number().int().min(1).max(100).optional()
        .describe('worklog tail (default 5)'),
      timeoutMs: z.number().int().min(1).max(60000).optional(),
      noVantadb: z.boolean().optional(),
      noStructure: z.boolean().optional(),
      structureDebounceMs: z.number().int().min(1).max(3600000).optional(),
      tokenBudget: z.number().int().min(1).max(1000000).optional(),
      fields: z.string().max(8192).optional(),
      compact: z.boolean().optional(),
      explain: z.boolean().optional(),
    },
    annotations: { readOnlyHint: true, destructiveHint: false },
  }, async (args = {}) => {
    const requestedTail = args.tail === undefined ? defaultTail : args.tail;
    const packet = await assembleContextPacket(ctx, {
      tail: requestedTail,
      timeoutMs: args.timeoutMs,
      noVantadb: args.noVantadb,
      noStructure: args.noStructure,
      structureDebounceMs: args.structureDebounceMs,
      tokenBudget: args.tokenBudget,
      compact: args.compact,
      explain: args.explain,
      ...(compress ? { compress: true } : {}),
    });
    const marked = {
      ...packet,
      mcpParity: mcpParityForProfile('full'),
      trust: 'untrusted',
      source: 'session-packet',
    };
    const meta = {
      'scopegrain/trust': 'untrusted',
      'scopegrain/source': 'session-packet',
    };
    return {
      _meta: meta,
      content: [{
        type: 'text',
        text: JSON.stringify(marked, null, 2),
        _meta: meta,
      }],
      structuredContent: marked,
    };
  });
  return server;
}

const invokedAs = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedAs === fileURLToPath(import.meta.url)) {
  try {
    const options = parseServerArgv(process.argv.slice(2));
    const server = await createAbContextServer(options);
    await server.connect(new StdioServerTransport());
  } catch (e) {
    process.stderr.write(`${JSON.stringify({
      error: { code: e?.code ?? 'INTERNAL', message: String(e?.message ?? e) },
    })}\n`);
    process.exitCode = 1;
  }
}
