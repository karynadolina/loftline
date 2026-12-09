import { describe, expect, it } from 'vitest';
import { projectEvents } from '../../src/domain/project.js';
import { buildReview } from '../../src/server/review.js';
import type {
  ArrivalEvent,
  ClockCheckEvent,
  PowerOnEvent,
  ProtocolEvent,
  RaceEvent,
  RaceSettings,
} from '../../src/shared/contracts.js';

function race(rings = ['A'], raceId = 'race'): RaceEvent {
  return {
    type: 'race',
    race_id: raceId,
    release_at: '2026-06-01T07:00:00Z',
    entries: rings.map((ring) => ({ ring, loft_id: 'loft' })),
    distances_m: { loft: 60000 },
  };
}

function arrival(seq: number, clock: string, overrides: Partial<ArrivalEvent> = {}): ArrivalEvent {
  return {
    type: 'arrival',
    timer_id: 'timer',
    seq,
    race_id: 'race',
    ring: 'A',
    clock,
    ...overrides,
  };
}

function reboot(seq = 1, timerId = 'timer'): PowerOnEvent {
  return { type: 'power_on', timer_id: timerId, seq, clock: '1970-01-01T00:00:00Z' };
}

function check(seq: number, clock: string, true_time: string, timerId = 'timer'): ClockCheckEvent {
  return { type: 'clock_check', timer_id: timerId, seq, clock, true_time };
}

function review(events: ProtocolEvent[], settings: RaceSettings[] = []) {
  return buildReview(projectEvents(events), events, settings);
}

describe('review cause aggregation', () => {
  it('groups repeated observations and multiple affected entries by the missing timer interval', () => {
    const queue = review([
      race(['A', 'B']),
      reboot(),
      arrival(2, '1970-01-01T00:10:00Z'),
      arrival(3, '1970-01-01T00:11:00Z'),
      arrival(4, '1970-01-01T00:12:00Z', { ring: 'B' }),
      arrival(5, '1970-01-01T00:13:00Z', { ring: 'B' }),
    ]);
    const active = queue.issues.filter((issue) => issue.scope === 'active');
    expect(active).toHaveLength(1);
    expect(active[0]).toMatchObject({
      kind: 'missing_clock_check',
      observation_count: 4,
      timer: { timer_id: 'timer', start_seq: 1 },
    });
    expect(active[0]?.entries).toHaveLength(2);
    expect(active[0]?.actions).toContain('record_clock_check');
    expect(queue.summary).toMatchObject({
      issues: 1,
      affected_entries: 2,
      unknown_rings: 0,
      observations: 4,
      blocking_timers: 1,
      missing_races: 0,
    });
  });

  it('does not invent a clock issue for a calibrated candidate blocked by another observation', () => {
    const queue = review([
      race(),
      reboot(),
      arrival(2, '1970-01-01T00:10:00Z'),
      arrival(1, '2026-06-01T08:00:00Z', { timer_id: 'calibrated' }),
    ]);
    const active = queue.issues.filter((issue) => issue.scope === 'active');
    expect(active).toHaveLength(1);
    expect(active[0]?.timer?.timer_id).toBe('timer');
    expect(active[0]?.observation_count).toBe(1);
    expect(active[0]?.observations.map(({ timer_id, seq }) => ({ timer_id, seq }))).toEqual([
      { timer_id: 'timer', seq: 2 },
    ]);
    expect(queue.summary.affected_entries).toBe(1);
    expect(queue.summary.blocking_timers).toBe(1);
  });

  it('counts a registered entry once when multiple timer intervals block it', () => {
    const queue = review([
      race(),
      reboot(1, 'first'),
      arrival(2, '1970-01-01T00:10:00Z', { timer_id: 'first' }),
      reboot(1, 'second'),
      arrival(2, '1970-01-01T00:10:00Z', { timer_id: 'second' }),
    ]);
    expect(queue.summary).toMatchObject({ issues: 2, affected_entries: 1, blocking_timers: 2 });
  });

  it('does not hide a blocking cause when the organizer closes the race', () => {
    const queue = review(
      [race(), reboot(), arrival(2, '1970-01-01T00:10:00Z')],
      [{ race_id: 'race', name: 'Closed race', closed_at: '2026-06-01T12:00:00Z' }],
    );
    expect(queue.summary.issues).toBe(1);
    const issue = queue.issues.find((item) => item.scope === 'active');
    expect(issue?.races).toEqual([
      { race_id: 'race', name: 'Closed race', closed_at: '2026-06-01T12:00:00Z', registered: true },
    ]);
  });

  it('clears the original cause automatically when a late check calibrates its interval', () => {
    const events: ProtocolEvent[] = [race(), reboot(), arrival(2, '1970-01-01T00:30:00Z')];
    expect(review(events).summary.issues).toBe(1);
    const resolved = review([...events, check(3, '1970-01-01T00:40:00Z', '2026-06-01T08:00:00Z')]);
    expect(resolved.summary).toMatchObject({ issues: 0, affected_entries: 0, blocking_timers: 0 });
    expect(resolved.issues).toEqual([]);
  });

  it('limits observation samples while preserving the complete affected observation count', () => {
    const arrivals = Array.from({ length: 40 }, (_, index) =>
      arrival(index + 2, new Date(Date.UTC(1970, 0, 1, 0, 0, index + 1)).toISOString()),
    );
    const queue = review([race(), reboot(), ...arrivals]);
    const issue = queue.issues.find((item) => item.scope === 'active');
    expect(issue?.observation_count).toBe(40);
    expect(issue?.observations).toHaveLength(25);
    expect(queue.summary).toMatchObject({ issues: 1, affected_entries: 1, observations: 40 });
  });
});

