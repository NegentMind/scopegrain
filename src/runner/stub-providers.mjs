// SPDX-License-Identifier: Apache-2.0
// Declared stub providers (task 372): remote (ssh) and Docker behind the
// same provider-neutral interface as the local provider. Every method
// rejects with SANDBOX_PROVIDER_NOT_IMPLEMENTED — there is no simulated
// execution, no fake success, and no silent fallback. Wiring a real
// transport (ssh channel, Docker Desktop/WSL2 container lifecycle with
// docker commit checkpoints) replaces these bodies without changing the
// contract in sandbox.mjs.
//
// Docker note: task 372's contract asks for a Docker implementation
// "if available, declared skip-style if not". At delivery time no
// docker executable was present on PATH in the development
// environment, so the Docker provider ships as this declared stub;
// the local worktree process provider is the documented degradation.
import { SANDBOX_ERROR_CODES, SandboxError } from './sandbox.mjs';

function makeDeclaredStubProvider(name, detail, extra = {}) {
  const reject = (op) => async () => {
    throw new SandboxError(
      SANDBOX_ERROR_CODES.PROVIDER_NOT_IMPLEMENTED,
      `${name} sandbox provider is a declared stub: ${op} is not `
      + `implemented in this slice (${detail})`);
  };
  return {
    name,
    ...extra,
    create: reject('create'),
    seed: reject('seed'),
    exec: reject('exec'),
    pause: reject('pause'),
    checkpoint: reject('checkpoint'),
    restore: reject('restore'),
    sync: reject('sync'),
    destroy: reject('destroy'),
  };
}

/**
 * Remote (ssh) sandbox provider — declared stub.
 * @param {{ endpoint?: string }} [options] - Declared endpoint label,
 *   recorded on the provider; no connection is ever attempted.
 */
export function createRemoteSandboxProvider(options = {}) {
  return makeDeclaredStubProvider(
    'remote',
    'no ssh transport is wired; jobs must run on the local provider',
    { endpoint: options.endpoint ?? null },
  );
}

/**
 * Docker sandbox provider — declared stub (Docker Desktop/WSL2 on
 * Windows is not wired in this slice; see module header).
 * @param {{ endpoint?: string }} [options] - Declared endpoint label,
 *   recorded on the provider; no daemon is ever contacted.
 */
export function createDockerSandboxProvider(options = {}) {
  return makeDeclaredStubProvider(
    'docker',
    'no Docker daemon/container lifecycle is wired; '
    + 'the local worktree provider is the documented degradation',
    { endpoint: options.endpoint ?? null },
  );
}
