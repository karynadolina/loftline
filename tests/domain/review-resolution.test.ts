import { describe, expect, it } from 'vitest';
import { projectEvents } from '../../src/domain/project.js';
import type {
  ArrivalEvent,
  ClockCheckEvent,
  PowerOnEvent,
  ProtocolEvent,
  RaceEvent,
} from '../../src/shared/contracts.js';

const race: RaceEvent = {
  type: 'race',
  race_id: 'review-race',
  release_at: '2026-06-01T07:00:00Z',
  entries: [{ ring: 'A', loft_id: 'home' }],
  distances_m: { home: 60000 },
};

function arrival(seq: number, clock: string, overrides: Partial<ArrivalEvent> = {}): ArrivalEvent {
  return {
    type: 'arrival',
    timer_id: 'timer',
    seq,
    race_id: race.race_id,
    ring: 'A',
    clock,
    ...overrides,
  };
}

function reboot(seq: number, clock = '1970-01-01T00:00:00Z'): PowerOnEvent {
  return { type: 'power_on', timer_id: 'timer', seq, clock };
}

function check(seq: number, clock: string, true_time: string): ClockCheckEvent {
  return { type: 'clock_check', timer_id: 'timer', seq, clock, true_time };
}

function projection(events: ProtocolEvent[], definition: Partial<RaceEvent> = {}) {
  return projectEvents([{ ...race, ...definition }, ...events]).races[0]!;
}

describe('noncompetitive observations', () => {
  it.each([
    ['2026-06-01T06:59:59Z', 'before_release'],
    ['2026-06-01T07:00:00Z', 'invalid_duration'],
  ])(
    'classifies a known ineligible stranger time without inventing identity: %s',
    (clock, status) => {
      const result = projection([arrival(1, clock, { ring: 'VISITOR' })]);
      expect(result.arrivals[0]).toMatchObject({ status, entry_ring: null, ring: 'VISITOR' });
      expect(result.entries[0]?.status).toBe('pending');
      expect(result.results).toEqual([]);
    },
  );

  it('recognizes a stranger proven to precede release by a later event on its timer', () => {
    const result = projection([
      reboot(1),
      arrival(2, '1970-01-01T00:05:00Z', { ring: 'VISITOR' }),
      reboot(3),
      check(4, '1970-01-01T00:05:00Z', '2026-06-01T06:55:00Z'),
    ]);
    expect(result.arrivals[0]).toMatchObject({
      status: 'before_release',
      corrected_at: null,
      entry_ring: null,
    });
    expect(result.results).toEqual([]);
  });

  it('keeps a potentially relevant stranger unregistered until a replacement is supplied', () => {
    const result = projection([arrival(1, '2026-06-01T07:30:00Z', { ring: 'VISITOR' })]);
    expect(result.arrivals[0]?.status).toBe('unregistered');
    expect(result.entries[0]?.status).toBe('pending');
    expect(result.entries[0]?.blocking_arrivals).toEqual([]);
    expect(result.results).toEqual([]);
  });

  it('keeps an ambiguous registration visible while classifying its pre-release visit correctly', () => {
    const result = projection([
      { type: 'ring_replaced', old_ring: 'A', new_ring: 'B' },
      { type: 'ring_replaced', old_ring: 'A', new_ring: 'C' },
      arrival(1, '2026-06-01T06:55:00Z', { ring: 'B' }),
    ]);
    expect(result.arrivals[0]?.status).toBe('before_release');
    expect(result.entries[0]?.status).toBe('ambiguous_identity');
    expect(result.entries[0]?.blocking_arrivals).toEqual([]);
    expect(result.unresolved_count).toBe(1);
  });
});

