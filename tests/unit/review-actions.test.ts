import { describe, expect, it } from 'vitest';
import type {
  ArrivalEvent,
  ClockCheckEvent,
  PowerOnEvent,
  ProtocolEvent,
  RaceEvent,
  RingReplacedEvent,
} from '../../src/shared/contracts.js';
import { previewReviewAction, verifyReviewAction } from '../../src/server/review-actions.js';
import { projectEvents } from '../../src/domain/project.js';

function race(overrides: Partial<RaceEvent> = {}): RaceEvent {
  return {
    type: 'race',
    race_id: 'review-race',
    release_at: '2026-06-01T07:00:00Z',
    entries: [{ ring: 'A', loft_id: 'home' }],
    distances_m: { home: 60000 },
    ...overrides,
  };
}

function arrival(overrides: Partial<ArrivalEvent> = {}): ArrivalEvent {
  return {
    type: 'arrival',
    timer_id: 'timer',
    seq: 20,
    race_id: 'review-race',
    ring: 'A',
    clock: '1970-01-01T00:20:00Z',
    ...overrides,
  };
}

function check(overrides: Partial<ClockCheckEvent> = {}): ClockCheckEvent {
  return {
    type: 'clock_check',
    timer_id: 'timer',
    seq: 30,
    clock: '1970-01-01T00:30:00Z',
    true_time: '2026-06-01T08:00:00Z',
    ...overrides,
  };
}

function waitingEvents(): ProtocolEvent[] {
  return [
    race(),
    { type: 'power_on', timer_id: 'timer', seq: 10, clock: '1970-01-01T00:00:00Z' },
    arrival(),
  ];
}

function missingRebootEvents(): ProtocolEvent[] {
  return [
    race(),
    check({
      seq: 10,
      clock: '2026-06-01T07:00:00Z',
      true_time: '2026-06-01T07:00:00Z',
    }),
    arrival({ clock: '1970-01-01T00:10:00Z' }),
    check(),
  ];
}

const recordedReboot: PowerOnEvent = {
  type: 'power_on',
  timer_id: 'timer',
  seq: 15,
  clock: '1970-01-01T00:00:00Z',
};

const replacement: RingReplacedEvent = { type: 'ring_replaced', old_ring: 'A', new_ring: 'NEW' };

describe('review preview concurrency dependencies', () => {
  it('keeps a confirmation valid when another race changes without related evidence', () => {
    const events = waitingEvents();
    const before = previewReviewAction(events, '3', check());
    const current = previewReviewAction(
      [
        ...events,
        race({ race_id: 'unrelated', entries: [{ ring: 'Z', loft_id: 'home' }] }),
        arrival({
          race_id: 'unrelated',
          timer_id: 'unrelated-timer',
          seq: 1,
          ring: 'VISITOR',
          clock: '2026-06-01T08:00:00Z',
        }),
      ],
      '5',
      check(),
    );
    expect(current.revision).not.toBe(before.revision);
    expect(current.impact.before.issues).toBeGreaterThan(before.impact.before.issues);
    expect(current.preview_token).toBe(before.preview_token);
    expect(() => verifyReviewAction(current, before.preview_token)).not.toThrow();
  });

  it('requires a fresh preview after related telemetry arrives even when the action remains valid', () => {
    const events = waitingEvents();
    const before = previewReviewAction(events, '3', check());
    const current = previewReviewAction(
      [...events, arrival({ seq: 25, clock: '1970-01-01T00:25:00Z' })],
      '4',
      check(),
    );
    expect(current.can_apply).toBe(true);
    expect(current.preview_token).not.toBe(before.preview_token);
    expect(() => verifyReviewAction(current, before.preview_token)).toThrow(
      'Related evidence changed',
    );
  });

  it('binds confirmation to the proposed evidence while canonicalizing equivalent UTC spelling', () => {
    const events = waitingEvents();
    const before = previewReviewAction(events, '3', check());
    const equivalent = previewReviewAction(
      events,
      '3',
      check({
        clock: '1970-01-01T00:30:00.000000000+00:00',
        true_time: '2026-06-01T08:00:00.000Z',
      }),
    );
    expect(equivalent.preview_token).toBe(before.preview_token);
    const changed = previewReviewAction(events, '3', check({ true_time: '2026-06-01T08:01:00Z' }));
    expect(changed.can_apply).toBe(true);
    expect(() => verifyReviewAction(changed, before.preview_token)).toThrow(
      'Related evidence changed',
    );
  });

  it('invalidates a ring preview when a new alias extends the relevant identity chain', () => {
    const events: ProtocolEvent[] = [
      race(),
      arrival({ seq: 1, ring: 'NEW', clock: '2026-06-01T08:00:00Z' }),
    ];
    const before = previewReviewAction(events, '2', replacement);
    const current = previewReviewAction(
      [...events, { type: 'ring_replaced', old_ring: 'NEW', new_ring: 'NEXT' }],
      '3',
      replacement,
    );
    expect(current.can_apply).toBe(true);
    expect(() => verifyReviewAction(current, before.preview_token)).toThrow(
      'Related evidence changed',
    );
  });

  it('blocks a previously valid replacement after a new race registers both aliases', () => {
    const events: ProtocolEvent[] = [
      race(),
      arrival({ seq: 1, ring: 'NEW', clock: '2026-06-01T08:00:00Z' }),
    ];
    const before = previewReviewAction(events, '2', replacement);
    expect(before.can_apply).toBe(true);
    const current = previewReviewAction(
      [
        ...events,
        race({
          race_id: 'later-registration',
          entries: [
            { ring: 'A', loft_id: 'home' },
            { ring: 'NEW', loft_id: 'home' },
          ],
        }),
      ],
      '3',
      replacement,
    );
    expect(current.can_apply).toBe(false);
    expect(current.problems).toContain('duplicate_registration');
    expect(() => verifyReviewAction(current, before.preview_token)).toThrow(
      'would introduce a conflict',
    );
  });
});

