import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { canonicalEventKey, ProjectionConflictError } from '../../src/domain/canonical';
import { projectEvents } from '../../src/domain/project';
import type {
  ArrivalEvent,
  ClockCheckEvent,
  PowerOnEvent,
  ProtocolEvent,
  RaceEvent,
  RaceProjection,
} from '../../src/shared/contracts';

function race(overrides: Partial<RaceEvent> = {}): RaceEvent {
  return {
    type: 'race',
    race_id: 'race-1',
    release_at: '2026-06-01T07:00:00Z',
    entries: [{ ring: 'A', loft_id: 'home' }],
    distances_m: { home: 60_000 },
    ...overrides,
  };
}

function arrival(seq: number, clock: string, overrides: Partial<ArrivalEvent> = {}): ArrivalEvent {
  return {
    type: 'arrival',
    timer_id: 'timer-1',
    seq,
    race_id: 'race-1',
    ring: 'A',
    clock,
    ...overrides,
  };
}

function powerOn(seq: number, overrides: Partial<PowerOnEvent> = {}): PowerOnEvent {
  return {
    type: 'power_on',
    timer_id: 'timer-1',
    seq,
    clock: '1970-01-01T00:00:00Z',
    ...overrides,
  };
}

function check(
  seq: number,
  clock: string,
  trueTime: string,
  overrides: Partial<ClockCheckEvent> = {},
): ClockCheckEvent {
  return {
    type: 'clock_check',
    timer_id: 'timer-1',
    seq,
    clock,
    true_time: trueTime,
    ...overrides,
  };
}

function projectedRace(events: ProtocolEvent[], raceId = 'race-1'): RaceProjection {
  const result = projectEvents(events).races.find((item) => item.race.race_id === raceId);
  if (result === undefined) throw new Error('Expected race projection');
  return result;
}

function publicResults(events: ProtocolEvent[]) {
  return projectedRace(events).results.map(({ ring, speed_m_per_min }) => ({
    ring,
    speed_m_per_min,
  }));
}

