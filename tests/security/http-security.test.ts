import type pg from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/server/app.js';

const event = {
  type: 'arrival',
  timer_id: 'security-timer',
  seq: 1,
  race_id: 'security-race',
  ring: 'security-ring',
  clock: '2026-06-01T08:00:00Z',
};

function database() {
  const query = vi.fn(async (sql: string, _values?: unknown[]) => {
    if (sql.startsWith('INSERT INTO events')) return { rows: [{ id: '1' }], rowCount: 1 };
    if (sql.includes('simulation_settings'))
      return {
        rows: [
          {
            paused: true,
            scenario: 'clean',
            interval_ms: 1500,
            seed: 42,
            updated_at: new Date('2026-06-01T00:00:00Z'),
            last_seen_at: null,
            current_race_id: null,
            sent_events: '0',
          },
        ],
        rowCount: 1,
      };
    return { rows: [], rowCount: 0 };
  });
  const release = vi.fn();
  const connect = vi.fn(async () => ({ query, release }));
  return { pool: { query, connect } as unknown as pg.Pool, query, connect, release };
}

const applications: Awaited<ReturnType<typeof createApp>>[] = [];

async function setup() {
  const db = database();
  const app = await createApp({ pool: db.pool, staticDirectory: false });
  applications.push(app);
  return { app, db };
}

afterEach(async () => {
  await Promise.all(applications.splice(0).map((app) => app.close()));
});

describe('local HTTP trust boundary', () => {
  it.each([
    'attacker.invalid:3000',
    'localhost.attacker.invalid:3000',
    '127.0.0.1.attacker.invalid',
  ])('rejects an untrusted Host before reading local data: %s', async (host) => {
    const { app, db } = await setup();
    const response = await app.inject({ url: '/api/simulation', headers: { host } });
    expect(response.statusCode).toBe(403);
    expect(db.query).not.toHaveBeenCalled();
    expect(db.connect).not.toHaveBeenCalled();
  });

  it('rejects same-origin-looking DNS rebinding writes before accepting an event', async () => {
    const { app, db } = await setup();
    const response = await app.inject({
      method: 'POST',
      url: '/events',
      headers: {
        host: 'attacker.invalid:3000',
        origin: 'http://attacker.invalid:3000',
        'sec-fetch-site': 'same-origin',
      },
      payload: event,
    });
    expect(response.statusCode).toBe(403);
    expect(db.connect).not.toHaveBeenCalled();
  });

  it.each([
    'localhost@attacker.invalid',
    'localhost/attacker.invalid',
    'localhost\\attacker.invalid',
    'localhost:3000:4000',
    'localhost:3000 ',
    '[::1]attacker.invalid',
  ])('rejects a malformed authority: %s', async (host) => {
    const { app, db } = await setup();
    const response = await app.inject({ url: '/api/simulation', headers: { host } });
    expect(response.statusCode).toBe(403);
    expect(db.query).not.toHaveBeenCalled();
  });

  it('does not trust forwarded host or protocol headers from a direct client', async () => {
    const { app, db } = await setup();
    const response = await app.inject({
      method: 'POST',
      url: '/events',
      headers: {
        host: 'attacker.invalid:3000',
        'x-forwarded-host': 'localhost:3000',
        'x-forwarded-proto': 'http',
        forwarded: 'host=localhost:3000;proto=http',
        origin: 'http://localhost:3000',
      },
      payload: event,
    });
    expect(response.statusCode).toBe(403);
    expect(db.connect).not.toHaveBeenCalled();
  });

  it.each([
    'https://attacker.invalid',
    'http://localhost.attacker.invalid:3000',
    'http://localhost:3001',
    'http://localhost:3000@attacker.invalid',
    'null',
    'http://localhost:3000/extra',
  ])('rejects a foreign or opaque browser origin: %s', async (origin) => {
    const { app, db } = await setup();
    const response = await app.inject({
      method: 'POST',
      url: '/events',
      headers: { host: 'localhost:3000', origin },
      payload: event,
    });
    expect(response.statusCode).toBe(403);
    expect(db.connect).not.toHaveBeenCalled();
  });

  it.each(['cross-site', 'same-site'])(
    'rejects an explicitly %s browser mutation without an Origin header',
    async (site) => {
      const { app, db } = await setup();
      const response = await app.inject({
        method: 'PATCH',
        url: '/api/simulation',
        headers: { host: 'localhost:3000', 'sec-fetch-site': site },
        payload: { paused: true },
      });
      expect(response.statusCode).toBe(403);
      expect(db.query).not.toHaveBeenCalled();
    },
  );

  it.each(['localhost:3000', '127.0.0.1:3000', '[::1]:3000', 'app:3000'])(
    'preserves plain HTTP protocol clients without browser headers at %s',
    async (host) => {
      const { app, db } = await setup();
      const response = await app.inject({
        method: 'POST',
        url: '/events',
        headers: { host },
        payload: event,
      });
      expect(response.statusCode).toBe(201);
      expect(response.json()).toEqual({ accepted: true, duplicate: false });
      expect(db.release).toHaveBeenCalledOnce();
    },
  );

  it.each(['localhost:3000', 'localhost:5173', '127.0.0.1:5173', '[::1]:3000'])(
    'accepts a direct request with matching Host and Origin at %s',
    async (host) => {
      const { app } = await setup();
      const response = await app.inject({
        method: 'POST',
        url: '/events',
        headers: { host, origin: `http://${host}`, 'sec-fetch-site': 'same-origin' },
        payload: event,
      });
      expect(response.statusCode).toBe(201);
    },
  );

  it.each([
    { allowedHosts: [] },
    { allowedHosts: ['*'] },
    { allowedHosts: ['*.localhost'] },
    { allowedHosts: ['http://localhost'] },
    { allowedHosts: ['localhost:3000'] },
    { allowedHosts: [''] },
    { allowedHosts: [' localhost'] },
    { allowedHosts: ['localhost/path'] },
  ])(
    'fails closed on invalid allowed-host configuration: $allowedHosts',
    async ({ allowedHosts }) => {
      await expect(
        createApp({ pool: database().pool, staticDirectory: false, allowedHosts }),
      ).rejects.toThrow();
    },
  );

  it('allows only exact explicitly configured hostnames', async () => {
    const app = await createApp({
      pool: database().pool,
      staticDirectory: false,
      allowedHosts: ['club.internal'],
    });
    applications.push(app);
    const accepted = await app.inject({
      method: 'POST',
      url: '/events',
      headers: { host: 'club.internal:3000', origin: 'http://club.internal:3000' },
      payload: event,
    });
    expect(accepted.statusCode).toBe(201);
    for (const host of [
      'localhost:3000',
      'sub.club.internal:3000',
      'club.internal.attacker.invalid',
    ]) {
      const denied = await app.inject({ url: '/api/simulation', headers: { host } });
      expect(denied.statusCode).toBe(403);
    }
  });
});

