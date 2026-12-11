import { afterEach, describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { setLocale } from '@/lib/i18n';
import { ListSkeleton } from './StatusBits';

// BC-VI-021: the default skeleton label follows the active locale
// instead of hardcoding English 'Loading'.
describe('ListSkeleton default label locale', () => {
  afterEach(() => {
    setLocale('en', { persist: false });
  });

  it('announces in Spanish with locale es and no explicit label', () => {
    setLocale('es', { persist: false });
    const { container } = render(<ListSkeleton />);
    expect(container.querySelector('[aria-label="Cargando…"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="Loading"]')).toBeNull();
  });

  it('announces in English with locale en and no explicit label', () => {
    setLocale('en', { persist: false });
    const { container } = render(<ListSkeleton />);
    expect(container.querySelector('[aria-label="Loading…"]')).not.toBeNull();
  });

  it('keeps an explicit label untouched in any locale', () => {
    setLocale('es', { persist: false });
    const { container } = render(<ListSkeleton label="Custom" />);
    expect(container.querySelector('[aria-label="Custom"]')).not.toBeNull();
  });
});
