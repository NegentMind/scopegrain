#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
let cli;
try {
  cli = await import('../src/cli.mjs');
} catch (error) {
  // Bootstrap failure: src/cli.mjs (or one of its static imports) could not
  // be loaded. Emit the same safe {error:{code,message}} envelope as the CLI
  // itself instead of a raw Node stack, so host bridges can report the
  // failing module and suggest recovery.
  let payload;
  try {
    const { moduleLoadError } = await import('../src/cli/module-diagnostics.mjs');
    const { toErrorPayload } = await import('../src/core/errors.mjs');
    payload = toErrorPayload(moduleLoadError(error));
  } catch {
    const name = typeof error?.name === 'string'
      && /^[A-Za-z][A-Za-z0-9]*$/.test(error.name) ? error.name : 'Error';
    payload = {
      code: 'INTERNAL',
      message: `module load failed: CLI entry (${name}); the Scopegrain CLI `
        + 'could not load this module — fix the installation, then run '
        + '`scopegrain doctor` or restart the host',
      retryable: false,
    };
  }
  process.stderr.write(JSON.stringify({ error: payload }, null, 2) + '\n');
  process.exitCode = 1;
}
if (cli) {
  process.exitCode = await cli.run(process.argv.slice(2), cli.defaultIO());
}
