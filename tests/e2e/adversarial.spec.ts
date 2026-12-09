import { randomUUID } from 'node:crypto';
import {
  expect,
  test as base,
  type APIRequestContext,
  type Locator,
  type Page,
} from '@playwright/test';
import type {
  EventPage,
  ProtocolEvent,
  RaceDetail,
  RaceEvent,
  SimulationSettings,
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
  return 'e2e-adversarial-' + name + '-' + randomUUID().slice(0, 8);
}

function registration(raceId: string, ring: string): RaceEvent {
  return {
    type: 'race',
    race_id: raceId,
    release_at: '2026-06-01T07:00:00.000Z',
    entries: [{ ring, loft_id: raceId + '-loft' }],
    distances_m: { [raceId + '-loft']: 60000 },
  };
}

async function sendEvents(request: APIRequestContext, events: ProtocolEvent[]) {
  for (const event of events) await expect(await request.post('/events', { data: event })).toBeOK();
}

async function raceDetail(request: APIRequestContext, raceId: string): Promise<RaceDetail> {
  const response = await request.get('/api/race', { params: { race_id: raceId } });
  await expect(response).toBeOK();
  return response.json() as Promise<RaceDetail>;
}

async function openEnglish(page: Page, path = '/') {
  await page.goto(path);
  await page.getByRole('button', { name: /^(Англійська|English)$/ }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
}

async function fillEntry(dialog: Locator, ring: string, loft: string) {
  await dialog.getByLabel('Ring', { exact: true }).fill(ring);
  await dialog.getByLabel('Loft ID', { exact: true }).fill(loft);
  await dialog.getByLabel('Distance, km', { exact: true }).fill('60');
}

async function fillUtcRelease(dialog: Locator, value = '2026-06-01T07:00:00.000Z') {
  await dialog.getByLabel('Time entry format', { exact: true }).selectOption('utc');
  await dialog.getByLabel('Exact release timestamp, UTC', { exact: true }).fill(value);
}

async function unknownRingFixture(request: APIRequestContext, name: string, padded = false) {
  const raceId = fixtureId(name);
  const oldRing = (padded ? '  ' : '') + raceId + '-old' + (padded ? '  ' : '');
  const newRing = (padded ? '  ' : '') + raceId + '-new' + (padded ? '  ' : '');
  await sendEvents(request, [
    registration(raceId, oldRing),
    {
      type: 'arrival',
      timer_id: raceId + '-timer',
      seq: 1,
      race_id: raceId,
      ring: newRing,
      clock: '2026-06-01T08:00:00.000Z',
    },
  ]);
  return { raceId, oldRing, newRing };
}

async function openReplacement(page: Page, raceId: string, oldRing: string) {
  await openEnglish(page, '/review?' + new URLSearchParams({ race_id: raceId }).toString());
  await page.getByRole('button', { name: 'Review a known replacement', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'One bird. A new ring.', exact: true });
  await dialog.getByLabel('Old ring', { exact: true }).fill(oldRing);
  return dialog;
}

async function expectNoHorizontalOverflow(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() =>
        Math.max(document.body.scrollWidth, document.documentElement.scrollWidth),
      ),
    )
    .toBeLessThanOrEqual(page.viewportSize()!.width + 1);
}