describe('Race results', () => {
  it('projects an empty event stream', () => {
    expect(projectEvents([])).toEqual({ races: [], timers: [], birds: [] });
  });

  it('uses each loft distance and the first valid arrival after release', () => {
    const result = projectedRace([
      race({
        entries: [
          { ring: 'A', loft_id: 'home' },
          { ring: 'B', loft_id: 'far' },
          { ring: 'C', loft_id: 'home' },
        ],
        distances_m: { home: 60_000, far: 90_000 },
      }),
      arrival(1, '2026-06-01T06:59:00Z'),
      arrival(2, '2026-06-01T07:00:00Z'),
      arrival(3, '2026-06-01T07:30:00Z'),
      arrival(4, '2026-06-01T07:45:00Z'),
      arrival(1, '2026-06-01T07:40:00Z', { timer_id: 'timer-2', ring: 'B' }),
      arrival(1, '2026-06-01T07:01:00Z', { timer_id: 'visitor', ring: 'UNKNOWN' }),
    ]);

    expect(result.results.map(({ ring, speed_m_per_min }) => ({ ring, speed_m_per_min }))).toEqual([
      { ring: 'B', speed_m_per_min: 2250 },
      { ring: 'A', speed_m_per_min: 2000 },
    ]);
    expect(result.arrivals.map((item) => item.status)).toEqual([
      'before_release',
      'invalid_duration',
      'counted',
      'repeat',
      'counted',
      'unregistered',
    ]);
    expect(result.entries.find((entry) => entry.ring === 'C')?.status).toBe('pending');
    expect(result.unresolved_count).toBe(0);
  });

  it('keeps arrivals received before the race definition usable', () => {
    const early = arrival(1, '2026-06-01T08:00:00Z');
    expect(projectEvents([early]).races).toEqual([]);
    expect(publicResults([early, race()])).toEqual([{ ring: 'A', speed_m_per_min: 1000 }]);
  });

  it('does not count an arrival for a different race', () => {
    expect(
      publicResults([race(), arrival(1, '2026-06-01T08:00:00Z', { race_id: 'other' })]),
    ).toEqual([]);
  });

  it('does not assume a timer belongs to a loft without a protocol mapping', () => {
    const result = projectedRace([
      race(),
      arrival(1, '2026-06-01T08:00:00Z', { timer_id: 'otherwise-unknown-timer' }),
    ]);
    expect(result.results[0]).toMatchObject({
      ring: 'A',
      speed_m_per_min: 1000,
      timer_id: 'otherwise-unknown-timer',
    });
  });

  it('orders exact speeds before rounding them for the response', () => {
    const result = projectedRace([
      race({
        entries: [
          { ring: 'A', loft_id: 'slow' },
          { ring: 'Z', loft_id: 'fast' },
        ],
        distances_m: { slow: 1.001, fast: 1.004 },
      }),
      arrival(1, '2026-06-01T07:01:00Z'),
      arrival(2, '2026-06-01T07:01:00Z', { ring: 'Z' }),
    ]);
    expect(
      result.results.map(({ ring, speed_m_per_min, rank }) => ({ ring, speed_m_per_min, rank })),
    ).toEqual([
      { ring: 'Z', speed_m_per_min: 1, rank: 1 },
      { ring: 'A', speed_m_per_min: 1, rank: 2 },
    ]);
  });

  it.each([
    [1.005, 1.01],
    [2.675, 2.68],
    [9.994, 9.99],
    [9.995, 10],
  ])('rounds decimal half cents exactly for a distance of %s', (distance, expected) => {
    expect(
      publicResults([
        race({ distances_m: { home: distance } }),
        arrival(1, '2026-06-01T07:01:00Z'),
      ]),
    ).toEqual([{ ring: 'A', speed_m_per_min: expected }]);
  });

  it('preserves nanosecond differences in duration and speed', () => {
    const result = projectedRace([
      race({ release_at: '2026-06-01T07:00:00.000000001Z', distances_m: { home: 0.00000001 } }),
      arrival(1, '2026-06-01T07:00:00.000000002Z'),
    ]);
    expect(result.results[0]).toMatchObject({
      speed_m_per_min: 600,
      duration_ms: 0.000001,
      arrival_at: '2026-06-01T07:00:00.000000002Z',
    });
  });

  it('gives exact ties the same competition rank and a stable ring order', () => {
    const events: ProtocolEvent[] = [
      race({
        entries: [
          { ring: 'B', loft_id: 'home' },
          { ring: 'C', loft_id: 'home' },
          { ring: 'A', loft_id: 'double' },
        ],
        distances_m: { home: 60_000, double: 120_000 },
      }),
      arrival(1, '2026-06-01T08:00:00Z', { ring: 'B' }),
      arrival(2, '2026-06-01T09:00:00Z', { ring: 'A' }),
      arrival(3, '2026-06-01T09:00:00Z', { ring: 'C' }),
    ];
    const result = projectEvents(events);
    expect(result.races[0]?.results.map(({ ring, rank }) => ({ ring, rank }))).toEqual([
      { ring: 'A', rank: 1 },
      { ring: 'B', rank: 1 },
      { ring: 'C', rank: 3 },
    ]);
    expect(result.birds.map(({ ring, wins }) => ({ ring, wins }))).toEqual([
      { ring: 'A', wins: 1 },
      { ring: 'B', wins: 1 },
      { ring: 'C', wins: 0 },
    ]);
  });
});

