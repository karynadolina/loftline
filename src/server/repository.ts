import { createHash } from 'node:crypto';
import type pg from 'pg';
import { canonicalEventKey } from '../domain/canonical.js';
import type {
  EventPage,
  ProtocolEvent,
  RaceSettings,
  SimulationSettings,
  StoredEvent,
} from '../shared/contracts.js';
import { HttpError } from './errors.js';

type EventRow = { id: string; received_at: Date; payload: ProtocolEvent };
type SimulationRow = Omit<SimulationSettings, 'updated_at' | 'last_seen_at' | 'sent_events'> & {
  updated_at: Date;
  last_seen_at: Date | null;
  sent_events: string;
};
type SettingsRow = { race_id: string; name: string | null; closed_at: Date | null };

function stored(row: EventRow): StoredEvent {
  return { id: row.id, received_at: row.received_at.toISOString(), event: row.payload };
}

function simulation(row: SimulationRow): SimulationSettings {
  return {
    paused: row.paused,
    scenario: row.scenario,
    interval_ms: row.interval_ms,
    seed: row.seed,
    updated_at: row.updated_at.toISOString(),
    last_seen_at: row.last_seen_at?.toISOString() ?? null,
    current_race_id: row.current_race_id,
    sent_events: Number(row.sent_events),
  };
}

export class Repository {
  constructor(readonly pool: pg.Pool) {}

