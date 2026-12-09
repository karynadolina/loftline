import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app.js';
import { migrate } from '../../src/server/database.js';
import type {
  ClockCheckEvent,
  ProtocolEvent,
  RaceEvent,
  ReviewActionPreview,
  ReviewQueue,
} from '../../src/shared/contracts.js';

const connectionString = process.env.TEST_DATABASE_URL;
if (!connectionString)
  throw new Error('Set TEST_DATABASE_URL for isolated PostgreSQL integration tests');
const schema = 'review_' + randomUUID().replaceAll('-', '');
const admin = new pg.Pool({ connectionString });
const pool = new pg.Pool({ connectionString, options: '-c search_path=' + schema, max: 12 });
let app: Awaited<ReturnType<typeof createApp>>;
const race: RaceEvent = {
  type: 'race',
  race_id: 'review-race',
  release_at: '2026-06-01T06:00:00Z',
  entries: [{ ring: 'original', loft_id: 'home' }],
  distances_m: { home: 60000 },
};
const replacement = { old_ring: 'original', new_ring: 'replacement' };
const unknown: ProtocolEvent = {
  type: 'arrival',
  timer_id: 'timer',
  seq: 1,
  race_id: race.race_id,
  ring: 'replacement',
  clock: '2026-06-01T07:00:00Z',
};
const post = (url: string, payload: object) => app.inject({ method: 'POST', url, payload });
const send = (event: ProtocolEvent) => post('/events', event);
const queue = async () => (await app.inject('/api/review')).json<ReviewQueue>();
const count = async () =>
  Number((await pool.query('SELECT count(*) AS count FROM events')).rows[0].count);
const previewRing = async (input = replacement) =>
  (await post('/api/ring-replacements/preview', input)).json<ReviewActionPreview>();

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

