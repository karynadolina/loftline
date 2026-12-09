import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runSimulator } from '../../src/simulator/runner.js';
import { freshState, loadState, saveState } from '../../src/simulator/state.js';
import { PermanentHttpError } from '../../src/simulator/transport.js';

const directories: string[] = [];
const settings = { paused: false, scenario: 'clean', seed: 42, interval_ms: 100 };

async function checkpointPath(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'loftline-simulator-runner-'));
  directories.push(directory);
  return join(directory, 'state.json');
}

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe('simulator process recovery', () => {
  it.each([
    ['an unknown scenario', { ...settings, scenario: 'unknown' }],
    ['an inherited object property as a scenario', { ...settings, scenario: 'toString' }],
    ['a non-boolean pause state', { ...settings, paused: 'false' }],
    ['a negative seed', { ...settings, seed: -1 }],
    ['an overflowing settings seed', { ...settings, seed: 2147483648 }],
    ['a fractional delivery interval', { ...settings, interval_ms: 100.5 }],
    ['an out-of-range delivery interval', { ...settings, interval_ms: 10001 }],
    ['a null settings response', null],
  ])('rejects %s before creating a batch or sending telemetry', async (_description, invalid) => {
    const statePath = await checkpointPath();
    const paths: string[] = [];
    const fetcher: typeof fetch = async (url) => {
      const path = new URL(String(url)).pathname;
      paths.push(path);
      return Response.json(path === '/api/simulation' ? invalid : { accepted: true });
    };
    await expect(
      runSimulator({
        appUrl: 'http://localhost:3000',
        statePath,
        signal: new AbortController().signal,
        fetcher,
        log: () => undefined,
      }),
    ).rejects.toThrow('invalid simulation settings');
    expect(paths).toEqual(['/health', '/api/simulation']);
    const saved = await loadState(statePath);
    expect(saved.batch).toBeNull();
    expect(saved.race_counter).toBe(0);
    expect(saved.sent_events).toBe(0);
  });

  it('replays an accepted event after its acknowledgment is lost without advancing its checkpoint', async () => {
    const statePath = await checkpointPath();
    const state = freshState();
    state.race_counter = 1;
    state.batch = {
      race_id: 'lost-acknowledgment',
      name: 'Lost acknowledgment recovery',
      scenario: 'clean',
      seed: 42,
      cursor: 0,
      events: [
        {
          type: 'arrival',
          race_id: 'lost-acknowledgment',
          timer_id: 'lost-acknowledgment-timer',
          seq: 1,
          ring: 'lost-acknowledgment-bird',
          clock: '2026-06-01T08:00:00Z',
        },
      ],
    };
    await saveState(statePath, state);
    const accepted = new Set<string>();
    const attempts: string[] = [];
    const firstShutdown = new AbortController();
    const firstFetcher: typeof fetch = async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path === '/api/simulation') return Response.json(settings);
      if (path === '/events') {
        const payload = String(init?.body);
        attempts.push(payload);
        accepted.add(payload);
        firstShutdown.abort(new Error('Delivery connection was lost'));
        throw new TypeError('Acknowledgment connection reset');
      }
      return Response.json({ accepted: true });
    };
    await expect(
      runSimulator({
        appUrl: 'http://localhost:3000',
        statePath,
        signal: firstShutdown.signal,
        fetcher: firstFetcher,
        log: () => undefined,
        bootstrapDelayMs: 0,
      }),
    ).rejects.toThrow('Acknowledgment connection reset');
    expect(await loadState(statePath)).toEqual(state);
    expect(accepted.size).toBe(1);
    const resumedShutdown = new AbortController();
    let duplicateAcknowledged = false;
    const resumedFetcher: typeof fetch = async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path === '/api/simulation') return Response.json(settings);
      if (path === '/events') {
        const payload = String(init?.body);
        attempts.push(payload);
        duplicateAcknowledged = accepted.has(payload);
        accepted.add(payload);
        resumedShutdown.abort(new Error('Accepted retry observed'));
        return Response.json({ accepted: true, duplicate: duplicateAcknowledged });
      }
      return Response.json({ accepted: true });
    };
    await runSimulator({
      appUrl: 'http://localhost:3000',
      statePath,
      signal: resumedShutdown.signal,
      fetcher: resumedFetcher,
      log: () => undefined,
      bootstrapDelayMs: 0,
    });
    expect(attempts).toHaveLength(2);
    expect(attempts[1]).toBe(attempts[0]);
    expect(duplicateAcknowledged).toBe(true);
    expect(accepted.size).toBe(1);
    const resumed = await loadState(statePath);
    expect(resumed.batch?.cursor).toBe(1);
    expect(resumed.sent_events).toBe(1);
  });

  it('resumes the rejected event without advancing the durable cursor', async () => {
    const statePath = await checkpointPath();
    const firstAttempt: string[] = [];
    const failingFetcher: typeof fetch = async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path === '/api/simulation') return Response.json(settings);
      if (path === '/events') {
        firstAttempt.push(String(init?.body));
        if (firstAttempt.length === 2) return new Response('Rejected fixture', { status: 400 });
      }
      return Response.json({ accepted: true });
    };
    await expect(
      runSimulator({
        appUrl: 'http://localhost:3000',
        statePath,
        signal: new AbortController().signal,
        fetcher: failingFetcher,
        log: () => undefined,
        bootstrapDelayMs: 0,
      }),
    ).rejects.toBeInstanceOf(PermanentHttpError);
    const saved = await loadState(statePath);
    expect(saved.sent_events).toBe(1);
    expect(saved.batch?.cursor).toBe(1);
    const shutdown = new AbortController();
    const replay: string[] = [];
    const recoveringFetcher: typeof fetch = async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path === '/api/simulation') return Response.json(settings);
      if (path === '/events') {
        replay.push(String(init?.body));
        shutdown.abort(new Error('Recovery observed'));
      }
      return Response.json({ accepted: true });
    };
    await runSimulator({
      appUrl: 'http://localhost:3000',
      statePath,
      signal: shutdown.signal,
      fetcher: recoveringFetcher,
      log: () => undefined,
      bootstrapDelayMs: 0,
    });
    expect(replay).toEqual([firstAttempt[1]]);
    const resumed = await loadState(statePath);
    expect(resumed.run_id).toBe(saved.run_id);
    expect(resumed.sent_events).toBe(2);
    expect(resumed.batch?.cursor).toBe(2);
  });

  it('sends heartbeats while paused without creating or sending a race', async () => {
    const statePath = await checkpointPath();
    const shutdown = new AbortController();
    const paths: string[] = [];
    const fetcher: typeof fetch = async (url) => {
      const path = new URL(String(url)).pathname;
      paths.push(path);
      if (path === '/api/simulation') return Response.json({ ...settings, paused: true });
      if (path === '/api/simulation/heartbeat') shutdown.abort(new Error('Heartbeat observed'));
      return Response.json({ accepted: true });
    };
    await expect(
      runSimulator({
        appUrl: 'http://localhost:3000',
        statePath,
        signal: shutdown.signal,
        fetcher,
        log: () => undefined,
      }),
    ).rejects.toThrow();
    expect(paths).toEqual(['/health', '/api/simulation', '/api/simulation/heartbeat']);
    expect((await loadState(statePath)).batch).toBeNull();
    expect((await loadState(statePath)).race_counter).toBe(0);
  });
});
