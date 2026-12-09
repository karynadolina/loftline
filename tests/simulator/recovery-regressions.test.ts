import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProtocolEvent, RaceEvent } from '../../src/shared/contracts.js';
import { runSimulator } from '../../src/simulator/runner.js';
import { freshState, loadState, saveState } from '../../src/simulator/state.js';
import { PermanentHttpError, createTransport } from '../../src/simulator/transport.js';

const directories: string[] = [];
const servers: Server[] = [];
const settings = { paused: false, scenario: 'clean', seed: 42, interval_ms: 100 };

async function checkpointPath(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'loftline-simulator-regressions-'));
  directories.push(directory);
  return join(directory, 'state.json');
}

async function listen(server: Server): Promise<string> {
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
}

function race(raceId: string): RaceEvent {
  return {
    type: 'race',
    race_id: raceId,
    release_at: '2026-06-01T07:00:00Z',
    entries: [{ ring: 'A', loft_id: 'home' }],
    distances_m: { home: 60000 },
  };
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(async (server) => {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }),
  );
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe('successful protocol acknowledgment handling', () => {
  it.each([
    [200, 'Accepted'],
    [201, '<accepted>stored</accepted>'],
    [202, '{not a JSON response'],
    [204, null],
  ] as const)(
    'accepts HTTP %i without requiring an event response schema',
    async (status, body) => {
      const sleep = vi.fn(async () => {
        throw new Error('An accepted event must not be retried');
      });
      const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(body, { status }));
      const request = createTransport({
        baseUrl: 'http://localhost:3000',
        signal: new AbortController().signal,
        fetcher,
        sleep,
      });
      await expect(
        request<void>('/events', race('accepted'), 'POST', 'ack'),
      ).resolves.toBeUndefined();
      expect(fetcher).toHaveBeenCalledOnce();
      expect(sleep).not.toHaveBeenCalled();
    },
  );

  it('cancels an unused acknowledgment body without buffering or waiting for its end', async () => {
    const cancel = vi.fn();
    const request = createTransport({
      baseUrl: 'http://localhost:3000',
      signal: new AbortController().signal,
      fetcher: async () =>
        new Response(new ReadableStream<Uint8Array>({ cancel }), { status: 201 }),
    });
    await expect(request<void>('/events', race('stream'), 'POST', 'ack')).resolves.toBeUndefined();
    expect(cancel).toHaveBeenCalledOnce();
  });
});

describe('exact replay routing and operational freshness', () => {
  it.each([
    [0, 100],
    [2147483647, 10000],
  ])('accepts a valid boundary seed %i and delivery interval %i', async (seed, interval) => {
    const path = await checkpointPath();
    const shutdown = new AbortController();
    const fetcher: typeof fetch = async (url) => {
      const pathname = new URL(String(url)).pathname;
      if (pathname === '/api/simulation')
        return Response.json({ ...settings, scenario: 'mixed', seed, interval_ms: interval });
      if (pathname === '/events') {
        shutdown.abort(new Error('First delivery acknowledged'));
        return new Response(null, { status: 204 });
      }
      return Response.json({});
    };
    await runSimulator({
      appUrl: 'http://localhost:3000',
      statePath: path,
      signal: shutdown.signal,
      fetcher,
      log: () => undefined,
      bootstrapDelayMs: 0,
    });
    const saved = await loadState(path);
    expect(saved.batch?.seed).toBe(seed);
    expect(saved.batch?.scenario).toBe('mixed');
    expect(saved.batch?.cursor).toBe(1);
    expect(saved.sent_events).toBe(1);
  });

  it.each(['.', '..', 'literal%2Fvalue', 'path/value', 'control\nvalue'])(
    'renames and closes a restored race with its exact identifier: %s',
    async (raceId) => {
      const path = await checkpointPath();
      const state = freshState();
      state.race_counter = 1;
      state.batch = {
        race_id: raceId,
        name: 'Restored identifier',
        scenario: 'clean',
        seed: 42,
        cursor: 0,
        events: [race(raceId)],
      };
      await saveState(path, state);
      const shutdown = new AbortController();
      const updates: Array<{ raceId: string | null; body: unknown }> = [];
      const accepted: ProtocolEvent[] = [];
      const heartbeats: Array<{ current_race_id: string | null; sent_events: number }> = [];
      const server = createServer(async (request, response) => {
        const chunks: Buffer[] = [];
        for await (const chunk of request) chunks.push(chunk as Buffer);
        const content = Buffer.concat(chunks).toString('utf8');
        const body: unknown = content ? JSON.parse(content) : null;
        const url = new URL(request.url!, 'http://localhost');
        response.setHeader('Content-Type', 'application/json');
        if (url.pathname === '/api/simulation') {
          response.end(JSON.stringify(settings));
        } else if (url.pathname === '/events') {
          accepted.push(body as ProtocolEvent);
          response.writeHead(201, { 'Content-Type': 'text/plain' });
          response.end('Accepted');
        } else if (request.method === 'PATCH' && url.pathname === '/api/race') {
          updates.push({ raceId: url.searchParams.get('race_id'), body });
          response.end('{}');
        } else if (url.pathname === '/api/simulation/heartbeat') {
          const heartbeat = body as (typeof heartbeats)[number];
          heartbeats.push(heartbeat);
          response.end('{}');
          if (heartbeat.current_race_id === null && heartbeat.sent_events === 1)
            shutdown.abort(new Error('Completed restored race'));
        } else if (request.method === 'PATCH') {
          response.writeHead(404);
          response.end('{"error":"wrong_route"}');
        } else {
          response.end('{}');
        }
      });
      const baseUrl = await listen(server);
      const deadline = setTimeout(() => shutdown.abort(new Error('Replay did not complete')), 3000);
      try {
        await runSimulator({
          appUrl: baseUrl,
          statePath: path,
          signal: shutdown.signal,
          log: () => undefined,
          bootstrapDelayMs: 0,
        }).catch((error: unknown) => {
          if (!shutdown.signal.aborted) throw error;
        });
      } finally {
        clearTimeout(deadline);
      }
      expect(accepted).toEqual([race(raceId)]);
      expect(updates).toEqual([
        { raceId, body: { name: 'Restored identifier' } },
        { raceId, body: { closed: true } },
      ]);
      expect(heartbeats.length).toBeGreaterThan(0);
      expect(heartbeats.every(({ sent_events }) => sent_events === 1)).toBe(true);
      const restored = await loadState(path);
      expect(restored.batch).toBeNull();
      expect(restored.sent_events).toBe(1);
    },
  );

  it('does not renew a running heartbeat when repeated process starts cannot deliver the pending event', async () => {
    const path = await checkpointPath();
    const heartbeats: unknown[] = [];
    const attempts: string[] = [];
    const fetcher: typeof fetch = async (url, init) => {
      const pathname = new URL(String(url)).pathname;
      if (pathname === '/api/simulation') return Response.json(settings);
      if (pathname === '/api/simulation/heartbeat') heartbeats.push(JSON.parse(String(init?.body)));
      if (pathname === '/events') {
        attempts.push(String(init?.body));
        return new Response('Conflicting event', { status: 409 });
      }
      return Response.json({});
    };
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await expect(
        runSimulator({
          appUrl: 'http://localhost:3000',
          statePath: path,
          signal: new AbortController().signal,
          fetcher,
          log: () => undefined,
          bootstrapDelayMs: 0,
        }),
      ).rejects.toBeInstanceOf(PermanentHttpError);
    }
    expect(attempts).toHaveLength(2);
    expect(attempts[1]).toBe(attempts[0]);
    expect(heartbeats).toEqual([]);
    const saved = await loadState(path);
    expect(saved.batch?.cursor).toBe(0);
    expect(saved.sent_events).toBe(0);
  });
});

