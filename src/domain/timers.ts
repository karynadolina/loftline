import type { TimerEvent, TimerProjection, TimerSegment } from '../shared/contracts';
import { compareText, timerEventKey } from './canonical';
import { millisecondsFromNanoseconds, parseInstant } from './time';

type Segment = {
  startSeq: number | null;
  endSeq: number | null;
  events: TimerEvent[];
};

export type TimedEvent = {
  event: TimerEvent;
  correctedAt: bigint | null;
  offset: bigint | null;
  lowerBound: bigint | null;
  upperBound: bigint | null;
  uncertainty: 'awaiting_clock_check' | 'conflicting_clock_checks' | null;
};

export type TimerIndex = {
  projections: TimerProjection[];
  events: Map<string, TimedEvent>;
};

function calibrateSegment(segment: Segment): { projection: TimerSegment; events: TimedEvent[] } {
  const checks = segment.events.filter((event) => event.type === 'clock_check');
  const offsets = new Set(
    checks.map((event) => parseInstant(event.true_time) - parseInstant(event.clock)),
  );
  if (segment.startSeq === null) offsets.add(0n);
  const conflicting = offsets.size > 1;
  const offset = conflicting ? null : (offsets.values().next().value ?? null);
  const status: TimerSegment['status'] = conflicting
    ? 'conflicting_checks'
    : offset === null
      ? 'awaiting_check'
      : 'synchronized';

  return {
    projection: {
      start_seq: segment.startSeq,
      end_seq: segment.endSeq,
      offset_ms: offset === null ? null : millisecondsFromNanoseconds(offset),
      check_count: checks.length,
      status,
    },
    events: segment.events.map((event) => ({
      event,
      correctedAt: offset === null ? null : parseInstant(event.clock) + offset,
      offset,
      lowerBound: null,
      upperBound: null,
      uncertainty: conflicting
        ? 'conflicting_clock_checks'
        : offset === null
          ? 'awaiting_clock_check'
          : null,
    })),
  };
}

function tightenUncalibratedBounds(
  segments: Array<{ projection: TimerSegment; events: TimedEvent[] }>,
): void {
  const ordered = segments.flatMap(({ projection, events }) => {
    const clocks =
      projection.status === 'awaiting_check'
        ? events.map(({ event }) => parseInstant(event.clock))
        : [];
    const eligible =
      projection.status === 'awaiting_check' &&
      clocks.every((clock, index) => index === 0 || clock >= clocks[index - 1]!);
    return events.map((timed, index) => ({
      timed,
      eligible,
      elapsed: eligible && index > 0 ? clocks[index]! - clocks[index - 1]! : 0n,
    }));
  });
  let start = 0;
  while (start < ordered.length) {
    if (ordered[start]!.timed.correctedAt !== null) {
      start += 1;
      continue;
    }
    let end = start;
    let totalElapsed = 0n;
    while (end < ordered.length && ordered[end]!.timed.correctedAt === null) {
      totalElapsed += ordered[end]!.elapsed;
      end += 1;
    }
    const lowerBound = ordered[start]!.timed.lowerBound;
    const upperBound = ordered[end - 1]!.timed.upperBound;
    const incompatible =
      lowerBound !== null && upperBound !== null && lowerBound + totalElapsed > upperBound;
    let elapsed = 0n;
    for (let index = start; index < end; index += 1) {
      const current = ordered[index]!;
      elapsed += current.elapsed;
      if (incompatible) {
        current.timed.lowerBound = null;
        current.timed.upperBound = null;
      } else if (current.eligible) {
        current.timed.lowerBound = lowerBound === null ? null : lowerBound + elapsed;
        current.timed.upperBound = upperBound === null ? null : upperBound - totalElapsed + elapsed;
      }
    }
    start = end;
  }
}

export function buildTimers(events: readonly TimerEvent[]): TimerIndex {
  const eventsByTimer = new Map<string, TimerEvent[]>();
  for (const event of events) {
    const grouped = eventsByTimer.get(event.timer_id) ?? [];
    grouped.push(event);
    eventsByTimer.set(event.timer_id, grouped);
  }

  const projections: TimerProjection[] = [];
  const timedEvents = new Map<string, TimedEvent>();
  for (const [timerId, timerEvents] of [...eventsByTimer.entries()].sort(([left], [right]) =>
    compareText(left, right),
  )) {
    timerEvents.sort((left, right) => left.seq - right.seq);
    let segment: Segment = { startSeq: null, endSeq: null, events: [] };
    const segments = [segment];
    for (const event of timerEvents) {
      if (event.type === 'power_on') {
        segment.endSeq = event.seq - 1;
        segment = { startSeq: event.seq, endSeq: null, events: [] };
        segments.push(segment);
      }
      segment.events.push(event);
    }

    const calibrated = segments.map(calibrateSegment);
    const ordered = calibrated.flatMap((part) => part.events);
    let lowerBound: bigint | null = null;
    for (const timed of ordered) {
      timed.lowerBound = lowerBound;
      if (timed.correctedAt !== null && (lowerBound === null || timed.correctedAt > lowerBound)) {
        lowerBound = timed.correctedAt;
      }
    }
    let upperBound: bigint | null = null;
    for (let index = ordered.length - 1; index >= 0; index -= 1) {
      const timed = ordered[index];
      if (timed === undefined) continue;
      timed.upperBound = upperBound;
      if (timed.correctedAt !== null && (upperBound === null || timed.correctedAt < upperBound)) {
        upperBound = timed.correctedAt;
      }
      timedEvents.set(timerEventKey(timed.event), timed);
    }
    tightenUncalibratedBounds(calibrated);

    const first = timerEvents[0];
    const last = timerEvents.at(-1);
    if (first === undefined || last === undefined) continue;
    const projectionSegments = calibrated.map((part) => part.projection);
    projections.push({
      timer_id: timerId,
      event_count: timerEvents.length,
      arrival_count: timerEvents.filter((event) => event.type === 'arrival').length,
      power_ons: timerEvents.filter((event) => event.type === 'power_on').length,
      seq_first: first.seq,
      seq_last: last.seq,
      last_clock: last.clock,
      status: projectionSegments.some((part) => part.status === 'conflicting_checks')
        ? 'conflicting_checks'
        : projectionSegments.some((part) => part.status === 'awaiting_check')
          ? 'awaiting_check'
          : 'synchronized',
      segments: projectionSegments,
    });
  }

  return { projections, events: timedEvents };
}
