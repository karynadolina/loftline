import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildScenario } from '../../src/simulator/scenarios.js';
import { freshState, loadState, saveState } from '../../src/simulator/state.js';

const directories: string[] = [];

async function statePath(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'loftline-simulator-state-'));
  directories.push(directory);
  return join(directory, 'state.json');
}

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe('durable simulator state', () => {
  it('preserves legacy Mixed batches instead of regenerating their pending evidence', async () => {
    const path = await statePath();
    const state = freshState();
    const original = buildScenario({ raceId: 'legacy-mixed', seed: 42, scenario: 'unresolved' });
    state.race_counter = 1;
    state.sent_events = 12;
    state.batch = {
      race_id: 'legacy-mixed',
      name: 'Carpathian Cup 01',
      scenario: 'mixed',
      seed: 42,
      cursor: 12,
      events: original.events,
    };
    await writeFile(path, JSON.stringify(state), 'utf8');
    const restored = await loadState(path);
    expect(restored).toEqual(state);
    expect(restored.batch?.events).not.toEqual(
      buildScenario({ raceId: 'legacy-mixed', seed: 42, scenario: 'mixed' }).events,
    );
    await saveState(path, restored);
    expect(await loadState(path)).toEqual(state);
  });

  it('restores the exact pending event and identity after restart', async () => {
    const path = await statePath();
    const state = freshState();
    const scenario = buildScenario({ raceId: 'pending', seed: 42, scenario: 'mixed' });
    state.race_counter = 1;
    state.sent_events = 8;
    state.batch = {
      race_id: 'pending',
      name: scenario.name,
      seed: 42,
      scenario: 'mixed',
      events: scenario.events,
      cursor: 8,
    };
    await saveState(path, state);
    expect(await loadState(path)).toEqual(state);
    expect((await loadState(path)).batch?.events[8]).toEqual(scenario.events[8]);
    state.batch.cursor = 9;
    await saveState(path, state);
    expect(JSON.parse(await readFile(path, 'utf8')).batch.cursor).toBe(9);
  });

  it('initializes a missing file and never silently resets corrupt state', async () => {
    const path = await statePath();
    expect((await loadState(path)).race_counter).toBe(0);
    await writeFile(path, '{broken', 'utf8');
    await expect(loadState(path)).rejects.toThrow('Cannot read simulator state');
    await writeFile(path, JSON.stringify({ ...freshState(), version: 2 }), 'utf8');
    await expect(loadState(path)).rejects.toThrow('Cannot read simulator state');
  });

  it('rejects an invalid cursor before replacing a valid checkpoint', async () => {
    const path = await statePath();
    const state = freshState();
    await saveState(path, state);
    const original = await readFile(path, 'utf8');
    state.batch = {
      race_id: 'bad',
      name: 'Invalid',
      scenario: 'clean',
      seed: 42,
      events: [],
      cursor: 1,
    };
    await expect(saveState(path, state)).rejects.toThrow('Simulator batch is incompatible');
    expect(await readFile(path, 'utf8')).toBe(original);
  });
});
