import type {
  ArrivalDecision,
  ArrivalEvent,
  BirdProjection,
  EntryProjection,
  Projection,
  ProtocolEvent,
  RaceEntry,
  RaceEvent,
  RaceProjection,
  ResultDetail,
  TimerEvent,
} from '../shared/contracts';
import { compareText, timerEventKey, uniqueEvents } from './canonical';
import { buildIdentities, type BirdIdentity, type IdentityIndex } from './identity';
import {
  centsToNumber,
  compareRational,
  decimalRational,
  roundedCents,
  roundedQuotient,
  type Rational,
} from './rational';
import { buildTimers, type TimedEvent, type TimerIndex } from './timers';
import {
  formatInstant,
  millisecondsFromNanoseconds,
  nanosecondsPerMinute,
  parseInstant,
} from './time';

type Arrival = { event: ArrivalEvent; timing: TimedEvent; decision: ArrivalDecision };
type RankedResult = { result: ResultDetail; speed: Rational; cents: bigint };
type ProjectedRace = { projection: RaceProjection; ranked: RankedResult[] };

function entriesByIdentity(race: RaceEvent, identities: IdentityIndex): Map<string, RaceEntry[]> {
  const entries = new Map<string, RaceEntry[]>();
  for (const entry of race.entries) {
    const identity = identities.byRing.get(entry.ring);
    if (identity === undefined) continue;
    const grouped = entries.get(identity.id) ?? [];
    grouped.push(entry);
    entries.set(identity.id, grouped);
  }
  return entries;
}

function createArrival(
  event: ArrivalEvent,
  releaseAt: bigint,
  identities: IdentityIndex,
  participants: Map<string, RaceEntry[]>,
  timers: TimerIndex,
): Arrival {
  const timing = timers.events.get(timerEventKey(event));
  if (timing === undefined) throw new Error('Timer event is missing from its projection');
  const identity = identities.byRing.get(event.ring);
  const matches = identity === undefined ? [] : (participants.get(identity.id) ?? []);
  const entry = matches.length === 1 ? matches[0] : undefined;
  const duration = timing.correctedAt === null ? null : timing.correctedAt - releaseAt;
  let status: ArrivalDecision['status'];
  if (duration !== null && duration <= 0n) {
    status = duration < 0n ? 'before_release' : 'invalid_duration';
  } else if (duration === null && timing.upperBound !== null && timing.upperBound <= releaseAt) {
    status = 'before_release';
  } else if (matches.length === 0) {
    status = 'unregistered';
  } else if (identity?.ambiguous || matches.length !== 1) {
    status = 'ambiguous_identity';
  } else if (duration !== null) {
    status = 'repeat';
  } else {
    status = timing.uncertainty ?? 'awaiting_clock_check';
  }

  return {
    event,
    timing,
    decision: {
      timer_id: event.timer_id,
      seq: event.seq,
      race_id: event.race_id,
      ring: event.ring,
      clock: event.clock,
      corrected_at: timing.correctedAt === null ? null : formatInstant(timing.correctedAt),
      offset_ms: timing.offset === null ? null : millisecondsFromNanoseconds(timing.offset),
      status,
      entry_ring: entry?.ring ?? null,
      loft_id: entry?.loft_id ?? null,
      duration_ms: duration === null ? null : millisecondsFromNanoseconds(duration),
    },
  };
}

function compareArrivals(left: Arrival, right: Arrival): number {
  const leftTime = left.timing.correctedAt;
  const rightTime = right.timing.correctedAt;
  if (leftTime !== null && rightTime !== null && leftTime !== rightTime)
    return leftTime < rightTime ? -1 : 1;
  return compareText(left.event.timer_id, right.event.timer_id) || left.event.seq - right.event.seq;
}

function isUncertain(arrival: Arrival): boolean {
  return (
    arrival.decision.status === 'awaiting_clock_check' ||
    arrival.decision.status === 'conflicting_clock_checks'
  );
}

function uncertaintyStatus(
  arrivals: Arrival[],
): 'awaiting_clock_check' | 'conflicting_clock_checks' {
  return arrivals.some((arrival) => arrival.decision.status === 'conflicting_clock_checks')
    ? 'conflicting_clock_checks'
    : 'awaiting_clock_check';
}

