import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import {
  THEME_STORAGE_KEY,
  effectiveTheme,
  initialTheme,
  resolveChoice,
  resolveTheme,
  setTheme,
  useThemeChoice,
} from './theme';

const originalMatchMedia = window.matchMedia;

// jsdom here has no localStorage (opaque origin); the theme store guards
// for that, and these tests install an in-memory one to exercise persistence.
function installLocalStorage() {
  const store = new Map<string, string>();
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, String(v)); },
      removeItem: (k: string) => { store.delete(k); },
      clear: () => { store.clear(); },
    },
  });
}

function stubSystemPrefersDark(matches: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: query === '(prefers-color-scheme: dark)' ? matches : false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

describe('theme resolution', () => {
  beforeEach(() => {
    installLocalStorage();
  });

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
    setTheme('dark', { persist: false });
    localStorage.clear();
  });

  it('«system» follows prefers-color-scheme', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
  });

  it('a stored choice wins over the system preference', () => {
    // System says dark, but the saved choice is light - and vice versa.
    expect(initialTheme('light', true)).toBe('light');
    expect(initialTheme('dark', false)).toBe('dark');
    // No stored choice: the product default is dark, not the system.
    expect(initialTheme(null, false)).toBe('dark');
    expect(resolveChoice('bogus')).toBe('dark');
  });

  it('persists the choice and restores it', () => {
    setTheme('light');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    expect(resolveChoice(localStorage.getItem(THEME_STORAGE_KEY))).toBe('light');
  });

  it('applies the resolved theme as the dark class (tokens)', () => {
    setTheme('dark', { persist: false });
    expect(document.documentElement).toHaveClass('dark');
    setTheme('light', { persist: false });
    expect(document.documentElement).not.toHaveClass('dark');
  });

  it('an explicit choice wins in the effective theme too', () => {
    stubSystemPrefersDark(true);
    setTheme('light', { persist: false });
    expect(effectiveTheme()).toBe('light');
    stubSystemPrefersDark(false);
    setTheme('dark', { persist: false });
    expect(effectiveTheme()).toBe('dark');
  });

  it('exposes the choice through useThemeChoice', () => {
    const { result } = renderHook(() => useThemeChoice());
    act(() => setTheme('system', { persist: false }));
    expect(result.current).toBe('system');
    act(() => setTheme('light', { persist: false }));
    expect(result.current).toBe('light');
  });
});
