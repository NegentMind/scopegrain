import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ErrorBoundary } from './ErrorBoundary';
import { setLocale } from '@/lib/i18n';

let shouldThrow = false;
function Fragile() {
  if (shouldThrow) throw new Error('boom in view');
  return <p>healthy content</p>;
}

describe('ErrorBoundary', () => {
  beforeEach(() => {
    shouldThrow = false;
    sessionStorage.removeItem('sg-root-reloads');
    // React logs the caught error; keep test output clean.
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it('renders children when nothing throws', () => {
    render(
      <ErrorBoundary locale="en">
        <Fragile />
      </ErrorBoundary>,
    );
    expect(screen.getByText('healthy content')).toBeInTheDocument();
  });

  it('swaps to an accessible fallback when a child throws', () => {
    shouldThrow = true;
    render(
      <ErrorBoundary locale="en" region="Tasks">
        <Fragile />
      </ErrorBoundary>,
    );
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Something went wrong');
    expect(alert).toHaveTextContent('“Tasks” view failed to render');
    expect(alert).toHaveTextContent('boom in view');
    expect(screen.queryByText('healthy content')).not.toBeInTheDocument();
  });

  it('recovers on Retry once the fault is gone', async () => {
    shouldThrow = true;
    render(
      <ErrorBoundary locale="en">
        <Fragile />
      </ErrorBoundary>,
    );
    shouldThrow = false;
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(screen.getByText('healthy content')).toBeInTheDocument();
  });

  it('renders the fallback in Spanish', () => {
    shouldThrow = true;
    render(
      <ErrorBoundary locale="es">
        <Fragile />
      </ErrorBoundary>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Algo salió mal');
  });

  it('uses the compact padding when compact is set', () => {
    shouldThrow = true;
    render(
      <ErrorBoundary locale="en" compact>
        <Fragile />
      </ErrorBoundary>,
    );
    expect(screen.getByRole('alert').className).toContain('px-4');
  });

  it('resolves the current locale when the locale prop is omitted', () => {
    shouldThrow = true;
    setLocale('es', { persist: false });
    try {
      render(
        <ErrorBoundary>
          <Fragile />
        </ErrorBoundary>,
      );
      expect(screen.getByRole('alert')).toHaveTextContent('Algo salió mal');
    } finally {
      setLocale('en', { persist: false });
    }
  });

  it('moves focus into the fallback so keyboard users land on the alert', () => {
    shouldThrow = true;
    render(
      <ErrorBoundary locale="en">
        <Fragile />
      </ErrorBoundary>,
    );
    expect(document.activeElement).toBe(screen.getByRole('alert'));
  });

  it('does not steal focus back on parent re-renders (stable ref)', async () => {
    shouldThrow = true;
    const makeTree = () => (
      <>
        <button type="button">sibling action</button>
        <ErrorBoundary locale="en">
          <Fragile />
        </ErrorBoundary>
      </>
    );
    const { rerender } = render(makeTree());
    const sibling = screen.getByRole('button', { name: 'sibling action' });
    const user = userEvent.setup();
    await user.click(sibling);
    expect(document.activeElement).toBe(sibling);

    // Fresh elements (not the identical object, which React may bail out
    // on) so this really exercises a parent re-render of the fallback.
    rerender(makeTree());
    expect(document.activeElement).toBe(sibling);
  });

  it('reloadOnRetry reloads the page and caps attempts at three', async () => {
    shouldThrow = true;
    const reload = vi.fn();
    const originalLocation = window.location;
    Object.defineProperty(window, 'location', {
      value: { ...originalLocation, reload }, configurable: true,
    });
    try {
      const first = render(
        <ErrorBoundary locale="en" reloadOnRetry>
          <Fragile />
        </ErrorBoundary>,
      );
      const user = userEvent.setup();
      const button = screen.getByRole('button', { name: 'Retry' });
      await user.click(button);
      await user.click(button);
      await user.click(button);
      expect(reload).toHaveBeenCalledTimes(3);
      expect(button).toBeDisabled();

      // A real reload remounts the boundary: the cap must survive via
      // sessionStorage, so a fresh mount starts already capped.
      first.unmount();
      render(
        <ErrorBoundary locale="en" reloadOnRetry>
          <Fragile />
        </ErrorBoundary>,
      );
      expect(screen.getByRole('alert')).toHaveTextContent(
        'The viewer failed to load');
      expect(screen.getByRole('button', { name: 'Retry' })).toBeDisabled();
    } finally {
      Object.defineProperty(window, 'location', {
        value: originalLocation, configurable: true,
      });
    }
  });

  it('ties the alert to its heading and the named region via aria-labelledby (475-2)', () => {
    shouldThrow = true;
    render(
      <ErrorBoundary locale="en" region="Tasks">
        <Fragile />
      </ErrorBoundary>,
    );
    const alert = screen.getByRole('alert');
    const labelledBy = alert.getAttribute('aria-labelledby');
    expect(labelledBy).toBeTruthy();
    const labelText = labelledBy!
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(' ');
    expect(labelText).toContain('Something went wrong');
    expect(labelText).toContain('Tasks');
  });

  it('ties the alert to an existing section heading when one is supplied (475-2)', () => {
    shouldThrow = true;
    render(
      <>
        <h2 id="dag-section-heading">Dependency graph</h2>
        <ErrorBoundary locale="en" region="Dependency graph" labelledBy="dag-section-heading">
          <Fragile />
        </ErrorBoundary>
      </>,
    );
    const alert = screen.getByRole('alert');
    expect(alert.getAttribute('aria-labelledby')).toContain('dag-section-heading');
    expect(document.getElementById('dag-section-heading')?.textContent)
      .toBe('Dependency graph');
  });

  it('re-enables Retry in the same mount when the reload window expires (475-3)', () => {
    vi.useFakeTimers();
    try {
      shouldThrow = true;
      sessionStorage.setItem('sg-root-reloads', JSON.stringify({
        count: 3, firstAt: Date.now(),
      }));
      render(
        <ErrorBoundary locale="en" reloadOnRetry>
          <Fragile />
        </ErrorBoundary>,
      );
      const button = screen.getByRole('button', { name: 'Retry' });
      expect(button).toBeDisabled();
      act(() => { vi.advanceTimersByTime(61_000); });
      expect(button).toBeEnabled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('caps reloads with an in-memory counter when storage is unavailable (475-4)', async () => {
    shouldThrow = true;
    const reload = vi.fn();
    const originalLocation = window.location;
    Object.defineProperty(window, 'location', {
      value: { ...originalLocation, reload }, configurable: true,
    });
    const originalStorage = window.sessionStorage;
    Object.defineProperty(window, 'sessionStorage', {
      value: {
        getItem() { throw new Error('storage unavailable'); },
        setItem() { throw new Error('storage unavailable'); },
        removeItem() { throw new Error('storage unavailable'); },
      },
      configurable: true,
    });
    try {
      render(
        <ErrorBoundary locale="en" reloadOnRetry>
          <Fragile />
        </ErrorBoundary>,
      );
      const user = userEvent.setup();
      const button = screen.getByRole('button', { name: 'Retry' });
      await user.click(button);
      await user.click(button);
      await user.click(button);
      expect(reload).toHaveBeenCalledTimes(3);
      expect(button).toBeDisabled();
    } finally {
      Object.defineProperty(window, 'location', {
        value: originalLocation, configurable: true,
      });
      Object.defineProperty(window, 'sessionStorage', {
        value: originalStorage, configurable: true,
      });
    }
  });
});
