import { request as sendHttp } from 'node:http';
import type { AddressInfo } from 'node:net';
import type pg from 'pg';
import { createServer, type ProxyOptions, type ViteDevServer } from 'vite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import configuration from '../../vite.config.js';
import { createApp } from '../../src/server/app.js';
import type { ProtocolEvent } from '../../src/shared/contracts.js';

const event = {
  type: 'arrival',
  timer_id: 'proxy-timer',
  seq: 1,
  race_id: 'proxy-race',
  ring: 'proxy-ring',
  clock: '2026-06-01T08:00:00Z',
} satisfies ProtocolEvent;

function database() {
  const events: ProtocolEvent[] = [];
  const simulation = {
    paused: true,
    scenario: 'clean',
    interval_ms: 1500,
    seed: 42,
    updated_at: new Date('2026-06-01T00:00:00Z'),
    last_seen_at: null,
    current_race_id: null,
    sent_events: '0',
  };
  const query = vi.fn(async (sql: string, values: unknown[] = []) => {
    if (sql.startsWith('INSERT INTO events')) {
      events.push(JSON.parse(String(values[6])) as ProtocolEvent);
      return { rows: [{ id: String(events.length) }], rowCount: 1 };
    }
    if (sql.startsWith('SELECT revision')) return { rows: [{ revision: '0' }], rowCount: 1 };
    if (sql.startsWith('UPDATE simulation_settings')) {
      if (values[0] !== null) simulation.paused = values[0] as boolean;
      if (values[1] !== null) simulation.scenario = values[1] as string;
      if (values[2] !== null) simulation.interval_ms = values[2] as number;
      if (values[3] !== null) simulation.seed = values[3] as number;
      return { rows: [{ ...simulation }], rowCount: 1 };
    }
    if (
      ['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql) ||
      sql.startsWith('SELECT payload_hash') ||
      sql.startsWith('UPDATE event_revision')
    )
      return { rows: [], rowCount: 0 };
    throw new Error('Unexpected fixture query: ' + sql);
  });
  const release = vi.fn();
  const connect = vi.fn(async () => ({ query, release }));
  return {
    pool: { query, connect } as unknown as pg.Pool,
    query,
    connect,
    events,
    simulation,
  };
}

const proxies: ViteDevServer[] = [];
const applications: Awaited<ReturnType<typeof createApp>>[] = [];

afterEach(async () => {
  await Promise.all(proxies.splice(0).map((proxy) => proxy.close()));
  await Promise.all(applications.splice(0).map((app) => app.close()));
});

async function setup() {
  const db = database();
  const app = await createApp({ pool: db.pool, staticDirectory: false });
  applications.push(app);
  await app.listen({ host: '127.0.0.1', port: 0 });
  const targetPort = (app.server.address() as AddressInfo).port;
  const proxy: Record<string, string | ProxyOptions> = Object.fromEntries(
    Object.entries(configuration.server?.proxy ?? {}).map(([path, options]) => {
      const configuredTarget = typeof options === 'string' ? options : options.target;
      if (typeof configuredTarget !== 'string')
        throw new Error('The configured development proxy must provide a string target');
      const target = new URL(configuredTarget);
      target.port = String(targetPort);
      return [
        path,
        typeof options === 'string' ? target.href : { ...options, target: target.href },
      ];
    }),
  );
  const server = await createServer({
    ...configuration,
    configFile: false,
    logLevel: 'silent',
    optimizeDeps: { noDiscovery: true, include: [] },
    server: {
      ...configuration.server,
      host: '127.0.0.1',
      port: 0,
      strictPort: false,
      hmr: false,
      proxy,
    },
  });
  proxies.push(server);
  await server.listen();
  const address = server.httpServer!.address() as AddressInfo;
  return { port: address.port, db };
}

function throughProxy(
  port: number,
  hostname: string,
  method: 'POST' | 'PATCH',
  path: string,
  payload: unknown,
  origin = `http://${hostname}:${port}`,
): Promise<{ status: number; body: unknown }> {
  const body = JSON.stringify(payload);
  return new Promise((resolve, reject) => {
    const outgoing = sendHttp(
      {
        hostname: '127.0.0.1',
        port,
        path,
        method,
        agent: false,
        headers: {
          host: `${hostname}:${port}`,
          origin,
          'sec-fetch-site': 'same-origin',
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(body),
        },
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('error', reject);
        response.on('end', () => {
          try {
            resolve({
              status: response.statusCode ?? 0,
              body: JSON.parse(Buffer.concat(chunks).toString()),
            });
          } catch (error) {
            reject(error);
          }
        });
      },
    );
    outgoing.on('error', reject);
    outgoing.setTimeout(5000, () => outgoing.destroy(new Error('Proxy request timed out')));
    outgoing.end(body);
  });
}

describe('Vite development proxy origin preservation', () => {
  it.each(['localhost', '127.0.0.1'])(
    'accepts same-origin POST and PATCH through the configured proxy at %s',
    async (hostname) => {
      const { port, db } = await setup();
      const accepted = await throughProxy(port, hostname, 'POST', '/events', event);
      expect(accepted.status).toBe(201);
      expect(accepted.body).toEqual({ accepted: true, duplicate: false });
      expect(db.events).toEqual([event]);
      const updated = await throughProxy(port, hostname, 'PATCH', '/api/simulation', { seed: 777 });
      expect(updated.status).toBe(200);
      expect(updated.body).toMatchObject({ seed: 777, paused: true });
      expect(db.simulation.seed).toBe(777);
    },
  );

  it.each([
    { method: 'POST' as const, path: '/events', payload: event },
    { method: 'PATCH' as const, path: '/api/simulation', payload: { seed: 777 } },
  ])('rejects a foreign Origin for $method $path before database access', async (operation) => {
    const { port, db } = await setup();
    const denied = await throughProxy(
      port,
      'localhost',
      operation.method,
      operation.path,
      operation.payload,
      'https://attacker.invalid',
    );
    expect(denied.status).toBe(403);
    expect(denied.body).toMatchObject({ error: 'untrusted_origin' });
    expect(db.query).not.toHaveBeenCalled();
    expect(db.connect).not.toHaveBeenCalled();
    expect(db.events).toEqual([]);
    expect(db.simulation.seed).toBe(42);
  });
});
