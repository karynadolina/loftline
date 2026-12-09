import { createHash } from 'node:crypto';
import { compareText, uniqueEvents } from '../domain/canonical.js';
import { buildIdentities } from '../domain/identity.js';
import {
  formatInstant,
  millisecondsFromNanoseconds,
  parseDerivedInstant,
  parseInstant,
} from '../domain/time.js';
import { buildTimers, type TimedEvent } from '../domain/timers.js';
import type {
  ArrivalDecision,
  Projection,
  ProtocolEvent,
  RaceSettings,
  ReviewIssue,
  ReviewIssueKind,
  ReviewSummary,
  TimerEvent,
  TimerProjection,
  TimerSegment,
} from '../shared/contracts.js';

function observationKey(event: { timer_id: string; seq: number }): string {
  return JSON.stringify([event.timer_id, event.seq]);
}

export type ReviewModel = { summary: ReviewSummary; issues: ReviewIssue[] };
type IssueBuilder = {
  issue: ReviewIssue;
  races: Set<string>;
  entries: Map<string, ReviewIssue['entries'][number]>;
  observations: Map<string, ArrivalDecision>;
};

export function findSegment(timer: TimerProjection, seq: number): TimerSegment | undefined {
  let low = 0;
  let high = timer.segments.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const start = timer.segments[middle]!.start_seq;
    if (start === null || start <= seq) low = middle + 1;
    else high = middle;
  }
  const segment = timer.segments[low - 1];
  return segment && (segment.end_seq === null || seq <= segment.end_seq) ? segment : undefined;
}

type RaceTiming = {
  release: bigint;
  latest: bigint;
  all_returned: boolean;
  has_entries: boolean;
  registered_identities: Set<string>;
};

function canAffectResult(race: RaceTiming, timed: TimedEvent): boolean {
  if (!race.has_entries) return false;
  if (timed.correctedAt !== null && timed.correctedAt <= race.release) return false;
  if (timed.correctedAt === null && timed.upperBound !== null && timed.upperBound <= race.release)
    return false;
  if (!race.all_returned) return true;
  const earliestPossible = timed.correctedAt ?? timed.lowerBound;
  return earliestPossible === null || earliestPossible < race.latest;
}

function orphanDecision(timed: TimedEvent): ArrivalDecision {
  const event = timed.event;
  if (event.type !== 'arrival') throw new Error('An arrival is required');
  return {
    timer_id: event.timer_id,
    seq: event.seq,
    race_id: event.race_id,
    ring: event.ring,
    clock: event.clock,
    corrected_at: timed.correctedAt === null ? null : formatInstant(timed.correctedAt),
    offset_ms: timed.offset === null ? null : millisecondsFromNanoseconds(timed.offset),
    status: timed.uncertainty ?? 'unregistered',
    entry_ring: null,
    loft_id: null,
    duration_ms: null,
  };
}

export function reviewWithSettings(
  model: ReviewModel,
  settings: readonly RaceSettings[],
): ReviewModel {
  const names = new Map(settings.map((row) => [row.race_id, row]));
  return {
    summary: model.summary,
    issues: model.issues.map((issue) => ({
      ...issue,
      races: issue.races.map((race) => ({
        ...race,
        name: names.get(race.race_id)?.name ?? race.race_id,
        closed_at: names.get(race.race_id)?.closed_at ?? null,
      })),
    })),
  };
}

