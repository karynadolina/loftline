import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app.js';
import { migrate } from '../../src/server/database.js';
import type { ProtocolEvent, RaceEvent } from '../../src/shared/contracts.js';
import { buildScenario } from '../../src/simulator/scenarios.js';

const connectionString = process.env.TEST_DATABASE_URL;
if (!connectionString)
  throw new Error(
    'Set TEST_DATABASE_URL to a PostgreSQL connection string. Tests create and remove an isolated schema.',
  );
const schema = 'test_' + randomUUID().replaceAll('-', '');
const admin = new pg.Pool({ connectionString });
const pool = new pg.Pool({ connectionString, options: '-c search_path=' + schema, max: 12 });
let app: Awaited<ReturnType<typeof createApp>>;

const race: RaceEvent = {
  type: 'race',
  race_id: 'club-final',
  release_at: '2026-06-01T06:00:00Z',
  entries: [
    { ring: 'A', loft_id: 'west' },
    { ring: 'B-old', loft_id: 'east' },
  ],
  distances_m: { west: 60000, east: 120000 },
};
const send = (payload: unknown) =>
  app.inject({ method: 'POST', url: '/events', payload: payload as Record<string, unknown> });

beforeAll(async () => {
  await admin.query('CREATE SCHEMA "' + schema + '"');
  await migrate(pool);
  app = await createApp({ pool, staticDirectory: false });
  await app.ready();
});

beforeEach(async () => {
  await pool.query('TRUNCATE events, race_settings RESTART IDENTITY');
  await pool.query(
    "UPDATE simulation_settings SET paused = FALSE, scenario = 'mixed', interval_ms = 1500, seed = 42, current_race_id = NULL, last_seen_at = NULL, sent_events = 0",
  );
  await app.close();
  app = await createApp({ pool, staticDirectory: false });
  await app.ready();
});

afterAll(async () => {
  await app?.close();
  await pool.end();
  await admin.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE');
  await admin.end();
});

