import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app.js';
import { migrate } from '../../src/server/database.js';
import { validateEvent } from '../../src/server/validation.js';
import type { ProtocolEvent, RaceEvent } from '../../src/shared/contracts.js';

const connectionString = process.env.TEST_DATABASE_URL;
if (!connectionString)
  throw new Error('Set TEST_DATABASE_URL for isolated PostgreSQL adversarial tests');
const schema = 'adversarial_' + randomUUID().replaceAll('-', '');
const admin = new pg.Pool({ connectionString });
const pool = new pg.Pool({ connectionString, options: '-c search_path=' + schema, max: 12 });
let app: Awaited<ReturnType<typeof createApp>>;
const race: RaceEvent = {
  type: 'race',
  race_id: 'edge-race',
  release_at: '2026-06-01T06:00:00Z',
  entries: [{ ring: 'A', loft_id: 'home' }],
  distances_m: { home: 60000 },
};
const send = (event: ProtocolEvent) =>
  app.inject({ method: 'POST', url: '/events', payload: event });

beforeAll(async () => {
  await admin.query('CREATE SCHEMA "' + schema + '"');
  await migrate(pool);
  app = await createApp({ pool, staticDirectory: false });
  await app.ready();
});

beforeEach(async () => {
  await app.close();
  await pool.query('TRUNCATE events, race_settings RESTART IDENTITY');
  await pool.query('UPDATE event_revision SET revision = 0 WHERE singleton = TRUE');
  app = await createApp({ pool, staticDirectory: false });
  await app.ready();
});

afterAll(async () => {
  await app.close();
  await pool.end();
  await admin.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE');
  await admin.end();
});

describe('adversarial valid-input recovery', () => {
  it('keeps every read model available when a valid correction crosses year 9999', async () => {
    const events: ProtocolEvent[] = [
      { ...race, release_at: '9999-12-31T23:00:00Z' },
      { type: 'power_on', timer_id: 'timer', seq: 1, clock: '0000-01-01T00:00:00Z' },
      {
        type: 'clock_check',
        timer_id: 'timer',
        seq: 2,
        clock: '0000-01-01T00:01:00Z',
        true_time: '9999-12-31T23:30:00Z',
      },
      {
        type: 'arrival',
        timer_id: 'timer',
        seq: 3,
        clock: '0000-01-01T00:31:00Z',
        race_id: race.race_id,
        ring: 'A',
      },
    ];
    for (const event of events) {
      expect(validateEvent(event)).toEqual(event);
      expect((await send(event)).statusCode).toBe(201);
    }
    for (const url of [
      '/api/overview',
      '/api/review',
      '/api/races/edge-race',
      '/races/edge-race/results',
    ])
      expect((await app.inject(url)).statusCode, url).toBe(200);
    expect((await app.inject('/races/edge-race/results')).json()).toEqual([
      { ring: 'A', speed_m_per_min: 1000 },
    ]);
    const result = (await app.inject('/api/races/edge-race')).json().results[0];
    expect(result.arrival_at).toBe('+010000-01-01T00:00:00.000Z');
    await app.close();
    app = await createApp({ pool, staticDirectory: false });
    expect((await app.inject('/api/overview')).statusCode).toBe(200);
  });

  it.each(['界'.repeat(200), '🕊'.repeat(100), '%/?#'.repeat(50)])(
    'serves the full permitted identifier through encoded public and management paths %#',
    async (raceId) => {
      expect((await send({ ...race, race_id: raceId })).statusCode).toBe(201);
      const encoded = encodeURIComponent(raceId);
      expect((await app.inject('/races/' + encoded + '/results')).statusCode).toBe(200);
      expect((await app.inject('/api/races/' + encoded)).json().race.race_id).toBe(raceId);
      expect(
        (
          await app.inject({
            method: 'PATCH',
            url: '/api/races/' + encoded,
            payload: { name: 'Exact identifier' },
          })
        ).statusCode,
      ).toBe(200);
      expect((await app.inject('/api/races/' + encoded + '/export.csv')).statusCode).toBe(200);
    },
  );

  it.each(['/events', '/api/race-registrations'])(
    'retains a numeric prototype-shaped loft key through %s',
    async (url) => {
      const registration: RaceEvent = {
        ...race,
        entries: [{ ring: 'A', loft_id: '__proto__' }],
        distances_m: JSON.parse('{"__proto__":60000}') as Record<string, number>,
      };
      expect(validateEvent(registration)).toEqual(registration);
      expect((await app.inject({ method: 'POST', url, payload: registration })).statusCode).toBe(
        201,
      );
      expect((await send(registration)).statusCode).toBe(200);
      expect(
        (
          await send({
            type: 'arrival',
            timer_id: 'timer',
            seq: 1,
            clock: '2026-06-01T07:00:00Z',
            race_id: race.race_id,
            ring: 'A',
          })
        ).statusCode,
      ).toBe(201);
      expect((await app.inject('/races/edge-race/results')).json()).toEqual([
        { ring: 'A', speed_m_per_min: 1000 },
      ]);
      expect(Object.hasOwn(Object.prototype, 'polluted')).toBe(false);
    },
  );
});
