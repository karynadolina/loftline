import { describe, expect, it } from 'vitest';
import type {
  ArrivalEvent,
  ProtocolEvent,
  RaceEvent,
  SimulationScenario,
  TimerEvent,
} from '../../src/shared/contracts.js';
import { buildScenario } from '../../src/simulator/scenarios.js';
import { projectEvents } from '../../src/domain/project.js';
import { canonicalEventKey } from '../../src/domain/canonical.js';
import { buildReview } from '../../src/server/review.js';

const scenarios: SimulationScenario[] = [
  'clean',
  'power_cut',
  'late_delivery',
  'ring_change',
  'mixed',
  'unresolved',
];

function timerEvents(events: ProtocolEvent[]): TimerEvent[] {
  return events.filter((event): event is TimerEvent => 'timer_id' in event);
}

describe('deterministic race scenarios', () => {
  it.each(scenarios)(
    'retains active evidence gaps only in the explicit unresolved mode: %s',
    (scenario) => {
      const fixture = buildScenario({ raceId: 'review-' + scenario, seed: 42, scenario });
      const accepted = [
        ...new Map(fixture.events.map((event) => [canonicalEventKey(event), event])).values(),
      ];
      const review = buildReview(projectEvents(accepted), accepted);
      if (scenario === 'unresolved') expect(review.summary.issues).toBeGreaterThan(0);
      else expect(review.summary.issues).toBe(0);
    },
  );

  it.each(scenarios)('reproduces the entire %s delivery stream from its seed', (scenario) => {
    const options = { raceId: 'fixture', seed: 42, scenario };
    expect(buildScenario(options)).toEqual(buildScenario(options));
    expect(buildScenario({ ...options, seed: 43 }).events).not.toEqual(
      buildScenario(options).events,
    );
  });

  it.each(scenarios)(
    'never assigns conflicting payloads to the same timer sequence in %s',
    (scenario) => {
      const { events } = buildScenario({ raceId: 'isolated', seed: 1, scenario });
      const keys = new Map<string, TimerEvent>();
      for (const event of timerEvents(events)) {
        const key = `${event.timer_id}:${event.seq}`;
        if (keys.has(key)) expect(event).toEqual(keys.get(key));
        else keys.set(key, event);
      }
      expect(keys.size).toBeGreaterThan(25);
    },
  );

  it('provides a fixed independent reference result for the unresolved evidence fixture', () => {
    const { expected } = buildScenario({ raceId: 'fixture', seed: 42, scenario: 'unresolved' });
    expect(expected).toEqual([
      { ring: 'fixture-UA-26-0003', speed_m_per_min: 1353.49 },
      { ring: 'fixture-UA-26-0002', speed_m_per_min: 1347.87 },
      { ring: 'fixture-UA-26-0001', speed_m_per_min: 1273.89 },
      { ring: 'fixture-UA-26-0006', speed_m_per_min: 1178.1 },
      { ring: 'fixture-UA-26-0005', speed_m_per_min: 1130.04 },
      { ring: 'fixture-UA-26-0004', speed_m_per_min: 1031.37 },
      { ring: 'fixture-UA-26-0007', speed_m_per_min: 905.32 },
    ]);
  });

  it('provides a fixed independent reference result for all recovered Mixed entries', () => {
    const { expected } = buildScenario({ raceId: 'fixture', seed: 42, scenario: 'mixed' });
    expect(expected).toEqual([
      { ring: 'fixture-UA-26-0003', speed_m_per_min: 1353.49 },
      { ring: 'fixture-UA-26-0002', speed_m_per_min: 1347.87 },
      { ring: 'fixture-UA-26-0001', speed_m_per_min: 1273.89 },
      { ring: 'fixture-UA-26-0006', speed_m_per_min: 1178.1 },
      { ring: 'fixture-UA-26-0005', speed_m_per_min: 1130.04 },
      { ring: 'fixture-UA-26-0004', speed_m_per_min: 1031.37 },
      { ring: 'fixture-UA-26-0009', speed_m_per_min: 1012.04 },
      { ring: 'fixture-UA-26-0008', speed_m_per_min: 976.66 },
      { ring: 'fixture-UA-26-0007', speed_m_per_min: 905.32 },
      { ring: 'fixture-UA-26-0010', speed_m_per_min: 779.47 },
    ]);
  });

  it('derives clean expected speeds from the first actual post-release visit', () => {
    const { events, expected } = buildScenario({ raceId: 'clean', seed: 42, scenario: 'clean' });
    const race = events.find((event): event is RaceEvent => event.type === 'race')!;
    const releaseMs = Date.parse(race.release_at);
    for (const entry of race.entries) {
      const arrivals = events
        .filter(
          (event): event is ArrivalEvent => event.type === 'arrival' && event.ring === entry.ring,
        )
        .map((event) => Date.parse(event.clock))
        .filter((timestamp) => timestamp > releaseMs)
        .sort((left, right) => left - right);
      const durationMinutes = (arrivals[0]! - releaseMs) / 60000;
      const speed = race.distances_m[entry.loft_id]! / durationMinutes;
      expect(expected.find(({ ring }) => ring === entry.ring)?.speed_m_per_min).toBe(
        Number(speed.toFixed(2)),
      );
    }
    expect(expected).toHaveLength(10);
  });

  it('delivers both calibration checks after the second power reset', () => {
    const { events } = buildScenario({ raceId: 'power', seed: 1, scenario: 'power_cut' });
    const resets = events.filter((event) => event.type === 'power_on');
    const checks = events.filter((event) => event.type === 'clock_check');
    expect(resets).toHaveLength(2);
    expect(checks).toHaveLength(2);
    expect(resets[0]!.timer_id).toBe(resets[1]!.timer_id);
    expect(Math.min(...checks.map((event) => events.indexOf(event)))).toBeGreaterThan(
      events.indexOf(resets[1]!),
    );
    expect(checks[0]!.seq).toBeGreaterThan(checks[1]!.seq);
    for (const check of checks)
      expect(Date.parse(check.true_time) - Date.parse(check.clock)).toBeGreaterThan(0);
  });

  it('delivers telemetry before metadata and delays a transitive replacement chain', () => {
    const { events } = buildScenario({ raceId: 'mixed', seed: 42, scenario: 'mixed' });
    expect(events.slice(0, 4).every((event) => 'timer_id' in event)).toBe(true);
    expect(events[4]!.type).toBe('race');
    const replacements = events.filter((event) => event.type === 'ring_replaced');
    expect(replacements).toHaveLength(3);
    expect(replacements[0]!.old_ring).toBe(replacements[1]!.new_ring);
    expect(events.at(-4)).toEqual(replacements[0]);
    const checks = events.filter((event) => event.type === 'clock_check');
    expect(checks).toHaveLength(3);
    expect(checks.every((event) => events.indexOf(event) < events.indexOf(replacements[0]!))).toBe(
      true,
    );
    expect(events.slice(-3).every((event) => event.type === 'arrival')).toBe(true);
  });

  it('resolves actual clock and identity uncertainty only after its late evidence arrives', () => {
    const { events, expected } = buildScenario({
      raceId: 'recovering',
      seed: 42,
      scenario: 'mixed',
    });
    const firstCheck = events.findIndex((event) => event.type === 'clock_check');
    const firstReplacement = events.findIndex((event) => event.type === 'ring_replaced');
    const lateVisits = events.length - 3;
    const beforeChecks = projectEvents(events.slice(0, firstCheck)).races[0]!;
    expect(beforeChecks.entries.find(({ ring }) => ring.endsWith('-0009'))?.status).toBe(
      'awaiting_clock_check',
    );
    expect(beforeChecks.arrivals.some(({ status }) => status === 'unregistered')).toBe(true);
    const afterChecks = projectEvents(events.slice(0, firstReplacement)).races[0]!;
    expect(afterChecks.entries.find(({ ring }) => ring.endsWith('-0009'))?.status).toBe('arrived');
    expect(afterChecks.entries.find(({ ring }) => ring.endsWith('-0002'))?.status).toBe('pending');
    const afterReplacement = projectEvents(events.slice(0, lateVisits)).races[0]!;
    expect(afterReplacement.entries.find(({ ring }) => ring.endsWith('-0002'))?.status).toBe(
      'arrived',
    );
    expect(afterReplacement.entries.find(({ ring }) => ring.endsWith('-0008'))?.status).toBe(
      'pending',
    );
    const completed = projectEvents(events);
    expect(
      completed.races[0]!.results.map(({ ring, speed_m_per_min }) => ({ ring, speed_m_per_min })),
    ).toEqual(expected);
    expect(completed.races[0]!.entries.every(({ status }) => status === 'arrived')).toBe(true);
    expect(
      completed.races[0]!.arrivals.every(({ status }) =>
        ['counted', 'repeat', 'before_release'].includes(status),
      ),
    ).toBe(true);
    expect(completed.timers.every(({ status }) => status === 'synchronized')).toBe(true);
  });

  it('retains missing calibration, unreported identity and a visitor in the explicit unresolved scenario', () => {
    const { events, expected } = buildScenario({
      raceId: 'unresolved',
      seed: 42,
      scenario: 'unresolved',
    });
    const lastReset = events.find(
      (event) => event.type === 'power_on' && event.timer_id.endsWith('-3'),
    )!;
    expect(
      events.some(
        (event) =>
          event.type === 'clock_check' && event.timer_id === (lastReset as TimerEvent).timer_id,
      ),
    ).toBe(false);
    const completed = projectEvents(events).races[0]!;
    expect(completed.results).toHaveLength(7);
    expect(
      completed.results.map(({ ring, speed_m_per_min }) => ({ ring, speed_m_per_min })),
    ).toEqual(expected);
    expect(completed.entries.find(({ ring }) => ring.endsWith('-0008'))?.status).toBe('pending');
    expect(completed.entries.find(({ ring }) => ring.endsWith('-0009'))?.status).toBe(
      'awaiting_clock_check',
    );
    expect(completed.entries.find(({ ring }) => ring.endsWith('-0010'))?.status).toBe('pending');
    expect(
      completed.arrivals.some(
        ({ ring, status }) => ring.endsWith('-unreported') && status === 'unregistered',
      ),
    ).toBe(true);
    expect(
      completed.arrivals.some(
        ({ ring, status }) => ring.endsWith('-visiting-bird') && status === 'unregistered',
      ),
    ).toBe(true);
  });

  it('keeps repeated Mixed races fully recoverable after learning the persistent ring chain', () => {
    const first = buildScenario({
      raceId: 'first-mixed',
      seed: 42,
      scenario: 'mixed',
      identityPrefix: 'club',
    });
    const second = buildScenario({
      raceId: 'second-mixed',
      seed: 43,
      scenario: 'mixed',
      identityPrefix: 'club',
      replacementsKnown: true,
    });
    const projection = projectEvents([...first.events, ...second.events]);
    expect(projection.birds).toHaveLength(10);
    for (const [raceId, expected] of [
      ['first-mixed', first.expected],
      ['second-mixed', second.expected],
    ] as const) {
      const race = projection.races.find(({ race }) => race.race_id === raceId)!;
      expect(race.results.map(({ ring, speed_m_per_min }) => ({ ring, speed_m_per_min }))).toEqual(
        expected,
      );
      expect(race.entries.every(({ status }) => status === 'arrived')).toBe(true);
    }
  });

  it('keeps club identities stable while isolating timer sequences between races', () => {
    const first = buildScenario({
      raceId: 'first',
      seed: 42,
      scenario: 'clean',
      identityPrefix: 'club',
    });
    const second = buildScenario({
      raceId: 'second',
      seed: 43,
      scenario: 'clean',
      identityPrefix: 'club',
    });
    const firstRace = first.events.find((event) => event.type === 'race')!;
    const secondRace = second.events.find((event) => event.type === 'race')!;
    expect(firstRace.entries).toEqual(secondRace.entries);
    const firstTimers = new Set(timerEvents(first.events).map((event) => event.timer_id));
    expect(timerEvents(second.events).some((event) => firstTimers.has(event.timer_id))).toBe(false);
  });

  it('uses the recognized replacement ring for subsequent race registration and visits', () => {
    const { events, expected } = buildScenario({
      raceId: 'next',
      seed: 1,
      scenario: 'clean',
      identityPrefix: 'club',
      replacementsKnown: true,
    });
    const race = events.find((event) => event.type === 'race')!;
    expect(race.entries[1]!.ring).toBe('club-UA-26-2002');
    expect(expected.some(({ ring }) => ring === 'club-UA-26-2002')).toBe(true);
    expect(
      events.some((event) => event.type === 'arrival' && event.ring === 'club-UA-26-0002'),
    ).toBe(false);
  });
});
