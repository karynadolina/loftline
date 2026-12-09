import { randomUUID } from 'node:crypto';
import { expect, test as base, type APIRequestContext, type Page } from '@playwright/test';
import type {
  ProtocolEvent,
  RaceDetail,
  RaceEvent,
  ReviewIssue,
  ReviewQueue,
} from '../../src/shared/contracts.js';

const test = base.extend<{ clientErrors: void }>({
  clientErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await use();
      expect(errors).toEqual([]);
    },
    { auto: true },
  ],
});

test.use({ locale: 'en-GB', timezoneId: 'UTC' });

function fixtureId(name: string): string {
  return 'e2e-review-' + name + '-' + randomUUID().slice(0, 8);
}

function registration(raceId: string, rings: string[]): RaceEvent {
  return {
    type: 'race',
    race_id: raceId,
    release_at: '2026-06-01T07:00:00.000Z',
    entries: rings.map((ring) => ({ ring, loft_id: raceId + '-loft' })),
    distances_m: { [raceId + '-loft']: 60000 },
  };
}

async function sendEvents(request: APIRequestContext, events: ProtocolEvent[]) {
  for (const event of events) await expect(await request.post('/events', { data: event })).toBeOK();
}

async function reviewQueue(request: APIRequestContext): Promise<ReviewQueue> {
  const response = await request.get('/api/review');
  await expect(response).toBeOK();
  return response.json() as Promise<ReviewQueue>;
}

async function raceDetail(request: APIRequestContext, raceId: string): Promise<RaceDetail> {
  const response = await request.get('/api/races/' + encodeURIComponent(raceId));
  await expect(response).toBeOK();
  return response.json() as Promise<RaceDetail>;
}

async function issueFor(
  request: APIRequestContext,
  raceId: string,
  kind: ReviewIssue['kind'],
): Promise<ReviewIssue> {
  const issue = (await reviewQueue(request)).issues.find(
    (candidate) =>
      candidate.kind === kind && candidate.races.some((race) => race.race_id === raceId),
  );
  expect(issue).toBeDefined();
  return issue!;
}

async function openEnglish(page: Page, filters: Record<string, string>) {
  await page.goto('/review?' + new URLSearchParams(filters).toString());
  await page.getByRole('button', { name: /^(Англійська|English)$/ }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Needs attention', exact: true }),
  ).toBeVisible();
}

async function expectNoHorizontalOverflow(page: Page) {
  const width = page.viewportSize()!.width;
  await expect
    .poll(() =>
      page.evaluate(() =>
        Math.max(document.body.scrollWidth, document.documentElement.scrollWidth),
      ),
    )
    .toBeLessThanOrEqual(width + 1);
}

test('groups repeated unknown-ring visits and resolves the cause through a reviewed replacement', async ({
  page,
  request,
}) => {
  const raceId = fixtureId('ring');
  const oldRing = raceId + '-old';
  const newRing = raceId + '-new';
  const timerId = raceId + '-timer';
  await sendEvents(request, [
    registration(raceId, [oldRing]),
    {
      type: 'arrival',
      race_id: raceId,
      timer_id: timerId,
      seq: 1,
      ring: newRing,
      clock: '2026-06-01T08:00:00.000Z',
    },
    {
      type: 'arrival',
      race_id: raceId,
      timer_id: timerId,
      seq: 2,
      ring: newRing,
      clock: '2026-06-01T08:05:00.000Z',
    },
  ]);
  const issue = await issueFor(request, raceId, 'unknown_ring');
  expect(issue.observation_count).toBe(2);
  expect(issue.rings).toEqual([newRing]);
  await openEnglish(page, { race_id: raceId });
  const card = page.locator('[data-review-id="' + issue.id + '"]');
  await expect(card).toBeVisible();
  await expect(card.locator('.review-card-counts')).toContainText(/2\s*Observations/);
  await expectNoHorizontalOverflow(page);
  await card.getByRole('button', { name: 'Review a known replacement', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'One bird. A new ring.', exact: true });
  await expect(dialog.getByLabel('New ring', { exact: true })).toHaveValue(newRing);
  await expect(dialog.getByLabel('Old ring', { exact: true })).toHaveValue('');
  await dialog.getByLabel('Old ring', { exact: true }).fill(oldRing);
  await dialog.getByRole('button', { name: 'Preview impact', exact: true }).click();
  await expect(
    dialog.getByRole('region', { name: 'Review the impact before saving', exact: true }),
  ).toBeVisible();
  const confirm = dialog.getByRole('button', { name: 'Confirm replacement', exact: true });
  await expect(confirm).toBeDisabled();
  expect((await raceDetail(request, raceId)).results).toEqual([]);
  await dialog.getByRole('checkbox').check();
  await confirm.click();
  await expect(dialog).not.toBeVisible();
  await expect
    .poll(async () =>
      (await raceDetail(request, raceId)).results.map((result) => ({
        ring: result.ring,
        speed: result.speed_m_per_min,
      })),
    )
    .toEqual([{ ring: oldRing, speed: 1000 }]);
  await expect(card).toHaveCount(0);
  const arrivals = await request.get('/api/events', {
    params: { race_id: raceId, type: 'arrival' },
  });
  const events = (await arrivals.json()) as {
    items: Array<{ event: ProtocolEvent }>;
    total: number;
  };
  expect(events.total).toBe(2);
  expect(
    events.items.every((item) => item.event.type === 'arrival' && item.event.ring === newRing),
  ).toBe(true);
  await expectNoHorizontalOverflow(page);
});

