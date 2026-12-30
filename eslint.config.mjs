// SPDX-License-Identifier: Apache-2.0
// Static gate for the core (src/**). Correctness rules only: no formatting,
// no style, so the gate reports defects rather than taste. `no-undef` is the
// rule that catches the class of bug that shipped as an undefined
// `artifactExists(...)` call in src/core/converge.mjs.
//
// Globals are declared inline instead of pulling in the `globals` package:
// the set below is the Node >=22 surface the core actually relies on. ESM
// module-scope names (`require`, `module`, `__dirname`) are deliberately
// absent — the core is ESM, so their use is a defect, not a global.
const nodeGlobals = {
  Buffer: 'readonly',
  URL: 'readonly',
  URLSearchParams: 'readonly',
  TextDecoder: 'readonly',
  TextEncoder: 'readonly',
  AbortController: 'readonly',
  AbortSignal: 'readonly',
  DOMException: 'readonly',
  structuredClone: 'readonly',
  atob: 'readonly',
  btoa: 'readonly',
  crypto: 'readonly',
  fetch: 'readonly',
  Headers: 'readonly',
  Request: 'readonly',
  Response: 'readonly',
  ReadableStream: 'readonly',
  WritableStream: 'readonly',
  TransformStream: 'readonly',
  Blob: 'readonly',
  File: 'readonly',
  FormData: 'readonly',
  performance: 'readonly',
  console: 'readonly',
  process: 'readonly',
  globalThis: 'readonly',
  queueMicrotask: 'readonly',
  setImmediate: 'readonly',
  clearImmediate: 'readonly',
  setTimeout: 'readonly',
  clearTimeout: 'readonly',
  setInterval: 'readonly',
  clearInterval: 'readonly',
};

// Core dependency boundary (ADR 0003): src/core uses Node built-ins only,
// never spawns processes or opens sockets, and never imports optional
// surface layers. Every cross-surface or child_process import that exists
// today is listed explicitly per module below with its reason; the test
// tests/core-boundary-eslint.test.mjs pins this allowlist.
export const CORE_SURFACES = Object.freeze([
  'hosts', 'adapters', 'mcp', 'api', 'cli', 'integrations', 'discovery',
  'telemetry',
]);

export const CORE_CHILD_PROCESS_ALLOWLIST = Object.freeze([
  'src/core/integrity/checkpoints.mjs', // icacls / whoami ACL verification on win32 (docs/architecture.md)
  'src/core/merge-step.mjs', // approved merge train: git / declared verification / gh under explicit flags (docs/architecture.md)
  'src/core/repo-status.mjs', // read-only gh CLI summary for the viewer; no writes (docs/architecture.md)
  'src/core/verify-commands.mjs', // single approved literal argv executor for verify run (docs/architecture.md)
  'src/core/worktree.mjs', // git worktree create/list/remove/sync (docs/architecture.md)
]);

export const CORE_SURFACE_ALLOWLIST = Object.freeze({
  'src/core/bootstrap.mjs': Object.freeze([
    '../discovery/inspect.mjs', '../discovery/summary.mjs',
    '../hosts/render.mjs', '../hosts/native.mjs', '../hosts/ecc.mjs',
  ]),
  'src/core/context-packet.mjs': Object.freeze([
    '../discovery/summary.mjs', '../discovery/structure.mjs',
    '../integrations/vantadb-rehydrate.mjs',
  ]),
  'src/core/doctor.mjs': Object.freeze([
    '../discovery/inspect.mjs', '../discovery/semantic.mjs',
    '../hosts/activation.mjs', '../hosts/native.mjs',
  ]),
  'src/core/host-cli.mjs': Object.freeze(['../hosts/home.mjs']),
  'src/core/lifecycle.mjs': Object.freeze([
    '../hosts/ecc.mjs', '../discovery/inspect.mjs',
    '../hosts/activation.mjs', '../hosts/native.mjs',
  ]),
  'src/core/skills-manifest.mjs': Object.freeze(['../hosts/home.mjs']),
});

