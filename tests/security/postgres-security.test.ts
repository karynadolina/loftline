import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app.js';
import { migrate } from '../../src/server/database.js';
import type { ProtocolEvent } from '../../src/shared/contracts.js';

const connectionString = process.env.TEST_DATABASE_URL;

describe.skipIf(!connectionString)('PostgreSQL input isolation', () => {
  const schema = 'security_' + randomUUID().replaceAll('-', '');
  let admin: pg.Pool;
  let pool: pg.Pool;
  let app: Awaited<ReturnType<typeof createApp>>;

  beforeAll(async () => {
    admin = new pg.Pool({ connectionString });
    await admin.query('CREATE SCHEMA "' + schema + '"');
    pool = new pg.Pool({ connectionString, options: '-c search_path=' + schema });
    await migrate(pool);
    app = await createApp({ pool, staticDirectory: false });
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    if (admin) {
      await admin.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE');
      await admin.end();
    }
  });

  async function send(event: ProtocolEvent) {
    const response = await app.inject({ method: 'POST', url: '/events', payload: event });
    expect(response.statusCode).toBe(201);
  }

  it('preserves SQL-shaped identifiers and names as data across ingestion, filtering and updates', async () => {
    const raceId = "race'); DROP TABLE events; --";
    const ring = "bird'; SELECT pg_sleep(30); --";
    const timerId = "timer'; UPDATE simulation_settings SET seed=0; --";
    const name = "name'; DROP TABLE race_settings; --";
    await send({
      type: 'race',
      race_id: raceId,
      release_at: '2026-06-01T07:00:00Z',
      entries: [{ ring, loft_id: 'constructor' }],
      distances_m: { constructor: 60000 },
    });
    await send({
      type: 'arrival',
      timer_id: timerId,
      seq: 1,
      race_id: raceId,
      ring,
      clock: '2026-06-01T08:00:00Z',
    });
    const result = await app.inject('/races/' + encodeURIComponent(raceId) + '/results');
    expect(result.statusCode).toBe(200);
    expect(result.json()).toEqual([{ ring, speed_m_per_min: 1000 }]);
    const renamed = await app.inject({
      method: 'PATCH',
      url: '/api/races/' + encodeURIComponent(raceId),
      payload: { name },
    });
    expect(renamed.statusCode).toBe(200);
    expect(renamed.json().name).toBe(name);
    const racePage = await app.inject('/api/events?race_id=' + encodeURIComponent(raceId));
    expect(racePage.statusCode).toBe(200);
    expect(racePage.json().total).toBe(2);
    const timerPage = await app.inject('/api/events?timer_id=' + encodeURIComponent(timerId));
    expect(timerPage.json().items).toHaveLength(1);
    expect(timerPage.json().items[0].event.timer_id).toBe(timerId);
    const unrelated = await app.inject('/api/events?race_id=' + encodeURIComponent("' OR 1=1 --"));
    expect(unrelated.statusCode).toBe(200);
    expect(unrelated.json().items).toEqual([]);
    const stored = await pool.query('SELECT payload FROM events WHERE race_id = $1 ORDER BY id', [
      raceId,
    ]);
    expect(stored.rows).toHaveLength(2);
    expect(stored.rows[0].payload.distances_m).toEqual({ constructor: 60000 });
    expect((await pool.query('SELECT seed FROM simulation_settings')).rows[0].seed).toBe(42);
  });

  it('keeps formula-like identifiers inert in every exported text identifier column', async () => {
    const raceId = 'csv-security-' + randomUUID();
    const ring = ' =SUM(1,2)';
    const loftId = '\t+1+2';
    const timerId = '@SUM(1,2)';
    const observedRing = '-1+2';
    await send({
      type: 'race',
      race_id: raceId,
      release_at: '2026-06-01T07:00:00Z',
      entries: [{ ring, loft_id: loftId }],
      distances_m: { [loftId]: 60000 },
    });
    await send({ type: 'ring_replaced', old_ring: ring, new_ring: observedRing });
    await send({
      type: 'arrival',
      timer_id: timerId,
      seq: 1,
      race_id: raceId,
      ring: observedRing,
      clock: '2026-06-01T08:00:00Z',
    });
    const response = await app.inject('/api/races/' + encodeURIComponent(raceId) + '/export.csv');
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-disposition']).toBe('attachment; filename="race-results.csv"');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.body).toContain('"\' =SUM(1,2)"');
    expect(response.body).toContain('"\'\t+1+2"');
    expect(response.body).toContain('"\'@SUM(1,2)"');
    expect(response.body).toContain('"\'-1+2"');
    expect(response.body).toContain('"1000.00","60000","3600000"');
  });
});
