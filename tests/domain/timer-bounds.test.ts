import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildTimers } from '../../src/domain/timers.js';
import type { TimerEvent } from '../../src/shared/contracts.js';

describe('independent physical histories', () => {
  it('keeps every generated real instant inside the derived bounds across successive reboots', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            gap_ms: fc.integer({ min: 0, max: 120000 }),
            elapsed_ms: fc.integer({ min: 1, max: 120000 }),
            clock_start_ms: fc.integer({ min: 0, max: 86400000 }),
          }),
          { minLength: 1, maxLength: 6 },
        ),
        fc.integer({ min: 0, max: 120000 }),
        (intervals, finalGap) => {
          let realTime = Date.UTC(2026, 5, 1, 7);
          let seq = 1;
          const events: TimerEvent[] = [
            {
              type: 'clock_check',
              timer_id: 'timer',
              seq,
              clock: new Date(realTime).toISOString(),
              true_time: new Date(realTime).toISOString(),
            },
          ];
          const truth = new Map<number, bigint>();
          for (const interval of intervals) {
            realTime += interval.gap_ms;
            const clockStart = Date.UTC(1970, 0, 1) + interval.clock_start_ms;
            seq += 1;
            events.push({
              type: 'power_on',
              timer_id: 'timer',
              seq,
              clock: new Date(clockStart).toISOString(),
            });
            truth.set(seq, BigInt(realTime) * 1000000n);
            for (const elapsed of [Math.floor(interval.elapsed_ms / 2), interval.elapsed_ms]) {
              seq += 1;
              events.push({
                type: 'arrival',
                timer_id: 'timer',
                seq,
                race_id: 'race',
                ring: 'A',
                clock: new Date(clockStart + elapsed).toISOString(),
              });
              truth.set(seq, BigInt(realTime + elapsed) * 1000000n);
            }
            realTime += interval.elapsed_ms;
          }
          realTime += finalGap;
          events.push({
            type: 'power_on',
            timer_id: 'timer',
            seq: seq + 1,
            clock: '1900-01-01T00:00:00Z',
          });
          events.push({
            type: 'clock_check',
            timer_id: 'timer',
            seq: seq + 2,
            clock: '1900-01-01T00:00:01Z',
            true_time: new Date(realTime + 1000).toISOString(),
          });
          const timing = buildTimers(events);
          for (const [sequence, actual] of truth) {
            const event = timing.events.get(JSON.stringify(['timer', sequence]))!;
            expect(event.correctedAt).toBeNull();
            expect(event.offset).toBeNull();
            expect(event.lowerBound).not.toBeNull();
            expect(event.upperBound).not.toBeNull();
            expect(event.lowerBound!).toBeLessThanOrEqual(actual);
            expect(event.upperBound!).toBeGreaterThanOrEqual(actual);
          }
        },
      ),
      { numRuns: 120, seed: 20261210 },
    );
  });
});