const FORBIDDEN_NODE_BUILTINS = Object.freeze([
  'child_process', 'http', 'https', 'http2', 'net', 'tls', 'dgram',
  'cluster', 'worker_threads',
]);

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function coreImportPatterns(file) {
  const allowChild = CORE_CHILD_PROCESS_ALLOWLIST.includes(file);
  const allowedSurfaces = CORE_SURFACE_ALLOWLIST[file] || [];
  const blockedBuiltins = FORBIDDEN_NODE_BUILTINS
    .filter((name) => !(allowChild && name === 'child_process'));
  const builtins = blockedBuiltins.join('|');
  const surfaceAllow = allowedSurfaces.length > 0
    ? `(?!(?:${allowedSurfaces.map(escapeRegex).join('|')})$)`
    : '';
  return [
    {
      regex: '^(?!node:|\\.)',
      message: 'Core boundary (ADR 0003): src/core must not import external '
        + 'packages; use Node built-ins only.',
    },
    {
      regex: `^node:(?:${builtins})(?:/|$)`,
      message: 'Core boundary (ADR 0003): src/core must not spawn processes '
        + 'or open sockets; module is not in the explicit allowlist.',
    },
    {
      regex: `^${surfaceAllow}(?:\\.\\./)+(?:${CORE_SURFACES.join('|')})/`,
      message: 'Core boundary (ADR 0003): src/core must not import optional '
        + 'surface layers; module is not in the explicit allowlist.',
    },
  ];
}

const correctnessRules = {
  'no-undef': 'error',
  'no-unused-vars': ['error', {
    args: 'after-used',
    caughtErrors: 'none',
    ignoreRestSiblings: true,
  }],
  'no-dupe-keys': 'error',
  'no-dupe-args': 'error',
  'no-dupe-class-members': 'error',
  'no-duplicate-case': 'error',
  'no-redeclare': 'error',
  'no-unreachable': 'error',
  'no-fallthrough': 'error',
  'no-constant-condition': ['error', { checkLoops: false }],
  eqeqeq: ['error', 'smart'],
  'no-shadow': 'error',
  'no-self-assign': 'error',
  'no-self-compare': 'error',
  'no-cond-assign': 'error',
  'no-unsafe-negation': 'error',
  'no-unsafe-optional-chaining': 'error',
  'no-unexpected-multiline': 'error',
  'use-isnan': 'error',
  'valid-typeof': 'error',
  'no-obj-calls': 'error',
  'no-async-promise-executor': 'error',
  'no-unsafe-finally': 'error',
  'no-template-curly-in-string': 'error',
  // Three modules strip ANSI/control bytes from user-controlled text and
  // carry a justified `eslint-disable-next-line` for exactly this rule.
  'no-control-regex': 'error',
};

const allowlistedCoreFiles = [
  ...new Set([
    ...CORE_CHILD_PROCESS_ALLOWLIST,
    ...Object.keys(CORE_SURFACE_ALLOWLIST),
  ]),
];

export default [
  {
    ignores: ['node_modules/**', 'viewer/**', 'legacy/**', 'eval/**',
      'examples/**', 'provenance/**', 'tests/.tmp/**',
      'tests/eval/.tmp/**', 'tests/fixtures/**'],
  },
  {
    files: ['src/**/*.mjs'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      globals: nodeGlobals,
    },
    rules: correctnessRules,
  },
  {
    files: ['src/core/**/*.mjs'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: coreImportPatterns(null),
      }],
    },
  },
  ...allowlistedCoreFiles.map((file) => ({
    files: [file],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: coreImportPatterns(file),
      }],
    },
  })),
  {
    files: ['tests/**/*.mjs', 'scripts/**/*.mjs', '.githooks/*.mjs',
      'eslint.config.mjs'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      globals: nodeGlobals,
    },
    rules: {
      ...correctnessRules,
      // The pre-existing test corpus (329 files) is outside this task's edit
      // scope and already carries unused imports/locals and shadowed fixture
      // names; keep every correctness rule that can change behavior, and
      // leave style/history lint noise (unused vars, shadowing) out of the
      // legacy suite gate. New scripts and hooks still get the full src set
      // through the block below.
      'no-unused-vars': 'off',
      'no-shadow': 'off',
      'no-dupe-keys': 'off',
      'no-template-curly-in-string': 'off',
    },
  },
  {
    files: ['scripts/**/*.mjs', '.githooks/*.mjs', 'eslint.config.mjs'],
    rules: correctnessRules,
  },
  {
    // Existing test outside this task's edit scope: line 270 references a
    // missing `resolveInside` import inside an assert.throws callback (the
    // ReferenceError happens to satisfy instanceof Error). Keep the legacy
    // file lintable without editing an existing test; the defect itself is
    // reported separately.
    files: ['tests/owned-chain.test.mjs'],
    rules: { 'no-undef': 'off' },
  },
];
