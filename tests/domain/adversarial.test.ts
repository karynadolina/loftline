import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildIdentities } from '../../src/domain/identity';
import { projectEvents } from '../../src/domain/project';
import { formatInstant, parseDerivedInstant, parseInstant } from '../../src/domain/time';
import type { ProtocolEvent } from '../../src/shared/contracts';

describe('Contradictory identity history resilience', () => {
  it('retains a large branched component as ambiguous without exceeding the argument stack', () => {
    const events: ProtocolEvent[] = Array.from({ length: 150_000 }, (_, index) => ({
      type: 'ring_replaced',
      old_ring: 'A',
      new_ring: `R-${index}`,
    }));
    const identities = buildIdentities(events);
    expect(identities.identities).toHaveLength(1);
    expect(identities.identities[0]!.ambiguous).toBe(true);
    expect(identities.identities[0]!.aliases).toHaveLength(events.length + 1);
  });
});

describe('Extreme accepted distances', () => {
  it.each([90071992547409.97, 90071992547410.03])(
    'preserves a one-minute speed of %s without a second floating-point rounding',
    (distance) => {
      const projection = projectEvents([
        {
          type: 'race',
          race_id: 'large-distance',
          release_at: '2026-06-01T07:00:00Z',
          entries: [{ ring: 'A', loft_id: 'home' }],
          distances_m: { home: distance },
        },
        {
          type: 'arrival',
          timer_id: 'timer',
          seq: 1,
          race_id: 'large-distance',
          ring: 'A',
          clock: '2026-06-01T07:01:00Z',
        },
      ]);
      expect(projection.races[0]!.results[0]!.speed_m_per_min).toBe(distance);
      expect(projection.birds[0]!.average_speed_m_per_min).toBe(distance);
      expect(projection.birds[0]!.best_speed_m_per_min).toBe(distance);
    },
  );

  it.each([
    [Number.MIN_VALUE, '2026-06-01T07:00:00Z', '2026-06-01T07:00:00.000000001Z'],
    [Number.MAX_SAFE_INTEGER, '2026-06-01T07:00:00Z', '2026-06-01T07:00:00.000000001Z'],
    [Number.MIN_VALUE, '0000-01-01T00:00:00Z', '9999-12-31T23:59:59.999999999Z'],
    [Number.MAX_SAFE_INTEGER, '0000-01-01T00:00:00Z', '9999-12-31T23:59:59.999999999Z'],
  ])('publishes finite results for distance %s from %s to %s', (distance, releaseAt, arrivalAt) => {
    const projection = projectEvents([
      {
        type: 'race',
        race_id: 'extremes',
        release_at: releaseAt,
        entries: [{ ring: 'A', loft_id: 'home' }],
        distances_m: { home: distance },
      },
      {
        type: 'arrival',
        timer_id: 'timer',
        seq: Number.MAX_SAFE_INTEGER,
        race_id: 'extremes',
        ring: 'A',
        clock: arrivalAt,
      },
    ]);
    const result = projection.races[0]!.results[0]!;
    expect(result.rank).toBe(1);
    expect(Number.isFinite(result.speed_m_per_min)).toBe(true);
    expect(Number.isFinite(result.duration_ms)).toBe(true);
    expect(result.speed_m_per_min).toBeGreaterThanOrEqual(0);
    expect(result.duration_ms).toBeGreaterThan(0);
    expect(Number.isFinite(projection.birds[0]!.average_speed_m_per_min)).toBe(true);
    expect(Number.isFinite(projection.birds[0]!.best_speed_m_per_min)).toBe(true);
  });
});

describe('Derived timestamp boundaries', () => {
  it('preserves a valid corrected arrival beyond the four-digit input year range', () => {
    const events: ProtocolEvent[] = [
      {
        type: 'race',
        race_id: 'boundary',
        release_at: '9999-12-31T23:00:00Z',
        entries: [{ ring: 'A', loft_id: 'home' }],
        distances_m: { home: 60_000 },
      },
      {
        type: 'power_on',
        timer_id: 'timer',
        seq: 1,
        clock: '0000-01-01T00:00:00Z',
      },
      {
        type: 'clock_check',
        timer_id: 'timer',
        seq: 2,
        clock: '0000-01-01T00:01:00Z',
        true_time: '9999-12-31T23:30:00Z',
      },
      {
        type: 'arrival',
        timer_id: 'timer',
        seq: 3,
        race_id: 'boundary',
        ring: 'A',
        clock: '0000-01-01T00:31:00Z',
      },
    ];
    const result = projectEvents(events).races[0]!.results[0]!;
    expect(result.arrival_at).toBe('+010000-01-01T00:00:00.000Z');
    expect(result.speed_m_per_min).toBe(1000);
    expect(parseDerivedInstant(result.arrival_at)).toBe(
      parseInstant('9999-12-31T23:30:00Z') + 1_800_000_000_000n,
    );
  });

  it.each([
    ['+010000-01-01T00:00:00.000000001Z', '9999-12-31T23:59:59Z', 1_000_000_001n],
    ['-000001-12-31T23:59:59.999999999Z', '0000-01-01T00:00:00Z', -1n],
  ])(
    'round trips the derived boundary %s without changing accepted input years',
    (derived, anchor, delta) => {
      const instant = parseInstant(anchor) + delta;
      expect(formatInstant(instant)).toBe(derived);
      expect(parseDerivedInstant(derived)).toBe(instant);
      expect(() => parseInstant(derived)).toThrow(RangeError);
    },
  );

  it('round trips the full possible range of times derived from accepted clock checks', () => {
    const minimum = parseInstant('0000-01-01T00:00:00Z');
    const maximum = parseInstant('9999-12-31T23:59:59.999999999Z');
    const span = maximum - minimum;
    fc.assert(
      fc.property(fc.bigInt({ min: minimum - span, max: maximum + span }), (instant) => {
        expect(parseDerivedInstant(formatInstant(instant))).toBe(instant);
      }),
      { numRuns: 200, seed: 20261214 },
    );
  });

  it.each([
    '+010000-02-30T00:00:00Z',
    '-000001-02-29T00:00:00Z',
    '-000000-01-01T00:00:00Z',
    '+010000-01-01T24:00:00Z',
    '+010000-01-01T00:00:00.1234567890Z',
    '+010000-01-01T00:00:00+01:00',
  ])('rejects malformed derived timestamps: %s', (value) => {
    expect(() => parseDerivedInstant(value)).toThrow(RangeError);
  });
});
