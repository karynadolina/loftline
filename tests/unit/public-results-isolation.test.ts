import type pg from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/server/app.js';
import { Repository } from '../../src/server/repository.js';
import * as review from '../../src/server/review.js';
import type { ProtocolEvent, SimulationSettings } from '../../src/shared/contracts.js';

const events: ProtocolEvent[] = [
  {
    type: 'race',
    race_id: 'independent-result',
    release_at: '2026-06-01T06:00:00Z',
    entries: [{ ring: 'A', loft_id: 'home' }],
    distances_m: { home: 60000 },
  },
  {
    type: 'arrival',
    timer_id: 'timer',
    seq: 1,
    race_id: 'independent-result',
    ring: 'A',
    clock: '2026-06-01T07:00:00Z',
  },
];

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

afterEach(() => vi.restoreAllMocks());

describe('public result availability', () => {
  it('serves results, race details and exports when the auxiliary review projection fails', async () => {
    vi.spyOn(Repository.prototype, 'snapshot').mockResolvedValue({
      revision: '2',
      events: events.map((event, index) => ({
        id: String(index + 1),
        event,
        received_at: '2026-06-01T08:00:00Z',
      })),
      settings: [],
      simulation,
    });
    const buildReview = vi.spyOn(review, 'buildReview').mockImplementation(() => {
      throw new Error('Auxiliary projection is unavailable');
    });
    const app = await createApp({ pool: {} as pg.Pool, staticDirectory: false });
    try {
      for (const url of [
        '/races/independent-result/results',
        '/api/races/independent-result',
        '/api/races/independent-result/export.csv',
      ]) {
        expect((await app.inject(url)).statusCode, url).toBe(200);
      }
      expect(buildReview).not.toHaveBeenCalled();
      expect((await app.inject('/api/review')).statusCode).toBe(503);
      expect((await app.inject('/api/overview')).statusCode).toBe(503);
      const response = await app.inject('/races/independent-result/results');
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual([{ ring: 'A', speed_m_per_min: 1000 }]);
    } finally {
      await app.close();
    }
  });
});
