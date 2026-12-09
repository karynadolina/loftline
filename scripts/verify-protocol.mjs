import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const baseUrl = process.env.APP_URL ?? 'http://127.0.0.1:3000';
const prefix = 'verification-' + randomUUID();
const raceId = prefix + '-race';
const a = prefix + '-A';
const b = prefix + '-B';
const nextB = prefix + '-B-new';
const events = [
  {
    type: 'arrival',
    timer_id: prefix + '-t2',
    seq: 2,
    race_id: raceId,
    ring: nextB,
    clock: '2026-01-01T00:45:00Z',
  },
  {
    type: 'race',
    race_id: raceId,
    release_at: '2026-06-01T06:00:00Z',
    entries: [
      { ring: a, loft_id: prefix + '-l1' },
      { ring: b, loft_id: prefix + '-l2' },
    ],
    distances_m: { [prefix + '-l1']: 60000, [prefix + '-l2']: 90000 },
  },
  {
    type: 'arrival',
    timer_id: prefix + '-t1',
    seq: 3,
    race_id: raceId,
    ring: a,
    clock: '2026-06-01T07:30:00Z',
  },
  { type: 'power_on', timer_id: prefix + '-t2', seq: 1, clock: '2026-01-01T00:00:00Z' },
  {
    type: 'arrival',
    timer_id: prefix + '-t1',
    seq: 1,
    race_id: raceId,
    ring: a,
    clock: '2026-06-01T05:30:00Z',
  },
  {
    type: 'arrival',
    timer_id: prefix + '-t1',
    seq: 2,
    race_id: raceId,
    ring: a,
    clock: '2026-06-01T07:00:00Z',
  },
  {
    type: 'clock_check',
    timer_id: prefix + '-t2',
    seq: 3,
    clock: '2026-01-01T00:50:00Z',
    true_time: '2026-06-01T06:50:00Z',
  },
  { type: 'ring_replaced', old_ring: b, new_ring: nextB },
];

async function request(path, body) {
  const response = await fetch(
    baseUrl + path,
    body
      ? {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(10000),
        }
      : { signal: AbortSignal.timeout(10000) },
  );
  const value = await response.json();
  assert.ok(response.ok, JSON.stringify({ path, status: response.status, value }));
  return value;
}

for (const event of events) await request('/events', event);
const duplicate = await request('/events', events[0]);
assert.equal(duplicate.duplicate, true);
const results = await request('/races/' + encodeURIComponent(raceId) + '/results');
assert.deepEqual(results, [
  { ring: b, speed_m_per_min: 2000 },
  { ring: a, speed_m_per_min: 1000 },
]);
console.log(
  JSON.stringify(
    {
      check: 'external-protocol',
      status: 'passed',
      race_id: raceId,
      cases: [
        'out-of-order delivery',
        'duplicate retry',
        'late race metadata',
        'clock reset',
        'late clock calibration',
        'late ring replacement',
        'first arrival',
        'entry ring preservation',
        'exact response shape',
      ],
    },
    null,
    2,
  ),
);