describe('checkpoint semantic integrity', () => {
  it.each(['race', 'arrival'] as const)(
    'rejects a %s belonging to another race before startup makes any HTTP request',
    async (type) => {
      const path = await checkpointPath();
      const state = freshState();
      await saveState(path, state);
      const previous = await readFile(path, 'utf8');
      state.race_counter = 1;
      state.batch = {
        race_id: 'expected',
        name: 'Mismatched race',
        scenario: 'clean',
        seed: 42,
        cursor: 0,
        events: [
          type === 'race'
            ? race('different')
            : {
                type: 'arrival',
                race_id: 'different',
                timer_id: 'timer',
                seq: 1,
                ring: 'A',
                clock: '2026-06-01T08:00:00Z',
              },
        ],
      };
      await expect(saveState(path, state)).rejects.toThrow('different race');
      expect(await readFile(path, 'utf8')).toBe(previous);
      await writeFile(path, JSON.stringify(state));
      const fetcher = vi.fn<typeof fetch>();
      await expect(
        runSimulator({
          appUrl: 'http://localhost:3000',
          statePath: path,
          signal: new AbortController().signal,
          fetcher,
          log: () => undefined,
        }),
      ).rejects.toThrow('Cannot read simulator state');
      expect(fetcher).not.toHaveBeenCalled();
    },
  );

  it('rejects conflicting sequence payloads but preserves identical canonical retries in their original order', async () => {
    const path = await checkpointPath();
    const state = freshState();
    const original: ProtocolEvent = {
      type: 'arrival',
      race_id: 'retry',
      timer_id: 'timer',
      seq: 1,
      ring: 'A',
      clock: '2026-06-01T08:00:00Z',
    };
    state.race_counter = 1;
    state.batch = {
      race_id: 'retry',
      name: 'Identical retries',
      scenario: 'clean',
      seed: 42,
      cursor: 0,
      events: [race('retry'), original, { ...original, clock: '2026-06-01T08:00:00.000+00:00' }],
    };
    await saveState(path, state);
    expect(await loadState(path)).toEqual(state);
    const previous = await readFile(path, 'utf8');
    state.batch.events.push({ ...original, clock: '2026-06-01T09:00:00Z' });
    await expect(saveState(path, state)).rejects.toThrow('Conflicting payloads');
    expect(await readFile(path, 'utf8')).toBe(previous);
    await writeFile(path, JSON.stringify(state));
    await expect(loadState(path)).rejects.toThrow('Cannot read simulator state');
  });
});