describe('hostile HTTP payloads', () => {
  it.each([
    'text/plain',
    'application/x-www-form-urlencoded',
    'multipart/form-data; boundary=test',
  ])('does not accept a JSON mutation disguised as a simple request: %s', async (contentType) => {
    const { app, db } = await setup();
    const response = await app.inject({
      method: 'POST',
      url: '/events',
      headers: { 'content-type': contentType },
      payload: JSON.stringify(event),
    });
    expect([400, 415]).toContain(response.statusCode);
    expect(db.connect).not.toHaveBeenCalled();
  });

  it.each([
    '{"__proto__":{"polluted":true}}',
    '{"constructor":{"prototype":{"polluted":true}}}',
    '{"nested":{"\\u005f\\u005fproto__":{"polluted":true}}}',
  ])('rejects prototype poisoning before persistence: %s', async (payload) => {
    const { app, db } = await setup();
    const response = await app.inject({
      method: 'POST',
      url: '/events',
      headers: { 'content-type': 'application/json' },
      payload,
    });
    expect(response.statusCode).toBe(400);
    expect(db.connect).not.toHaveBeenCalled();
    expect(Object.hasOwn(Object.prototype, 'polluted')).toBe(false);
  });

  it('rejects oversized bodies before obtaining a database connection', async () => {
    const { app, db } = await setup();
    const response = await app.inject({
      method: 'POST',
      url: '/events',
      payload: { ...event, ring: 'x'.repeat(2 * 1024 * 1024) },
    });
    expect(response.statusCode).toBe(413);
    expect(db.connect).not.toHaveBeenCalled();
  });

  it('bounds validation error output for a full invalid entry batch', async () => {
    const { app, db } = await setup();
    const response = await app.inject({
      method: 'POST',
      url: '/events',
      payload: {
        type: 'race',
        race_id: 'invalid-batch',
        release_at: '2026-06-01T07:00:00Z',
        entries: Array(10000).fill(null),
        distances_m: {},
      },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().details.length).toBeLessThanOrEqual(50);
    expect(Buffer.byteLength(response.body)).toBeLessThan(16384);
    expect(db.connect).not.toHaveBeenCalled();
  });

  it('does not reflect an oversized unknown JSON key into the error response', async () => {
    const { app, db } = await setup();
    const response = await app.inject({
      method: 'POST',
      url: '/events',
      payload: { ...event, ['x'.repeat(200000)]: true },
    });
    expect(response.statusCode).toBe(400);
    expect(Buffer.byteLength(response.body)).toBeLessThan(1024);
    expect(response.body).not.toContain('x'.repeat(201));
    expect(db.connect).not.toHaveBeenCalled();
  });

  it('rejects distance maps larger than the maximum number of entries', async () => {
    const { app, db } = await setup();
    const response = await app.inject({
      method: 'POST',
      url: '/events',
      payload: {
        type: 'race',
        race_id: 'oversized-distances',
        release_at: '2026-06-01T07:00:00Z',
        entries: [],
        distances_m: Object.fromEntries(
          Array.from({ length: 10001 }, (_, index) => [`loft-${index}`, 1000]),
        ),
      },
    });
    expect(response.statusCode).toBe(400);
    expect(db.connect).not.toHaveBeenCalled();
  });

  it('does not expose database credentials or SQL details on a storage failure', async () => {
    const { app, db } = await setup();
    db.connect.mockRejectedValueOnce(
      new Error('password=private-database-secret SELECT payload FROM events'),
    );
    const response = await app.inject({ method: 'POST', url: '/events', payload: event });
    expect(response.statusCode).toBe(503);
    expect(response.json().error).toBe('service_unavailable');
    expect(response.body).not.toContain('private-database-secret');
    expect(response.body).not.toContain('SELECT');
    expect(response.body).not.toContain('stack');
  });
});
