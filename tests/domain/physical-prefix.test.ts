import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { projectEvents } from '../../src/domain/project';
import type { ProtocolEvent, RaceEvent, TimerEvent } from '../../src/shared/contracts';

type PhysicalAction = {
  timer: number;
  ring: number;
  kind: 'arrival' | 'power_on' | 'clock_check';
  gap_seconds: number;
  clock_start_seconds: number;
  sequence_gap: number;
  delivery: number;
};

type PhysicalRecord = { event: TimerEvent; instant: number; delivery: number };

const timerIds = ['timer-A', 'timer-🕊️', '__proto__'];
const rings = ['constructor', '__proto__', 'A/孔'];
const lofts = ['constructor', '__proto__', 'toString'];
const release = Date.UTC(2026, 5, 1, 7);
const race: RaceEvent = {
  type: 'race',
  race_id: '__proto__',
  release_at: new Date(release).toISOString(),
  entries: rings.map((ring, index) => ({ ring, loft_id: lofts[index]! })),
  distances_m: Object.fromEntries(lofts.map((loft, index) => [loft, 60_000 + index * 30_000])),
};

function physicalHistory(actions: PhysicalAction[]): PhysicalRecord[] {
  const offsets = [0, 0, 0];
  const sequences = [0, 0, 0];
  const history: PhysicalRecord[] = [];
  let instant = release - 600_000;
  const recordCheck = (timer: number, gap: number, delivery: number): void => {
    sequences[timer] = sequences[timer]! + gap;
    history.push({
      event: {
        type: 'clock_check',
        timer_id: timerIds[timer]!,
        seq: sequences[timer]!,
        clock: new Date(instant - offsets[timer]!).toISOString(),
        true_time: new Date(instant).toISOString(),
      },
      instant,
      delivery,
    });
  };
  for (const action of actions) {
    instant += action.gap_seconds * 1000;
    if (action.kind === 'clock_check') {
      recordCheck(action.timer, action.sequence_gap, action.delivery);
      continue;
    }
    if (action.kind === 'power_on') {
      recordCheck(action.timer, action.sequence_gap, action.delivery - 1);
      offsets[action.timer] = instant - action.clock_start_seconds * 1000;
    }
    sequences[action.timer] = sequences[action.timer]! + action.sequence_gap;
    const base = {
      timer_id: timerIds[action.timer]!,
      seq: sequences[action.timer]!,
      clock: new Date(instant - offsets[action.timer]!).toISOString(),
    };
    history.push({
      event:
        action.kind === 'power_on'
          ? { ...base, type: 'power_on' }
          : { ...base, type: 'arrival', race_id: race.race_id, ring: rings[action.ring]! },
      instant,
      delivery: action.delivery,
    });
  }
  for (let timer = 0; timer < timerIds.length; timer += 1) {
    instant += 1000;
    recordCheck(timer, 1_000_000, timer);
  }
  return history;
}

function publishedSpeed(distance: number, duration: number): number {
  const numerator = BigInt(distance) * 60_000n * 100n;
  const denominator = BigInt(duration);
  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  return Number(quotient + (remainder * 2n >= denominator ? 1n : 0n)) / 100;
}

describe('Sparse physical timer history prefixes', () => {
  it('never publishes a wrong first observed arrival while complete restart facts receive late checks', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            timer: fc.integer({ min: 0, max: 2 }),
            ring: fc.integer({ min: 0, max: 2 }),
            kind: fc.constantFrom('arrival' as const, 'power_on' as const, 'clock_check' as const),
            gap_seconds: fc.integer({ min: 0, max: 300 }),
            clock_start_seconds: fc.integer({ min: -36_000, max: 36_000 }),
            sequence_gap: fc.integer({ min: 1, max: 1_000_000 }),
            delivery: fc.integer({ min: -1000, max: 1000 }),
          }),
          { minLength: 10, maxLength: 60 },
        ),
        (actions) => {
          const history = physicalHistory(actions);
          const reboots = history.filter(({ event }) => event.type === 'power_on');
          const delivered = history
            .filter(({ event }) => event.type !== 'power_on')
            .sort((left, right) => left.delivery - right.delivery);
          const checkpoints = new Set(
            [0, 1, 2, 3, 4].map((part) => Math.floor((delivered.length * part) / 4)),
          );
          for (const length of checkpoints) {
            const received = [...reboots, ...delivered.slice(0, length)];
            const evidence: ProtocolEvent[] = [race, ...received.map(({ event }) => event)];
            const projection = projectEvents(evidence);
            const observed = new Map<string, number>();
            for (const { event, instant } of received) {
              if (event.type !== 'arrival' || instant <= release) continue;
              const previous = observed.get(event.ring);
              if (previous === undefined || instant < previous) observed.set(event.ring, instant);
            }
            for (const result of projection.races[0]!.results) {
              const actual = observed.get(result.ring)!;
              expect(result.arrival_at).toBe(new Date(actual).toISOString());
              expect(result.speed_m_per_min).toBe(
                publishedSpeed(result.distance_m, actual - release),
              );
            }
            if (length === delivered.length) {
              expect(projection.races[0]!.results).toHaveLength(observed.size);
              expect(projectEvents([...evidence].reverse().concat(evidence.slice(0, 3)))).toEqual(
                projection,
              );
            }
          }
        },
      ),
      { numRuns: 160, seed: 20261215 },
    );
  });
});
