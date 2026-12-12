// SPDX-License-Identifier: Apache-2.0
// Runner sandbox surface (task 372): provider-neutral job interface,
// the real local OS-process provider, and declared stub providers for
// remote/docker substrates behind the same contract.
export * from './sandbox.mjs';
export { createLocalSandboxProvider } from './local-provider.mjs';
export {
  createDockerSandboxProvider, createRemoteSandboxProvider,
} from './stub-providers.mjs';