describe('persistent protocol API', () => {
  it('returns an exact public result array after late race, calibration, aliases and repeated visits', async () => {
    const events: ProtocolEvent[] = [
      {
        type: 'arrival',
        timer_id: 'east-timer',
        seq: 2,
        race_id: race.race_id,
        ring: 'B-new',
        clock: '2026-01-01T00:40:00Z',
      },
      {
        type: 'arrival',
        timer_id: 'west-timer',
        seq: 3,
        race_id: race.race_id,
        ring: 'A',
        clock: '2026-06-01T07:30:00Z',
      },
      race,
      { type: 'power_on', timer_id: 'east-timer', seq: 1, clock: '2026-01-01T00:00:00Z' },
      {
        type: 'arrival',
        timer_id: 'west-timer',
        seq: 1,
        race_id: race.race_id,
        ring: 'A',
        clock: '2026-06-01T05:00:00Z',
      },
      {
        type: 'arrival',
        timer_id: 'west-timer',
        seq: 2,
        race_id: race.race_id,
        ring: 'A',
        clock: '2026-06-01T07:00:00Z',
      },
      { type: 'ring_replaced', old_ring: 'B-middle', new_ring: 'B-new' },
      {
        type: 'clock_check',
        timer_id: 'east-timer',
        seq: 4,
        clock: '2026-01-01T01:10:00Z',
        true_time: '2026-06-01T08:00:00Z',
      },
      { type: 'ring_replaced', old_ring: 'B-old', new_ring: 'B-middle' },
      {
        type: 'arrival',
        timer_id: 'east-timer',
        seq: 3,
        race_id: race.race_id,
        ring: 'B-new',
        clock: '2026-01-01T00:50:00Z',
      },
    ];
    for (const event of events) expect((await send(event)).statusCode).toBe(201);
    expect((await send(events[0])).json()).toEqual({ accepted: true, duplicate: true });
    const response = await app.inject('/races/club-final/results');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual([
      { ring: 'B-old', speed_m_per_min: 1333.33 },
      { ring: 'A', speed_m_per_min: 1000 },
    ]);
    const detail = (await app.inject('/api/races/club-final')).json();
    expect(detail.results[0].observed_ring).toBe('B-new');
    expect(detail.results[0].arrival_at).toBe('2026-06-01T07:30:00.000Z');
    expect(
      detail.arrivals.some((arrival: { status: string }) => arrival.status === 'before_release'),
    ).toBe(true);
  });

  it('arbitrates concurrent identical deliveries in PostgreSQL', async () => {
    const replies = await Promise.all(Array.from({ length: 30 }, () => send(race)));
    expect(replies.filter((reply) => reply.statusCode === 201)).toHaveLength(1);
    expect(replies.filter((reply) => reply.json().duplicate)).toHaveLength(29);
    expect((await pool.query('SELECT count(*)::int AS count FROM events')).rows[0].count).toBe(1);
  });

  it('rejects conflicting timer and race identities without overwriting history', async () => {
    await send(race);
    expect((await send({ ...race, release_at: '2026-06-01T05:00:00Z' })).statusCode).toBe(409);
    const arrival = {
      type: 'arrival',
      timer_id: 't',
      seq: 1,
      race_id: race.race_id,
      ring: 'A',
      clock: '2026-06-01T07:00:00Z',
    };
    await send(arrival);
    expect((await send({ ...arrival, clock: '2026-06-01T06:30:00Z' })).statusCode).toBe(409);
    expect((await app.inject('/races/club-final/results')).json()).toEqual([
      { ring: 'A', speed_m_per_min: 1000 },
    ]);
  });

  it('recognizes semantically equivalent race ordering and UTC timestamp precision', async () => {
    await send(race);
    expect(
      (
        await send({
          ...race,
          release_at: '2026-06-01T06:00:00.000000000+00:00',
          entries: [...race.entries].reverse(),
          distances_m: { east: 120000, west: 60000 },
        })
      ).json(),
    ).toEqual({ accepted: true, duplicate: true });
  });

  it('revises previously unknown arrivals after a late clock check', async () => {
    await send(race);
    await send({ type: 'power_on', timer_id: 't', seq: 1, clock: '2026-01-01T00:00:00Z' });
    await send({
      type: 'arrival',
      timer_id: 't',
      seq: 2,
      race_id: race.race_id,
      ring: 'A',
      clock: '2026-01-01T00:20:00Z',
    });
    expect((await app.inject('/races/club-final/results')).json()).toEqual([]);
    expect((await app.inject('/api/races/club-final')).json().entries[0].status).toBe(
      'awaiting_clock_check',
    );
    await send({
      type: 'clock_check',
      timer_id: 't',
      seq: 3,
      clock: '2026-01-01T00:30:00Z',
      true_time: '2026-06-01T07:00:00Z',
    });
    expect((await app.inject('/races/club-final/results')).json()).toEqual([
      { ring: 'A', speed_m_per_min: 1200 },
    ]);
  });

  it('preserves accepted events when the API and migration runner restart', async () => {
    await send(race);
    await send({
      type: 'arrival',
      timer_id: 't',
      seq: 1,
      race_id: race.race_id,
      ring: 'A',
      clock: '2026-06-01T07:00:00Z',
    });
    await app.close();
    await migrate(pool);
    app = await createApp({ pool, staticDirectory: false });
    expect((await app.inject('/races/club-final/results')).json()).toEqual([
      { ring: 'A', speed_m_per_min: 1000 },
    ]);
    expect((await send(race)).json().duplicate).toBe(true);
  });

  it.each(['clean', 'power_cut', 'late_delivery', 'ring_change', 'mixed', 'unresolved'] as const)(
    'matches independent simulator answers for %s',
    async (scenario) => {
      const fixture = buildScenario({ raceId: 'fixture-' + scenario, seed: 42, scenario });
      for (const event of [...fixture.events].reverse())
        expect((await send(event)).statusCode).toBeLessThan(300);
      expect((await app.inject('/races/fixture-' + scenario + '/results')).json()).toEqual(
        fixture.expected,
      );
    },
  );

  it.each([
    { ...race, entries: [{ ring: 'A', loft_id: 'missing' }] },
    { ...race, entries: [race.entries[0], race.entries[0]] },
    { ...race, distances_m: { west: 0, east: 120000 } },
    { ...race, release_at: '2026-02-30T06:00:00Z' },
    { ...race, release_at: '2026-06-01T06:00:00+02:00' },
    { type: 'power_on', timer_id: 't', seq: -1, clock: '2026-01-01T00:00:00Z' },
    { type: 'power_on', timer_id: 't', seq: 1.5, clock: '2026-01-01T00:00:00Z' },
    { type: 'ring_replaced', old_ring: 'A', new_ring: 'A' },
    { type: 'unknown' },
  ])('rejects malformed protocol input %# before storage', async (invalid) => {
    expect((await send(invalid)).statusCode).toBe(400);
    expect((await pool.query('SELECT count(*)::int AS count FROM events')).rows[0].count).toBe(0);
  });

  it('returns clear errors for missing races and invalid JSON', async () => {
    expect((await app.inject('/races/missing/results')).statusCode).toBe(404);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/events',
          headers: { 'content-type': 'application/json' },
          payload: '{',
        })
      ).statusCode,
    ).toBe(400);
  });

  it('keeps unknown ring observations visible without inventing identity', async () => {
    await send(race);
    await send({
      type: 'arrival',
      timer_id: 't',
      seq: 1,
      race_id: race.race_id,
      ring: 'unknown',
      clock: '2026-06-01T07:00:00Z',
    });
    expect((await app.inject('/races/club-final/results')).json()).toEqual([]);
    expect((await app.inject('/api/races/club-final')).json().arrivals[0].status).toBe(
      'unregistered',
    );
  });

  it('closes and reopens a race while preserving late-correction behavior', async () => {
    await send(race);
    const patch = await app.inject({
      method: 'PATCH',
      url: '/api/races/club-final',
      payload: { name: 'Club championship', closed: true },
    });
    expect(patch.statusCode).toBe(200);
    expect(patch.json().closed_at).toBeTruthy();
    await send({
      type: 'arrival',
      timer_id: 't',
      seq: 1,
      race_id: race.race_id,
      ring: 'A',
      clock: '2026-06-01T07:00:00Z',
    });
    expect((await app.inject('/races/club-final/results')).json()).toHaveLength(1);
    const summary = (await app.inject('/api/overview')).json();
    expect(summary.races[0].state).toBe('closed');
    expect(summary.birds.find((bird: { ring: string }) => bird.ring === 'A').return_rate).toBe(100);
    expect(summary.birds.find((bird: { ring: string }) => bird.ring === 'B-old').return_rate).toBe(
      0,
    );
    await app.inject({ method: 'PATCH', url: '/api/races/club-final', payload: { closed: false } });
    expect((await app.inject('/api/races/club-final')).json().summary.closed_at).toBeNull();
  });

  it('filters and paginates the immutable event journal', async () => {
    await send(race);
    await send({ type: 'power_on', timer_id: 't', seq: 1, clock: '2026-01-01T00:00:00Z' });
    const page = (await app.inject('/api/events?limit=1')).json();
    expect(page.items).toHaveLength(1);
    expect(page.has_more).toBe(true);
    expect(
      (await app.inject('/api/events?before=' + page.items[0].id)).json().items[0].event.type,
    ).toBe('race');
    expect((await app.inject('/api/events?timer_id=t&type=power_on')).json().total).toBe(1);
    expect((await app.inject('/api/events?limit=501')).statusCode).toBe(400);
  });

  it('persists simulation controls and heartbeat without changing configuration revision', async () => {
    const updated = (
      await app.inject({
        method: 'PATCH',
        url: '/api/simulation',
        payload: { paused: true, seed: 0, interval_ms: 100, scenario: 'power_cut' },
      })
    ).json();
    expect(updated.paused).toBe(true);
    await app.inject({
      method: 'POST',
      url: '/api/simulation/heartbeat',
      payload: { current_race_id: 'demo-1', sent_events: 12 },
    });
    const settings = (await app.inject('/api/simulation')).json();
    expect(settings.updated_at).toBe(updated.updated_at);
    expect(settings.last_seen_at).toBeTruthy();
    expect(settings.sent_events).toBe(12);
    expect(
      (await app.inject({ method: 'PATCH', url: '/api/simulation', payload: { interval_ms: 99 } }))
        .statusCode,
    ).toBe(400);
  });

  it('escapes spreadsheet formulas in downloadable CSV', async () => {
    await send({ ...race, entries: [{ ring: '=SUM(1,2)', loft_id: 'west' }] });
    await send({
      type: 'arrival',
      timer_id: 't',
      seq: 1,
      race_id: race.race_id,
      ring: '=SUM(1,2)',
      clock: '2026-06-01T07:00:00Z',
    });
    const response = await app.inject('/api/races/club-final/export.csv');
    expect(response.headers['content-type']).toContain('text/csv');
    expect(response.body).toContain("'=SUM(1,2)");
  });
});