describe('Clock recovery', () => {
  it('withholds an arrival after reboot until a check calibrates its entire interval', () => {
    const events: ProtocolEvent[] = [race(), powerOn(10), arrival(11, '1970-01-01T00:30:00Z')];
    expect(projectedRace(events)).toMatchObject({
      results: [],
      unresolved_count: 1,
      entries: [{ status: 'awaiting_clock_check' }],
    });
    const calibrated = projectedRace([
      ...events,
      check(12, '1970-01-01T01:00:00Z', '2026-06-01T08:00:00Z'),
    ]);
    expect(calibrated.results[0]).toMatchObject({
      speed_m_per_min: 2000,
      arrival_at: '2026-06-01T07:30:00.000Z',
    });
    expect(calibrated.unresolved_count).toBe(0);
  });

  it('supports a negative offset for an advanced timer clock', () => {
    const result = projectedRace([
      race(),
      powerOn(1, { clock: '2026-06-01T11:00:00Z' }),
      arrival(2, '2026-06-01T11:10:00Z'),
      check(3, '2026-06-01T11:15:00Z', '2026-06-01T07:15:00Z'),
    ]);
    expect(result.results[0]).toMatchObject({
      speed_m_per_min: 6000,
      offset_ms: -14_400_000,
      arrival_at: '2026-06-01T07:10:00.000Z',
    });
  });

  it('isolates calibration across multiple reboots by sequence number', () => {
    const events: ProtocolEvent[] = [
      race({
        entries: [
          { ring: 'A', loft_id: 'home' },
          { ring: 'B', loft_id: 'home' },
          { ring: 'C', loft_id: 'home' },
        ],
      }),
      arrival(1, '2026-06-01T07:20:00Z'),
      powerOn(2),
      arrival(3, '1970-01-01T00:10:00Z', { ring: 'B' }),
      check(4, '1970-01-01T00:15:00Z', '2026-06-01T07:45:00Z'),
      powerOn(5),
      arrival(6, '1970-01-01T00:10:00Z', { ring: 'C' }),
      check(7, '1970-01-01T00:15:00Z', '2026-06-01T08:15:00Z'),
    ];
    expect(publicResults(events)).toEqual([
      { ring: 'A', speed_m_per_min: 3000 },
      { ring: 'B', speed_m_per_min: 1500 },
      { ring: 'C', speed_m_per_min: 857.14 },
    ]);
    expect(
      projectEvents(events).timers[0]?.segments.map(({ start_seq, end_seq, status }) => ({
        start_seq,
        end_seq,
        status,
      })),
    ).toEqual([
      { start_seq: null, end_seq: 1, status: 'synchronized' },
      { start_seq: 2, end_seq: 4, status: 'synchronized' },
      { start_seq: 5, end_seq: null, status: 'synchronized' },
    ]);
  });

  it('withholds a later calibrated arrival when an earlier uncalibrated arrival could count first', () => {
    const events: ProtocolEvent[] = [
      race(),
      powerOn(10),
      arrival(20, '1970-01-01T00:05:00Z'),
      powerOn(40),
      arrival(50, '1970-01-01T00:20:00Z'),
      check(60, '1970-01-01T00:30:00Z', '2026-06-01T08:00:00Z'),
    ];
    const waiting = projectedRace(events);
    expect(waiting.results).toEqual([]);
    expect(waiting.entries[0]?.status).toBe('awaiting_clock_check');
    expect(waiting.arrivals.find((item) => item.seq === 50)).toMatchObject({
      corrected_at: '2026-06-01T07:50:00.000Z',
      status: 'awaiting_clock_check',
    });
    expect(
      publicResults([...events, check(30, '1970-01-01T00:10:00Z', '2026-06-01T07:20:00Z')]),
    ).toEqual([{ ring: 'A', speed_m_per_min: 4000 }]);
  });

  it('keeps a known first arrival when a later arrival on the same timer lacks calibration', () => {
    const result = projectedRace([
      race(),
      arrival(1, '2026-06-01T07:15:00Z'),
      powerOn(2),
      arrival(3, '1970-01-01T00:10:00Z'),
    ]);
    expect(result.results[0]?.speed_m_per_min).toBe(4000);
    expect(result.arrivals.find((item) => item.seq === 3)).toMatchObject({
      status: 'repeat',
      corrected_at: null,
    });
    expect(result.unresolved_count).toBe(0);
  });

  it('does not assume sequence ordering between independent timers', () => {
    const result = projectedRace([
      race(),
      arrival(1, '2026-06-01T07:15:00Z'),
      powerOn(10, { timer_id: 'other' }),
      arrival(11, '1970-01-01T00:10:00Z', { timer_id: 'other' }),
    ]);
    expect(result.results).toEqual([]);
    expect(result.entries[0]?.status).toBe('awaiting_clock_check');
  });

  it('uses later known timer events to prove an uncalibrated arrival was before release', () => {
    const result = projectedRace([
      race(),
      powerOn(10),
      arrival(20, '1970-01-01T00:05:00Z'),
      powerOn(40),
      check(50, '1970-01-01T00:05:00Z', '2026-06-01T06:55:00Z'),
      arrival(60, '1970-01-01T00:20:00Z'),
    ]);
    expect(result.results[0]?.speed_m_per_min).toBe(6000);
    expect(result.arrivals.find((item) => item.seq === 20)).toMatchObject({
      status: 'before_release',
      corrected_at: null,
    });
  });

  it('recognizes contradictory checks without choosing whichever arrived last', () => {
    const result = projectEvents([
      race(),
      powerOn(1),
      arrival(2, '1970-01-01T00:10:00Z'),
      check(3, '1970-01-01T00:20:00Z', '2026-06-01T07:20:00Z'),
      check(4, '1970-01-01T00:30:00Z', '2026-06-01T07:31:00Z'),
    ]);
    expect(result.races[0]).toMatchObject({
      results: [],
      unresolved_count: 1,
      entries: [{ status: 'conflicting_clock_checks' }],
    });
    expect(result.timers[0]?.status).toBe('conflicting_checks');
  });

  it('allows repeated agreeing checks in the same interval', () => {
    expect(
      publicResults([
        race(),
        powerOn(1),
        arrival(2, '1970-01-01T00:10:00Z'),
        check(3, '1970-01-01T00:20:00Z', '2026-06-01T07:20:00Z'),
        check(4, '1970-01-01T00:30:00Z', '2026-06-01T07:30:00Z'),
      ]),
    ).toEqual([{ ring: 'A', speed_m_per_min: 6000 }]);
  });

  it('diagnoses a nonzero initial offset until the missing reboot arrives', () => {
    const events: ProtocolEvent[] = [
      race(),
      arrival(2, '1970-01-01T00:10:00Z'),
      check(3, '1970-01-01T00:20:00Z', '2026-06-01T07:20:00Z'),
    ];
    expect(projectedRace(events).entries[0]?.status).toBe('conflicting_clock_checks');
    expect(publicResults([...events, powerOn(1)])).toEqual([{ ring: 'A', speed_m_per_min: 6000 }]);
  });

  it('does not let a conflict in a later interval erase an established first arrival', () => {
    const result = projectedRace([
      race(),
      arrival(1, '2026-06-01T07:10:00Z'),
      powerOn(2),
      arrival(3, '1970-01-01T00:10:00Z'),
      check(4, '1970-01-01T00:20:00Z', '2026-06-01T07:30:00Z'),
      check(5, '1970-01-01T00:30:00Z', '2026-06-01T07:41:00Z'),
    ]);
    expect(result.results[0]?.speed_m_per_min).toBe(6000);
    expect(result.arrivals.find((item) => item.seq === 3)?.status).toBe('repeat');
  });

  it('does not borrow calibration from another timer', () => {
    const result = projectedRace([
      race(),
      powerOn(1),
      arrival(2, '1970-01-01T00:10:00Z'),
      powerOn(1, { timer_id: 'other' }),
      check(2, '1970-01-01T00:20:00Z', '2026-06-01T07:20:00Z', { timer_id: 'other' }),
    ]);
    expect(result.results).toEqual([]);
    expect(result.entries[0]?.status).toBe('awaiting_clock_check');
  });

  it('retains nanosecond precision in calibration offsets', () => {
    const result = projectedRace([
      race({ release_at: '2026-06-01T07:00:00.000000001Z', distances_m: { home: 1 } }),
      powerOn(1),
      arrival(2, '1970-01-01T00:01:00.000000001Z'),
      check(3, '1970-01-01T00:02:00.000000001Z', '2026-06-01T07:02:00.000000002Z'),
    ]);
    expect(result.results[0]).toMatchObject({
      arrival_at: '2026-06-01T07:01:00.000000002Z',
      speed_m_per_min: 1,
      duration_ms: 60_000.000001,
    });
  });
});