function calculateResult(
  race: RaceEvent,
  entry: RaceEntry,
  arrival: Arrival,
  releaseAt: bigint,
): RankedResult {
  const correctedAt = arrival.timing.correctedAt;
  const offset = arrival.timing.offset;
  const distance = race.distances_m[entry.loft_id];
  if (correctedAt === null || offset === null || distance === undefined) {
    throw new Error('A result requires a known arrival, calibration, and loft distance');
  }
  const duration = correctedAt - releaseAt;
  const distanceFraction = decimalRational(distance);
  const speed: Rational = {
    numerator: distanceFraction.numerator * nanosecondsPerMinute,
    denominator: distanceFraction.denominator * duration,
  };
  const cents = roundedCents(speed);

  return {
    speed,
    cents,
    result: {
      ring: entry.ring,
      speed_m_per_min: centsToNumber(cents),
      rank: 0,
      distance_m: distance,
      duration_ms: millisecondsFromNanoseconds(duration),
      arrival_at: formatInstant(correctedAt),
      timer_id: arrival.event.timer_id,
      seq: arrival.event.seq,
      observed_ring: arrival.event.ring,
      clock: arrival.event.clock,
      offset_ms: millisecondsFromNanoseconds(offset),
    },
  };
}

function projectRace(
  race: RaceEvent,
  arrivalEvents: ArrivalEvent[],
  identities: IdentityIndex,
  timers: TimerIndex,
): ProjectedRace {
  const releaseAt = parseInstant(race.release_at);
  const participants = entriesByIdentity(race, identities);
  const arrivals = arrivalEvents
    .map((event) => createArrival(event, releaseAt, identities, participants, timers))
    .sort(
      (left, right) =>
        compareText(left.event.timer_id, right.event.timer_id) || left.event.seq - right.event.seq,
    );
  const arrivalsByEntry = new Map<string, Arrival[]>();
  for (const arrival of arrivals) {
    const ring = arrival.decision.entry_ring;
    if (ring === null) continue;
    const grouped = arrivalsByEntry.get(ring) ?? [];
    grouped.push(arrival);
    arrivalsByEntry.set(ring, grouped);
  }
  const ranked: RankedResult[] = [];
  const entries: EntryProjection[] = race.entries.map((entry) => {
    const identity = identities.byRing.get(entry.ring);
    if (identity === undefined)
      throw new Error('Registered ring is missing from its identity projection');
    const projection: EntryProjection = {
      ring: entry.ring,
      loft_id: entry.loft_id,
      aliases: identity.aliases,
      status: 'pending',
      result: null,
      blocking_arrivals: [],
    };
    if (identity.ambiguous || (participants.get(identity.id)?.length ?? 0) !== 1) {
      projection.status = 'ambiguous_identity';
      return projection;
    }

    const matching = arrivalsByEntry.get(entry.ring) ?? [];
    const known = matching
      .filter((arrival) => arrival.decision.status === 'repeat')
      .sort(compareArrivals);
    const candidate = known[0];
    const uncertain = matching.filter(isUncertain);
    if (candidate === undefined) {
      if (uncertain.length > 0) {
        projection.status = uncertaintyStatus(uncertain);
        projection.blocking_arrivals = uncertain.map(({ event }) => ({
          timer_id: event.timer_id,
          seq: event.seq,
        }));
      }
      return projection;
    }

    const candidateAt = candidate.timing.correctedAt;
    if (candidateAt === null) throw new Error('Known arrival is missing its corrected timestamp');
    const blockers = uncertain.filter((arrival) => {
      if (arrival.timing.lowerBound !== null && arrival.timing.lowerBound >= candidateAt) {
        arrival.decision.status = 'repeat';
        return false;
      }
      return true;
    });
    if (blockers.length > 0) {
      projection.status = uncertaintyStatus(blockers);
      projection.blocking_arrivals = blockers.map(({ event }) => ({
        timer_id: event.timer_id,
        seq: event.seq,
      }));
      candidate.decision.status = projection.status;
      return projection;
    }

    candidate.decision.status = 'counted';
    const result = calculateResult(race, entry, candidate, releaseAt);
    ranked.push(result);
    projection.status = 'arrived';
    projection.result = result.result;
    return projection;
  });

  ranked.sort(
    (left, right) =>
      -compareRational(left.speed, right.speed) || compareText(left.result.ring, right.result.ring),
  );
  for (let index = 0; index < ranked.length; index += 1) {
    const item = ranked[index];
    const previous = ranked[index - 1];
    if (item === undefined) continue;
    item.result.rank =
      previous !== undefined && compareRational(item.speed, previous.speed) === 0
        ? previous.result.rank
        : index + 1;
  }

  return {
    ranked,
    projection: {
      race,
      results: ranked.map((item) => item.result),
      entries,
      arrivals: arrivals.map((arrival) => arrival.decision),
      unresolved_count: entries.filter(
        (entry) => entry.status !== 'arrived' && entry.status !== 'pending',
      ).length,
    },
  };
}

