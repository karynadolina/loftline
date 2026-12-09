import { createHash } from 'node:crypto';
import { canonicalEventKey, compareText } from '../domain/canonical.js';
import { buildIdentities } from '../domain/identity.js';
import { projectEvents } from '../domain/project.js';
import { parseInstant } from '../domain/time.js';
import { buildTimers } from '../domain/timers.js';
import type {
  ClockCheckEvent,
  PowerOnEvent,
  ProtocolEvent,
  RaceEvent,
  ReviewActionPreview,
  ReviewActionProblem,
  RingReplacedEvent,
  TimerEvent,
} from '../shared/contracts.js';
import { HttpError } from './errors.js';
import { buildReview, findSegment } from './review.js';

type ReviewEvent = RingReplacedEvent | ClockCheckEvent | PowerOnEvent;

export function verifyRaceRegistration(events: readonly ProtocolEvent[], race: RaceEvent): void {
  const identities = buildIdentities([...events, race]);
  const entered = new Map<string, string>();
  const reported = new Set<string>();
  const problems: Array<{
    code: 'duplicate_registration' | 'ambiguous_identity';
    rings: string[];
  }> = [];
  for (const entry of race.entries) {
    const identity = identities.byRing.get(entry.ring)!;
    if (identity.ambiguous && !reported.has(identity.id)) {
      problems.push({ code: 'ambiguous_identity', rings: [entry.ring] });
      reported.add(identity.id);
    } else if (!identity.ambiguous) {
      const previous = entered.get(identity.id);
      if (previous !== undefined)
        problems.push({ code: 'duplicate_registration', rings: [previous, entry.ring] });
    }
    entered.set(identity.id, entry.ring);
    if (problems.length >= 50) break;
  }
  if (problems.length > 0)
    throw new HttpError(
      422,
      'race_registration_conflict',
      'The registration contains ambiguous ring identities or multiple aliases of one bird',
      problems,
    );
}

function sameIdentity(left: ProtocolEvent, right: ReviewEvent): boolean {
  return right.type === 'ring_replaced'
    ? left.type === 'ring_replaced' &&
        left.old_ring === right.old_ring &&
        left.new_ring === right.new_ring
    : 'timer_id' in left && left.timer_id === right.timer_id && left.seq === right.seq;
}

function clockOrderValid(
  events: readonly ProtocolEvent[],
  event: ClockCheckEvent | PowerOnEvent,
): boolean {
  const raw = events
    .filter((item): item is TimerEvent => 'timer_id' in item && item.timer_id === event.timer_id)
    .sort((left, right) => left.seq - right.seq);
  const index = buildTimers(raw);
  let earliest: bigint | null = null;
  let previous: TimerEvent | undefined;
  for (const item of raw) {
    if (previous && item.type !== 'power_on') {
      const elapsed = parseInstant(item.clock) - parseInstant(previous.clock);
      if (elapsed < 0n) return false;
      if (earliest !== null) earliest += elapsed;
    }
    const time = index.events.get(JSON.stringify([item.timer_id, item.seq]))!;
    const known =
      time.correctedAt ?? (item.type === 'clock_check' ? parseInstant(item.true_time) : null);
    if (known !== null) {
      if (earliest !== null && known < earliest) return false;
      earliest = known;
    }
    previous = item;
  }
  return true;
}