test('registers the exact missing race and preserves whitespace in every opaque identifier', async ({
  page,
  request,
}) => {
  const raceId = '  ' + fixtureId('exact-registration') + '  ';
  const ring = '  ' + fixtureId('exact-ring') + '  ';
  const loft = '  ' + fixtureId('exact-loft') + '  ';
  await sendEvents(request, [
    {
      type: 'arrival',
      timer_id: fixtureId('exact-timer'),
      seq: 1,
      race_id: raceId,
      ring,
      clock: '2026-06-01T08:00:00.000Z',
    },
  ]);
  await openEnglish(page, '/review?' + new URLSearchParams({ race_id: raceId }).toString());
  await page.getByRole('button', { name: 'Create race', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'New race', exact: true });
  await expect(dialog.getByLabel('Race ID', { exact: true })).toHaveValue(raceId);
  await fillEntry(dialog, ring, loft);
  await fillUtcRelease(dialog);
  await dialog.getByRole('button', { name: 'Create race', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  const detail = await raceDetail(request, raceId);
  expect(detail.race.race_id).toBe(raceId);
  expect(detail.race.entries).toEqual([{ ring, loft_id: loft }]);
  expect(Object.keys(detail.race.distances_m)).toEqual([loft]);
  expect(detail.results.map((result) => result.ring)).toEqual([ring]);
  expect(detail.results[0]?.speed_m_per_min).toBe(1000);
  expect((await request.get('/api/race', { params: { race_id: raceId.trim() } })).status()).toBe(
    404,
  );
  await expectNoHorizontalOverflow(page);
});

test('reviews and commits padded ring identifiers without linking their trimmed neighbours', async ({
  page,
  request,
}) => {
  const { raceId, oldRing, newRing } = await unknownRingFixture(request, 'exact-replacement', true);
  const neighbourId = fixtureId('trimmed-neighbour');
  await sendEvents(request, [registration(neighbourId, oldRing.trim())]);
  const dialog = await openReplacement(page, raceId, oldRing);
  await expect(dialog.getByLabel('New ring', { exact: true })).toHaveValue(newRing);
  const previewRequest = page.waitForRequest(
    (outgoing) =>
      outgoing.method() === 'POST' &&
      new URL(outgoing.url()).pathname === '/api/ring-replacements/preview',
  );
  await dialog.getByRole('button', { name: 'Preview impact', exact: true }).click();
  expect((await previewRequest).postDataJSON()).toEqual({ old_ring: oldRing, new_ring: newRing });
  await dialog.getByRole('checkbox').check();
  await dialog.getByRole('button', { name: 'Confirm replacement', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  expect((await raceDetail(request, raceId)).results[0]?.ring).toBe(oldRing);
  expect((await raceDetail(request, neighbourId)).results).toEqual([]);
  const response = await request.get('/api/events', { params: { type: 'ring_replaced' } });
  const events = (await response.json()) as EventPage;
  const saved = events.items
    .map((item) => item.event)
    .find((event) => event.type === 'ring_replaced' && event.old_ring === oldRing);
  expect(saved).toEqual({ type: 'ring_replaced', old_ring: oldRing, new_ring: newRing });
  expect(
    events.items.some(
      ({ event }) =>
        event.type === 'ring_replaced' &&
        event.old_ring === oldRing.trim() &&
        event.new_ring === newRing.trim(),
    ),
  ).toBe(false);
});

test.describe('local clock changes', () => {
  test.use({ timezoneId: 'Europe/Kyiv' });

  test('rejects missing and repeated wall times and preserves a nanosecond UTC release', async ({
    page,
    request,
  }) => {
    const raceId = fixtureId('clock-change');
    await openEnglish(page);
    await page.getByRole('button', { name: 'New race', exact: true }).first().click();
    const dialog = page.getByRole('dialog', { name: 'New race', exact: true });
    await dialog.getByLabel('Race ID', { exact: true }).fill(raceId);
    await fillEntry(dialog, raceId + '-ring', raceId + '-loft');
    const release = dialog.getByLabel('Release date and time', { exact: true });
    const submit = dialog.getByRole('button', { name: 'Create race', exact: true });
    await release.fill('2026-03-29T03:30');
    await submit.click();
    await expect(dialog.getByRole('alert')).toContainText(
      'This local date or time does not exist.',
    );
    await expect(release).toHaveValue('2026-03-29T03:30');
    await release.fill('2026-10-25T03:30');
    await submit.click();
    await expect(dialog.getByRole('alert')).toContainText('This local time occurs twice');
    expect((await request.get('/api/race', { params: { race_id: raceId } })).status()).toBe(404);
    const original = '2026-10-25T01:30:00.123456789+00:00';
    await fillUtcRelease(dialog, original);
    await dialog.getByLabel('Time entry format', { exact: true }).selectOption('local');
    await expect(release).toHaveValue('2026-10-25T03:30');
    await dialog.getByLabel('Time entry format', { exact: true }).selectOption('utc');
    await expect(dialog.getByLabel('Exact release timestamp, UTC', { exact: true })).toHaveValue(
      original,
    );
    const registrationRequest = page.waitForRequest(
      (outgoing) =>
        outgoing.method() === 'POST' &&
        new URL(outgoing.url()).pathname === '/api/race-registrations',
    );
    await submit.click();
    expect((await registrationRequest).postDataJSON().release_at).toBe(original);
    await expect(dialog).not.toBeVisible();
    expect((await raceDetail(request, raceId)).race.release_at).toBe(
      '2026-10-25T01:30:00.123456789Z',
    );
    const source = (await (
      await request.get('/api/events', { params: { race_id: raceId, type: 'race' } })
    ).json()) as EventPage;
    expect(source.items[0]?.event.type).toBe('race');
    expect((source.items[0]?.event as RaceEvent).release_at).toBe(original);
    await expectNoHorizontalOverflow(page);
  });
});

test('keeps acknowledged simulator settings when all subsequent settings reads fail', async ({
  page,
  request,
}) => {
  const original = (await (await request.get('/api/simulation')).json()) as SimulationSettings;
  const savedSeed = original.seed === 777 ? 778 : 777;
  try {
    await openEnglish(page, '/simulator');
    const seed = page.getByRole('spinbutton', { name: /^Scenario seed/ });
    await expect(seed).toHaveValue(String(original.seed));
    await page.route('**/api/simulation', async (route) => {
      if (route.request().method() === 'GET')
        await route.fulfill({
          status: 503,
          json: { error: 'unavailable', message: 'Read outage' },
        });
      else await route.continue();
    });
    await seed.fill(String(savedSeed));
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(page.getByText('Simulation settings saved.', { exact: true })).toBeVisible();
    await expect(
      page.getByText('The latest refresh failed. Showing the last available data.', {
        exact: true,
      }),
    ).toBeVisible();
    await expect(seed).toHaveValue(String(savedSeed));
    await expect(page.getByRole('button', { name: 'Save changes', exact: true })).toBeDisabled();
    expect(((await (await request.get('/api/simulation')).json()) as SimulationSettings).seed).toBe(
      savedSeed,
    );
  } finally {
    await page.unroute('**/api/simulation');
    await expect(
      await request.patch('/api/simulation', {
        data: {
          paused: original.paused,
          scenario: original.scenario,
          interval_ms: original.interval_ms,
          seed: original.seed,
        },
      }),
    ).toBeOK();
  }
});

test('finishes an acknowledged replacement while background refresh requests are stalled', async ({
  page,
  request,
}) => {
  const { raceId, oldRing } = await unknownRingFixture(request, 'stalled-refresh');
  const dialog = await openReplacement(page, raceId, oldRing);
  await dialog.getByRole('button', { name: 'Preview impact', exact: true }).click();
  await dialog.getByRole('checkbox').check();
  let releaseReads = () => {};
  const reads = new Promise<void>((resolve) => {
    releaseReads = resolve;
  });
  const pattern = /\/api\/(overview|review)(?:\?|$)/;
  await page.route(pattern, async (route) => {
    await reads;
    await route.continue().catch(() => {});
  });
  try {
    await dialog.getByRole('button', { name: 'Confirm replacement', exact: true }).click();
    await expect(dialog).not.toBeVisible({ timeout: 3000 });
    await expect(page.getByText('Ring replacement recorded.', { exact: true })).toBeVisible();
    expect((await raceDetail(request, raceId)).results[0]?.ring).toBe(oldRing);
  } finally {
    releaseReads();
    await page.unrouteAll({ behavior: 'wait' });
  }
});

test('keeps the race draft after a lost acknowledgement and retries the identical accepted event', async ({
  page,
  request,
}) => {
  const raceId = fixtureId('lost-ack');
  const ring = '  ' + raceId + '-ring  ';
  const loft = '  ' + raceId + '-loft  ';
  await openEnglish(page);
  await page.clock.install();
  await page.getByRole('button', { name: 'New race', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: 'New race', exact: true });
  await dialog.getByLabel('Race ID', { exact: true }).fill(raceId);
  await fillEntry(dialog, ring, loft);
  await fillUtcRelease(dialog);
  let accepted = () => {};
  const delivered = new Promise<void>((resolve) => {
    accepted = resolve;
  });
  let releaseResponse = () => {};
  const held = new Promise<void>((resolve) => {
    releaseResponse = resolve;
  });
  let status = 0;
  await page.route('**/api/race-registrations', async (route) => {
    const response = await route.fetch();
    status = response.status();
    accepted();
    await held;
    await route.abort('failed').catch(() => {});
  });
  try {
    await dialog.getByRole('button', { name: 'Create race', exact: true }).click();
    await delivered;
    expect(status).toBe(201);
    expect((await raceDetail(request, raceId)).race.entries).toEqual([{ ring, loft_id: loft }]);
    await page.clock.fastForward(16000);
    await expect(dialog.getByRole('alert')).toContainText(
      'the server may already have received it',
    );
    await expect(dialog.getByLabel('Race ID', { exact: true })).toHaveValue(raceId);
    await expect(dialog.getByLabel('Ring', { exact: true })).toHaveValue(ring);
    await expect(dialog.getByLabel('Loft ID', { exact: true })).toHaveValue(loft);
    await expect(dialog.getByRole('button', { name: 'Create race', exact: true })).toBeEnabled();
    await expect(page.getByText('The race is on the flight board.', { exact: true })).toHaveCount(
      0,
    );
  } finally {
    releaseResponse();
    await page.unrouteAll({ behavior: 'wait' });
  }
  const retryResponse = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      new URL(response.url()).pathname === '/api/race-registrations',
  );
  await dialog.getByRole('button', { name: 'Create race', exact: true }).click();
  const retried = await retryResponse;
  expect(retried.status()).toBe(200);
  expect(await retried.json()).toEqual({ accepted: true, duplicate: true });
  await expect(dialog).not.toBeVisible();
  const events = (await (
    await request.get('/api/events', { params: { race_id: raceId, type: 'race' } })
  ).json()) as EventPage;
  expect(events.total).toBe(1);
  expect(events.items[0]?.event).toEqual({
    type: 'race',
    race_id: raceId,
    release_at: '2026-06-01T07:00:00.000Z',
    entries: [{ ring, loft_id: loft }],
    distances_m: { [loft]: 60000 },
  });
});

test('keeps rename and close bound to their original race during cached history navigation', async ({
  page,
  request,
}) => {
  const firstId = fixtureId('first-target');
  const secondId = fixtureId('second-target');
  const originalName = 'Original second race';
  const changedName = 'Only the second race changes';
  await sendEvents(request, [registration(firstId, firstId + '-ring')]);
  await openEnglish(page, '/race/' + encodeURIComponent(firstId));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(firstId);
  await page.getByRole('button', { name: 'New race', exact: true }).first().click();
  const creation = page.getByRole('dialog', { name: 'New race', exact: true });
  await creation.getByLabel(/Race name/).fill(originalName);
  await creation.getByLabel('Race ID', { exact: true }).fill(secondId);
  await fillEntry(creation, secondId + '-ring', secondId + '-loft');
  await fillUtcRelease(creation);
  await creation.getByRole('button', { name: 'Create race', exact: true }).click();
  await expect(creation).not.toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(originalName);
  await page.getByRole('button', { name: 'Rename race', exact: true }).click();
  const rename = page.getByRole('dialog', { name: 'Rename race', exact: true });
  await rename.getByLabel('Race name', { exact: true }).fill(changedName);
  await page.goBack();
  await expect(page).toHaveURL(new RegExp('/race/' + firstId + '$'));
  await expect(rename.getByLabel('Race name', { exact: true })).toHaveValue(changedName);
  await expect(rename).toContainText('Changes apply to ' + originalName + ' · ' + secondId);
  await rename.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(rename).not.toBeVisible();
  expect((await raceDetail(request, secondId)).summary.name).toBe(changedName);
  expect((await raceDetail(request, firstId)).summary.name).toBe(firstId);
  await page.goForward();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(changedName);
  await page.getByRole('button', { name: 'Close race', exact: true }).click();
  const close = page.getByRole('dialog', { name: 'Close this race?', exact: true });
  await page.goBack();
  await expect(page).toHaveURL(new RegExp('/race/' + firstId + '$'));
  await expect(close).toContainText('Changes apply to ' + changedName + ' · ' + secondId);
  await close.getByRole('button', { name: 'Close race', exact: true }).click();
  await expect(close).not.toBeVisible();
  expect((await raceDetail(request, secondId)).summary.closed_at).not.toBeNull();
  expect((await raceDetail(request, firstId)).summary.closed_at).toBeNull();
});

test('keeps complete mutation targets and keyboard controls inside dialogs for maximum length identifiers', async ({
  page,
  request,
}) => {
  const raceId = fixtureId('long-race').padEnd(200, 'R');
  const ring = fixtureId('long-ring').padEnd(200, 'G');
  const name = 'Ж'.repeat(120);
  const event = registration(raceId, ring);
  event.entries[0]!.loft_id = fixtureId('long-loft').padEnd(200, 'L');
  event.distances_m = { [event.entries[0]!.loft_id]: 60000 };
  await sendEvents(request, [event]);
  await expect(
    await request.patch('/api/race', { params: { race_id: raceId }, data: { name } }),
  ).toBeOK();
  await openEnglish(page, '/race/' + encodeURIComponent(raceId));
  await page.getByRole('button', { name: 'Rename race', exact: true }).click();
  const rename = page.getByRole('dialog', { name: 'Rename race', exact: true });
  await expect(rename).toContainText(raceId);
  await expect
    .poll(() => rename.evaluate((element) => element.scrollWidth - element.clientWidth))
    .toBeLessThanOrEqual(1);
  await rename.getByRole('button', { name: 'Cancel', exact: true }).focus();
  await page.keyboard.press('Tab');
  await expect(rename.getByRole('button', { name: 'Save changes', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(rename).not.toBeVisible();
  await expect(page.getByRole('button', { name: 'Rename race', exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Close race', exact: true }).click();
  const close = page.getByRole('dialog', { name: 'Close this race?', exact: true });
  await expect(close).toContainText(raceId);
  await expect
    .poll(() => close.evaluate((element) => element.scrollWidth - element.clientWidth))
    .toBeLessThanOrEqual(1);
  await expectNoHorizontalOverflow(page);
});

test('shows distinct nanosecond UTC times beside readable dates in both result explanations', async ({
  page,
  request,
}) => {
  const raceId = fixtureId('precise-explanation');
  const firstRing = raceId + '-first';
  const secondRing = raceId + '-second';
  const timerId = raceId + '-timer';
  const release = '2026-06-01T07:00:00.123456789Z';
  const firstClock = '2000-01-01T01:00:00.123456781Z';
  const secondClock = '2000-01-01T01:00:00.123456789Z';
  const firstArrival = '2026-06-01T08:00:00.123456773Z';
  const secondArrival = '2026-06-01T08:00:00.123456781Z';
  const race = registration(raceId, firstRing);
  race.release_at = release;
  race.entries.push({ ring: secondRing, loft_id: race.entries[0]!.loft_id });
  await sendEvents(request, [
    race,
    {
      type: 'power_on',
      timer_id: timerId,
      seq: 1,
      clock: '2000-01-01T00:00:00.123456789Z',
    },
    {
      type: 'arrival',
      race_id: raceId,
      ring: firstRing,
      timer_id: timerId,
      seq: 2,
      clock: firstClock,
    },
    {
      type: 'arrival',
      race_id: raceId,
      ring: secondRing,
      timer_id: timerId,
      seq: 3,
      clock: secondClock,
    },
    {
      type: 'clock_check',
      timer_id: timerId,
      seq: 4,
      clock: '2000-01-01T01:01:00.123456789Z',
      true_time: '2026-06-01T08:01:00.123456781Z',
    },
  ]);
  const detail = await raceDetail(request, raceId);
  expect(detail.results.map((result) => result.arrival_at)).toEqual([firstArrival, secondArrival]);
  await openEnglish(page, '/race/' + encodeURIComponent(raceId));
  let firstReadableArrival = '';
  for (const expected of [
    { ring: firstRing, clock: firstClock, arrival: firstArrival },
    { ring: secondRing, clock: secondClock, arrival: secondArrival },
  ]) {
    await page
      .getByRole('button', { name: 'Explain result for ' + expected.ring, exact: true })
      .first()
      .click();
    const dialog = page.getByRole('dialog', { name: 'Behind the result', exact: true });
    const times = [
      { label: 'Release', value: release },
      { label: 'Timer clock', value: expected.clock },
      { label: 'Corrected arrival', value: expected.arrival },
    ];
    for (const time of times) {
      const field = dialog.locator('.data-pair').filter({
        has: page.locator('dt').getByText(time.label, { exact: true }),
      });
      await expect(field.locator('.timestamp-detail > time')).toBeVisible();
      await expect(field.getByText('Exact UTC timestamp', { exact: true })).toBeVisible();
      await expect(field.locator('.timestamp-exact time')).toHaveText(time.value);
      await expect(field.locator('.timestamp-exact time')).toHaveAttribute('datetime', time.value);
    }
    const readableArrival = await dialog
      .locator('.data-pair')
      .filter({ has: page.locator('dt').getByText('Corrected arrival', { exact: true }) })
      .locator('.timestamp-detail > time')
      .innerText();
    if (expected.ring === firstRing) firstReadableArrival = readableArrival;
    else expect(readableArrival).toBe(firstReadableArrival);
    await expect
      .poll(() => dialog.evaluate((element) => element.scrollWidth - element.clientWidth))
      .toBeLessThanOrEqual(1);
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  }
  await page.getByRole('button', { name: 'Ukrainian', exact: true }).click();
  await page
    .getByRole('button', { name: 'Пояснити результат ' + firstRing, exact: true })
    .first()
    .click();
  const translated = page.getByRole('dialog', { name: 'За кожним результатом', exact: true });
  await expect(
    translated.getByText('Точна часова позначка UTC', { exact: true }).first(),
  ).toBeVisible();
  await expect(
    translated
      .locator('.data-pair')
      .filter({ has: page.locator('dt').getByText('Скоригований приліт', { exact: true }) })
      .locator('.timestamp-exact time'),
  ).toHaveText(firstArrival);
  await expectNoHorizontalOverflow(page);
});
