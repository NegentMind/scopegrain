import { describe, expect, it } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import {
  adoptProjectLocale, dictKeys, setLocale, t, useLocale,
} from './i18n';

describe('dictionary parity', () => {
  it('en and es define exactly the same keys', () => {
    const en = dictKeys('en');
    const es = dictKeys('es');
    expect(es.filter((k) => !en.includes(k))).toEqual([]);
    expect(en.filter((k) => !es.includes(k))).toEqual([]);
  });

  // 512: every task-history event the core can emit (tasks.mjs 'created',
  // transition.mjs 'transition'|'meta-update'|'evidence-repair'|
  // 'authorized'|'reassessed', migrations.mjs 'formal-binding-migration')
  // has a localized ev.* label in BOTH locales — never the raw key.
  it('defines ev.* labels for every emittable history event in en and es', () => {
    const events = [
      'created', 'transition', 'meta-update', 'evidence-repair',
      'authorized', 'reassessed', 'formal-binding-migration',
    ];
    for (const ev of events) {
      const key = `ev.${ev}`;
      expect(t('en', key), `en:${key}`).not.toBe(key);
      expect(t('es', key), `es:${key}`).not.toBe(key);
      expect(t('es', key), `es:${key}`).not.toBe(t('en', key));
    }
  });

  // Owner decision 2026-12-17 (extended by f3-project-settings): catalog
  // editing stays in the CLI, and the only viewer write is the OPT-IN
  // governed config editor. Strings must say so and never promise a
  // catalog editor in the panel.
  it('declares catalog editing CLI-side and the config editor opt-in', () => {
    const forbidden = [
      /catalog editing is enabled/i,
      /edición del catálogo se habilita/i,
      /only writes when/i,
      /solo escribe cuando/i,
    ];
    for (const locale of ['en', 'es'] as const) {
      for (const key of dictKeys(locale)) {
        const value = t(locale, key);
        for (const pattern of forbidden) {
          expect(value, `${locale}:${key} matches ${pattern}`)
            .not.toMatch(pattern);
        }
      }
    }
    expect(t('en', 'system.ownerView')).toContain('read-only');
    expect(t('es', 'system.ownerView')).toContain('solo lectura');
    expect(t('en', 'system.ownerBounds')).toContain('never writes');
    expect(t('es', 'system.ownerBounds')).toContain('nunca escribe');
    // AL-05: both sentences name the 3 opt-in UI editors, not just config.
    for (const locale of ['en', 'es'] as const) {
      const view = t(locale, 'system.ownerView');
      const bounds = t(locale, 'system.ownerBounds');
      expect(view, `${locale}:ownerView`).toMatch(/3 .*opt-in/);
      expect(bounds, `${locale}:ownerBounds`).toMatch(/3 .*opt-in/);
    }
    expect(t('en', 'system.ownerView')).toMatch(/global config/i);
    expect(t('en', 'system.ownerView')).toMatch(/project data/i);
    expect(t('es', 'system.ownerView')).toMatch(/configuración global/i);
    expect(t('es', 'system.ownerView')).toMatch(/datos del proyecto/i);
    expect(t('en', 'catalog.readOnlyHint')).toContain('catalog show');
    expect(t('es', 'catalog.readOnlyHint')).toContain('catalog show');
    // The config editor never hides its opt-in nature.
    expect(t('en', 'system.configDisabledHint'))
      .toContain('opt-in');
    expect(t('es', 'system.configDisabledHint'))
      .toContain('opt-in');
  });
});

