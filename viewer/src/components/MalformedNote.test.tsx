import { beforeEach, describe, expect, it } from 'vitest';
import { setLocale } from '@/lib/i18n';
import { malformedDetail } from './MalformedNote';

// 366 (2): malformedDetail never returns '' and surfaces the error
// message (truncated) instead of discarding it behind the code.
describe('malformedDetail (366)', () => {
  beforeEach(() => {
    setLocale('en', { persist: false });
  });

  it('store shape: file + error.code + truncated error.message suffix', () => {
    expect(malformedDetail({
      file: 'verify-commands.json',
      error: {
        code: 'VERIFY_STORE_MALFORMED',
        message: 'verify store envelope invalid: schemaVersion is not 1',
      },
    })).toBe(
      'verify-commands.json: VERIFY_STORE_MALFORMED '
      + 'verify store envelope invalid: schemaVersion is not 1');
  });

  it('worklog shape: file + code + raw line suffix', () => {
    expect(malformedDetail({
      file: 'goals.jsonl', code: 'MALFORMED', line: '{broken',
    })).toBe('goals.jsonl: MALFORMED {broken');
  });

  it('legacy shape: raw line only', () => {
    expect(malformedDetail({ line: '{legacy broken' }))
      .toBe('{legacy broken');
  });

  it("treats code '' as absent: message alone, never empty", () => {
    expect(malformedDetail({
      error: { code: '', message: 'envelope exploded' },
    })).toBe('envelope exploded');
    expect(malformedDetail({ code: '', line: '{broken' }))
      .toBe('{broken');
  });

  it("never returns '' for empty/absent shapes", () => {
    for (const entry of [
      null, undefined, 'nope', 42, {},
      { error: { code: '', message: '' } },
      { file: '', code: '', line: '', id: '' },
      { error: {} },
    ]) {
      const detail = malformedDetail(entry);
      expect(detail.trim()).not.toBe('');
      expect(detail).toBe('unknown');
    }
  });

  it('truncates a long error message instead of dumping it whole', () => {
    const long = 'x'.repeat(300);
    const detail = malformedDetail({
      file: 'f.json', error: { code: 'BOOM', message: long },
    });
    expect(detail.startsWith('f.json: BOOM ')).toBe(true);
    expect(detail).not.toContain('x'.repeat(200));
    expect(detail.endsWith('…')).toBe(true);
  });

  // 715: the API boundary redacts secret shapes (446 catalog, [redacted]
  // marker) in the {line} tail and in non-malformed error channels; the
  // viewer renders the sanitized payloads as-is — the marker reaches the
  // user, the secret never does, and normal lines stay verbatim.
  it('renders API-sanitized line tails and error messages (715)', () => {
    expect(malformedDetail({
      file: 'goals.jsonl', code: 'MALFORMED',
      line: '{broken [redacted] tail',
    })).toBe('goals.jsonl: MALFORMED {broken [redacted] tail');
    expect(malformedDetail({
      file: 'goals.jsonl', code: 'MALFORMED', line: '{not json normal',
    })).toBe('goals.jsonl: MALFORMED {not json normal');
    expect(malformedDetail({
      error: {
        code: 'TASK_MALFORMED',
        message: "task record has unknown key '[redacted]'",
      },
    })).toBe("TASK_MALFORMED task record has unknown key '[redacted]'");
  });

  it('keeps the id tail distinguishable behind the message', () => {
    expect(malformedDetail({
      file: 'verify-commands.json',
      id: 'vc0123456789ab',
      error: { code: 'VERIFY_STORE_MALFORMED', message: 'duplicate' },
    })).toBe('verify-commands.json: VERIFY_STORE_MALFORMED duplicate vc012345');
  });
});
