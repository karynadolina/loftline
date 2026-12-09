import type {
  BirdSummary,
  Overview,
  Projection,
  RaceProjection,
  RaceSettings,
  RaceSummary,
  SimulationSettings,
  StoredEvent,
} from '../shared/contracts.js';
import { buildReview, type ReviewModel } from './review.js';

export function summarizeRace(projection: RaceProjection, settings?: RaceSettings): RaceSummary {
  const race = projection.race;
  const distances = race.entries.map((entry) => race.distances_m[entry.loft_id]!);
  const closedAt = settings?.closed_at ?? null;
  return {
    race_id: race.race_id,
    name: settings?.name ?? race.race_id,
    release_at: race.release_at,
    closed_at: closedAt,
    state: closedAt
      ? 'closed'
      : Date.parse(race.release_at) > Date.now()
        ? 'scheduled'
        : projection.results.length === race.entries.length && race.entries.length > 0
          ? 'finished'
          : 'live',
    entries: race.entries.length,
    arrived: projection.results.length,
    unresolved: projection.unresolved_count,
    lofts: new Set(race.entries.map((entry) => entry.loft_id)).size,
    min_distance_m: distances.length ? Math.min(...distances) : 0,
    max_distance_m: distances.length ? Math.max(...distances) : 0,
    leader: projection.results[0]
      ? { ring: projection.results[0].ring, speed_m_per_min: projection.results[0].speed_m_per_min }
      : null,
  };
}

export function overview(
  projection: Projection,
  snapshot: { events: StoredEvent[]; settings: RaceSettings[]; simulation: SimulationSettings },
  review: ReviewModel = buildReview(
    projection,
    snapshot.events.map((row) => row.event),
  ),
): Overview {
  const settings = new Map(snapshot.settings.map((setting) => [setting.race_id, setting]));
  const races = projection.races.map((race) =>
    summarizeRace(race, settings.get(race.race.race_id)),
  );
  const finished = new Set(
    races
      .filter((race) => race.state === 'closed' || race.state === 'finished')
      .map((race) => race.race_id),
  );
  const activeRaces = new Set(
    review.issues
      .filter((issue) => issue.scope === 'active')
      .flatMap((issue) => issue.races.map((race) => race.race_id)),
  );
  const identityByRing = new Map(
    projection.birds.flatMap((bird) => bird.aliases.map((ring) => [ring, bird.id] as const)),
  );
  const season = new Map(
    projection.birds.map((bird) => [
      bird.id,
      {
        completed_entries: 0,
        completed_arrivals: 0,
        unresolved_entries: 0,
        wins: 0,
      },
    ]),
  );
  for (const race of projection.races) {
    if (!finished.has(race.race.race_id)) continue;
    for (const entry of race.entries) {
      const stats = season.get(identityByRing.get(entry.ring)!);
      if (!stats) continue;
      if (entry.status === 'arrived' || entry.status === 'pending') {
        stats.completed_entries += 1;
        if (entry.status === 'arrived') stats.completed_arrivals += 1;
      } else stats.unresolved_entries += 1;
    }
    if (race.unresolved_count === 0 && !activeRaces.has(race.race.race_id)) {
      const winners = new Set(
        race.results
          .filter((result) => result.rank === 1)
          .map((result) => identityByRing.get(result.ring)!),
      );
      for (const winner of winners) {
        const stats = season.get(winner);
        if (stats) stats.wins += 1;
      }
    }
  }
  const birds: BirdSummary[] = projection.birds.map((bird) => {
    const stats = season.get(bird.id)!;
    return {
      ...bird,
      ...stats,
      return_rate: stats.completed_entries
        ? Math.round((stats.completed_arrivals / stats.completed_entries) * 10000) / 100
        : null,
    };
  });
  const lofts = new Set(
    projection.races.flatMap((race) => race.race.entries.map((entry) => entry.loft_id)),
  );
  const latestId = snapshot.events.at(-1)?.id ?? '0';
  return {
    revision: snapshot.events.length + ':' + latestId,
    stats: {
      races: races.length,
      birds: birds.length,
      lofts: lofts.size,
      events: snapshot.events.length,
      needs_review: review.summary.issues,
    },
    races,
    birds,
    timers: projection.timers,
    recent_events: snapshot.events.slice(-40).reverse(),
    simulation: snapshot.simulation,
    review: review.summary,
  };
}

export function exportCsv(race: RaceProjection): string {
  const columns = [
    'rank',
    'ring',
    'loft_id',
    'speed_m_per_min',
    'distance_m',
    'duration_ms',
    'arrival_at_utc',
    'timer_id',
    'seq',
    'observed_ring',
    'timer_clock_utc',
    'clock_offset_ms',
  ];
  const cell = (value: unknown): string => {
    let text = String(value ?? '');
    if (typeof value === 'string' && (/^\s*[=+@＝＋－＠-]/.test(text) || /^[\t\r\n]/.test(text)))
      text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  };
  const loftByRing = new Map(race.race.entries.map((entry) => [entry.ring, entry.loft_id]));
  const rows = race.results.map((result) => [
    result.rank,
    result.ring,
    loftByRing.get(result.ring),
    result.speed_m_per_min.toFixed(2),
    result.distance_m,
    result.duration_ms,
    result.arrival_at,
    result.timer_id,
    result.seq,
    result.observed_ring,
    result.clock,
    result.offset_ms,
  ]);
  return [columns, ...rows].map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
}
