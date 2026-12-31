// SPDX-License-Identifier: Apache-2.0
// CLI compatibility shim: the create-only writer lives in src/core/creation.mjs
// so both CLI and MCP use the same core module without a MCP -> CLI import.
export { finishCreation } from '../core/creation.mjs';