export function previewReviewAction(
  events: readonly ProtocolEvent[],
  revision: string,
  event: ReviewEvent,
): ReviewActionPreview {
  const beforeProjection = projectEvents(events);
  const before = buildReview(beforeProjection, events);
  const previous = events.find((stored) => sameIdentity(stored, event));
  const duplicate =
    previous !== undefined && canonicalEventKey(previous) === canonicalEventKey(event);
  const problems: ReviewActionProblem[] = [];
  if (previous && !duplicate) problems.push('event_conflict');
  const nextEvents = previous ? [...events] : [...events, event];
  const afterProjection = previous ? beforeProjection : projectEvents(nextEvents);
  const after = previous ? before : buildReview(afterProjection, nextEvents);
  const identities = buildIdentities(nextEvents);
  const aliases = new Set<string>();

  if (event.type === 'ring_replaced') {
    const identity = identities.byRing.get(event.old_ring)!;
    identity.aliases.forEach((ring) => aliases.add(ring));
    if (!duplicate && identity.ambiguous) problems.push('ambiguous_identity');
    if (
      !duplicate &&
      afterProjection.races.some(
        (race) => race.entries.filter((entry) => aliases.has(entry.ring)).length > 1,
      )
    )
      problems.push('duplicate_registration');
  } else if (!duplicate) {
    const timer = beforeProjection.timers.find((timer) => timer.timer_id === event.timer_id);
    if (!timer) problems.push('unknown_timer');
    const nextTimer = afterProjection.timers.find((timer) => timer.timer_id === event.timer_id);
    if (nextTimer && findSegment(nextTimer, event.seq)?.status === 'conflicting_checks')
      problems.push('conflicting_clock_checks');
    if (timer && !previous && !clockOrderValid(nextEvents, event))
      problems.push('invalid_clock_order');
  }

  const affectedRaces = new Set<string>();
  for (const race of afterProjection.races) {
    if (
      event.type === 'ring_replaced'
        ? race.entries.some((entry) => aliases.has(entry.ring)) ||
          race.arrivals.some((arrival) => aliases.has(arrival.ring))
        : race.arrivals.some((arrival) => arrival.timer_id === event.timer_id)
    )
      affectedRaces.add(race.race.race_id);
  }
  for (const item of nextEvents)
    if (
      item.type === 'arrival' &&
      (event.type === 'ring_replaced' ? aliases.has(item.ring) : item.timer_id === event.timer_id)
    )
      affectedRaces.add(item.race_id);

  const beforeEntries = new Map(
    beforeProjection.races.flatMap((race) =>
      race.entries.map(
        (entry) => [JSON.stringify([race.race.race_id, entry.ring]), entry] as const,
      ),
    ),
  );
  let improvedEntries = 0;
  let changedResults = 0;
  for (const race of afterProjection.races)
    for (const entry of race.entries) {
      const prior = beforeEntries.get(JSON.stringify([race.race.race_id, entry.ring]));
      if (prior?.result === null && entry.result !== null) improvedEntries += 1;
      if (JSON.stringify(prior?.result ?? null) !== JSON.stringify(entry.result))
        changedResults += 1;
    }
  const beforeIssues = new Set(
    before.issues.filter((issue) => issue.scope === 'active').map((issue) => issue.id),
  );
  const afterIssues = new Set(
    after.issues.filter((issue) => issue.scope === 'active').map((issue) => issue.id),
  );
  const facts = nextEvents
    .filter((item) =>
      event.type === 'ring_replaced'
        ? (item.type === 'ring_replaced' &&
            (aliases.has(item.old_ring) || aliases.has(item.new_ring))) ||
          (item.type === 'arrival' && aliases.has(item.ring))
        : 'timer_id' in item && item.timer_id === event.timer_id,
    )
    .map(canonicalEventKey)
    .sort(compareText);
  const previewToken = createHash('sha256')
    .update(
      JSON.stringify({
        event: canonicalEventKey(event),
        duplicate,
        problems,
        facts,
        before: beforeProjection.races.filter((race) => affectedRaces.has(race.race.race_id)),
        after: afterProjection.races.filter((race) => affectedRaces.has(race.race.race_id)),
      }),
    )
    .digest('hex');
  return {
    revision,
    preview_token: previewToken,
    event,
    duplicate,
    can_apply: problems.length === 0,
    problems,
    impact: {
      before: before.summary,
      after: after.summary,
      resolved_issues: [...beforeIssues].filter((id) => !afterIssues.has(id)).length,
      new_issues: [...afterIssues].filter((id) => !beforeIssues.has(id)).length,
      improved_entries: improvedEntries,
      changed_results: changedResults,
      affected_races: [...affectedRaces].sort(compareText),
    },
  };
}

export function verifyReviewAction(preview: ReviewActionPreview, token: string): void {
  if (!preview.can_apply)
    throw new HttpError(
      422,
      'review_action_conflict',
      'The proposed evidence would introduce a conflict. Inspect the original records before continuing.',
      preview.problems,
    );
  if (preview.preview_token !== token)
    throw new HttpError(
      409,
      'review_changed',
      'Related evidence changed after the preview. Review the current impact and confirm again.',
    );
}
