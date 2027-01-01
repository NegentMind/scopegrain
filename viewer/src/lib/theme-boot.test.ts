import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  THEME_STORAGE_KEY,
  initialTheme,
  type ResolvedTheme,
} from './theme';

// The pre-paint theme script ships as a plain classic script in
// viewer/public/ (copied verbatim to dist/theme-boot.js) so index.html can
// load it under the server CSP `script-src 'self'` without an inline
// <script>. These tests execute the real file with fake globals and pin it
// to the same decisions as initialTheme().
// Build the relative path dynamically so Vite's asset-URL rewrite does
// not turn this file read into a served asset URL in the test runner.
const BOOT_REL = ['..', '..', 'public', 'theme-boot.js'].join('/');
const bootSource = readFileSync(
  fileURLToPath(new URL(BOOT_REL, import.meta.url)),
  'utf8',
);

type BootOptions = {
  stored?: string | null;
  prefersDark?: boolean;
  storageThrows?: boolean;
  matchMediaUnavailable?: boolean;
};

type BootWindow = {
  matchMedia?: (query: string) => { matches: boolean };
};
type BootDocument = {
  documentElement: { classList: { add: (name: string) => void } };
};
type BootStorage = {
  getItem: (key: string) => string | null;
};
type BootScript = (
  window: BootWindow,
  document: BootDocument,
  localStorage: BootStorage,
) => void;

function runBoot({
  stored = null,
  prefersDark = true,
  storageThrows = false,
  matchMediaUnavailable = false,
}: BootOptions = {}): ResolvedTheme {
  const classes = new Set<string>();
  const document: BootDocument = {
    documentElement: { classList: { add: (name) => classes.add(name) } },
  };
  const window: BootWindow = {
    matchMedia: matchMediaUnavailable
      ? undefined
      : (query) => ({
        matches: prefersDark && query === '(prefers-color-scheme: dark)',
      }),
  };
  const localStorage: BootStorage = {
    getItem: (key) => {
      if (storageThrows) throw new Error('storage blocked');
      return key === THEME_STORAGE_KEY ? stored : null;
    },
  };
  const run = new Function(
    'window',
    'document',
    'localStorage',
    bootSource,
  ) as BootScript;
  run(window, document, localStorage);
  return classes.has('dark') ? 'dark' : 'light';
}

describe('theme boot script (viewer/public/theme-boot.js)', () => {
  it('is a classic script with no module syntax', () => {
    expect(bootSource).not.toMatch(/^\s*(?:import|export)\b/m);
    expect(bootSource).toContain(THEME_STORAGE_KEY);
  });

  it('defaults to dark with no stored choice, regardless of the system', () => {
    expect(runBoot({ stored: null, prefersDark: false })).toBe('dark');
    expect(runBoot({ stored: null, prefersDark: true })).toBe('dark');
    expect(runBoot({ stored: 'bogus', prefersDark: false })).toBe('dark');
  });

  it('applies a stored light or dark choice before first paint', () => {
    expect(runBoot({ stored: 'light', prefersDark: true })).toBe('light');
    expect(runBoot({ stored: 'dark', prefersDark: false })).toBe('dark');
  });

  it('follows prefers-color-scheme only when the choice is system', () => {
    expect(runBoot({ stored: 'system', prefersDark: true })).toBe('dark');
    expect(runBoot({ stored: 'system', prefersDark: false })).toBe('light');
    // Without matchMedia the product default stays dark.
    expect(runBoot({
      stored: 'system',
      prefersDark: false,
      matchMediaUnavailable: true,
    })).toBe('dark');
  });

  it('keeps the product default when storage is unavailable', () => {
    expect(runBoot({ stored: 'light', storageThrows: true }))
      .toBe('dark');
  });

  it('matches initialTheme() for every stored/system combination', () => {
    for (const stored of [null, 'light', 'dark', 'system', 'bogus']) {
      for (const prefersDark of [true, false]) {
        expect(runBoot({ stored, prefersDark }))
          .toBe(initialTheme(stored, prefersDark));
      }
    }
  });
});