describe('unknown rings and missing registrations', () => {
  it.each(['2026-06-01T06:59:59Z', '2026-06-01T07:00:00Z'])(
    'keeps an ineligible stranger visit in the audit without opening an active review cause: %s',
    (clock) => {
      const events: ProtocolEvent[] = [race(), arrival(1, clock, { ring: 'VISITOR' })];
      expect(projectEvents(events).races[0]?.arrivals).toHaveLength(1);
      expect(review(events).summary).toMatchObject({
        issues: 0,
        unknown_rings: 0,
        affected_entries: 0,
      });
      expect(review(events).issues.filter((issue) => issue.scope === 'active')).toEqual([]);
      for (const issue of review(events).issues)
        expect(issue.actions).toEqual(['inspect_evidence']);
    },
  );

  it('groups unknown aliases and repeated deliveries across races while counting observed ring numbers honestly', () => {
    const first = arrival(1, '2026-06-01T08:00:00Z', { ring: 'X' });
    const events: ProtocolEvent[] = [
      race(),
      race(['B'], 'other-race'),
      { type: 'ring_replaced', old_ring: 'X', new_ring: 'Y' },
      first,
      first,
      arrival(2, '2026-06-01T08:01:00Z', { ring: 'X' }),
      arrival(3, '2026-06-01T08:02:00Z', { ring: 'Y', race_id: 'other-race' }),
      arrival(4, '2026-06-01T08:03:00Z', { ring: 'Y', race_id: 'other-race' }),
    ];
    const queue = review(events);
    const unknown = queue.issues.filter((issue) => issue.kind === 'unknown_ring');
    expect(unknown).toHaveLength(1);
    expect(unknown[0]).toMatchObject({ scope: 'active', rings: ['X', 'Y'], observation_count: 4 });
    expect(unknown[0]?.races.map((item) => item.race_id).sort()).toEqual(['other-race', 'race']);
    expect(unknown[0]?.actions).toContain('record_ring_replacement');
    expect(queue.summary).toMatchObject({
      issues: 1,
      affected_entries: 0,
      unknown_rings: 2,
      observations: 4,
    });
    expect(review([...events].reverse())).toEqual(queue);
  });

  it('clears an unknown identity only after the complete documented replacement chain connects it', () => {
    const events: ProtocolEvent[] = [race(), arrival(1, '2026-06-01T08:00:00Z', { ring: 'C' })];
    expect(review(events).summary.issues).toBe(1);
    const incomplete: ProtocolEvent[] = [
      ...events,
      { type: 'ring_replaced', old_ring: 'B', new_ring: 'C' },
    ];
    expect(review(incomplete).summary.issues).toBe(1);
    const complete: ProtocolEvent[] = [
      ...incomplete,
      { type: 'ring_replaced', old_ring: 'A', new_ring: 'B' },
    ];
    expect(review(complete).summary).toMatchObject({ issues: 0, unknown_rings: 0 });
    expect(projectEvents(complete).races[0]?.results[0]?.ring).toBe('A');
  });

  it('keeps one active identity cause without adding harmless races or ring numbers to its impact', () => {
    const queue = review([
      race(),
      race(['B'], 'other-race'),
      { type: 'ring_replaced', old_ring: 'X', new_ring: 'Y' },
      arrival(1, '2026-06-01T08:00:00Z'),
      arrival(2, '2026-06-01T08:00:00Z', { ring: 'B', race_id: 'other-race' }),
      arrival(1, '2026-06-01T07:30:00Z', { timer_id: 'visitor', ring: 'X' }),
      arrival(2, '2026-06-01T09:00:00Z', { timer_id: 'visitor', ring: 'Y', race_id: 'other-race' }),
    ]);
    const unknown = queue.issues.filter(
      (issue) => issue.kind === 'unknown_ring' && issue.scope === 'active',
    );
    expect(unknown).toHaveLength(1);
    expect(unknown[0]).toMatchObject({ scope: 'active', observation_count: 1 });
    expect(unknown[0]?.races.map((item) => item.race_id)).toEqual(['race']);
    const informational = queue.issues.find(
      (issue) => issue.kind === 'unknown_ring' && issue.scope === 'informational',
    );
    expect(informational?.observation_count).toBe(1);
    expect(informational?.races.map((item) => item.race_id)).toEqual(['other-race']);
    expect(queue.summary).toMatchObject({ issues: 1, unknown_rings: 1, observations: 1 });
  });

  it('does not use a contradictory upper bound to suppress a known post-release stranger', () => {
    const queue = review([
      race(),
      arrival(1, '2026-06-01T08:00:00Z', { ring: 'VISITOR' }),
      check(2, '2026-06-01T06:59:00Z', '2026-06-01T06:59:00Z'),
    ]);
    expect(queue.issues.find((issue) => issue.kind === 'unknown_ring')?.scope).toBe('active');
    expect(queue.summary.unknown_rings).toBe(1);
  });

  it('groups orphan arrivals under the missing race instead of inventing unknown-ring membership', () => {
    const events: ProtocolEvent[] = [
      arrival(1, '2026-06-01T08:00:00Z'),
      arrival(2, '2026-06-01T08:01:00Z', { ring: 'B' }),
    ];
    const queue = review(events);
    expect(queue.issues).toHaveLength(1);
    expect(queue.issues[0]).toMatchObject({
      kind: 'missing_race',
      scope: 'active',
      observation_count: 2,
      entries: [],
    });
    expect(queue.issues[0]?.races[0]).toMatchObject({ race_id: 'race', registered: false });
    expect(queue.issues[0]?.actions).toContain('register_race');
    expect(queue.summary).toMatchObject({
      issues: 1,
      missing_races: 1,
      unknown_rings: 0,
      affected_entries: 0,
    });
    expect(review([...events, race(['A', 'B'])]).summary.issues).toBe(0);
  });

  it('keeps an early stranger active even when every registered entry already has a result', () => {
    const queue = review([
      race(['A', 'B']),
      arrival(1, '2026-06-01T08:00:00Z'),
      arrival(2, '2026-06-01T08:05:00Z', { ring: 'VISITOR' }),
      arrival(3, '2026-06-01T08:15:00Z', { ring: 'B' }),
    ]);
    expect(queue.issues.find((issue) => issue.kind === 'unknown_ring')?.scope).toBe('active');
    expect(queue.summary.unknown_rings).toBe(1);
  });

  it('keeps a late stranger active while any registered entry still lacks a result', () => {
    const queue = review([
      race(['A', 'B']),
      arrival(1, '2026-06-01T08:00:00Z'),
      arrival(2, '2026-06-01T09:00:00Z', { ring: 'VISITOR' }),
    ]);
    expect(queue.issues.find((issue) => issue.kind === 'unknown_ring')?.scope).toBe('active');
  });

  it('keeps an uncalibrated stranger active when it has no absolute lower bound', () => {
    const queue = review([
      race(),
      arrival(1, '2026-06-01T08:00:00Z', { timer_id: 'known' }),
      reboot(),
      arrival(2, '1970-01-01T00:30:00Z', { ring: 'VISITOR' }),
    ]);
    expect(queue.issues.find((issue) => issue.kind === 'unknown_ring')?.scope).toBe('active');
    expect(queue.summary.unknown_rings).toBe(1);
    expect(queue.summary.affected_entries).toBe(0);
  });

  it('keeps a proven noncompetitive stranger visible as information after every entry returned', () => {
    const queue = review([
      race(['A', 'B']),
      arrival(1, '2026-06-01T08:00:00Z'),
      arrival(2, '2026-06-01T08:15:00Z', { ring: 'B' }),
      arrival(3, '2026-06-01T08:15:00Z', { ring: 'VISITOR' }),
    ]);
    expect(queue.issues.find((issue) => issue.kind === 'unknown_ring')).toMatchObject({
      scope: 'informational',
      observation_count: 1,
    });
    expect(queue.summary).toMatchObject({
      issues: 0,
      affected_entries: 0,
      unknown_rings: 0,
      informational_issues: 1,
    });
  });

  it('uses a proven lower bound to classify a noncompetitive stranger without assigning a corrected time', () => {
    const events: ProtocolEvent[] = [
      race(),
      arrival(1, '2026-06-01T08:15:00Z', { timer_id: 'known' }),
      check(1, '2026-06-01T08:00:00Z', '2026-06-01T08:00:00Z'),
      reboot(2),
      arrival(3, '1970-01-01T00:30:00Z', { ring: 'VISITOR' }),
    ];
    const queue = review(events);
    const unknown = queue.issues.find((issue) => issue.kind === 'unknown_ring');
    expect(unknown?.scope).toBe('informational');
    expect(unknown?.observations[0]?.corrected_at).toBeNull();
    expect(queue.summary.issues).toBe(0);
  });
});

