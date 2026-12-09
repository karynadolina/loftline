import { randomUUID } from 'node:crypto';
import { expect, test as base, type APIRequestContext, type Page } from '@playwright/test';
import type { RaceDetail, RaceEvent } from '../../src/shared/contracts.js';

const test = base.extend<{ browserSafety: void }>({
  browserSafety: [
    async ({ page }, use) => {
      const errors: string[] = [];
      const dialogs: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('dialog', async (dialog) => {
        dialogs.push(dialog.message());
        await dialog.dismiss();
      });
      await page.addInitScript(() => {
        Reflect.set(globalThis, '__loftlineXss', 0);
      });
      await use();
      expect(errors).toEqual([]);
      expect(dialogs).toEqual([]);
    },
    { auto: true },
  ],
});

test.use({ locale: 'en-GB', timezoneId: 'UTC' });

function registration(raceId: string, ring: string, loft = 'security-loft'): RaceEvent {
  return {
    type: 'race',
    race_id: raceId,
    release_at: '2026-06-01T07:00:00.000Z',
    entries: [{ ring, loft_id: loft }],
    distances_m: { [loft]: 60000 },
  };
}

async function openEnglish(page: Page, path = '/') {
  const ready = page.waitForResponse(
    (response) => new URL(response.url()).pathname === '/api/overview' && response.ok(),
  );
  await page.goto(path);
  await ready;
  await page.getByRole('button', { name: /^(Англійська|English)$/ }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
}

async function raceDetail(request: APIRequestContext, raceId: string): Promise<RaceDetail> {
  const response = await request.get('/api/race', { params: { race_id: raceId } });
  await expect(response).toBeOK();
  return response.json() as Promise<RaceDetail>;
}

async function renameThroughInterface(page: Page, name: string) {
  await page.getByRole('button', { name: 'Rename race', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Rename race', exact: true });
  await dialog.getByLabel('Race name', { exact: true }).fill(name);
  await dialog.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
}

async function expectNoInjectedContent(page: Page) {
  expect(await page.evaluate(() => Reflect.get(globalThis, '__loftlineXss'))).toBe(0);
  await expect(page.locator('[data-loftline-attack]')).toHaveCount(0);
  await expect(page.locator('a[href^="javascript:"], a[href^="data:"]')).toHaveCount(0);
}

test('keeps literal percent-encoded and slash race identifiers distinct during navigation and mutation', async ({
  page,
  request,
}) => {
  const token = randomUUID().slice(0, 8);
  const literalId = 'security-' + token + '%2Fneighbor';
  const slashId = 'security-' + token + '/neighbor';
  const literalName = 'Literal percent record ' + token;
  const slashName = 'Slash record ' + token;
  for (const [raceId, name] of [
    [literalId, literalName],
    [slashId, slashName],
  ] as const) {
    await expect(
      await request.post('/events', { data: registration(raceId, raceId + '-bird') }),
    ).toBeOK();
    await expect(
      await request.patch('/api/races/' + encodeURIComponent(raceId), { data: { name } }),
    ).toBeOK();
  }
  await openEnglish(page);
  await page.locator('.race-name-link').filter({ hasText: literalName }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(literalName);
  const newName = 'Renamed literal record ' + token;
  await renameThroughInterface(page, newName);
  expect((await raceDetail(request, literalId)).summary.name).toBe(newName);
  expect((await raceDetail(request, slashId)).summary.name).toBe(slashName);
  const exportLink = page.getByRole('link', { name: 'Export CSV', exact: true });
  await expect(exportLink).toHaveAttribute(
    'href',
    '/api/races/' + encodeURIComponent(literalId) + '/export.csv',
  );
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(newName);
  await page.goto('/race/' + encodeURIComponent(slashId));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(slashName);
});

test('preserves dot-only race identifiers in browser navigation, updates and CSV downloads', async ({
  page,
  request,
}) => {
  const names: Record<string, string> = {
    '.': 'Security single dot race',
    '..': 'Security double dot race',
  };
  for (const raceId of ['.', '..']) {
    const ring = raceId === '.' ? 'security-single-dot-bird' : 'security-double-dot-bird';
    await expect(await request.post('/events', { data: registration(raceId, ring) })).toBeOK();
    await expect(
      await request.patch('/api/race', {
        params: { race_id: raceId },
        data: { name: names[raceId] },
      }),
    ).toBeOK();
  }
  for (const raceId of ['.', '..']) {
    const otherId = raceId === '.' ? '..' : '.';
    const otherBefore = (await raceDetail(request, otherId)).summary.name;
    await openEnglish(page);
    await page.locator('.race-name-link').filter({ hasText: names[raceId] }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(names[raceId]!);
    expect(new URL(page.url()).pathname).toBe('/race');
    expect(new URL(page.url()).searchParams.get('race_id')).toBe(raceId);
    const updatedName = names[raceId] + ' ' + randomUUID().slice(0, 8);
    await renameThroughInterface(page, updatedName);
    expect((await raceDetail(request, raceId)).summary.name).toBe(updatedName);
    expect((await raceDetail(request, otherId)).summary.name).toBe(otherBefore);
    const exportLink = page.getByRole('link', { name: 'Export CSV', exact: true });
    await expect(exportLink).toHaveAttribute('href', '/api/race/export.csv?race_id=' + raceId);
    const download = page.waitForEvent('download');
    await exportLink.click();
    expect((await download).suggestedFilename()).toBe('race-results.csv');
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(updatedName);
  }
});

test('renders hostile stored identifiers and race names as literal text across browser surfaces', async ({
  page,
  request,
}) => {
  const token = randomUUID().slice(0, 8);
  const ring =
    'security-' +
    token +
    '-<img data-loftline-attack="ring" src="/loftline-xss-marker" onerror="globalThis.__loftlineXss=1">';
  const timerId =
    'security-' + token + '-<svg data-loftline-attack="timer" onload="globalThis.__loftlineXss=2">';
  const raceId = 'security-' + token + '-"><img data-loftline-attack="race" src=x>/..?#';
  const name =
    'Security ' +
    token +
    ' <script data-loftline-attack="name">globalThis.__loftlineXss=3</script>';
  const markerRequests: string[] = [];
  page.on('request', (browserRequest) => {
    if (new URL(browserRequest.url()).pathname === '/loftline-xss-marker')
      markerRequests.push(browserRequest.url());
  });
  await expect(
    await request.post('/events', { data: registration(raceId, ring, 'constructor') }),
  ).toBeOK();
  await expect(
    await request.post('/events', {
      data: {
        type: 'arrival',
        race_id: raceId,
        ring,
        timer_id: timerId,
        seq: 1,
        clock: '2026-06-01T08:00:00.000Z',
      },
    }),
  ).toBeOK();
  await expect(
    await request.patch('/api/races/' + encodeURIComponent(raceId), { data: { name } }),
  ).toBeOK();
  await openEnglish(page);
  await expect(page.locator('.race-name-link').filter({ hasText: name })).toBeVisible();
  await expectNoInjectedContent(page);
  await page.locator('.race-name-link').filter({ hasText: name }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
  await page
    .getByRole('button', { name: 'Explain result for ' + ring, exact: true })
    .first()
    .click();
  const result = page.getByRole('dialog', { name: 'Behind the result', exact: true });
  await expect(result.getByText(ring, { exact: true }).first()).toBeVisible();
  await expectNoInjectedContent(page);
  await result.getByRole('button', { name: 'Close', exact: true }).click();
  await page.goto('/birds');
  await page
    .getByRole('searchbox', { name: 'Search a ring or linked ring', exact: true })
    .fill(ring);
  await expect(
    page.getByRole('button', { name: 'View bird ' + ring, exact: true }).first(),
  ).toBeVisible();
  await expectNoInjectedContent(page);
  await page.goto('/timers');
  await page.getByRole('searchbox', { name: 'Search timer ID', exact: true }).fill(timerId);
  await expect(page.locator('.timer-card h2')).toHaveText(timerId);
  await expectNoInjectedContent(page);
  await page.goto(
    '/activity?' + new URLSearchParams({ race_id: raceId, type: 'arrival' }).toString(),
  );
  await expect(page.getByText('1 of 1 events', { exact: true })).toBeVisible();
  await page.locator('.journal-event > summary').click();
  await expect(page.getByLabel('Original event', { exact: true })).toContainText(
    JSON.stringify(ring),
  );
  await expectNoInjectedContent(page);
  expect(markerRequests).toEqual([]);
});

test('ignores hostile locale storage values and persists only a supported locale', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'loftline.locale',
      '<img data-loftline-attack="locale" onerror="globalThis.__loftlineXss=7">',
    );
  });
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'uk');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'У кожного польоту своя історія.',
  );
  await expect.poll(() => page.evaluate(() => localStorage.getItem('loftline.locale'))).toBe('uk');
  await expectNoInjectedContent(page);
  await page.getByRole('button', { name: 'Англійська', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('loftline.locale'))).toBe('en');
});
