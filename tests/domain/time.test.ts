import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { formatInstant, parseInstant } from '../../src/domain/time';

describe('Exact UTC timestamps', () => {
  it('treats equivalent UTC representations as the same instant', () => {
    expect(parseInstant('2026-06-01T07:00:00Z')).toBe(
      parseInstant('2026-06-01T07:00:00.000000000+00:00'),
    );
    expect(formatInstant(parseInstant('2026-06-01T07:00:00.123456789Z'))).toBe(
      '2026-06-01T07:00:00.123456789Z',
    );
  });

  it('handles negative instants without losing their fractional component', () => {
    expect(parseInstant('1969-12-31T23:59:59.999999999Z')).toBe(-1n);
    expect(formatInstant(-1n)).toBe('1969-12-31T23:59:59.999999999Z');
  });

  it('accepts real leap days and years below 100 without century substitution', () => {
    expect(formatInstant(parseInstant('2024-02-29T07:00:00Z'))).toBe('2024-02-29T07:00:00.000Z');
    expect(formatInstant(parseInstant('0099-01-01T00:00:00Z'))).toBe('0099-01-01T00:00:00.000Z');
  });

  it.each([
    '2026-02-29T07:00:00Z',
    '2026-06-31T07:00:00Z',
    '2026-13-01T07:00:00Z',
    '2026-06-01T24:00:00Z',
    '2026-06-01T07:60:00Z',
    '2026-06-01T07:00:60Z',
    '2026-06-01T07:00:00.1234567890Z',
    '2026-06-01T07:00:00+02:00',
    '2026-06-01 07:00:00Z',
    '2026-06-01T07:00:00',
  ])('rejects an invalid or unsupported timestamp: %s', (value) => {
    expect(() => parseInstant(value)).toThrow(RangeError);
  });

  it('round trips nanosecond instants across the Unix epoch', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: -10_000_000_000_000_000n, max: 2_000_000_000_000_000_000n }),
        (instant) => {
          expect(parseInstant(formatInstant(instant))).toBe(instant);
        },
      ),
      { numRuns: 100, seed: 20261209 },
    );
  });
});