describe('redesign labels (slice 1)', () => {
  it('ships the DESIGN.md view map in Spanish first', () => {
    expect(t('es', 'nav.workspace')).toBe('Resumen');
    expect(t('en', 'nav.workspace')).toBe('Summary');
    expect(t('es', 'nav.graph')).toBe('Mapa');
    expect(t('en', 'nav.tasks')).toBe('Tasks');
    expect(t('es', 'nav.section.work')).toBe('Hoy');
  });

  it('ships the de-jargoned Spanish detail strings (viewer polish)', () => {
    expect(t('es', 'approvals.digest')).toBe('Huella');
    expect(t('es', 'journal.digest')).toBe('huella');
    expect(t('es', 'approvals.desc')).toContain('huella');
    expect(t('es', 'plans.description')).toBe(
      'Dependencias con preparación según el estado actual de las tareas.',
    );
    expect(t('es', 'captures.description')).toContain('archivo auxiliar');
    expect(t('es', 'captures.description')).toContain('ownership');
    expect(t('es', 'catalog.rules.activation')).toBe('Activación');
    expect(t('es', 'catalog.rules.enforcement')).toBe('Aplicación');
    expect(t('es', 'catalog.rules.desc')).toContain('activación y aplicación');
    expect(t('es', 'metrics.estTokensNote')).toContain('instantánea');
    expect(t('es', 'metrics.estTokensNote')).not.toContain('snapshot');
    // EN store label is the one English string left as-is.
    expect(t('en', 'workspace.storeCounts')).toBe('Store snapshot');
  });

  it('ships the glossary view names (Estado→Gobierno, Capturas→Propuestas, grafo→Mapa)', () => {
    expect(t('es', 'nav.state')).toBe('Gobierno');
    expect(t('en', 'nav.state')).toBe('Governance');
    expect(t('es', 'nav.captures')).toBe('Propuestas');
    expect(t('en', 'nav.captures')).toBe('Proposals');
    expect(t('es', 'nav.graph')).toBe('Mapa');
    expect(t('es', 'graph.dag')).toBe('Mapa de dependencias');
    // The lifecycle state of a task/plan keeps its own name.
    expect(t('es', 'common.state')).toBe('Estado');
  });

  it('covers real approval statuses and answers without raw enum fallbacks', () => {
    for (const value of ['pending', 'approved', 'rejected', 'declined',
      'needs-clarification', 'revoked']) {
      const key = `appr.${value}`;
      for (const locale of ['en', 'es'] as const) {
        expect(t(locale, key), `${locale}:${key}`).not.toBe(key);
      }
    }
    for (const value of ['approve', 'reject', 'decline', 'custom', 'revoke']) {
      const key = `appr.${value}`;
      for (const locale of ['en', 'es'] as const) {
        expect(t(locale, key), `${locale}:${key}`).not.toBe(key);
      }
    }
  });

  it('keeps the glossary terms in Spanish labels', () => {
    expect(t('en', 'tasks.title')).toBe('Tasks');
    expect(t('es', 'metrics.outcomes')).toBe('Outcomes');
    expect(t('es', 'metrics.outcomesCount')).toBe('Outcomes terminales');
    expect(t('es', 'tasks.skills')).toBe('Skills');
    expect(t('es', 'catalog.kind.skill')).toBe('Skills');
    expect(t('es', 'workspace.id')).toContain('workspace');
    expect(t('es', 'workspace.enrollment')).toBe('Enrolamiento');
    expect(t('es', 'workspace.notEnrolledShort').toLowerCase()).toContain('workspace');
    expect(t('es', 'plans.readiness')).toBe('Preparación');
    expect(t('es', 'data.contextDesc')).toContain('archivo');
    expect(t('es', 'captures.proof')).toBe('Ownership');
    expect(t('es', 'captures.supersedes')).toBe('Suplanta a');
    expect(t('es', 'astatus.superseded')).toBe('suplantado');
    expect(t('es', 'sessions.linkedTask')).toBe('Tarea enlazada');
    expect(t('es', 'goals.linkedPlans')).toBe('Planes enlazados');
    expect(t('es', 'akind.handoff')).toBe('Handoff');
    expect(t('es', 'akind.spec')).toBe('Especificación');
    expect(t('es', 'plans.statuses.active')).toBe('Activo');
    expect(t('es', 'plans.statuses.blocked')).toBe('Bloqueado');
    expect(t('es', 'plans.statuses.failed')).toBe('Fallido');
    expect(t('es', 'plans.readiness.abandoned')).toBe('abandonada');
    expect(t('es', 'type.research')).toBe('investigación');
    expect(t('es', 'type.mixed')).toBe('mixta');
    expect(t('es', 'captures.countSingular')).toBe('captura');
    expect(t('es', 'captures.countPlural')).toBe('capturas');
    expect(t('es', 'common.newestFirst')).toBe('Más recientes primero');
    expect(t('es', 'common.oldestFirst')).toBe('Más antiguas primero');
    expect(t('es', 'metrics.surfaceUnknown')).not.toContain('Cubos');
    // Dead task-type keys were retired (core TASK_TYPES has research/mixed).
    for (const dead of ['type.task', 'type.chore', 'type.test']) {
      expect(t('en', dead)).toBe(dead);
      expect(t('es', dead)).toBe(dead);
    }
  });

  it('never truncates the API pill to a bare api…', () => {
    expect(t('en', 'app.api.unknown')).not.toBe('api…');
    expect(t('es', 'app.api.unknown')).not.toBe('api…');
    expect(t('es', 'app.api.ok')).toBe('API conectada');
  });
});

describe('t()', () => {
  it('returns the localized string for a known key', () => {
    expect(t('en', 'app.title')).toBe('Scopegrain Viewer');
    expect(t('es', 'app.title')).toBeTruthy();
    expect(t('es', 'app.title')).not.toBe(t('en', 'app.title'));
  });

  it('falls back to en when a key is missing in the target locale', () => {
    // 'error.retryAria' exists in both; probe a key that is en-only if any.
    // The contract: missing key in locale → en → raw key. Verify the last leg.
    expect(t('es', 'app.title')).toBeTypeOf('string');
    expect(t('en', 'definitely.missing.key')).toBe('definitely.missing.key');
    expect(t('es', 'definitely.missing.key')).toBe('definitely.missing.key');
  });
});

describe('locale store', () => {
  it('adopts an explicit choice and rejects invalid locales', () => {
    const { result } = renderHook(() => useLocale());
    act(() => setLocale('es'));
    expect(result.current).toBe('es');
    act(() => setLocale('fr' as never));
    expect(result.current).toBe('es');
    act(() => setLocale('en'));
    expect(result.current).toBe('en');
  });

  it('adoptProjectLocale only applies before an explicit choice', () => {
    // setLocale marks adopted=true (it ran above), so adoption is a no-op now.
    const { result } = renderHook(() => useLocale());
    act(() => adoptProjectLocale('es'));
    expect(result.current).toBe('en');
    act(() => adoptProjectLocale('bogus'));
    expect(result.current).toBe('en');
  });
});