describe('evidence review API', () => {
  it('guards a new registration against all saved aliases even when neither ring has raced', async () => {
    await send({ type: 'ring_replaced', ...replacement });
    const registration = {
      ...race,
      entries: [...race.entries, { ring: 'replacement', loft_id: 'home' }],
    };
    const blocked = await post('/api/race-registrations', registration);
    expect(blocked.statusCode).toBe(422);
    expect(blocked.json()).toMatchObject({
      error: 'race_registration_conflict',
      details: [{ code: 'duplicate_registration', rings: ['original', 'replacement'] }],
    });
    expect(await count()).toBe(1);
    expect((await post('/api/race-registrations', race)).statusCode).toBe(201);
    expect((await post('/api/race-registrations', race)).json()).toEqual({
      accepted: true,
      duplicate: true,
    });
    expect(await count()).toBe(2);
  });

  it('keeps a known ambiguous identity out of a new organizer registration', async () => {
    await send({ type: 'ring_replaced', ...replacement });
    await send({ type: 'ring_replaced', old_ring: 'original', new_ring: 'other' });
    const blocked = await post('/api/race-registrations', race);
    expect(blocked.statusCode).toBe(422);
    expect(blocked.json().details).toEqual([{ code: 'ambiguous_identity', rings: ['original'] }]);
    expect(await count()).toBe(2);
  });

  it('serializes organizer registration and identity changes so their combination cannot introduce duplicate entries', async () => {
    const preview = await previewRing();
    const registration = {
      ...race,
      entries: [...race.entries, { ring: 'replacement', loft_id: 'home' }],
    };
    const responses = await Promise.all([
      post('/api/race-registrations', registration),
      post('/api/ring-replacements', { ...replacement, preview_token: preview.preview_token }),
    ]);
    expect(responses.map((response) => response.statusCode).sort()).toEqual([201, 422]);
    expect(await count()).toBe(1);
    expect(
      (await queue()).issues.filter((issue) => issue.kind === 'duplicate_registration'),
    ).toEqual([]);
  });

  it('reports one identity cause for repeated visits and never mixes that count with registered entries', async () => {
    await send(race);
    for (let seq = 1; seq <= 30; seq++) await send({ ...unknown, seq });
    const state = await queue();
    expect(state.summary).toMatchObject({
      issues: 1,
      affected_entries: 0,
      unknown_rings: 1,
      observations: 30,
    });
    expect(state.issues[0]?.observation_count).toBe(30);
    expect(state.issues[0]?.observations).toHaveLength(25);
    expect(state.issues[0]?.timer_ids).toEqual(['timer']);
    const overview = (await app.inject('/api/overview')).json();
    expect(overview.stats.needs_review).toBe(1);
    expect(overview.review).toEqual(state.summary);
  });

  it('retains full timer references and exact source filtering beyond the observation sample', async () => {
    await send(race);
    const ring = "unknown' OR TRUE -- /🕊";
    for (let index = 0; index < 30; index++)
      await send({ ...unknown, ring, timer_id: 'timer-' + String(index).padStart(2, '0') });
    await send({ ...unknown, ring: 'other-ring', timer_id: 'another-timer' });
    const issue = (await queue()).issues.find((issue) => issue.rings.includes(ring));
    expect(issue?.timer_ids).toHaveLength(30);
    expect(issue?.timer_ids).toContain('timer-29');
    expect(issue?.observations).toHaveLength(25);
    const page = (
      await app.inject('/api/events?' + new URLSearchParams({ ring, limit: '10' }))
    ).json();
    expect(page.total).toBe(30);
    expect(page.items).toHaveLength(10);
    expect(page.items.every((row: { event: { ring: string } }) => row.event.ring === ring)).toBe(
      true,
    );
    const next = (
      await app.inject(
        '/api/events?' + new URLSearchParams({ ring, before: page.items.at(-1).id, limit: '50' }),
      )
    ).json();
    expect(next.items).toHaveLength(20);
    expect(next.items.every((row: { event: { ring: string } }) => row.event.ring === ring)).toBe(
      true,
    );
  });

  it('previews without writes and resolves the exact earlier observation only after confirmed evidence', async () => {
    await send(race);
    await send(unknown);
    const preview = await previewRing();
    expect(preview.can_apply).toBe(true);
    expect(preview.impact).toMatchObject({
      improved_entries: 1,
      resolved_issues: 1,
      new_issues: 0,
      changed_results: 1,
    });
    expect(await count()).toBe(2);
    expect((await app.inject('/races/review-race/results')).json()).toEqual([]);
    const applied = await post('/api/ring-replacements', {
      ...replacement,
      preview_token: preview.preview_token,
    });
    expect(applied.statusCode).toBe(201);
    expect((await queue()).summary.issues).toBe(0);
    expect((await app.inject('/races/review-race/results')).json()).toEqual([
      { ring: 'original', speed_m_per_min: 1000 },
    ]);
    expect(
      (
        await post('/api/ring-replacements', {
          ...replacement,
          preview_token: preview.preview_token,
        })
      ).json(),
    ).toEqual({ accepted: true, duplicate: true });
    expect(await count()).toBe(3);
  });

  it('calibrates a reboot segment from an authentic check and retains raw events', async () => {
    await send(race);
    await send({ type: 'power_on', timer_id: 'timer', seq: 1, clock: '2000-01-01T00:00:00Z' });
    await send({ ...unknown, seq: 2, ring: 'original', clock: '2000-01-01T00:20:00Z' });
    const input = {
      timer_id: 'timer',
      seq: 3,
      clock: '2000-01-01T00:30:00Z',
      true_time: '2026-06-01T07:00:00Z',
    };
    const preview = (await post('/api/clock-checks/preview', input)).json<ReviewActionPreview>();
    expect(preview.can_apply).toBe(true);
    expect(preview.impact.before.affected_entries).toBe(1);
    expect(preview.impact.after.affected_entries).toBe(0);
    expect(
      (await post('/api/clock-checks', { ...input, preview_token: preview.preview_token }))
        .statusCode,
    ).toBe(201);
    expect((await app.inject('/races/review-race/results')).json()).toEqual([
      { ring: 'original', speed_m_per_min: 1200 },
    ]);
    expect(await count()).toBe(4);
  });

  it('resolves conflicting checks from a delayed authentic reboot without rewriting either check', async () => {
    for (const event of [
      race,
      { type: 'power_on', timer_id: 'timer', seq: 1, clock: '2000-01-01T00:00:00Z' },
      {
        type: 'clock_check',
        timer_id: 'timer',
        seq: 2,
        clock: '2000-01-01T00:10:00Z',
        true_time: '2026-06-01T06:10:00Z',
      },
      { ...unknown, seq: 3, ring: 'original', clock: '2000-01-01T01:00:00Z' },
      {
        type: 'clock_check',
        timer_id: 'timer',
        seq: 5,
        clock: '2001-01-01T00:10:00Z',
        true_time: '2026-06-01T08:10:00Z',
      },
      { ...unknown, seq: 6, ring: 'original', clock: '2001-01-01T00:30:00Z' },
    ] as ProtocolEvent[])
      await send(event);
    expect((await queue()).summary.affected_entries).toBe(1);
    const input = { timer_id: 'timer', seq: 4, clock: '2001-01-01T00:00:00Z' };
    const preview = (await post('/api/power-ons/preview', input)).json<ReviewActionPreview>();
    expect(preview.can_apply).toBe(true);
    expect(preview.impact.after.issues).toBe(0);
    expect(
      (await post('/api/power-ons', { ...input, preview_token: preview.preview_token })).statusCode,
    ).toBe(201);
    expect((await app.inject('/races/review-race/results')).json()).toEqual([
      { ring: 'original', speed_m_per_min: 1000 },
    ]);
    expect((await queue()).summary.issues).toBe(0);
    expect(await count()).toBe(7);
    expect(
      (await post('/api/power-ons', { ...input, preview_token: preview.preview_token })).statusCode,
    ).toBe(200);
  });

  it('keeps a valid preview usable while unrelated telemetry arrives', async () => {
    await send(race);
    await send(unknown);
    const preview = await previewRing();
    await send({
      type: 'power_on',
      timer_id: 'unrelated-timer',
      seq: 1,
      clock: '2000-01-01T00:00:00Z',
    });
    expect(
      (
        await post('/api/ring-replacements', {
          ...replacement,
          preview_token: preview.preview_token,
        })
      ).statusCode,
    ).toBe(201);
  });

  it('rejects a stale preview when related evidence changes and writes no replacement', async () => {
    await send(race);
    await send(unknown);
    const preview = await previewRing();
    await send({ ...unknown, timer_id: 'another-timer', clock: '2026-06-01T06:30:00Z' });
    const response = await post('/api/ring-replacements', {
      ...replacement,
      preview_token: preview.preview_token,
    });
    expect(response.statusCode).toBe(409);
    expect(response.json().error).toBe('review_changed');
    expect(await count()).toBe(3);
    expect((await queue()).summary.issues).toBe(1);
  });

  it('binds the preview to its proposed event and rejects payload substitution', async () => {
    await send(race);
    const preview = await previewRing();
    const response = await post('/api/ring-replacements', {
      old_ring: 'original',
      new_ring: 'different',
      preview_token: preview.preview_token,
    });
    expect(response.statusCode).toBe(409);
    expect(await count()).toBe(1);
  });

  it('prevents conflicting links when two individually safe previews are applied concurrently', async () => {
    await send(race);
    const first = replacement;
    const second = { old_ring: 'original', new_ring: 'another' };
    const [left, right] = await Promise.all([previewRing(first), previewRing(second)]);
    expect(left.can_apply && right.can_apply).toBe(true);
    const responses = await Promise.all([
      post('/api/ring-replacements', { ...first, preview_token: left.preview_token }),
      post('/api/ring-replacements', { ...second, preview_token: right.preview_token }),
    ]);
    expect(responses.map((response) => response.statusCode).sort()).toEqual([201, 422]);
    expect(await count()).toBe(2);
    expect((await queue()).issues.filter((issue) => issue.kind === 'ambiguous_identity')).toEqual(
      [],
    );
  });

  it('arbitrates protocol ingestion and a confirmed retry using one lock order without duplicate evidence', async () => {
    await send(race);
    const preview = await previewRing();
    const event: ProtocolEvent = { type: 'ring_replaced', ...replacement };
    const responses = await Promise.all([
      ...Array.from({ length: 8 }, () => send(event)),
      ...Array.from({ length: 8 }, () =>
        post('/api/ring-replacements', { ...replacement, preview_token: preview.preview_token }),
      ),
    ]);
    expect(responses.filter((response) => response.statusCode === 201)).toHaveLength(1);
    expect(responses.filter((response) => response.statusCode === 200)).toHaveLength(15);
    expect(await count()).toBe(2);
  });

  it('blocks duplicate registration through the guarded interface while retaining valid raw protocol evidence', async () => {
    await send({ ...race, entries: [...race.entries, { ring: 'replacement', loft_id: 'home' }] });
    const preview = await previewRing();
    expect(preview.can_apply).toBe(false);
    expect(preview.problems).toContain('duplicate_registration');
    expect(
      (
        await post('/api/ring-replacements', {
          ...replacement,
          preview_token: preview.preview_token,
        })
      ).statusCode,
    ).toBe(422);
    expect(await count()).toBe(1);
    expect((await send({ type: 'ring_replaced', ...replacement })).statusCode).toBe(201);
    expect((await queue()).summary.affected_entries).toBe(2);
    expect((await queue()).issues[0]?.kind).toBe('duplicate_registration');
  });

  it('rejects a conflicting check without replacing the earlier timer event', async () => {
    await send(race);
    await send(unknown);
    const input: Omit<ClockCheckEvent, 'type'> = {
      timer_id: 'timer',
      seq: 1,
      clock: '2026-06-01T07:00:00Z',
      true_time: '2026-06-01T07:00:00Z',
    };
    const preview = (await post('/api/clock-checks/preview', input)).json<ReviewActionPreview>();
    expect(preview.problems).toContain('event_conflict');
    expect(
      (await post('/api/clock-checks', { ...input, preview_token: preview.preview_token }))
        .statusCode,
    ).toBe(409);
    expect(await count()).toBe(2);
  });

  it('keeps closed-race uncertainties visible and clears missing registration after the real race arrives', async () => {
    await send(unknown);
    expect((await queue()).summary).toMatchObject({
      issues: 1,
      missing_races: 1,
      unknown_rings: 0,
    });
    await send(race);
    await app.inject({
      method: 'PATCH',
      url: '/api/races/review-race',
      payload: { closed: true, name: 'Club review' },
    });
    const state = await queue();
    expect(state.summary).toMatchObject({ issues: 1, missing_races: 0, unknown_rings: 1 });
    expect(state.issues[0]?.races[0]).toMatchObject({ name: 'Club review', registered: true });
    expect(state.issues[0]?.races[0]?.closed_at).not.toBeNull();
  });

  it('requires bounded validated evidence and a preview token before any guarded write', async () => {
    const inputs = [
      ['/api/ring-replacements', replacement],
      ['/api/race-registrations', unknown],
      ['/api/ring-replacements', { ...replacement, preview_token: 'invalid' }],
      ['/api/ring-replacements/preview', { ...replacement, type: 'ring_replaced' }],
      ['/api/clock-checks/preview', { timer_id: 'timer', seq: -1, clock: 'bad', true_time: 'bad' }],
      [
        '/api/clock-checks',
        {
          timer_id: 'timer',
          seq: 2,
          clock: '2026-06-01T07:00:00Z',
          true_time: '2026-06-01T07:00:00Z',
        },
      ],
      ['/api/power-ons', { timer_id: 'timer', seq: 2, clock: '2026-06-01T07:00:00Z' }],
      ['/api/power-ons/preview', { timer_id: 'timer', seq: 2, clock: '2026-02-30T07:00:00Z' }],
    ] as const;
    for (const [url, input] of inputs) expect((await post(url, input)).statusCode).toBe(400);
    expect(await count()).toBe(0);
  });

  it('applies the existing browser origin boundary to every review mutation', async () => {
    for (const url of [
      '/api/race-registrations',
      '/api/ring-replacements/preview',
      '/api/ring-replacements',
      '/api/clock-checks/preview',
      '/api/clock-checks',
      '/api/power-ons/preview',
      '/api/power-ons',
    ]) {
      const response = await app.inject({
        method: 'POST',
        url,
        headers: { host: 'localhost:3000', origin: 'https://attacker.invalid' },
        payload: {},
      });
      expect(response.statusCode).toBe(403);
    }
    expect(await count()).toBe(0);
  });

  it('persists the explicit unresolved scenario through the forward-only migration', async () => {
    const response = await app.inject({
      method: 'PATCH',
      url: '/api/simulation',
      payload: { scenario: 'unresolved' },
    });
    expect(response.statusCode).toBe(200);
    await migrate(pool);
    expect((await app.inject('/api/simulation')).json().scenario).toBe('unresolved');
  });
});
