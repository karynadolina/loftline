import { describe, expect, it } from 'vitest';
import { projectEvents } from '../../src/domain/project.js';
import type {
  ArrivalEvent,
  ProtocolEvent,
  RaceEvent,
  RaceSettings,
  SimulationSettings,
} from '../../src/shared/contracts.js';
import {
  eventQuerySchema,
  raceSettingsSchema,
  validateEvent,
} from '../../src/server/validation.js';
import { exportCsv, overview } from '../../src/server/views.js';

const simulation: SimulationSettings = {
  paused: true,
  scenario: 'clean',
  interval_ms: 1500,
  seed: 42,
  updated_at: '2026-06-01T00:00:00Z',
  last_seen_at: null,
  current_race_id: null,
  sent_events: 0,
};

function race(raceId = 'race'): RaceEvent {
  return {
    type: 'race',
    race_id: raceId,
    release_at: '2026-06-01T07:00:00Z',
    entries: [
      { ring: 'alpha', loft_id: 'loft' },
      { ring: 'beta', loft_id: 'loft' },
    ],
    distances_m: { loft: 60000 },
  };
}

function arrival(
  ring: string,
  seq: number,
  clock = '2026-06-01T08:00:00Z',
  raceId = 'race',
): ArrivalEvent {
  return { type: 'arrival', timer_id: `${raceId}-timer`, seq, race_id: raceId, ring, clock };
}

function view(events: ProtocolEvent[], settings: RaceSettings[] = []) {
  return overview(projectEvents(events), {
    events: events.map((event, index) => ({
      id: String(index + 1),
      event,
      received_at: '2026-06-01T12:00:00Z',
    })),
    settings,
    simulation,
  });
}

describe('API input boundaries', () => {
  it('rejects pagination cursors above the PostgreSQL bigint maximum', () => {
    expect(eventQuerySchema.safeParse({ before: '9223372036854775808' }).success).toBe(false);
    expect(eventQuerySchema.safeParse({ before: '9999999999999999999' }).success).toBe(false);
    expect(eventQuerySchema.safeParse({ before: '9223372036854775807' }).success).toBe(true);
  });

  it.each(['bad\u0000id', 'bad\ud800id', 'bad\udfffid'])(
    'rejects identifiers that PostgreSQL cannot preserve: %j',
    (identifier) => {
      expect(() => validateEvent({ ...arrival('alpha', 1), timer_id: identifier })).toThrow();
      expect(eventQuerySchema.safeParse({ race_id: identifier }).success).toBe(false);
    },
  );

  it.each(['Name\u0000value', 'Name\ud800value'])(
    'rejects unrepresentable race names: %j',
    (name) => {
      expect(raceSettingsSchema.safeParse({ name }).success).toBe(false);
    },
  );

  it('accepts valid Ukrainian and supplementary Unicode identifiers without rewriting them', () => {
    const event = { ...arrival('голуб-🕊', 1), timer_id: 'таймер-Львів' };
    expect(validateEvent(event)).toEqual(event);
    expect(raceSettingsSchema.safeParse({ name: 'Кубок Карпат 🕊' }).success).toBe(true);
  });
});

