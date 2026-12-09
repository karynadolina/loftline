import type { ProtocolEvent, TimerEvent } from '../shared/contracts';
import { formatInstant, parseInstant } from './time';

export function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableJson).join(',')}]`;
  }
  if (value !== null && typeof value === 'object') {
    return `{${Object.entries(value)
      .sort(([left], [right]) => compareText(left, right))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export function canonicalEventKey(event: ProtocolEvent): string {
  if (event.type === 'race') {
    return stableJson({
      ...event,
      release_at: formatInstant(parseInstant(event.release_at)),
      entries: [...event.entries].sort(
        (left, right) =>
          compareText(left.ring, right.ring) || compareText(left.loft_id, right.loft_id),
      ),
    });
  }
  if (event.type === 'ring_replaced') {
    return stableJson(event);
  }
  if (event.type === 'clock_check') {
    return stableJson({
      ...event,
      clock: formatInstant(parseInstant(event.clock)),
      true_time: formatInstant(parseInstant(event.true_time)),
    });
  }
  return stableJson({ ...event, clock: formatInstant(parseInstant(event.clock)) });
}

export function timerEventKey(event: TimerEvent): string {
  return JSON.stringify([event.timer_id, event.seq]);
}

export class ProjectionConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProjectionConflictError';
  }
}

export function uniqueEvents(events: readonly ProtocolEvent[]): ProtocolEvent[] {
  const canonicalByIdentity = new Map<string, string>();
  for (const event of events) {
    const canonical = canonicalEventKey(event);
    const identity =
      event.type === 'race'
        ? JSON.stringify(['race', event.race_id])
        : event.type === 'ring_replaced'
          ? canonical
          : JSON.stringify(['timer', event.timer_id, event.seq]);
    const previous = canonicalByIdentity.get(identity);
    if (previous !== undefined && previous !== canonical) {
      throw new ProjectionConflictError(`Conflicting payloads for event identity ${identity}`);
    }
    canonicalByIdentity.set(identity, canonical);
  }

  return [...canonicalByIdentity.values()]
    .sort(compareText)
    .map((canonical) => JSON.parse(canonical) as ProtocolEvent);
}