describe('Bird identity', () => {
  it('applies late replacement chains and keeps the registered ring in results', () => {
    const events: ProtocolEvent[] = [race(), arrival(1, '2026-06-01T08:00:00Z', { ring: 'C' })];
    expect(projectedRace(events).arrivals[0]?.status).toBe('unregistered');
    const result = projectEvents([
      ...events,
      { type: 'ring_replaced', old_ring: 'B', new_ring: 'C' },
      { type: 'ring_replaced', old_ring: 'A', new_ring: 'B' },
    ]);
    expect(result.races[0]?.results[0]).toMatchObject({
      ring: 'A',
      observed_ring: 'C',
      speed_m_per_min: 1000,
    });
    expect(result.birds[0]).toMatchObject({
      id: 'A',
      ring: 'C',
      aliases: ['A', 'B', 'C'],
      races_entered: 1,
      arrivals: 1,
    });
  });

  it('does not infer an undocumented replacement', () => {
    const result = projectedRace([race(), arrival(1, '2026-06-01T08:00:00Z', { ring: 'NEW' })]);
    expect(result.results).toEqual([]);
    expect(result.entries[0]?.status).toBe('pending');
    expect(result.arrivals[0]?.status).toBe('unregistered');
  });

  it('combines season statistics across rings while preserving each race entry', () => {
    const result = projectEvents([
      race(),
      arrival(1, '2026-06-01T08:00:00Z'),
      race({
        race_id: 'race-2',
        release_at: '2026-06-02T07:00:00Z',
        entries: [{ ring: 'B', loft_id: 'home' }],
      }),
      arrival(2, '2026-06-02T07:40:00Z', { race_id: 'race-2', ring: 'B' }),
      { type: 'ring_replaced', old_ring: 'A', new_ring: 'B' },
    ]);
    expect(result.races.map((item) => item.results[0]?.ring)).toEqual(['B', 'A']);
    expect(result.birds).toEqual([
      {
        id: 'A',
        ring: 'B',
        aliases: ['A', 'B'],
        races_entered: 2,
        arrivals: 2,
        wins: 2,
        average_speed_m_per_min: 1250,
        best_speed_m_per_min: 1500,
      },
    ]);
  });

  it.each([
    [
      { type: 'ring_replaced', old_ring: 'A', new_ring: 'B' },
      { type: 'ring_replaced', old_ring: 'A', new_ring: 'C' },
    ],
    [
      { type: 'ring_replaced', old_ring: 'A', new_ring: 'C' },
      { type: 'ring_replaced', old_ring: 'B', new_ring: 'C' },
    ],
    [
      { type: 'ring_replaced', old_ring: 'A', new_ring: 'B' },
      { type: 'ring_replaced', old_ring: 'B', new_ring: 'A' },
    ],
    [{ type: 'ring_replaced', old_ring: 'A', new_ring: 'A' }],
  ] satisfies ProtocolEvent[][])(
    'withholds results for a contradictory replacement graph %#',
    (...replacements) => {
      const result = projectedRace([race(), arrival(1, '2026-06-01T08:00:00Z'), ...replacements]);
      expect(result.results).toEqual([]);
      expect(result.entries[0]?.status).toBe('ambiguous_identity');
      expect(result.arrivals[0]?.status).toBe('ambiguous_identity');
      expect(result.unresolved_count).toBe(1);
    },
  );

  it('withholds both entries when the same bird was registered under two aliases', () => {
    const result = projectedRace([
      race({
        entries: [
          { ring: 'A', loft_id: 'home' },
          { ring: 'B', loft_id: 'home' },
        ],
      }),
      arrival(1, '2026-06-01T08:00:00Z'),
      { type: 'ring_replaced', old_ring: 'A', new_ring: 'B' },
    ]);
    expect(result.results).toEqual([]);
    expect(result.entries.map((entry) => entry.status)).toEqual([
      'ambiguous_identity',
      'ambiguous_identity',
    ]);
    expect(result.arrivals[0]?.entry_ring).toBeNull();
    expect(result.unresolved_count).toBe(2);
  });

  it('does not let an ambiguous identity invalidate an unrelated bird', () => {
    const result = projectedRace([
      race({
        entries: [
          { ring: 'A', loft_id: 'home' },
          { ring: 'Z', loft_id: 'home' },
        ],
      }),
      arrival(1, '2026-06-01T07:30:00Z'),
      arrival(2, '2026-06-01T08:00:00Z', { ring: 'Z' }),
      { type: 'ring_replaced', old_ring: 'A', new_ring: 'B' },
      { type: 'ring_replaced', old_ring: 'A', new_ring: 'C' },
    ]);
    expect(result.results.map((item) => item.ring)).toEqual(['Z']);
    expect(result.unresolved_count).toBe(1);
  });

  it('does not register unrelated observed birds as club members', () => {
    const result = projectEvents([race(), arrival(1, '2026-06-01T08:00:00Z', { ring: 'VISITOR' })]);
    expect(result.birds.map((bird) => bird.ring)).toEqual(['A']);
  });
});

