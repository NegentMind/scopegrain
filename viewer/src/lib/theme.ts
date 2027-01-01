// Theme preference store (owner decision 2026-12-17): an explicit
// light/dark choice plus «system», which follows prefers-color-scheme.
// Dark is the product default. The resolved theme is applied as the
// `dark` class on <html>, where index.css keys its token block, so every
// color follows the same tokens in both themes. Mirrors the i18n store
// pattern (module store + useSyncExternalStore + localStorage).
import { useSyncExternalStore } from 'react';

export type ThemeChoice = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'scopegrain-viewer-theme';
const DARK_QUERY = '(prefers-color-scheme: dark)';

function isThemeChoice(value: unknown): value is ThemeChoice {
  return value === 'light' || value === 'dark' || value === 'system';
}

// Product default is dark; a stored choice always wins over the system.
export function resolveChoice(stored: string | null): ThemeChoice {
  return isThemeChoice(stored) ? stored : 'dark';
}

export function resolveTheme(
  choice: ThemeChoice,
  prefersDark: boolean,
): ResolvedTheme {
  if (choice === 'system') return prefersDark ? 'dark' : 'light';
  return choice;
}

// Initial paint decision, shared by the store and the external boot script
// (viewer/public/theme-boot.js, loaded by index.html before first paint)
// so the shell never flashes the wrong theme before React mounts.
export function initialTheme(
  stored: string | null,
  prefersDark: boolean,
): ResolvedTheme {
  return resolveTheme(resolveChoice(stored), prefersDark);
}

function mediaQuery(): MediaQueryList | null {
  return typeof window.matchMedia === 'function'
    ? window.matchMedia(DARK_QUERY)
    : null;
}

function systemPrefersDark(): boolean {
  return mediaQuery()?.matches ?? true;
}

function readStored(): string | null {
  try {
    return localStorage.getItem(THEME_STORAGE_KEY);
  } catch {
    return null; // storage unavailable (private mode) - product default
  }
}

let current: ThemeChoice = resolveChoice(readStored());
const listeners = new Set<() => void>();

function emit() {
  for (const fn of listeners) fn();
}

function apply() {
  const dark = resolveTheme(current, systemPrefersDark()) === 'dark';
  document.documentElement.classList.toggle('dark', dark);
}

// Follow the OS while «system» is selected; explicit choices ignore it.
mediaQuery()?.addEventListener?.('change', () => {
  if (current !== 'system') return;
  apply();
  emit();
});

export function setTheme(next: ThemeChoice, { persist = true } = {}) {
  if (!isThemeChoice(next)) return;
  current = next;
  if (persist) {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // ignore: the choice still applies for this session
    }
  }
  apply();
  emit();
}

export function effectiveTheme(): ResolvedTheme {
  return resolveTheme(current, systemPrefersDark());
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useThemeChoice(): ThemeChoice {
  return useSyncExternalStore(subscribe, () => current);
}

// Sync the class with the stored/system state on first import.
apply();
