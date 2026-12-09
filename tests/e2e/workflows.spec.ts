import { randomUUID } from 'node:crypto';
import { expect, test as base, type APIRequestContext, type Page } from '@playwright/test';
import type {
  ProtocolEvent,
  RaceDetail,
  RaceEvent,
  SimulationSettings,
} from '../../src/shared/contracts.js';

const test = base.extend<{ clientErrors: string[] }>({
  clientErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await use(errors);
      expect(errors).toEqual([]);
    },
    { auto: true },
  ],
});

test.use({ locale: 'en-GB', timezoneId: 'UTC' });

function fixtureId(prefix: string): string {
  return `e2e-${prefix}-${randomUUID().slice(0, 8)}`;
}

async function sendEvents(request: APIRequestContext, events: ProtocolEvent[]) {
  for (const event of events) await expect(await request.post('/events', { data: event })).toBeOK();
}

function registration(raceId: string, ring: string): RaceEvent {
  return {
    type: 'race',
    race_id: raceId,
    release_at: '2026-06-01T07:00:00.000Z',
    entries: [{ ring, loft_id: `${raceId}-loft` }],
    distances_m: { [`${raceId}-loft`]: 60000 },
  };
}

async function openPage(page: Page, path = '/') {
  const ready = page.waitForResponse(
    (response) => new URL(response.url()).pathname === '/api/overview' && response.ok(),
  );
  await page.goto(path);
  await ready;
}

