import { describe, expect, it } from 'vitest';
import { normalizeForSearch } from './format';

// BC-VI-011 accent-insensitive folding, unit pins for the residual
// cases (502 P3-3): ñ/ü decomposition, empty and nullish inputs.
describe('normalizeForSearch unit cases (502 P3-3)', () => {
  it('folds accented vowels and case', () => {
    expect(normalizeForSearch('Revisión semanal')).toBe('revision semanal');
    expect(normalizeForSearch('ÁRBOL')).toBe('arbol');
  });

  it('folds ñ to n', () => {
    expect(normalizeForSearch('Ñandú')).toBe('nandu');
  });

  it('folds ü to u', () => {
    expect(normalizeForSearch('über')).toBe('uber');
  });

  it('empty string stays empty', () => {
    expect(normalizeForSearch('')).toBe('');
  });

  it('null and undefined fold to empty instead of throwing', () => {
    expect(normalizeForSearch(null)).toBe('');
    expect(normalizeForSearch(undefined)).toBe('');
  });
});
