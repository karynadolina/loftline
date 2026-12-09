import type {
  ProtocolEvent,
  PublicResult,
  RaceEvent,
  SimulationScenario,
  TimerEvent,
} from '../shared/contracts.js';

export type ScenarioOptions = {
  raceId: string;
  seed: number;
  scenario: SimulationScenario;
  releaseAt?: string;
  identityPrefix?: string;
  replacementsKnown?: boolean;
};

export type Scenario = {
  events: ProtocolEvent[];
  expected: PublicResult[];
  name: string;
};

type Action =
  | { timer: number; at: number; type: 'arrival'; ring: string }
  | { timer: number; at: number; type: 'power_on'; resetTo: number }
  | { timer: number; at: number; type: 'clock_check' };

const names: Record<SimulationScenario, string> = {
  mixed: 'Carpathian Cup',
  clean: 'Open Sky Sprint',
  power_cut: 'Clock Recovery Challenge',
  late_delivery: 'Valley Relay',
  ring_change: 'New Ring Classic',
  unresolved: 'Evidence Review Challenge',
};

export function isSimulationScenario(value: unknown): value is SimulationScenario {
  return typeof value === 'string' && Object.hasOwn(names, value);
}

function randomGenerator(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let result = Math.imul(state ^ (state >>> 15), 1 | state);
    result ^= result + Math.imul(result ^ (result >>> 7), 61 | result);
    return ((result ^ (result >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const replacement = Math.floor(random() * (index + 1));
    const item = result[index]!;
    result[index] = result[replacement]!;
    result[replacement] = item;
  }
  return result;
}

export function buildScenario(options: ScenarioOptions): Scenario {
  const { raceId, seed, scenario } = options;
  const identityPrefix = options.identityPrefix ?? raceId;
  const releaseAt = options.releaseAt ?? '2026-06-01T07:00:00.000Z';
  const releaseMs = Date.parse(releaseAt);
  if (!Number.isFinite(releaseMs)) throw new Error('Scenario release time is invalid');
  if (!Number.isSafeInteger(seed)) throw new Error('Scenario seed must be a safe integer');
  if (!raceId || !identityPrefix) throw new Error('Scenario identifiers must not be empty');
  const random = randomGenerator(seed);
  const combined = scenario === 'mixed' || scenario === 'unresolved';
  const hasPowerCut = scenario === 'power_cut' || combined;
  const changesRing = scenario === 'ring_change' || combined;
  const originalRings = Array.from(
    { length: 10 },
    (_, index) => `${identityPrefix}-UA-26-${String(index + 1).padStart(4, '0')}`,
  );
  const intermediateRing = `${identityPrefix}-UA-26-1002`;
  const replacementRing = `${identityPrefix}-UA-26-2002`;
  const unknownReplacement = `${raceId}-UA-26-unreported`;
  const registeredRings = originalRings.map((ring, index) =>
    index === 1 && options.replacementsKnown ? replacementRing : ring,
  );
  const observedRings = registeredRings.map((ring, index) => {
    if (index === 1 && changesRing) return replacementRing;
    if (index === 9 && scenario === 'unresolved') return unknownReplacement;
    return ring;
  });
  const loftIds = ['north', 'river', 'grove'].map((loft) => `${identityPrefix}-${loft}`);
  const distances = [120000, 136000, 148500];
  const distancesByLoft = Object.fromEntries(
    loftIds.map((loft, index) => [loft, distances[index]!]),
  );
  const baseMinutes = [94, 101, 109, 116, 121, 126, 133, 139, 146, 154];
  const durations = baseMinutes.map(
    (minutes) => (minutes * 60 + Math.floor(random() * 121) - 60) * 1000,
  );
  const race: RaceEvent = {
    type: 'race',
    race_id: raceId,
    release_at: releaseAt,
    entries: registeredRings.map((ring, index) => ({ ring, loft_id: loftIds[index % 3]! })),
    distances_m: distancesByLoft,
  };
  const actions: Action[] = registeredRings.map((ring, index) => ({
    type: 'arrival',
    timer: index % 3,
    at: releaseMs - 600000 + index * 1000,
    ring: index === 1 && changesRing ? replacementRing : ring,
  }));
  for (let index = 0; index < registeredRings.length; index += 1) {
    if (scenario === 'unresolved' && index === 7) continue;
    const at = releaseMs + durations[index]!;
    actions.push({ type: 'arrival', timer: index % 3, at, ring: observedRings[index]! });
    actions.push({
      type: 'arrival',
      timer: index % 3,
      at: at + 7 * 60000,
      ring: observedRings[index]!,
    });
  }
  if (scenario === 'unresolved') {
    actions.push({
      type: 'arrival',
      timer: 1,
      at: releaseMs + 102 * 60000,
      ring: `${raceId}-visiting-bird`,
    });
  }
  if (hasPowerCut) {
    actions.push(
      {
        type: 'power_on',
        timer: 0,
        at: releaseMs + 15 * 60000,
        resetTo: Date.UTC(2000, 0, 1),
      },
      { type: 'clock_check', timer: 0, at: releaseMs + 99 * 60000 },
      {
        type: 'power_on',
        timer: 0,
        at: releaseMs + 100 * 60000,
        resetTo: Date.UTC(2001, 0, 1),
      },
      { type: 'clock_check', timer: 0, at: releaseMs + 180 * 60000 },
    );
  }
  if (combined) {
    actions.push({
      type: 'power_on',
      timer: 2,
      at: releaseMs + 135 * 60000,
      resetTo: Date.UTC(2002, 0, 1),
    });
  }
  if (scenario === 'mixed') {
    actions.push({ type: 'clock_check', timer: 2, at: releaseMs + 181 * 60000 });
  }
  actions.sort((left, right) => left.at - right.at || left.timer - right.timer);
  const offsets = [0, 0, 0];
  const sequences = [0, 0, 0];
  const timerEvents: TimerEvent[] = actions.map((action) => {
    sequences[action.timer] = sequences[action.timer]! + 1;
    if (action.type === 'power_on') offsets[action.timer] = action.at - action.resetTo;
    const base = {
      timer_id: `${raceId}-timer-${action.timer + 1}`,
      seq: sequences[action.timer]!,
      clock: new Date(action.at - offsets[action.timer]!).toISOString(),
    };
    if (action.type === 'arrival') {
      return { ...base, type: 'arrival', race_id: raceId, ring: action.ring };
    }
    if (action.type === 'clock_check') {
      return { ...base, type: 'clock_check', true_time: new Date(action.at).toISOString() };
    }
    return { ...base, type: 'power_on' };
  });
  const finalVisits =
    scenario === 'mixed'
      ? timerEvents.filter((event) => event.type === 'arrival' && event.ring === registeredRings[7])
      : [];
  const heldVisits = new Set<TimerEvent>(finalVisits);
  let events: ProtocolEvent[];
  if (scenario === 'late_delivery' || combined) {
    const immediate =
      scenario === 'mixed'
        ? timerEvents.filter((event) => event.type !== 'clock_check' && !heldVisits.has(event))
        : timerEvents;
    const delayed = shuffled(
      [...immediate, immediate[0]!, immediate[12]!, immediate.at(-1)!],
      random,
    );
    events = [...delayed.slice(0, 4), race, ...delayed.slice(4), race];
    if (scenario === 'mixed') {
      events.push(...timerEvents.filter((event) => event.type === 'clock_check').reverse());
    }
  } else if (scenario === 'power_cut') {
    events = [
      race,
      ...timerEvents.filter((event) => event.type !== 'clock_check'),
      ...timerEvents.filter((event) => event.type === 'clock_check').reverse(),
      timerEvents[0]!,
    ];
  } else {
    events = [race, ...timerEvents];
  }
  if (changesRing) {
    events.push(
      { type: 'ring_replaced', old_ring: intermediateRing, new_ring: replacementRing },
      { type: 'ring_replaced', old_ring: originalRings[1]!, new_ring: intermediateRing },
      { type: 'ring_replaced', old_ring: intermediateRing, new_ring: replacementRing },
    );
  }
  events.push(...finalVisits);
  const expected = registeredRings
    .map((ring, index) => ({
      ring,
      index,
      speed: (distances[index % 3]! * 60000) / durations[index]!,
    }))
    .filter(({ index }) => scenario !== 'unresolved' || index < 7)
    .sort((left, right) => right.speed - left.speed || left.ring.localeCompare(right.ring))
    .map(({ ring, speed }) => ({ ring, speed_m_per_min: Math.round(speed * 100) / 100 }));
  return { events, expected, name: names[scenario] };
}