async function openEnglish(page: Page, path = '/') {
  await openPage(page, path);
  await page.getByRole('button', { name: /^(Англійська|English)$/ }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
}

async function expectNoHorizontalOverflow(page: Page) {
  const viewport = page.viewportSize();
  expect(viewport).not.toBeNull();
  await expect
    .poll(async () =>
      page.evaluate(() =>
        Math.max(document.body.scrollWidth, document.documentElement.scrollWidth),
      ),
    )
    .toBeLessThanOrEqual(viewport!.width + 1);
}

test('defaults to Ukrainian and persists an English interface after reload', async ({ page }) => {
  await openPage(page);
  await expect(page.locator('html')).toHaveAttribute('lang', 'uk');
  await expect(
    page.getByRole('heading', { level: 1, name: 'У кожного польоту своя історія.' }),
  ).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await page.getByRole('button', { name: 'Англійська', exact: true }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Every flight tells a story.' }),
  ).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.reload();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Every flight tells a story.' }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'English', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expectNoHorizontalOverflow(page);
});

test('creates a race through the form and explains real results in speed order', async ({
  page,
  request,
}) => {
  const raceId = fixtureId('form');
  const firstRing = `${raceId}-alpha`;
  const fasterRing = `${raceId}-beta`;
  const name = `Sunrise flight ${raceId}`;
  await openEnglish(page);
  await page.getByRole('button', { name: 'New race', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: 'New race', exact: true });
  await dialog.getByLabel(/Race name/).fill(name);
  await dialog.getByLabel('Race ID', { exact: true }).fill(raceId);
  await dialog.getByLabel(/Release date and time/).fill('2026-06-01T07:00');
  await dialog.getByLabel('Ring', { exact: true }).fill(firstRing);
  await dialog.getByLabel('Loft ID', { exact: true }).fill(`${raceId}-north`);
  await dialog.getByLabel('Distance, km', { exact: true }).fill('60');
  await dialog.getByRole('button', { name: 'Add bird', exact: true }).click();
  await dialog.getByLabel('Ring', { exact: true }).nth(1).fill(fasterRing);
  await dialog.getByLabel('Loft ID', { exact: true }).nth(1).fill(`${raceId}-south`);
  await dialog.getByLabel('Distance, km', { exact: true }).nth(1).fill('90');
  await dialog.getByRole('button', { name: 'Create race', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/race/${raceId}$`));
  await expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible();
  const raceResponse = await request.get(`/api/races/${raceId}`);
  await expect(raceResponse).toBeOK();
  const detail = (await raceResponse.json()) as RaceDetail;
  expect(detail.race.release_at).toBe('2026-06-01T07:00:00.000Z');
  const arrivalAt = new Date(Date.parse(detail.race.release_at) + 3600000).toISOString();
  await sendEvents(request, [
    {
      type: 'arrival',
      timer_id: `${raceId}-north-timer`,
      seq: 1,
      race_id: raceId,
      ring: firstRing,
      clock: arrivalAt,
    },
    {
      type: 'arrival',
      timer_id: `${raceId}-south-timer`,
      seq: 1,
      race_id: raceId,
      ring: fasterRing,
      clock: arrivalAt,
    },
  ]);
  const standings = page.getByRole('tabpanel');
  await expect(standings.getByRole('row')).toHaveCount(3, { timeout: 12000 });
  await expect(standings.getByRole('row').nth(1)).toContainText(fasterRing);
  await expect(standings.getByRole('row').nth(1)).toContainText('1,500.00');
  await expect(standings.getByRole('row').nth(2)).toContainText('1,000.00');
  await page
    .getByRole('button', { name: `Explain result for ${fasterRing}`, exact: true })
    .first()
    .click();
  const explanation = page.getByRole('dialog', { name: 'Behind the result', exact: true });
  await expect(explanation.getByText(`${raceId}-south-timer / #1`, { exact: true })).toBeVisible();
  await expect(explanation.getByText('No offset', { exact: true })).toBeVisible();
  await expect(explanation).toContainText('90000');
  await expect(explanation).toContainText('3600000');
  await explanation.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(explanation).not.toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test('withholds an uncalibrated arrival and updates the visible standings after a late clock check', async ({
  page,
  request,
}) => {
  const raceId = fixtureId('clock');
  const ring = `${raceId}-bird`;
  const timerId = `${raceId}-timer`;
  await sendEvents(request, [
    registration(raceId, ring),
    { type: 'power_on', timer_id: timerId, seq: 1, clock: '2000-01-01T00:00:00.000Z' },
    {
      type: 'arrival',
      timer_id: timerId,
      seq: 2,
      race_id: raceId,
      ring,
      clock: '2000-01-01T00:30:00.000Z',
    },
  ]);
  await openEnglish(page, `/race/${raceId}`);
  await expect(
    page.getByRole('heading', { name: 'The sky is still open.', exact: true }),
  ).toBeVisible();
  await page.getByRole('tab', { name: /^All entries/ }).click();
  const entry = page.getByRole('tabpanel').getByRole('row').filter({ hasText: ring });
  await expect(entry).toContainText('Awaiting clock check');
  expect(await (await request.get(`/races/${raceId}/results`)).json()).toEqual([]);
  await sendEvents(request, [
    {
      type: 'clock_check',
      timer_id: timerId,
      seq: 3,
      clock: '2000-01-01T01:00:00.000Z',
      true_time: '2026-06-01T08:00:00.000Z',
    },
  ]);
  await expect(entry).toContainText('Arrived', { timeout: 12000 });
  await page.getByRole('tab', { name: /^Standings/ }).click();
  await expect(page.getByRole('tabpanel')).toContainText('2,000.00');
  await page
    .getByRole('button', { name: `Explain result for ${ring}`, exact: true })
    .first()
    .click();
  const explanation = page.getByRole('dialog', { name: 'Behind the result', exact: true });
  await expect(explanation.getByText('Clock correction', { exact: true })).toBeVisible();
  await expect(explanation.getByText(`${timerId} / #2`, { exact: true })).toBeVisible();
  expect(await (await request.get(`/races/${raceId}/results`)).json()).toEqual([
    { ring, speed_m_per_min: 2000 },
  ]);
});

test('records a ring replacement through the interface and resolves an earlier unknown arrival', async ({
  page,
  request,
}) => {
  const raceId = fixtureId('rings');
  const oldRing = `${raceId}-old`;
  const newRing = `${raceId}-new`;
  await sendEvents(request, [
    registration(raceId, oldRing),
    {
      type: 'arrival',
      timer_id: `${raceId}-timer`,
      seq: 1,
      race_id: raceId,
      ring: newRing,
      clock: '2026-06-01T08:00:00.000Z',
    },
  ]);
  expect(await (await request.get(`/races/${raceId}/results`)).json()).toEqual([]);
  await openEnglish(page, '/birds');
  await page.getByRole('button', { name: 'Record ring replacement', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'One bird. A new ring.', exact: true });
  await dialog.getByLabel('Old ring', { exact: true }).fill(oldRing);
  await dialog.getByLabel('New ring', { exact: true }).fill(newRing);
  await dialog.getByRole('button', { name: 'Preview impact', exact: true }).click();
  await dialog.getByRole('checkbox').check();
  await dialog.getByRole('button', { name: 'Confirm replacement', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect
    .poll(async () => (await request.get(`/races/${raceId}/results`)).json())
    .toEqual([{ ring: oldRing, speed_m_per_min: 1000 }]);
  await page
    .getByRole('searchbox', { name: 'Search a ring or linked ring', exact: true })
    .fill(oldRing);
  await page
    .getByRole('button', { name: `View bird ${newRing}`, exact: true })
    .first()
    .click();
  const bird = page.getByRole('dialog', { name: 'Bird record', exact: true });
  await expect(bird.getByText(oldRing, { exact: true })).toBeVisible();
  await expect(bird.getByText(newRing, { exact: true }).first()).toBeVisible();
  await bird.getByRole('button', { name: 'Close', exact: true }).click();
  await page.goto(`/race/${raceId}`);
  await page
    .getByRole('button', { name: `Explain result for ${oldRing}`, exact: true })
    .first()
    .click();
  const explanation = page.getByRole('dialog', { name: 'Behind the result', exact: true });
  await expect(explanation.getByText(newRing, { exact: true })).toBeVisible();
  await expect(explanation.getByText(oldRing, { exact: true })).toBeVisible();
});

test('filters the event journal and reveals original payloads without duplicated deliveries', async ({
  page,
  request,
}) => {
  const raceId = fixtureId('journal');
  const ring = `${raceId}-bird`;
  const timerId = `${raceId}-timer`;
  const first: ProtocolEvent = {
    type: 'arrival',
    timer_id: timerId,
    seq: 1,
    race_id: raceId,
    ring,
    clock: '2026-06-01T08:00:00.000Z',
  };
  await sendEvents(request, [
    registration(raceId, ring),
    first,
    first,
    {
      type: 'arrival',
      timer_id: timerId,
      seq: 2,
      race_id: raceId,
      ring,
      clock: '2026-06-01T08:05:00.000Z',
    },
    {
      type: 'clock_check',
      timer_id: timerId,
      seq: 3,
      clock: '2026-06-01T08:10:00.000Z',
      true_time: '2026-06-01T08:10:00.000Z',
    },
  ]);
  await openEnglish(page, '/activity');
  await page.getByRole('combobox', { name: 'Race ID', exact: true }).fill(raceId);
  await page.getByRole('combobox', { name: 'Event type', exact: true }).selectOption('arrival');
  await expect(page.getByText('2 of 2 events', { exact: true })).toBeVisible({ timeout: 12000 });
  const summaries = page.locator('summary').filter({ hasText: ring });
  await expect(summaries).toHaveCount(2);
  await summaries.first().click();
  const payload = page
    .getByLabel('Original event', { exact: true })
    .filter({ hasText: '"seq": 2' });
  await expect(payload).toBeVisible();
  await expect(payload).toContainText('"type": "arrival"');
  await expect(payload).toContainText(`"timer_id": "${timerId}"`);
  await expect(page).toHaveURL(new RegExp(`race_id=${raceId}`));
  await expectNoHorizontalOverflow(page);
});

test('pauses the simulator and persists scenario, seed, and delivery settings', async ({
  page,
  request,
}) => {
  const original = (await (await request.get('/api/simulation')).json()) as SimulationSettings;
  try {
    await expect(await request.patch('/api/simulation', { data: { paused: false } })).toBeOK();
    await openEnglish(page, '/simulator');
    await page.getByRole('button', { name: 'Pause simulation', exact: true }).click();
    await expect(
      page.getByRole('button', { name: 'Resume simulation', exact: true }),
    ).toBeVisible();
    await page
      .getByRole('group', { name: 'Flight scenario', exact: true })
      .getByText('Power interruption', { exact: true })
      .click();
    await expect(page.getByRole('radio', { name: /^Power interruption/ })).toBeChecked();
    await page.getByLabel(/Scenario seed/).fill('777');
    await page.getByLabel(/Delivery interval, ms/).fill('2400');
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(page.getByText('Simulation settings saved.', { exact: true })).toBeVisible();
    const saved = (await (await request.get('/api/simulation')).json()) as SimulationSettings;
    expect(saved).toMatchObject({
      paused: true,
      scenario: 'power_cut',
      seed: 777,
      interval_ms: 2400,
    });
    await page.reload();
    await expect(page.getByLabel(/Scenario seed/)).toHaveValue('777');
    await expect(page.getByLabel(/Delivery interval, ms/)).toHaveValue('2400');
    await expect(page.getByRole('radio', { name: /^Power interruption/ })).toBeChecked();
    await expect(
      page.getByRole('button', { name: 'Resume simulation', exact: true }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
  } finally {
    await expect(
      await request.patch('/api/simulation', {
        data: {
          paused: original.paused,
          scenario: original.scenario,
          seed: original.seed,
          interval_ms: original.interval_ms,
        },
      }),
    ).toBeOK();
  }
});
