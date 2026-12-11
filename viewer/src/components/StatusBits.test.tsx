import { afterEach, describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { setLocale } from '@/lib/i18n';
import { ListSkeleton } from './StatusBits';
import { ProgressBar } from './ProgressBar';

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

// BC-VI-025: null progress must not masquerade as 0%, and decorative
// bars inside buttons carry no progressbar role.
describe('ProgressBar semantics', () => {
  afterEach(() => {
    setLocale('en', { persist: false });
  });

  it('announces none without a value when pct is null', () => {
    const { container } = render(<ProgressBar pct={null} label="x" />);
    const bar = container.querySelector('[role="progressbar"]');
    expect(bar).not.toBeNull();
    expect(bar).not.toHaveAttribute('aria-valuenow');
    expect(bar).toHaveAttribute('aria-valuetext', '(no value)');
  });

  it('announces the percentage as value text', () => {
    const { container } = render(<ProgressBar pct={40} label="x" />);
    const bar = container.querySelector('[role="progressbar"]') as HTMLElement;
    expect(bar).toHaveAttribute('aria-valuenow', '40');
    expect(bar).toHaveAttribute('aria-valuetext', '40%');
  });

  it('drops the progressbar role when decorative', () => {
    const { container } = render(<ProgressBar pct={40} decorative />);
    expect(container.querySelector('[role="progressbar"]')).toBeNull();
    expect(container.querySelector('[aria-hidden="true"]')).not.toBeNull();
  });
});