describe('identity and historical timer causes', () => {
  it.each([
    [
      { type: 'ring_replaced', old_ring: 'A', new_ring: 'B' },
      { type: 'ring_replaced', old_ring: 'A', new_ring: 'C' },
    ],
    [
      { type: 'ring_replaced', old_ring: 'A', new_ring: 'B' },
      { type: 'ring_replaced', old_ring: 'B', new_ring: 'A' },
    ],
  ] satisfies ProtocolEvent[][])(
    'reports one identity cause for a branch or cycle %#',
    (...links) => {
      const queue = review([race(), arrival(1, '2026-06-01T08:00:00Z'), ...links]);
      const active = queue.issues.filter((issue) => issue.scope === 'active');
      expect(active).toHaveLength(1);
      expect(active[0]?.kind).toBe('ambiguous_identity');
      expect(queue.summary).toMatchObject({ issues: 1, affected_entries: 1, unknown_rings: 0 });
    },
  );

  it('distinguishes a valid identity chain entered twice in one race from a contradictory chain', () => {
    const queue = review([
      race(['A', 'B']),
      { type: 'ring_replaced', old_ring: 'A', new_ring: 'B' },
      arrival(1, '2026-06-01T08:00:00Z'),
    ]);
    const active = queue.issues.filter((issue) => issue.scope === 'active');
    expect(active).toHaveLength(1);
    expect(active[0]?.kind).toBe('duplicate_registration');
    expect(active[0]?.entries).toHaveLength(2);
    expect(queue.summary).toMatchObject({ issues: 1, affected_entries: 2, unknown_rings: 0 });
  });

  it('keeps an unused uncalibrated timer interval informational', () => {
    const queue = review([race(), arrival(1, '2026-06-01T08:00:00Z'), reboot(1, 'unused')]);
    const historical = queue.issues.find((issue) => issue.timer?.timer_id === 'unused');
    expect(historical).toMatchObject({
      kind: 'missing_clock_check',
      scope: 'informational',
      entries: [],
      observation_count: 0,
    });
    expect(queue.summary).toMatchObject({
      issues: 0,
      affected_entries: 0,
      blocking_timers: 0,
      informational_issues: 1,
    });
  });

  it('keeps a conflicting historical interval informational when sequence proves its visits are repeats', () => {
    const queue = review([
      race(),
      arrival(1, '2026-06-01T07:10:00Z'),
      reboot(2),
      arrival(3, '1970-01-01T00:10:00Z'),
      check(4, '1970-01-01T00:20:00Z', '2026-06-01T08:00:00Z'),
      check(5, '1970-01-01T00:30:00Z', '2026-06-01T08:11:00Z'),
    ]);
    expect(queue.issues.find((issue) => issue.kind === 'conflicting_clock_checks')).toMatchObject({
      scope: 'informational',
      entries: [],
    });
    expect(queue.summary).toMatchObject({ issues: 0, affected_entries: 0, blocking_timers: 0 });
  });
});
