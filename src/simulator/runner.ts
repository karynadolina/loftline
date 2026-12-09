import { setTimeout as delay } from 'node:timers/promises';
import type { SimulationSettings } from '../shared/contracts.js';
import { acquireCheckpoint } from './ownership.js';
import { buildScenario, isSimulationScenario } from './scenarios.js';
import { loadState, saveState } from './state.js';
import { createTransport } from './transport.js';

export type RunnerOptions = {
  appUrl: string;
  statePath: string;
  signal: AbortSignal;
  fetcher?: typeof fetch;
  log?: (message: string) => void;
  bootstrapDelayMs?: number;
};

export async function runSimulator(options: RunnerOptions): Promise<void> {
  const ownership = await acquireCheckpoint(options.statePath, options.signal);
  try {
    await runOwnedSimulator(options, ownership.statePath);
  } finally {
    await ownership.release();
  }
}

async function runOwnedSimulator(options: RunnerOptions, statePath: string): Promise<void> {
  const log = options.log ?? console.log;
  const state = await loadState(statePath);
  await saveState(statePath, state);
  const request = createTransport({
    baseUrl: options.appUrl,
    signal: options.signal,
    fetcher: options.fetcher,
    onRetry: log,
  });
  await request('/health');
  let settings: SimulationSettings | null = null;
  let refreshSettingsAt = 0;
  let heartbeatAt = 0;
  let sendAt = 0;
  let persistedDelivery = false;

  while (!options.signal.aborted) {
    const now = Date.now();
    if (now >= refreshSettingsAt || settings === null) {
      settings = await request<SimulationSettings>('/api/simulation');
      if (
        typeof settings !== 'object' ||
        settings === null ||
        typeof settings.paused !== 'boolean' ||
        !isSimulationScenario(settings.scenario) ||
        !Number.isInteger(settings.interval_ms) ||
        settings.interval_ms < 100 ||
        settings.interval_ms > 10000 ||
        !Number.isInteger(settings.seed) ||
        settings.seed < 0 ||
        settings.seed > 2147483647
      ) {
        throw new Error('The application returned invalid simulation settings');
      }
      refreshSettingsAt = Date.now() + 1000;
    }
    if (now >= heartbeatAt && (settings.paused || persistedDelivery)) {
      await request('/api/simulation/heartbeat', {
        current_race_id: state.batch?.race_id ?? null,
        sent_events: state.sent_events,
      });
      heartbeatAt = Date.now() + 3000;
    }
    if (settings.paused || now < sendAt) {
      await delay(settings.paused ? 200 : Math.min(200, Math.max(1, sendAt - now)), undefined, {
        signal: options.signal,
      });
      continue;
    }
    if (state.batch === null) {
      state.race_counter += 1;
      const raceId = `${state.run_id}-${String(state.race_counter).padStart(4, '0')}`;
      const effectiveSeed = (settings.seed + state.race_counter - 1) >>> 0;
      const releaseAt = new Date(
        Date.now() - (state.bootstrapped ? 4 * 3600000 : 2 * 86400000),
      ).toISOString();
      const scenario = buildScenario({
        raceId,
        seed: effectiveSeed,
        scenario: settings.scenario,
        identityPrefix: state.run_id,
        replacementsKnown: state.replacements_known,
        releaseAt,
      });
      state.batch = {
        race_id: raceId,
        name: `${scenario.name} ${String(state.race_counter).padStart(2, '0')}`,
        scenario: settings.scenario,
        seed: effectiveSeed,
        events: scenario.events,
        cursor: 0,
      };
      await saveState(statePath, state);
      log(`Starting ${raceId} with scenario ${settings.scenario} and seed ${effectiveSeed}`);
    }
    const batch = state.batch;
    const event = batch.events[batch.cursor];
    if (event !== undefined) {
      await request<void>('/events', event, 'POST', 'ack');
      if (event.type === 'race') {
        await request(
          `/api/race?race_id=${encodeURIComponent(batch.race_id)}`,
          { name: batch.name },
          'PATCH',
        );
      }
      if (event.type === 'ring_replaced') state.replacements_known = true;
      batch.cursor += 1;
      state.sent_events += 1;
      await saveState(statePath, state);
      persistedDelivery = true;
      sendAt =
        Date.now() + (state.bootstrapped ? settings.interval_ms : (options.bootstrapDelayMs ?? 20));
      continue;
    }
    await request(
      `/api/race?race_id=${encodeURIComponent(batch.race_id)}`,
      { closed: true },
      'PATCH',
    );
    log(`Completed ${batch.race_id}: ${batch.events.length} deliveries`);
    state.batch = null;
    state.bootstrapped = true;
    await saveState(statePath, state);
    if (persistedDelivery) {
      await request('/api/simulation/heartbeat', {
        current_race_id: null,
        sent_events: state.sent_events,
      });
      heartbeatAt = Date.now() + 3000;
    }
    sendAt = Date.now() + Math.max(settings.interval_ms, 1000);
  }
}