describe('confirmed season standings', () => {
  it('does not award a season win to the current leader of an unfinished race', () => {
    const result = view([race(), arrival('alpha', 1)]);
    expect(result.races[0]?.state).toBe('live');
    expect(result.birds.find((bird) => bird.ring === 'alpha')?.wins).toBe(0);
  });

  it('awards a win once every registered bird has a confirmed result', () => {
    const result = view([race(), arrival('alpha', 1), arrival('beta', 2, '2026-06-01T08:10:00Z')]);
    expect(result.races[0]?.state).toBe('finished');
    expect(result.birds.find((bird) => bird.ring === 'alpha')?.wins).toBe(1);
    expect(result.birds.find((bird) => bird.ring === 'beta')?.wins).toBe(0);
  });

  it('awards a confirmed win when the organizer closes a race with a missing bird', () => {
    const result = view(
      [race(), arrival('alpha', 1)],
      [{ race_id: 'race', name: null, closed_at: '2026-06-01T12:00:00Z' }],
    );
    expect(result.races[0]?.state).toBe('closed');
    expect(result.birds.find((bird) => bird.ring === 'alpha')?.wins).toBe(1);
  });

  it('withholds a closed-race win when another bird still has an unknown arrival time', () => {
    const result = view(
      [
        race(),
        arrival('alpha', 1),
        { type: 'power_on', timer_id: 'uncalibrated', seq: 1, clock: '2000-01-01T00:00:00Z' },
        { ...arrival('beta', 2, '2000-01-01T00:30:00Z'), timer_id: 'uncalibrated' },
      ],
      [{ race_id: 'race', name: null, closed_at: '2026-06-01T12:00:00Z' }],
    );
    expect(result.races[0]?.state).toBe('closed');
    expect(result.races[0]?.unresolved).toBe(1);
    expect(result.birds.find((bird) => bird.ring === 'alpha')?.wins).toBe(0);
  });

  it('withholds a season win while an unregistered early observation can change the result', () => {
    const events: ProtocolEvent[] = [
      { ...race(), entries: [{ ring: 'alpha', loft_id: 'loft' }] },
      arrival('alpha', 2, '2026-06-01T08:00:00Z'),
      arrival('unknown', 1, '2026-06-01T07:30:00Z'),
    ];
    const settings = [{ race_id: 'race', name: null, closed_at: '2026-06-01T12:00:00Z' }];
    expect(view(events, settings).birds[0]?.wins).toBe(0);
    expect(
      view([...events, { type: 'ring_replaced', old_ring: 'alpha', new_ring: 'unknown' }], settings)
        .birds[0]?.wins,
    ).toBe(1);
  });

  it('keeps harmless late observations outside confirmed season-win decisions', () => {
    const result = view([
      { ...race(), entries: [{ ring: 'alpha', loft_id: 'loft' }] },
      arrival('alpha', 1, '2026-06-01T08:00:00Z'),
      arrival('unknown', 2, '2026-06-01T08:30:00Z'),
    ]);
    expect(result.review.issues).toBe(0);
    expect(result.birds[0]?.wins).toBe(1);
  });

  it('excludes unresolved entries from the return-rate denominator and reports them separately', () => {
    const events: ProtocolEvent[] = [
      race('returned'),
      arrival('alpha', 1, '2026-06-01T08:00:00Z', 'returned'),
      race('missing'),
      race('unknown'),
      { type: 'power_on', timer_id: 'unknown-timer', seq: 1, clock: '2000-01-01T00:00:00Z' },
      arrival('alpha', 2, '2000-01-01T00:30:00Z', 'unknown'),
    ];
    const settings = ['returned', 'missing', 'unknown'].map((raceId) => ({
      race_id: raceId,
      name: null,
      closed_at: '2026-06-01T12:00:00Z',
    }));
    const bird = view(events, settings).birds.find((item) => item.ring === 'alpha');
    expect(bird?.completed_entries).toBe(2);
    expect(bird?.completed_arrivals).toBe(1);
    expect(bird?.unresolved_entries).toBe(1);
    expect(bird?.return_rate).toBe(50);
  });
});

describe('CSV export safety', () => {
  it.each(['=1+1', '+1+1', '-1+1', '@SUM(A1)', ' =1+1', '\t=1+1', '\n=1+1'])(
    'exports potentially executable identifiers as plain text: %j',
    (ring) => {
      const registration = { ...race(), entries: [{ ring, loft_id: 'loft' }] };
      const projection = projectEvents([registration, arrival(ring, 1)]).races[0]!;
      const csv = exportCsv(projection);
      expect(csv).toContain(`"'${ring}"`);
    },
  );

  it('escapes embedded quotes and retains CRLF record separators', () => {
    const ring = 'bird,"quoted"';
    const registration = { ...race(), entries: [{ ring, loft_id: 'loft' }] };
    const projection = projectEvents([registration, arrival(ring, 1)]).races[0]!;
    const csv = exportCsv(projection);
    expect(csv).toContain('"bird,""quoted"""');
    expect(csv.split('\r\n')).toHaveLength(3);
    expect(csv.startsWith('"rank","ring","loft_id"')).toBe(true);
  });
});
