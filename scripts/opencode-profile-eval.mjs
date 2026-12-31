#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Offline helper for the OpenCode MCP profile evaluation (task 76ebdd0c).
// It measures the real `tools/list` payload for each profile without a model
// or network access, and can summarize `opencode session export` JSON files.
// `jsonBytes` is the UTF-8 byte length of JSON.stringify(tools) for the
// `tools` array returned by tools/list (no JSON-RPC envelope); the token
// figure is the documented bytes/4 estimate, not a real tokenizer count.
// Usage:
//   node scripts/opencode-profile-eval.mjs --project PATH [--profiles full,core]
//   node scripts/opencode-profile-eval.mjs --summarize FILE [FILE...]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SERVER = path.join(ROOT, 'src', 'mcp', 'server.mjs');

function parseArgs(argv) {
  const opts = {
    project: process.cwd(),
    profiles: ['full', 'core'],
    summarize: null,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--project' && argv[i + 1]) {
      opts.project = path.resolve(argv[++i]);
    } else if (arg === '--profiles' && argv[i + 1]) {
      opts.profiles = argv[++i].split(',').map((s) => s.trim())
        .filter(Boolean);
    } else if (arg === '--summarize') {
      opts.summarize = [];
      while (i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
        opts.summarize.push(path.resolve(argv[++i]));
      }
    } else if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  return opts;
}

async function measureProfile(project, profile) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [SERVER, '--project', project, '--config', '.scopegrain/config.json',
      '--tools', profile],
    stderr: 'pipe',
  });
  const client = new Client(
    { name: 'opencode-profile-eval', version: '0.0.0' },
    { capabilities: {} },
  );
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    const jsonBytes = Buffer.byteLength(JSON.stringify(tools), 'utf8');
    const largestTools = tools
      .map((tool) => {
        const bytes = Buffer.byteLength(JSON.stringify(tool), 'utf8');
        return { name: tool.name, bytes, estimatedTokens: Math.ceil(bytes / 4) };
      })
      .sort((a, b) => b.bytes - a.bytes || a.name.localeCompare(b.name))
      .slice(0, 5);
    return {
      profile,
      count: tools.length,
      jsonBytes,
      estimatedTokens: Math.ceil(jsonBytes / 4),
      hasProgressiveDiscovery: tools.some(
        (tool) => tool.name === 'scopegrain_find_tool'),
      largestTools,
      toolNames: tools.map((tool) => tool.name).sort(),
    };
  } finally {
    await client.close().catch(() => {});
  }
}

export function compareProfileMeasurements(profiles) {
  const full = profiles.full;
  const core = profiles.core;
  if (!full || !core) return null;
  const bytesSaved = full.jsonBytes - core.jsonBytes;
  const tokensSaved = full.estimatedTokens - core.estimatedTokens;
  return {
    toolCountDelta: full.count - core.count,
    bytesSaved,
    percentBytesSaved: full.jsonBytes > 0
      ? Math.round((bytesSaved / full.jsonBytes) * 1000) / 10 : 0,
    estimatedTokensSaved: tokensSaved,
    percentEstimatedTokensSaved: full.estimatedTokens > 0
      ? Math.round((tokensSaved / full.estimatedTokens) * 1000) / 10 : 0,
  };
}

export function summarizeSessionExport(doc) {
  const tokens = doc?.info?.tokens ?? {};
  const input = Number(tokens.input ?? 0);
  const output = Number(tokens.output ?? 0);
  const reasoning = Number(tokens.reasoning ?? 0);
  const cacheRead = Number(tokens.cache?.read ?? 0);
  const cacheWrite = Number(tokens.cache?.write ?? 0);
  const promptTokens = input + cacheRead + cacheWrite;
  const messages = Array.isArray(doc?.messages) ? doc.messages : [];
  const assistant = messages.filter((message) => message.type === 'assistant');
  const toolCalls = [];
  for (const message of assistant) {
    for (const part of (message.content ?? [])) {
      if (part?.type !== 'tool') continue;
      const state = part.state ?? {};
      const text = (state.content ?? [])
        .map((entry) => entry.text ?? '').join('\n');
      const error = state.status === 'error'
        || state.metadata?.error === true
        || state.metadata?.metadata?.error === true
        || /^Error:/m.test(text);
      toolCalls.push({ name: part.name ?? 'unknown', error });
    }
  }
  const first = assistant[0];
  const firstStepPromptTokens = first
    ? Number(first.tokens?.input ?? 0)
      + Number(first.tokens?.cache?.read ?? 0)
      + Number(first.tokens?.cache?.write ?? 0)
    : null;
  const created = Number(doc?.info?.time?.created ?? 0);
  const updated = Number(doc?.info?.time?.updated ?? 0);
  return {
    title: doc?.info?.title ?? null,
    outcome: doc?.info?.outcome ?? null,
    model: doc?.info?.model ?? null,
    totals: { input, output, reasoning, cacheRead, cacheWrite },
    promptTokens,
    totalTokens: promptTokens + output + reasoning,
    steps: assistant.length,
    toolCalls: toolCalls.length,
    toolErrors: toolCalls.filter((call) => call.error).length,
    firstTool: toolCalls[0]?.name ?? null,
    firstStepPromptTokens,
    durationMs: updated >= created ? updated - created : null,
  };
}

function usage() {
  return [
    'usage: node scripts/opencode-profile-eval.mjs --project PATH'
      + ' [--profiles full,core]',
    '       node scripts/opencode-profile-eval.mjs --summarize FILE [FILE...]',
  ].join('\n');
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    process.stdout.write(`${usage()}\n`);
    return;
  }
  if (opts.summarize) {
    if (opts.summarize.length === 0) {
      throw new Error('--summarize needs at least one export file');
    }
    const summaries = opts.summarize.map((file) => ({
      file,
      ...summarizeSessionExport(JSON.parse(fs.readFileSync(file, 'utf8'))),
    }));
    process.stdout.write(`${JSON.stringify(summaries, null, 2)}\n`);
    return;
  }
  if (!fs.existsSync(opts.project)) {
    throw new Error(`project not found: ${opts.project}`);
  }
  const profiles = {};
  for (const profile of opts.profiles) {
    profiles[profile] = await measureProfile(opts.project, profile);
  }
  const comparison = compareProfileMeasurements(profiles);
  const report = {
    helper: 'opencode-profile-eval',
    generatedAt: new Date().toISOString(),
    node: process.version,
    project: opts.project,
    measurement: 'tools/list tools array JSON UTF-8 bytes; tokens = ceil(bytes/4)',
    profiles,
    comparison,
    ok: Object.values(profiles).every((entry) => entry.count > 0),
  };
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (!report.ok) process.exitCode = 1;
}

const invoked = process.argv[1]
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) {
  main().catch((error) => {
    process.stderr.write(`${error?.stack ?? error}\n`);
    process.exitCode = 1;
  });
}
