import { performance } from 'node:perf_hooks';
import { projectEvents } from '../../src/domain/project.js';
import type { ProtocolEvent } from '../../src/shared/contracts.js';

function createSeason(races: number, birdCount: number): ProtocolEvent[] {
  const events: ProtocolEvent[] = [];
  const sequences = new Map<string, number>();
  const entries = Array.from({ length: birdCount }, (_, index) => ({
    ring: `UA-26-${String(index).padStart(4, '0')}`,
    loft_id: `loft-${index % 20}`,
  }));
  const distances = Object.fromEntries(
    Array.from({ length: 20 }, (_, index) => [`loft-${index}`, 100_000 + index * 1_000]),
  );
  for (let round = 0; round < races; round += 1) {
    const release = Date.UTC(2026, 0, 1, 7) + round * 7 * 86_400_000;
    const raceId = `race-${round}`;
    events.push({
      type: 'race',
      race_id: raceId,
      release_at: new Date(release).toISOString(),
      entries,
      distances_m: distances,
    });
    const visits = entries
      .flatMap((entry, bird) =>
        [0, 1].map((repeat) => ({
          ring: entry.ring,
          timerId: entry.loft_id,
          at: release + 3_600_000 + bird * 1_000 + repeat * 600_000,
        })),
      )
      .sort((left, right) => left.at - right.at);
    for (const visit of visits) {
      const seq = (sequences.get(visit.timerId) ?? 0) + 1;
      sequences.set(visit.timerId, seq);
      events.push({
        type: 'arrival',
        race_id: raceId,
        timer_id: visit.timerId,
        seq,
        ring: visit.ring,
        clock: new Date(visit.at).toISOString(),
      });
    }
  }
  return events;
}

console.log(
  JSON.stringify({
    runtime: process.version,
    platform: process.platform,
    architecture: process.arch,
    warmup_runs: 1,
    measured_runs: 3,
  }),
);
for (const [raceCount, birdCount] of [
  [25, 200],
  [50, 500],
] as const) {
  const events = createSeason(raceCount, birdCount);
  projectEvents(events);
  const measurements: number[] = [];
  let rankedResults = 0;
  for (let run = 0; run < 3; run += 1) {
    const start = performance.now();
    const projection = projectEvents(events);
    measurements.push(Number((performance.now() - start).toFixed(1)));
    rankedResults = projection.races.reduce((count, race) => count + race.results.length, 0);
  }
  const ordered = [...measurements].sort((left, right) => left - right);
  console.log(
    JSON.stringify({
      events: events.length,
      races: raceCount,
      birds: birdCount,
      ranked_results: rankedResults,
      milliseconds: measurements,
      median_ms: ordered[1],
    }),
  );
}