export function buildReview(
  projection: Projection,
  events: readonly ProtocolEvent[],
  settings: readonly RaceSettings[] = [],
): ReviewModel {
  events = uniqueEvents(events);
  const identities = buildIdentities(events);
  const timerEvents = events.filter((event): event is TimerEvent => 'timer_id' in event);
  const timed = buildTimers(timerEvents);
  const timers = new Map(projection.timers.map((timer) => [timer.timer_id, timer]));
  const races = new Map(projection.races.map((race) => [race.race.race_id, race]));
  const raceTiming = new Map<string, RaceTiming>(
    projection.races.map((race) => {
      const release = parseInstant(race.race.release_at);
      return [
        race.race.race_id,
        {
          release,
          latest: race.results.reduce((latest, result) => {
            const time = parseDerivedInstant(result.arrival_at);
            return time > latest ? time : latest;
          }, release),
          all_returned: race.entries.every((entry) => entry.result !== null),
          has_entries: race.entries.length > 0,
          registered_identities: new Set(
            race.entries.map((entry) => identities.byRing.get(entry.ring)!.id),
          ),
        },
      ];
    }),
  );
  const issues = new Map<string, IssueBuilder>();
  const activeSegments = new Set<string>();
  const segmentKey = (timerId: string, start: number | null) => JSON.stringify([timerId, start]);
  const checksBySegment = new Map<string, NonNullable<ReviewIssue['timer']>['checks']>();
  for (const event of timerEvents) {
    if (event.type !== 'clock_check') continue;
    const segment = findSegment(timers.get(event.timer_id)!, event.seq)!;
    const key = segmentKey(event.timer_id, segment.start_seq);
    const checks = checksBySegment.get(key) ?? [];
    checks.push({ seq: event.seq, clock: event.clock, true_time: event.true_time });
    checksBySegment.set(key, checks);
  }
  checksBySegment.forEach((checks) => checks.sort((left, right) => left.seq - right.seq));
  const arrivalsBySegment = new Map<string, ArrivalDecision[]>();
  for (const race of projection.races)
    for (const arrival of race.arrivals) {
      const segment = findSegment(timers.get(arrival.timer_id)!, arrival.seq)!;
      const key = segmentKey(arrival.timer_id, segment.start_seq);
      const group = arrivalsBySegment.get(key) ?? [];
      group.push(arrival);
      arrivalsBySegment.set(key, group);
    }

  function issueFor(
    kind: ReviewIssueKind,
    key: unknown,
    scope: ReviewIssue['scope'] = 'active',
  ): IssueBuilder {
    const identity = JSON.stringify([kind, key, scope]);
    let builder = issues.get(identity);
    if (!builder) {
      const actions: ReviewIssue['actions'] =
        scope === 'informational'
          ? ['inspect_evidence']
          : kind === 'missing_clock_check'
            ? ['record_clock_check', 'inspect_evidence']
            : kind === 'conflicting_clock_checks'
              ? ['record_power_on', 'inspect_evidence']
              : kind === 'unknown_ring'
                ? ['record_ring_replacement', 'inspect_evidence']
                : kind === 'missing_race'
                  ? ['register_race', 'inspect_evidence']
                  : ['inspect_evidence'];
      builder = {
        issue: {
          id: createHash('sha256').update(identity).digest('hex').slice(0, 24),
          kind,
          scope,
          races: [],
          entries: [],
          rings: [],
          timer_ids: [],
          observations: [],
          observation_count: 0,
          timer: null,
          actions,
        },
        races: new Set(),
        entries: new Map(),
        observations: new Map(),
      };
      issues.set(identity, builder);
    }
    return builder;
  }

  function addObservation(builder: IssueBuilder, arrival: ArrivalDecision): void {
    builder.races.add(arrival.race_id);
    builder.observations.set(observationKey(arrival), arrival);
  }

  function attachTimer(builder: IssueBuilder, timerId: string, segment: TimerSegment): void {
    builder.issue.timer = {
      timer_id: timerId,
      start_seq: segment.start_seq,
      end_seq: segment.end_seq,
      checks: checksBySegment.get(segmentKey(timerId, segment.start_seq)) ?? [],
    };
  }

  for (const race of projection.races) {
    const raceId = race.race.race_id;
    const arrivals = new Map(race.arrivals.map((arrival) => [observationKey(arrival), arrival]));
    const groupedIdentityArrivals = new Set<string>();
    const arrivalsByIdentity = new Map<string, ArrivalDecision[]>();
    for (const arrival of race.arrivals) {
      const identityId = identities.byRing.get(arrival.ring)!.id;
      const group = arrivalsByIdentity.get(identityId) ?? [];
      group.push(arrival);
      arrivalsByIdentity.set(identityId, group);
    }
    for (const entry of race.entries) {
      const reference = { race_id: raceId, ring: entry.ring, loft_id: entry.loft_id };
      if (entry.status === 'ambiguous_identity') {
        const identity = identities.byRing.get(entry.ring)!;
        const builder = issueFor(
          identity.ambiguous ? 'ambiguous_identity' : 'duplicate_registration',
          identity.ambiguous ? identity.id : [raceId, identity.id],
        );
        builder.races.add(raceId);
        builder.entries.set(JSON.stringify([raceId, entry.ring]), reference);
        builder.issue.rings = identity.aliases;
        if (!groupedIdentityArrivals.has(identity.id)) {
          for (const arrival of arrivalsByIdentity.get(identity.id) ?? [])
            addObservation(builder, arrival);
          groupedIdentityArrivals.add(identity.id);
        }
      }
      for (const blocker of entry.blocking_arrivals) {
        const arrival = arrivals.get(observationKey(blocker));
        const timer = timers.get(blocker.timer_id);
        const segment = timer && findSegment(timer, blocker.seq);
        if (!arrival || !segment || segment.status === 'synchronized') continue;
        const key = segmentKey(blocker.timer_id, segment.start_seq);
        activeSegments.add(key);
        const builder = issueFor(
          segment.status === 'conflicting_checks'
            ? 'conflicting_clock_checks'
            : 'missing_clock_check',
          key,
        );
        builder.entries.set(JSON.stringify([raceId, entry.ring]), reference);
        addObservation(builder, arrival);
        if (!builder.issue.timer) attachTimer(builder, blocker.timer_id, segment);
      }
    }
    for (const arrival of race.arrivals) {
      if (
        arrival.entry_ring !== null ||
        !['unregistered', 'before_release', 'invalid_duration'].includes(arrival.status)
      )
        continue;
      const identity = identities.byRing.get(arrival.ring)!;
      if (raceTiming.get(raceId)!.registered_identities.has(identity.id)) continue;
      const time = timed.events.get(observationKey(arrival));
      if (!time) continue;
      const active = canAffectResult(raceTiming.get(raceId)!, time);
      const builder = issueFor(
        identity.ambiguous ? 'ambiguous_identity' : 'unknown_ring',
        identity.id,
        active ? 'active' : 'informational',
      );
      builder.issue.rings = identity.aliases;
      addObservation(builder, arrival);
    }
  }

  for (const time of timed.events.values()) {
    if (time.event.type !== 'arrival' || races.has(time.event.race_id)) continue;
    addObservation(issueFor('missing_race', time.event.race_id), orphanDecision(time));
  }

  for (const timer of projection.timers) {
    for (const segment of timer.segments) {
      if (
        segment.status === 'synchronized' ||
        activeSegments.has(segmentKey(timer.timer_id, segment.start_seq))
      )
        continue;
      const builder = issueFor(
        segment.status === 'conflicting_checks'
          ? 'conflicting_clock_checks'
          : 'missing_clock_check',
        segmentKey(timer.timer_id, segment.start_seq),
        'informational',
      );
      attachTimer(builder, timer.timer_id, segment);
      for (const arrival of arrivalsBySegment.get(segmentKey(timer.timer_id, segment.start_seq)) ??
        [])
        addObservation(builder, arrival);
    }
  }

  const affectedEntries = new Set<string>();
  const unknownRings = new Set<string>();
  const observations = new Set<string>();
  const blockingTimers = new Set<string>();
  const missingRaces = new Set<string>();
  const result = [...issues.values()].map((builder) => {
    const issue = builder.issue;
    issue.races = [...builder.races].sort(compareText).map((raceId) => ({
      race_id: raceId,
      name: raceId,
      closed_at: null,
      registered: races.has(raceId),
    }));
    issue.entries = [...builder.entries.values()].sort(
      (left, right) =>
        compareText(left.race_id, right.race_id) || compareText(left.ring, right.ring),
    );
    issue.observation_count = builder.observations.size;
    issue.timer_ids = [
      ...new Set([
        ...[...builder.observations.values()].map((arrival) => arrival.timer_id),
        ...(issue.timer ? [issue.timer.timer_id] : []),
      ]),
    ].sort(compareText);
    issue.observations = [...builder.observations.values()]
      .sort((left, right) => compareText(left.timer_id, right.timer_id) || left.seq - right.seq)
      .slice(0, 25);
    if (issue.scope === 'active') {
      builder.entries.forEach((_entry, key) => affectedEntries.add(key));
      builder.observations.forEach((arrival, key) => {
        observations.add(key);
        if (
          issue.kind !== 'missing_race' &&
          arrival.entry_ring === null &&
          !raceTiming
            .get(arrival.race_id)
            ?.registered_identities.has(identities.byRing.get(arrival.ring)!.id)
        )
          unknownRings.add(arrival.ring);
      });
      if (issue.timer) blockingTimers.add(issue.timer.timer_id);
      if (issue.kind === 'missing_race')
        builder.races.forEach((raceId) => missingRaces.add(raceId));
    }
    return issue;
  });
  result.sort(
    (left, right) =>
      compareText(left.scope, right.scope) ||
      compareText(left.kind, right.kind) ||
      compareText(left.id, right.id),
  );
  return reviewWithSettings(
    {
      summary: {
        issues: result.filter((issue) => issue.scope === 'active').length,
        affected_entries: affectedEntries.size,
        unknown_rings: unknownRings.size,
        observations: observations.size,
        informational_issues: result.filter((issue) => issue.scope === 'informational').length,
        blocking_timers: blockingTimers.size,
        missing_races: missingRaces.size,
      },
      issues: result,
    },
    settings,
  );
}