describe('review actions preserve evidence consistency', () => {
  it('resolves different clock offsets by adding the authentic missing reboot without editing checks', () => {
    const events = missingRebootEvents();
    const original = structuredClone(events);
    const before = projectEvents(events).races[0]!;
    expect(before.entries[0]?.status).toBe('conflicting_clock_checks');
    const preview = previewReviewAction(events, '4', recordedReboot);
    expect(preview.can_apply).toBe(true);
    expect(preview.problems).toEqual([]);
    expect(preview.impact.before.affected_entries).toBe(1);
    expect(preview.impact.after.affected_entries).toBe(0);
    expect(preview.impact.improved_entries).toBe(1);
    expect(() => verifyReviewAction(preview, preview.preview_token)).not.toThrow();
    const after = projectEvents([...events, recordedReboot]).races[0]!;
    expect(after.results[0]).toMatchObject({
      ring: 'A',
      speed_m_per_min: 1500,
      arrival_at: '2026-06-01T07:40:00.000Z',
    });
    expect(events).toEqual(original);
  });

  it.each([
    ['before both checks', { ...recordedReboot, seq: 5 }],
    ['after both checks', { ...recordedReboot, seq: 35 }],
    ['after the already reset arrival', { ...recordedReboot, seq: 25 }],
    [
      'with a clock ahead of its next observation',
      { ...recordedReboot, clock: '1970-01-01T00:20:00Z' },
    ],
  ] as const)('rejects an incompatible reboot placed %s', (_description, event) => {
    const preview = previewReviewAction(missingRebootEvents(), '4', event);
    expect(preview.can_apply).toBe(false);
    expect(preview.problems).toContain('invalid_clock_order');
    expect(() => verifyReviewAction(preview, preview.preview_token)).toThrow(
      'would introduce a conflict',
    );
  });

  it('rejects a reboot that reuses an arrival sequence identity', () => {
    const preview = previewReviewAction(missingRebootEvents(), '4', {
      ...recordedReboot,
      seq: 20,
    });
    expect(preview.can_apply).toBe(false);
    expect(preview.problems).toContain('event_conflict');
  });

  it.each([
    ['a branch', { type: 'ring_replaced', old_ring: 'A', new_ring: 'OTHER' }],
    ['a merge', { type: 'ring_replaced', old_ring: 'OTHER', new_ring: 'NEW' }],
    ['a cycle', { type: 'ring_replaced', old_ring: 'NEW', new_ring: 'A' }],
  ] as const)('blocks a replacement that creates %s', (_description, existing) => {
    const preview = previewReviewAction([race(), existing], '2', replacement);
    expect(preview.can_apply).toBe(false);
    expect(preview.problems).toContain('ambiguous_identity');
    expect(() => verifyReviewAction(preview, preview.preview_token)).toThrow(
      'would introduce a conflict',
    );
  });

  it('permits an exact harmless retry even if later evidence made the existing identity ambiguous', () => {
    const events: ProtocolEvent[] = [
      race(),
      replacement,
      { type: 'ring_replaced', old_ring: 'A', new_ring: 'OTHER' },
    ];
    const preview = previewReviewAction(events, '3', replacement);
    expect(preview.duplicate).toBe(true);
    expect(preview.can_apply).toBe(true);
    expect(preview.impact.changed_results).toBe(0);
    expect(preview.impact.resolved_issues).toBe(0);
    expect(() => verifyReviewAction(preview, preview.preview_token)).not.toThrow();
  });

  it('rejects a clock check for a timer with no received history', () => {
    const preview = previewReviewAction(
      [race()],
      '1',
      check({ clock: '2026-06-01T08:00:00Z', true_time: '2026-06-01T08:00:00Z' }),
    );
    expect(preview.can_apply).toBe(false);
    expect(preview.problems).toContain('unknown_timer');
  });

  it('rejects reused timer sequence identity without replacing the previous arrival', () => {
    const events = [...waitingEvents(), arrival({ seq: 30, clock: '1970-01-01T00:30:00Z' })];
    const original = structuredClone(events);
    const preview = previewReviewAction(events, '4', check());
    expect(preview.can_apply).toBe(false);
    expect(preview.problems).toContain('event_conflict');
    expect(events).toEqual(original);
  });

  it('rejects a one-nanosecond chronological reversal across a restart', () => {
    const events: ProtocolEvent[] = [
      ...waitingEvents(),
      check({
        seq: 1,
        clock: '2026-06-01T08:00:00Z',
        true_time: '2026-06-01T08:00:00Z',
      }),
    ];
    const valid = previewReviewAction(events, '4', check({ true_time: '2026-06-01T08:30:00Z' }));
    expect(valid.can_apply).toBe(true);
    const invalid = previewReviewAction(
      events,
      '4',
      check({ true_time: '2026-06-01T08:29:59.999999999Z' }),
    );
    expect(invalid.can_apply).toBe(false);
    expect(invalid.problems).toContain('invalid_clock_order');
  });

  it('rejects a calibration that squeezes an uncalibrated interval into an impossible elapsed window', () => {
    const events: ProtocolEvent[] = [
      race({ release_at: '2026-06-01T08:25:00Z' }),
      check({
        seq: 1,
        clock: '2026-06-01T08:00:00Z',
        true_time: '2026-06-01T08:00:00Z',
      }),
      { type: 'power_on', timer_id: 'timer', seq: 2, clock: '1970-01-01T00:00:00Z' },
      arrival({ seq: 3, clock: '1970-01-01T00:30:00Z' }),
      { type: 'power_on', timer_id: 'timer', seq: 4, clock: '1970-01-01T00:00:00Z' },
      arrival({ timer_id: 'other', seq: 1, clock: '2026-06-01T08:40:00Z' }),
    ];
    const preview = previewReviewAction(
      events,
      '6',
      check({ seq: 5, clock: '1970-01-01T00:05:00Z', true_time: '2026-06-01T08:25:00Z' }),
    );
    expect(preview.can_apply).toBe(false);
    expect(preview.problems).toContain('invalid_clock_order');
    expect(() => verifyReviewAction(preview, preview.preview_token)).toThrow(
      'would introduce a conflict',
    );
  });

  it('accounts for the accumulated duration of successive uncalibrated intervals', () => {
    const events: ProtocolEvent[] = [
      race({ release_at: '2026-06-01T08:25:00Z' }),
      check({
        seq: 1,
        clock: '2026-06-01T08:00:00Z',
        true_time: '2026-06-01T08:00:00Z',
      }),
      { type: 'power_on', timer_id: 'timer', seq: 2, clock: '1970-01-01T00:00:00Z' },
      arrival({ seq: 3, ring: 'VISITOR', clock: '1970-01-01T00:15:00Z' }),
      { type: 'power_on', timer_id: 'timer', seq: 4, clock: '1970-01-01T00:00:00Z' },
      arrival({ seq: 5, clock: '1970-01-01T00:15:00Z' }),
      { type: 'power_on', timer_id: 'timer', seq: 6, clock: '1970-01-01T00:00:00Z' },
      arrival({ timer_id: 'other', seq: 1, clock: '2026-06-01T08:40:00Z' }),
    ];
    const preview = previewReviewAction(
      events,
      '8',
      check({ seq: 7, clock: '1970-01-01T00:05:00Z', true_time: '2026-06-01T08:25:00Z' }),
    );
    expect(preview.can_apply).toBe(false);
    expect(preview.problems).toContain('invalid_clock_order');
  });
});