function projectBirds(identities: IdentityIndex, races: ProjectedRace[]): BirdProjection[] {
  const statistics = new Map<
    string,
    {
      identity: BirdIdentity;
      entered: number;
      arrivals: number;
      wins: number;
      sumCents: bigint;
      bestCents: bigint;
    }
  >();
  for (const race of races) {
    const entered = new Set<string>();
    for (const entry of race.projection.entries) {
      const identity = identities.byRing.get(entry.ring);
      if (identity === undefined || entered.has(identity.id)) continue;
      entered.add(identity.id);
      const stats = statistics.get(identity.id) ?? {
        identity,
        entered: 0,
        arrivals: 0,
        wins: 0,
        sumCents: 0n,
        bestCents: 0n,
      };
      stats.entered += 1;
      statistics.set(identity.id, stats);
    }
    for (const ranked of race.ranked) {
      const identity = identities.byRing.get(ranked.result.ring);
      const stats = identity === undefined ? undefined : statistics.get(identity.id);
      if (stats === undefined) throw new Error('Ranked bird is missing from its season entries');
      stats.arrivals += 1;
      if (ranked.result.rank === 1) stats.wins += 1;
      stats.sumCents += ranked.cents;
      if (ranked.cents > stats.bestCents) stats.bestCents = ranked.cents;
    }
  }
  return [...statistics.values()].map((stats) => ({
    id: stats.identity.id,
    ring: stats.identity.ring,
    aliases: stats.identity.aliases,
    races_entered: stats.entered,
    arrivals: stats.arrivals,
    wins: stats.wins,
    average_speed_m_per_min:
      stats.arrivals === 0
        ? null
        : centsToNumber(roundedQuotient(stats.sumCents, BigInt(stats.arrivals))),
    best_speed_m_per_min: stats.arrivals === 0 ? null : centsToNumber(stats.bestCents),
  }));
}

export function projectEvents(events: readonly ProtocolEvent[]): Projection {
  const unique = uniqueEvents(events);
  const identities = buildIdentities(unique);
  const timers = buildTimers(
    unique.filter(
      (event): event is TimerEvent =>
        event.type === 'arrival' || event.type === 'power_on' || event.type === 'clock_check',
    ),
  );
  const arrivalsByRace = new Map<string, ArrivalEvent[]>();
  for (const event of unique) {
    if (event.type !== 'arrival') continue;
    const grouped = arrivalsByRace.get(event.race_id) ?? [];
    grouped.push(event);
    arrivalsByRace.set(event.race_id, grouped);
  }
  const races = unique
    .filter((event): event is RaceEvent => event.type === 'race')
    .sort((left, right) => {
      const leftRelease = parseInstant(left.release_at);
      const rightRelease = parseInstant(right.release_at);
      return leftRelease === rightRelease
        ? compareText(left.race_id, right.race_id)
        : leftRelease > rightRelease
          ? -1
          : 1;
    })
    .map((race) => projectRace(race, arrivalsByRace.get(race.race_id) ?? [], identities, timers));
  const birds = projectBirds(identities, races).sort(
    (left, right) => compareText(left.ring, right.ring) || compareText(left.id, right.id),
  );

  return { races: races.map((race) => race.projection), timers: timers.projections, birds };
}