describe('Determinism and duplicate handling', () => {
  const fixture: ProtocolEvent[] = [
    race({
      entries: [
        { ring: 'A', loft_id: 'home' },
        { ring: 'B', loft_id: 'far' },
        { ring: 'C', loft_id: 'home' },
      ],
      distances_m: { home: 60_000, far: 90_000 },
    }),
    arrival(1, '2026-06-01T06:59:00Z'),
    arrival(2, '2026-06-01T07:00:00Z'),
    arrival(3, '2026-06-01T07:30:00Z'),
    powerOn(4),
    arrival(5, '1970-01-01T00:10:00Z', { ring: 'NEW-B' }),
    check(6, '1970-01-01T00:15:00Z', '2026-06-01T07:55:00Z'),
    powerOn(7),
    arrival(8, '1970-01-01T00:05:00Z', { ring: 'C' }),
    arrival(9, '1970-01-01T00:06:00Z'),
    { type: 'ring_replaced', old_ring: 'B', new_ring: 'NEW-B' },
    arrival(1, '2026-06-01T07:45:00Z', { timer_id: 'visitor', ring: 'VISITOR' }),
  ];

  it('is invariant under arbitrary delivery permutations and duplicate retries', () => {
    const expected = projectEvents(fixture);
    fc.assert(
      fc.property(
        fc.shuffledSubarray(fixture, { minLength: fixture.length, maxLength: fixture.length }),
        fc.array(fc.integer({ min: 0, max: fixture.length - 1 }), { maxLength: 30 }),
        (permutation, duplicates) => {
          const retries = duplicates
            .map((index) => fixture[index])
            .filter((event): event is ProtocolEvent => event !== undefined);
          expect(projectEvents([...permutation, ...retries])).toEqual(expected);
        },
      ),
      { numRuns: 120, seed: 20261209 },
    );
  });

  it('deduplicates equivalent UTC formatting and race entry order', () => {
    const first = race({
      entries: [
        { ring: 'B', loft_id: 'home' },
        { ring: 'A', loft_id: 'home' },
      ],
    });
    const second = race({
      release_at: '2026-06-01T07:00:00.000000000+00:00',
      entries: [...first.entries].reverse(),
    });
    const event = arrival(1, '2026-06-01T08:00:00Z');
    expect(canonicalEventKey(first)).toBe(canonicalEventKey(second));
    expect(
      projectEvents([first, second, event, { ...event, clock: '2026-06-01T08:00:00.000+00:00' }]),
    ).toEqual(projectEvents([second, event]));
  });

  it('rejects conflicting payloads for one timer event identity', () => {
    expect(() =>
      projectEvents([
        race(),
        arrival(1, '2026-06-01T08:00:00Z'),
        arrival(1, '2026-06-01T08:01:00Z'),
      ]),
    ).toThrow(ProjectionConflictError);
    expect(() => projectEvents([powerOn(1), arrival(1, '2026-06-01T08:00:00Z')])).toThrow(
      ProjectionConflictError,
    );
  });

  it('rejects conflicting definitions for one race identity', () => {
    expect(() => projectEvents([race(), race({ distances_m: { home: 60_001 } })])).toThrow(
      ProjectionConflictError,
    );
  });

  it('does not mutate event objects or nested race collections', () => {
    const original = structuredClone(fixture);
    const freeze = (value: unknown): void => {
      if (value !== null && typeof value === 'object') {
        Object.values(value).forEach(freeze);
        Object.freeze(value);
      }
    };
    freeze(original);
    projectEvents(original);
    expect(original).toEqual(fixture);
  });
});