test('opens the exact arrival and clock interval then resolves a reset with observed evidence', async ({
  page,
  request,
}) => {
  const raceId = fixtureId('clock');
  const ring = raceId + '-bird';
  const timerId = raceId + '-timer';
  await sendEvents(request, [
    registration(raceId, [ring]),
    { type: 'power_on', timer_id: timerId, seq: 10, clock: '2000-01-01T00:00:00.000Z' },
    {
      type: 'arrival',
      timer_id: timerId,
      seq: 11,
      race_id: raceId,
      ring,
      clock: '2000-01-01T00:30:00.000Z',
    },
  ]);
  const issue = await issueFor(request, raceId, 'missing_clock_check');
  await openEnglish(page, { race_id: raceId });
  const card = page.locator('[data-review-id="' + issue.id + '"]');
  await card.locator('summary').click();
  await card.getByRole('link', { name: 'Inspect arrival', exact: true }).click();
  await expect(page.getByRole('tab', { name: /^Arrival audit/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.locator('.audit-table tbody tr')).toHaveCount(1);
  await expect(page.locator('.audit-table tbody')).toContainText('#11');
  await page.goto('/review?' + new URLSearchParams({ race_id: raceId }).toString());
  await card.getByRole('link', { name: 'Inspect this clock interval', exact: true }).click();
  expect(new URL(page.url()).searchParams.get('timer_id')).toBe(timerId);
  expect(new URL(page.url()).searchParams.get('segment_start')).toBe('10');
  await expect(page.locator('.selected-segment')).toHaveCount(1);
  await expect(page.locator('.selected-segment')).toContainText('Selected interval');
  await page.goto('/review?' + new URLSearchParams({ race_id: raceId }).toString());
  await card.getByRole('button', { name: 'Record a clock check', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Record an observed clock check', exact: true });
  await expect(dialog.getByLabel('Clock check sequence', { exact: true })).toHaveValue('');
  await expect(dialog.getByLabel('Observed reference time, UTC', { exact: true })).toHaveValue('');
  await dialog.getByLabel('Clock check sequence', { exact: true }).fill('12');
  await dialog
    .getByLabel('Observed timer reading, UTC', { exact: true })
    .fill('2026-02-31T00:40:00.000Z');
  await dialog
    .getByLabel('Observed reference time, UTC', { exact: true })
    .fill('2026-06-01T08:10:00.000Z');
  await dialog.getByRole('button', { name: 'Preview impact', exact: true }).click();
  await expect(dialog.getByRole('alert')).toHaveText(
    'Enter a valid sequence and two valid UTC timestamps ending in Z or +00:00.',
  );
  await dialog
    .getByLabel('Observed timer reading, UTC', { exact: true })
    .fill('2000-01-01T00:40:00.000Z');
  await dialog
    .getByLabel('Observed reference time, UTC', { exact: true })
    .fill('2026-06-01T08:10:00.000Z');
  await dialog.getByRole('button', { name: 'Preview impact', exact: true }).click();
  const confirm = dialog.getByRole('button', { name: 'Confirm clock check', exact: true });
  await expect(confirm).toBeDisabled();
  await expect(dialog.getByText(/1 entries clarified/)).toBeVisible();
  await dialog.getByRole('checkbox').check();
  await confirm.click();
  await expect(dialog).not.toBeVisible();
  await expect
    .poll(async () => (await raceDetail(request, raceId)).results[0]?.speed_m_per_min)
    .toBe(1000);
  expect(
    (await reviewQueue(request)).issues.some(
      (item) => item.id === issue.id && item.scope === 'active',
    ),
  ).toBe(false);
  await expectNoHorizontalOverflow(page);
});

test('prevents known aliases of the same bird from being entered twice in a new race', async ({
  page,
  request,
}) => {
  const baseRace = fixtureId('known-alias');
  const oldRing = baseRace + '-old';
  const newRing = baseRace + '-new';
  const raceId = fixtureId('duplicate-entry');
  await sendEvents(request, [{ type: 'ring_replaced', old_ring: oldRing, new_ring: newRing }]);
  await openEnglish(page, {});
  await page.getByRole('button', { name: 'New race', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'New race', exact: true });
  await dialog.getByLabel('Race ID', { exact: true }).fill(raceId);
  await dialog.getByLabel('Release date and time', { exact: true }).fill('2026-06-01T07:00');
  await dialog.getByLabel('Ring', { exact: true }).fill(oldRing);
  await dialog.getByLabel('Loft ID', { exact: true }).fill(raceId + '-loft');
  await dialog.getByLabel('Distance, km', { exact: true }).fill('60');
  await dialog.getByRole('button', { name: 'Add bird', exact: true }).click();
  await dialog.getByLabel('Ring', { exact: true }).nth(1).fill(newRing);
  await dialog.getByRole('button', { name: 'Create race', exact: true }).click();
  await expect(dialog.getByRole('alert')).toHaveText(
    'Rings ' +
      oldRing +
      ' and ' +
      newRing +
      ' are already linked to the same bird. Keep one entry for this bird.',
  );
  expect((await request.get('/api/races/' + encodeURIComponent(raceId))).status()).toBe(404);
  await dialog
    .getByLabel('Ring', { exact: true })
    .nth(1)
    .fill(raceId + '-other-bird');
  await dialog.getByRole('button', { name: 'Create race', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  expect((await raceDetail(request, raceId)).entries).toHaveLength(2);
});

test('shows nanosecond clock conflicts exactly and offers inspection without an invented correction', async ({
  page,
  request,
}) => {
  const raceId = fixtureId('precise-conflict');
  const timerId = raceId + '-timer';
  const ring = raceId + '-bird';
  const firstTime = '2026-06-01T08:10:00.000000001Z';
  const secondTime = '2026-06-01T08:10:00.000000002Z';
  await sendEvents(request, [
    registration(raceId, [ring]),
    { type: 'power_on', timer_id: timerId, seq: 1, clock: '2000-01-01T00:00:00.000Z' },
    {
      type: 'arrival',
      timer_id: timerId,
      seq: 2,
      race_id: raceId,
      ring,
      clock: '2000-01-01T00:30:00.000Z',
    },
    {
      type: 'clock_check',
      timer_id: timerId,
      seq: 3,
      clock: '2000-01-01T00:40:00.000Z',
      true_time: firstTime,
    },
    {
      type: 'clock_check',
      timer_id: timerId,
      seq: 4,
      clock: '2000-01-01T00:40:00.000Z',
      true_time: secondTime,
    },
  ]);
  await openEnglish(page, { race_id: raceId });
  await expect(
    page.getByRole('heading', { name: 'Clock checks disagree', exact: true }),
  ).toBeVisible();
  await page.locator('.review-evidence > summary').click();
  await expect(page.getByText(firstTime, { exact: true })).toBeVisible();
  await expect(page.getByText(secondTime, { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Record a clock check', exact: true })).toHaveCount(
    0,
  );
  await expect(page.getByText('Corrected arrival: Time unresolved', { exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test('resolves conflicting intervals only after reviewing an observed missing restart', async ({
  page,
  request,
}) => {
  const raceId = fixtureId('missing-restart');
  const timerId = raceId + '-timer';
  const ring = raceId + '-bird';
  await sendEvents(request, [
    registration(raceId, [ring]),
    { type: 'power_on', timer_id: timerId, seq: 1, clock: '2000-01-01T00:00:00.000Z' },
    {
      type: 'clock_check',
      timer_id: timerId,
      seq: 3,
      clock: '2000-01-01T00:10:00.000Z',
      true_time: '2026-06-01T07:10:00.000Z',
    },
    {
      type: 'arrival',
      timer_id: timerId,
      seq: 6,
      race_id: raceId,
      ring,
      clock: '2000-01-01T00:05:00.000Z',
    },
    {
      type: 'clock_check',
      timer_id: timerId,
      seq: 7,
      clock: '2000-01-01T00:10:00.000Z',
      true_time: '2026-06-01T08:10:00.000Z',
    },
  ]);
  const issue = await issueFor(request, raceId, 'conflicting_clock_checks');
  await openEnglish(page, { race_id: raceId });
  await page
    .locator('[data-review-id="' + issue.id + '"]')
    .getByRole('button', { name: 'Record a missed restart', exact: true })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Record an observed restart', exact: true });
  await expect(dialog.getByLabel('Restart event sequence', { exact: true })).toHaveValue('');
  await expect(dialog.getByLabel('Timer reading at restart, UTC', { exact: true })).toHaveValue('');
  await dialog.getByLabel('Restart event sequence', { exact: true }).fill('4');
  await dialog
    .getByLabel('Timer reading at restart, UTC', { exact: true })
    .fill('2000-01-01T00:00:00.000Z');
  await dialog.getByRole('button', { name: 'Preview impact', exact: true }).click();
  const confirm = dialog.getByRole('button', { name: 'Confirm restart record', exact: true });
  await expect(confirm).toBeDisabled();
  expect((await raceDetail(request, raceId)).results).toEqual([]);
  await dialog.getByRole('checkbox').check();
  await confirm.click();
  await expect(dialog).not.toBeVisible();
  await expect
    .poll(async () => (await raceDetail(request, raceId)).results[0]?.speed_m_per_min)
    .toBe(923.08);
  const checks = await request.get('/api/events', {
    params: { timer_id: timerId, type: 'clock_check' },
  });
  expect(((await checks.json()) as { total: number }).total).toBe(2);
  expect(
    (await reviewQueue(request)).issues.some(
      (item) => item.id === issue.id && item.scope === 'active',
    ),
  ).toBe(false);
  await expectNoHorizontalOverflow(page);
});

test('blocks a replacement that would merge different registrations and preserves the source data', async ({
  page,
  request,
}) => {
  const raceId = fixtureId('conflict');
  const first = raceId + '-first';
  const second = raceId + '-second';
  const visitor = raceId + '-visitor';
  await sendEvents(request, [
    registration(raceId, [first, second]),
    {
      type: 'arrival',
      timer_id: raceId + '-timer',
      seq: 1,
      race_id: raceId,
      ring: visitor,
      clock: '2026-06-01T08:00:00.000Z',
    },
  ]);
  await openEnglish(page, { race_id: raceId });
  await page.getByRole('button', { name: 'Review a known replacement', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'One bird. A new ring.', exact: true });
  await dialog.getByLabel('Old ring', { exact: true }).fill(first);
  await dialog.getByLabel('New ring', { exact: true }).fill(second);
  await dialog.getByRole('button', { name: 'Preview impact', exact: true }).click();
  await expect(
    dialog.getByText('This link would merge different entries from the same race.', {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    dialog.getByRole('button', { name: 'Confirm replacement', exact: true }),
  ).toBeDisabled();
  await expect(dialog.getByRole('checkbox')).toHaveCount(0);
  const detail = await raceDetail(request, raceId);
  expect(detail.entries.map((entry) => entry.aliases)).toEqual([[first], [second]]);
  expect(detail.results).toEqual([]);
  await expectNoHorizontalOverflow(page);
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
});

test('requires a new preview when related evidence changes before confirmation', async ({
  page,
  request,
}) => {
  const raceId = fixtureId('stale');
  const oldRing = raceId + '-old';
  const newRing = raceId + '-new';
  const timerId = raceId + '-timer';
  await sendEvents(request, [
    registration(raceId, [oldRing]),
    {
      type: 'arrival',
      timer_id: timerId,
      seq: 1,
      race_id: raceId,
      ring: newRing,
      clock: '2026-06-01T08:00:00.000Z',
    },
  ]);
  await openEnglish(page, { race_id: raceId });
  await page.getByRole('button', { name: 'Review a known replacement', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'One bird. A new ring.', exact: true });
  await dialog.getByLabel('Old ring', { exact: true }).fill(oldRing);
  await dialog.getByRole('button', { name: 'Preview impact', exact: true }).click();
  await dialog.getByRole('checkbox').check();
  await sendEvents(request, [
    {
      type: 'arrival',
      timer_id: timerId,
      seq: 2,
      race_id: raceId,
      ring: newRing,
      clock: '2026-06-01T08:05:00.000Z',
    },
  ]);
  await dialog.getByRole('button', { name: 'Confirm replacement', exact: true }).click();
  await expect(dialog.getByRole('alert')).toHaveText(
    'The data changed. Preview the impact again before saving.',
  );
  await expect(dialog.getByRole('checkbox')).toHaveCount(0);
  expect((await raceDetail(request, raceId)).results).toEqual([]);
  await dialog.getByRole('button', { name: 'Preview impact', exact: true }).click();
  await expect(dialog.getByRole('checkbox')).not.toBeChecked();
  await dialog.getByRole('checkbox').check();
  await dialog.getByRole('button', { name: 'Confirm replacement', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  expect((await raceDetail(request, raceId)).results).toHaveLength(1);
});

test('keeps clock diagnostics without affected entries outside the active queue', async ({
  page,
  request,
}) => {
  const timerId = fixtureId('idle-timer');
  await sendEvents(request, [
    { type: 'power_on', timer_id: timerId, seq: 1, clock: '2000-01-01T00:00:00.000Z' },
  ]);
  const issues = (await reviewQueue(request)).issues.filter(
    (issue) => issue.timer?.timer_id === timerId,
  );
  expect(issues).toHaveLength(1);
  expect(issues[0]?.scope).toBe('informational');
  await openEnglish(page, { timer_id: timerId });
  await expect(page.locator('[data-review-id]')).toHaveCount(0);
  await page.getByRole('button', { name: /^Other observations/ }).click();
  await expect(page.locator('[data-review-id]')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Record a clock check', exact: true })).toHaveCount(
    0,
  );
  await page.locator('.review-evidence > summary').click();
  await expect(page.getByRole('link', { name: 'Open source events', exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test('prefills only the missing race identifier and accepts a registration from original records', async ({
  page,
  request,
}) => {
  const raceId = fixtureId('missing-race');
  const ring = raceId + '-bird';
  await sendEvents(request, [
    {
      type: 'arrival',
      timer_id: raceId + '-timer',
      seq: 1,
      race_id: raceId,
      ring,
      clock: '2026-06-01T08:00:00.000Z',
    },
  ]);
  await openEnglish(page, { race_id: raceId });
  await expect(
    page.getByRole('heading', { name: 'Race registration is missing', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Create race', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'New race', exact: true });
  await expect(dialog.getByLabel('Race ID', { exact: true })).toHaveValue(raceId);
  await expect(dialog.getByLabel('Release date and time', { exact: true })).toHaveValue('');
  await expect(dialog.getByLabel('Ring', { exact: true })).toHaveValue('');
  await dialog.getByLabel('Release date and time', { exact: true }).fill('2026-06-01T07:00');
  await dialog.getByLabel('Ring', { exact: true }).fill(ring);
  await dialog.getByLabel('Loft ID', { exact: true }).fill(raceId + '-loft');
  await dialog.getByLabel('Distance, km', { exact: true }).fill('60');
  await dialog.getByRole('button', { name: 'Create race', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(raceId);
  expect((await raceDetail(request, raceId)).results[0]?.speed_m_per_min).toBe(1000);
  expect(
    (await reviewQueue(request)).issues.some(
      (issue) =>
        issue.kind === 'missing_race' && issue.races.some((race) => race.race_id === raceId),
    ),
  ).toBe(false);
  await expectNoHorizontalOverflow(page);
});

test('finds a timer beyond the observation sample and opens every exact-ring arrival in the journal', async ({
  page,
  request,
}) => {
  const raceId = fixtureId('full-evidence');
  const ring = raceId + '-visitor/?%2F';
  const timers = Array.from(
    { length: 26 },
    (_, index) => raceId + '-timer-' + String(index).padStart(2, '0'),
  );
  await sendEvents(request, [
    registration(raceId, [raceId + '-bird']),
    ...timers.map((timer_id) => ({
      type: 'arrival' as const,
      timer_id,
      seq: 1,
      race_id: raceId,
      ring,
      clock: '2026-06-01T08:00:00.000Z',
    })),
  ]);
  const issue = await issueFor(request, raceId, 'unknown_ring');
  expect(issue.observations).toHaveLength(25);
  expect(issue.observation_count).toBe(26);
  expect(issue.timer_ids).toContain(timers[25]);
  expect(issue.observations.some((arrival) => arrival.timer_id === timers[25])).toBe(false);
  await openEnglish(page, { race_id: raceId, timer_id: timers[25]! });
  const card = page.locator('[data-review-id="' + issue.id + '"]');
  await expect(card).toBeVisible();
  await card.locator('summary').click();
  await expect(
    card.getByText('Showing 25 of 26 observations. The journal contains every source event.', {
      exact: true,
    }),
  ).toBeVisible();
  await card.getByRole('link', { name: 'Open source events', exact: true }).click();
  expect(new URL(page.url()).searchParams.get('ring')).toBe(ring);
  await expect(
    page.getByRole('searchbox', { name: 'Detected ring (exact)', exact: true }),
  ).toHaveValue(ring);
  await expect(page.getByText('26 of 26 events', { exact: true })).toBeVisible();
  await expect(page.locator('.journal-event')).toHaveCount(26);
  await expectNoHorizontalOverflow(page);
});
