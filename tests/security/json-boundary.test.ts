import type pg from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/server/app.js';
import { validateEvent } from '../../src/server/validation.js';
import type { RaceEvent } from '../../src/shared/contracts.js';

const applications: Awaited<ReturnType<typeof createApp>>[] = [];

function registration(loft = '__proto__'): RaceEvent {
  return {
    type: 'race',
    race_id: 'opaque-loft',
    release_at: '2026-06-01T07:00:00Z',
    entries: [{ ring: 'A', loft_id: loft }],
    distances_m: Object.fromEntries([[loft, 60000]]),
  };
}

async function setup() {
  const query = vi.fn(async (sql: string, _values?: unknown[]) => {
    if (sql.includes('event_revision') && sql.startsWith('SELECT'))
      return { rows: [{ revision: '0' }], rowCount: 1 };
    if (sql.startsWith('INSERT INTO events')) return { rows: [{ id: '1' }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  });
  const connect = vi.fn(async () => ({ query, release: vi.fn() }));
  const app = await createApp({ pool: { connect } as unknown as pg.Pool, staticDirectory: false });
  applications.push(app);
  return { app, query, connect };
}

afterEach(async () => {
  await Promise.all(applications.splice(0).map((app) => app.close()));
});

describe('opaque loft keys at the JSON boundary', () => {
  it.each(['__proto__', 'constructor', 'prototype', 'toString'])(
    'retains a positive numeric distance under the exact loft key %s',
    async (loft) => {
      const { app, query } = await setup();
      const event = registration(loft);
      expect(validateEvent(event)).toEqual(event);
      for (const url of ['/events', '/api/race-registrations']) {
        const response = await app.inject({
          method: 'POST',
          url,
          headers: { 'content-type': 'application/json' },
          payload: JSON.stringify(event),
        });
        expect(response.statusCode, response.body).toBe(201);
      }
      const inserts = query.mock.calls.filter(([sql]) => sql.startsWith('INSERT INTO events'));
      expect(inserts).toHaveLength(2);
      for (const [, values] of inserts) {
        const saved = JSON.parse(String(values?.[6])) as RaceEvent;
        expect(Object.hasOwn(saved.distances_m, loft)).toBe(true);
        expect(saved.distances_m[loft]).toBe(60000);
        expect(Object.getPrototypeOf(saved.distances_m)).toBe(Object.prototype);
      }
      expect(Object.hasOwn(Object.prototype, 'polluted')).toBe(false);
    },
  );

  it('preserves an escaped numeric loft key without changing its identity', async () => {
    const { app } = await setup();
    const payload = JSON.stringify(registration()).replaceAll('__proto__', '\\u005f\\u005fproto__');
    const response = await app.inject({
      method: 'POST',
      url: '/events',
      headers: { 'content-type': 'application/json; charset=utf-8' },
      payload,
    });
    expect(response.statusCode, response.body).toBe(201);
  });

  it.each([
    [
      'object distance',
      { ...registration(), distances_m: JSON.parse('{"__proto__":{"polluted":true}}') },
    ],
    ['negative distance', { ...registration(), distances_m: JSON.parse('{"__proto__":-1}') }],
    ['root prototype', { ...registration(), ...JSON.parse('{"__proto__":{"polluted":true}}') }],
    [
      'entry prototype',
      {
        ...registration(),
        entries: [
          { ring: 'A', loft_id: '__proto__', ...JSON.parse('{"__proto__":{"polluted":true}}') },
        ],
      },
    ],
    ['root constructor', { ...registration(), constructor: { prototype: { polluted: true } } }],
    [
      'nested constructor',
      {
        ...registration(),
        distances_m: {
          ...registration().distances_m,
          constructor: { prototype: { polluted: true } },
        },
      },
    ],
  ])('rejects %s even when a numeric prototype-shaped loft key is present', async (_, event) => {
    const { app, connect } = await setup();
    for (const url of ['/events', '/api/race-registrations']) {
      const response = await app.inject({
        method: 'POST',
        url,
        headers: { 'content-type': 'application/json' },
        payload: JSON.stringify(event),
      });
      expect(response.statusCode, response.body).toBe(400);
    }
    expect(connect).not.toHaveBeenCalled();
    expect(Object.hasOwn(Object.prototype, 'polluted')).toBe(false);
  });
});