  async accept(
    event: ProtocolEvent,
    guard?: (state: { revision: string; events: ProtocolEvent[] }) => void,
  ): Promise<{ accepted: true; duplicate: boolean }> {
    const key =
      event.type === 'race'
        ? JSON.stringify(['race', event.race_id])
        : event.type === 'ring_replaced'
          ? JSON.stringify(['ring', event.old_ring, event.new_ring])
          : JSON.stringify(['timer', event.timer_id, event.seq]);
    const hash = createHash('sha256').update(canonicalEventKey(event)).digest('hex');
    const timerId = 'timer_id' in event ? event.timer_id : null;
    const seq = 'seq' in event ? event.seq : null;
    const raceId = 'race_id' in event ? event.race_id : null;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const revision = await client.query<{ revision: string }>(
        'SELECT revision FROM event_revision WHERE singleton = TRUE FOR UPDATE',
      );
      const existing = await client.query<{ payload_hash: string }>(
        'SELECT payload_hash FROM events WHERE dedup_key = $1',
        [key],
      );
      if (existing.rows.length > 0) {
        if (existing.rows[0]!.payload_hash !== hash)
          throw new HttpError(
            409,
            'event_conflict',
            'This event identity already exists with different content',
          );
        await client.query('COMMIT');
        return { accepted: true, duplicate: true };
      }
      if (guard) {
        const events = await client.query<{ payload: ProtocolEvent }>(
          'SELECT payload FROM events ORDER BY id',
        );
        guard({
          revision: revision.rows[0]!.revision,
          events: events.rows.map((row) => row.payload),
        });
      }
      const inserted = await client.query<{ id: string }>(
        'INSERT INTO events (dedup_key, payload_hash, event_type, timer_id, sequence_no, race_id, payload) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb) ON CONFLICT (dedup_key) DO NOTHING RETURNING id',
        [key, hash, event.type, timerId, seq, raceId, JSON.stringify(event)],
      );
      if (inserted.rowCount) {
        await client.query(
          'UPDATE event_revision SET revision = revision + 1 WHERE singleton = TRUE',
        );
      } else {
        const existing = await client.query<{ payload_hash: string }>(
          'SELECT payload_hash FROM events WHERE dedup_key = $1',
          [key],
        );
        if (existing.rows[0]?.payload_hash !== hash)
          throw new HttpError(
            409,
            'event_conflict',
            'This event identity already exists with different content',
          );
      }
      await client.query('COMMIT');
      return { accepted: true, duplicate: !inserted.rowCount };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async snapshot(knownRevision?: string): Promise<{
    revision: string;
    events?: StoredEvent[];
    settings: RaceSettings[];
    simulation: SimulationSettings;
  }> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const state = await client.query<{ revision: string }>(
        'SELECT revision FROM event_revision WHERE singleton = TRUE',
      );
      const revision = state.rows[0]!.revision;
      const events =
        revision !== knownRevision
          ? await client.query<EventRow>('SELECT id, received_at, payload FROM events ORDER BY id')
          : undefined;
      const settings = await client.query<SettingsRow>(
        'SELECT race_id, name, closed_at FROM race_settings',
      );
      const simulationState = await client.query<SimulationRow>(
        'SELECT * FROM simulation_settings WHERE singleton = TRUE',
      );
      await client.query('COMMIT');
      return {
        revision,
        events: events?.rows.map(stored),
        settings: settings.rows.map((row) => ({
          ...row,
          closed_at: row.closed_at?.toISOString() ?? null,
        })),
        simulation: simulation(simulationState.rows[0]!),
      };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async eventPage(filters: {
    limit: number;
    before?: string;
    type?: string;
    race_id?: string;
    timer_id?: string;
    ring?: string;
  }): Promise<EventPage> {
    const conditions: string[] = [];
    const values: unknown[] = [];
    for (const [field, value] of [
      ['event_type', filters.type],
      ['race_id', filters.race_id],
      ['timer_id', filters.timer_id],
    ] as const) {
      if (value !== undefined) {
        values.push(value);
        conditions.push(field + ' = $' + values.length);
      }
    }
    if (filters.before !== undefined) {
      values.push(filters.before);
      conditions.push('id < $' + values.length + '::bigint');
    }
    if (filters.ring !== undefined) {
      values.push(filters.ring);
      conditions.push("event_type = 'arrival' AND payload ->> 'ring' = $" + values.length);
    }
    const where = conditions.length ? ' WHERE ' + conditions.join(' AND ') : '';
    values.push(filters.limit + 1);
    const result = await this.pool.query<EventRow & { total: string }>(
      'SELECT id, received_at, payload, count(*) OVER ()::text AS total FROM events' +
        where +
        ' ORDER BY id DESC LIMIT $' +
        values.length,
      values,
    );
    return {
      items: result.rows.slice(0, filters.limit).map(stored),
      total: Number(result.rows[0]?.total ?? 0),
      has_more: result.rows.length > filters.limit,
    };
  }

  async updateRace(
    raceId: string,
    patch: { name?: string | null; closed?: boolean },
  ): Promise<RaceSettings> {
    const exists = await this.pool.query(
      'SELECT 1 FROM events WHERE event_type = $1 AND race_id = $2 LIMIT 1',
      ['race', raceId],
    );
    if (!exists.rowCount)
      throw new HttpError(404, 'race_not_found', 'The race has not been registered');
    const result = await this.pool.query<SettingsRow>(
      'INSERT INTO race_settings (race_id, name, closed_at) VALUES ($1, $2, CASE WHEN $3::boolean IS TRUE THEN clock_timestamp() ELSE NULL END) ON CONFLICT (race_id) DO UPDATE SET name = CASE WHEN $4::boolean THEN EXCLUDED.name ELSE race_settings.name END, closed_at = CASE WHEN $3::boolean IS TRUE THEN COALESCE(race_settings.closed_at, clock_timestamp()) WHEN $3::boolean IS FALSE THEN NULL ELSE race_settings.closed_at END RETURNING race_id, name, closed_at',
      [raceId, patch.name ?? null, patch.closed ?? null, Object.hasOwn(patch, 'name')],
    );
    const row = result.rows[0]!;
    return { ...row, closed_at: row.closed_at?.toISOString() ?? null };
  }

  async getSimulation(): Promise<SimulationSettings> {
    const result = await this.pool.query<SimulationRow>(
      'SELECT * FROM simulation_settings WHERE singleton = TRUE',
    );
    return simulation(result.rows[0]!);
  }

  async updateSimulation(
    patch: Partial<Pick<SimulationSettings, 'paused' | 'scenario' | 'interval_ms' | 'seed'>>,
  ): Promise<SimulationSettings> {
    const result = await this.pool.query<SimulationRow>(
      'UPDATE simulation_settings SET paused = COALESCE($1, paused), scenario = COALESCE($2, scenario), interval_ms = COALESCE($3, interval_ms), seed = COALESCE($4, seed), updated_at = clock_timestamp() WHERE singleton = TRUE RETURNING *',
      [patch.paused ?? null, patch.scenario ?? null, patch.interval_ms ?? null, patch.seed ?? null],
    );
    return simulation(result.rows[0]!);
  }

  async heartbeat(state: { current_race_id: string | null; sent_events: number }): Promise<void> {
    await this.pool.query(
      'UPDATE simulation_settings SET current_race_id = $1, sent_events = $2, last_seen_at = clock_timestamp() WHERE singleton = TRUE',
      [state.current_race_id, state.sent_events],
    );
  }
}
