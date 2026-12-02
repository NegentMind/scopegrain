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

export default [
  {
    ignores: ['node_modules/**', 'viewer/**', 'legacy/**', 'eval/**',
      'examples/**', 'provenance/**'],
  },
  {
    files: ['src/**/*.mjs'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      globals: nodeGlobals,
    },
    rules: {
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
      // `no-shadow` is deliberately NOT enabled: a first run reported 33
      // findings across 25 of 140 modules, almost all of them nested
      // callbacks reusing an outer local name (`tasks`, `plans`, `record`,
      // `key`) — style, not defect. Enabling it as-is would either block
      // every PR on renames or invite blanket disables. Re-enable it after
      // a dedicated rename pass; the count above is the baseline.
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
    },
  },
];