describe('constant-rate bounds without invented calibration', () => {
  it('uses elapsed clock time after a chronology bound to prove an unknown visit is a repeat', () => {
    const events: ProtocolEvent[] = [
      check(1, '2026-06-01T08:00:00Z', '2026-06-01T08:00:00Z'),
      reboot(2),
      arrival(3, '1970-01-01T00:30:00Z'),
      arrival(1, '2026-06-01T08:15:00Z', { timer_id: 'other' }),
    ];
    const result = projection(events);
    expect(result.results.map(({ ring, speed_m_per_min }) => ({ ring, speed_m_per_min }))).toEqual([
      { ring: 'A', speed_m_per_min: 800 },
    ]);
    expect(result.arrivals.find((item) => item.timer_id === 'timer')).toMatchObject({
      status: 'repeat',
      corrected_at: null,
      offset_ms: null,
    });
    expect(result.unresolved_count).toBe(0);
    expect(result.entries[0]?.blocking_arrivals).toEqual([]);
    expect(projection([...events].reverse())).toEqual(result);
  });

  it('uses remaining clock time before a chronology bound to prove an unknown visit preceded release', () => {
    const result = projection([
      reboot(1),
      arrival(2, '1970-01-01T00:05:00Z'),
      arrival(3, '1970-01-01T00:20:00Z', { ring: 'VISITOR' }),
      reboot(4),
      check(5, '1970-01-01T00:05:00Z', '2026-06-01T07:10:00Z'),
      arrival(1, '2026-06-01T07:30:00Z', { timer_id: 'other' }),
    ]);
    expect(result.results[0]?.speed_m_per_min).toBe(2000);
    expect(
      result.arrivals.find((item) => item.timer_id === 'timer' && item.seq === 2),
    ).toMatchObject({ status: 'before_release', corrected_at: null, offset_ms: null });
    expect(
      result.arrivals.find((item) => item.timer_id === 'timer' && item.seq === 3)?.status,
    ).toBe('unregistered');
  });

  it('does not use elapsed-clock bounds when the segment has contradictory checks', () => {
    const result = projection([
      check(1, '2026-06-01T08:00:00Z', '2026-06-01T08:00:00Z'),
      reboot(2),
      arrival(3, '1970-01-01T00:30:00Z'),
      check(4, '1970-01-01T00:40:00Z', '2026-06-01T09:00:00Z'),
      check(5, '1970-01-01T00:50:00Z', '2026-06-01T09:11:00Z'),
      arrival(1, '2026-06-01T08:15:00Z', { timer_id: 'other' }),
    ]);
    expect(result.results).toEqual([]);
    expect(result.entries[0]?.status).toBe('conflicting_clock_checks');
  });

  it('does not use elapsed-clock bounds across a backward clock in an uncalibrated segment', () => {
    const result = projection([
      check(1, '2026-06-01T08:00:00Z', '2026-06-01T08:00:00Z'),
      reboot(2, '1970-01-01T00:20:00Z'),
      arrival(3, '1970-01-01T00:50:00Z'),
      arrival(4, '1970-01-01T00:10:00Z', { ring: 'VISITOR' }),
      arrival(1, '2026-06-01T08:15:00Z', { timer_id: 'other' }),
    ]);
    expect(result.results).toEqual([]);
    expect(result.entries[0]?.status).toBe('awaiting_clock_check');
  });

  it('does not tighten incompatible lower and upper chronology bounds', () => {
    const result = projection([
      check(1, '2026-06-01T08:00:00Z', '2026-06-01T08:00:00Z'),
      reboot(2),
      arrival(3, '1970-01-01T00:30:00Z'),
      arrival(4, '1970-01-01T00:40:00Z', { ring: 'VISITOR' }),
      reboot(5),
      check(6, '1970-01-01T00:05:00Z', '2026-06-01T08:25:00Z'),
      arrival(1, '2026-06-01T08:15:00Z', { timer_id: 'other' }),
    ]);
    expect(result.results).toEqual([]);
    expect(result.entries[0]?.status).toBe('awaiting_clock_check');
  });

  it('does not retain a misleading upper bound when elapsed clock time makes the window impossible', () => {
    const result = projection(
      [
        check(1, '2026-06-01T08:00:00Z', '2026-06-01T08:00:00Z'),
        reboot(2),
        arrival(3, '1970-01-01T00:30:00Z'),
        reboot(4),
        check(5, '1970-01-01T00:05:00Z', '2026-06-01T08:25:00Z'),
        arrival(1, '2026-06-01T08:40:00Z', { timer_id: 'other' }),
      ],
      { release_at: '2026-06-01T08:25:00Z' },
    );
    expect(result.results).toEqual([]);
    expect(result.entries[0]?.blocking_arrivals).toEqual([{ timer_id: 'timer', seq: 3 }]);
    expect(result.arrivals.find((item) => item.timer_id === 'timer')).toMatchObject({
      status: 'awaiting_clock_check',
      corrected_at: null,
      offset_ms: null,
    });
  });

  it('detects an impossible accumulated duration across successive uncalibrated intervals', () => {
    const result = projection(
      [
        check(1, '2026-06-01T08:00:00Z', '2026-06-01T08:00:00Z'),
        reboot(2),
        arrival(3, '1970-01-01T00:20:00Z'),
        reboot(4),
        arrival(5, '1970-01-01T00:20:00Z'),
        reboot(6),
        check(7, '1970-01-01T00:05:00Z', '2026-06-01T08:35:00Z'),
        arrival(1, '2026-06-01T08:45:00Z', { timer_id: 'other' }),
      ],
      { release_at: '2026-06-01T08:35:00Z' },
    );
    expect(result.results).toEqual([]);
    expect(result.entries[0]?.blocking_arrivals).toEqual([
      { timer_id: 'timer', seq: 3 },
      { timer_id: 'timer', seq: 5 },
    ]);
  });

  it('accumulates guaranteed elapsed time across reboots to prove a later unknown visit is a repeat', () => {
    const result = projection([
      check(1, '2026-06-01T08:00:00Z', '2026-06-01T08:00:00Z'),
      reboot(2),
      arrival(3, '1970-01-01T00:20:00Z', { ring: 'VISITOR' }),
      reboot(4),
      arrival(5, '1970-01-01T00:20:00Z'),
      arrival(1, '2026-06-01T08:30:00Z', { timer_id: 'other' }),
    ]);
    expect(result.results[0]?.speed_m_per_min).toBe(666.67);
    expect(
      result.arrivals.find((item) => item.timer_id === 'timer' && item.seq === 5),
    ).toMatchObject({ status: 'repeat', corrected_at: null, offset_ms: null });
  });

  it('accumulates guaranteed remaining time across reboots to prove an early visit preceded release', () => {
    const result = projection([
      reboot(1),
      arrival(2, '1970-01-01T00:05:00Z'),
      arrival(3, '1970-01-01T00:20:00Z', { ring: 'VISITOR' }),
      reboot(4),
      arrival(5, '1970-01-01T00:20:00Z', { ring: 'VISITOR' }),
      reboot(6),
      check(7, '1970-01-01T00:05:00Z', '2026-06-01T07:35:00Z'),
      arrival(1, '2026-06-01T07:30:00Z', { timer_id: 'other' }),
    ]);
    expect(result.results[0]?.speed_m_per_min).toBe(2000);
    expect(
      result.arrivals.find((item) => item.timer_id === 'timer' && item.seq === 2),
    ).toMatchObject({ status: 'before_release', corrected_at: null, offset_ms: null });
  });

  it('does not treat the arbitrary clock jump at reboot as elapsed physical time', () => {
    const result = projection([
      check(1, '2026-06-01T08:00:00Z', '2026-06-01T08:00:00Z'),
      reboot(2),
      arrival(3, '1970-01-01T00:10:00Z', { ring: 'VISITOR' }),
      reboot(4, '2050-01-01T00:00:00Z'),
      arrival(5, '2050-01-01T00:10:00Z'),
      reboot(6, '1900-01-01T00:00:00Z'),
      check(7, '1900-01-01T00:05:00Z', '2026-06-01T08:35:00Z'),
      arrival(1, '2026-06-01T08:15:00Z', { timer_id: 'other' }),
    ]);
    expect(result.results[0]?.speed_m_per_min).toBe(800);
    expect(
      result.arrivals.find((item) => item.timer_id === 'timer' && item.seq === 5),
    ).toMatchObject({ status: 'repeat', corrected_at: null, offset_ms: null });
  });

  it('does not borrow an absolute time bound from another timer', () => {
    const result = projection([
      reboot(1),
      arrival(2, '1970-01-01T00:30:00Z'),
      arrival(1, '2026-06-01T08:15:00Z', { timer_id: 'other' }),
    ]);
    expect(result.results).toEqual([]);
    expect(result.entries[0]?.status).toBe('awaiting_clock_check');
    expect(result.entries[0]?.blocking_arrivals).toEqual([{ timer_id: 'timer', seq: 2 }]);
  });

  it('does not use a contradictory chronology window to classify an unknown visit before release', () => {
    const result = projection([
      check(1, '2026-06-01T08:00:00Z', '2026-06-01T08:00:00Z'),
      reboot(2),
      arrival(3, '1970-01-01T00:10:00Z'),
      reboot(4),
      check(5, '1970-01-01T00:05:00Z', '2026-06-01T06:55:00Z'),
      arrival(1, '2026-06-01T07:30:00Z', { timer_id: 'other' }),
    ]);
    expect(result.results).toEqual([]);
    expect(result.entries[0]?.blocking_arrivals).toEqual([{ timer_id: 'timer', seq: 3 }]);
    expect(result.arrivals.find((item) => item.timer_id === 'timer')).toMatchObject({
      status: 'awaiting_clock_check',
      corrected_at: null,
      offset_ms: null,
    });
  });

  it('does not use a contradictory chronology window to classify an unknown visit as a repeat', () => {
    const result = projection([
      check(1, '2026-06-01T09:00:00Z', '2026-06-01T09:00:00Z'),
      reboot(2),
      arrival(3, '1970-01-01T00:01:00Z'),
      reboot(4),
      check(5, '1970-01-01T00:05:00Z', '2026-06-01T08:35:00Z'),
      arrival(1, '2026-06-01T08:00:00Z', { timer_id: 'other' }),
    ]);
    expect(result.results).toEqual([]);
    expect(result.entries[0]?.blocking_arrivals).toEqual([{ timer_id: 'timer', seq: 3 }]);
    expect(result.arrivals.find((item) => item.timer_id === 'timer')?.status).toBe(
      'awaiting_clock_check',
    );
  });

  it('accepts a known result when an unknown visit can occur no earlier than the same nanosecond', () => {
    const result = projection([
      check(1, '2026-06-01T08:00:00Z', '2026-06-01T08:00:00Z'),
      reboot(2),
      arrival(3, '1970-01-01T00:15:00Z'),
      arrival(1, '2026-06-01T08:15:00Z', { timer_id: 'other' }),
    ]);
    expect(result.results[0]?.speed_m_per_min).toBe(800);
    expect(result.arrivals.find((item) => item.timer_id === 'timer')).toMatchObject({
      status: 'repeat',
      corrected_at: null,
      offset_ms: null,
    });
  });

  it('keeps a result blocked when the unknown visit could precede it by one nanosecond', () => {
    const result = projection([
      check(1, '2026-06-01T08:00:00Z', '2026-06-01T08:00:00Z'),
      reboot(2),
      arrival(3, '1970-01-01T00:14:59.999999999Z'),
      arrival(1, '2026-06-01T08:15:00Z', { timer_id: 'other' }),
    ]);
    expect(result.results).toEqual([]);
    expect(result.entries[0]?.blocking_arrivals).toEqual([{ timer_id: 'timer', seq: 3 }]);
  });

  it('excludes an unknown visit whose latest possible time equals release', () => {
    const result = projection([
      reboot(1),
      arrival(2, '1970-01-01T00:05:00Z'),
      arrival(3, '1970-01-01T00:20:00Z', { ring: 'VISITOR' }),
      reboot(4),
      check(5, '1970-01-01T00:05:00Z', '2026-06-01T07:20:00Z'),
      arrival(1, '2026-06-01T07:30:00Z', { timer_id: 'other' }),
    ]);
    expect(result.results[0]?.speed_m_per_min).toBe(2000);
    expect(
      result.arrivals.find((item) => item.timer_id === 'timer' && item.seq === 2),
    ).toMatchObject({
      status: 'before_release',
      corrected_at: null,
      duration_ms: null,
    });
  });

  it('retains the zero-duration exclusion for a registered entry', () => {
    const result = projection([
      arrival(1, '2026-06-01T07:00:00Z'),
      arrival(2, '2026-06-01T08:00:00Z'),
    ]);
    expect(result.results[0]?.speed_m_per_min).toBe(1000);
    expect(result.arrivals[0]?.status).toBe('invalid_duration');
    expect(result.entries[0]?.blocking_arrivals).toEqual([]);
  });

  it('reports only the actual blocking interval across multiple reboots and clears it after a late check', () => {
    const events: ProtocolEvent[] = [
      check(1, '2026-06-01T08:00:00Z', '2026-06-01T08:00:00Z'),
      reboot(10),
      arrival(20, '1970-01-01T00:05:00Z'),
      reboot(40),
      arrival(50, '1970-01-01T00:30:00Z'),
      arrival(1, '2026-06-01T08:15:00Z', { timer_id: 'other' }),
    ];
    const waiting = projection(events);
    expect(waiting.results).toEqual([]);
    expect(waiting.entries[0]?.blocking_arrivals).toEqual([{ timer_id: 'timer', seq: 20 }]);
    expect(waiting.arrivals.find((item) => item.timer_id === 'other')).toMatchObject({
      corrected_at: '2026-06-01T08:15:00.000Z',
      status: 'awaiting_clock_check',
    });
    expect(waiting.arrivals.find((item) => item.seq === 50)?.status).toBe('repeat');
    const resolved = projection([
      ...events,
      check(30, '1970-01-01T00:10:00Z', '2026-06-01T08:30:00Z'),
    ]);
    expect(resolved.results[0]?.speed_m_per_min).toBe(800);
    expect(resolved.entries[0]?.blocking_arrivals).toEqual([]);
  });
});
