// SPDX-License-Identifier: Apache-2.0
// Devin CLI executor. Runs one benchmark job in the materialized workspace
// and returns only what the CLI can prove. The runner verifies acceptance
// itself; this executor never claims success. Token/iteration data the CLI
// does not expose stays null with posture 'unavailable'.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

function readJob() {
  return JSON.parse(fs.readFileSync(0, 'utf8'));
}

const job = readJob();
if (job.confirmSpend !== true) {
  console.log(JSON.stringify({
    status: 'blocked',
    reason: 'devin-cli executor requires job.confirmSpend=true',
    tokens: null, tokenPosture: 'unavailable', iterations: null,
    interventions: null,
  }));
  process.exit(0);
}
const bin = process.env.DEVIN_BIN || 'devin';
const exportPath = path.join(os.tmpdir(),
  `sg-bench-export-${process.pid}-${Date.now()}.json`);
const args = [
  '--permission-mode', 'accept-edits',
  '--respect-workspace-trust', 'false',
  '--export', exportPath,
  '-p', job.prompt,
];

const p = spawnSync(bin, args, {
  cwd: job.workspace,
  encoding: 'utf8',
  timeout: job.timeoutMs ?? 900000,
  maxBuffer: 8 * 1024 * 1024,
});

if (p.error) {
  console.log(JSON.stringify({
    status: 'blocked',
    reason: `devin CLI unavailable: ${p.error.code ?? p.error.message}`,
    tokens: null,
    tokenPosture: 'unavailable',
    iterations: null,
    interventions: null,
  }));
  process.exit(0);
}

let exported = null;
try {
  exported = fs.existsSync(exportPath)
    ? JSON.parse(fs.readFileSync(exportPath, 'utf8')) : null;
} catch {
  exported = null;
} finally {
  try { fs.rmSync(exportPath, { force: true }); } catch { /* best effort */ }
}

// The CLI export shape is not a stable metering contract. Keep nulls
// unless a future adapter can prove them.
const tokens = exported?.tokens
  && Number.isSafeInteger(exported.tokens.prompt)
  && Number.isSafeInteger(exported.tokens.completion)
  && Number.isSafeInteger(exported.tokens.total)
  && exported.tokens.total === exported.tokens.prompt + exported.tokens.completion
  ? exported.tokens : null;

console.log(JSON.stringify({
  status: p.status === 0 ? 'completed' : 'failed',
  exitCode: p.status,
  signal: p.signal ?? null,
  tokens,
  tokenPosture: tokens === null ? 'unavailable' : 'real',
  iterations: Number.isSafeInteger(exported?.iterations)
    ? exported.iterations : null,
  interventions: Number.isSafeInteger(exported?.interventions)
    ? exported.interventions : null,
  stdout: (p.stdout ?? '').slice(-2000),
  stderr: (p.stderr ?? '').slice(-2000),
}));
