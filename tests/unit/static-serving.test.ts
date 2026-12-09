import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app.js';

describe('application shell delivery', () => {
  let directory: string;
  let app: Awaited<ReturnType<typeof createApp>>;

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'loftline-static-serving-'));
    await mkdir(join(directory, 'assets'));
    await writeFile(join(directory, 'index.html'), '<html><body>Application shell</body></html>');
    await writeFile(join(directory, 'assets', 'app-a1b2c3.js'), 'export const version = 1;');
    app = await createApp({ pool: {} as pg.Pool, staticDirectory: directory });
  });

  afterAll(async () => {
    await app?.close();
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  it.each(['/', '/index.html', '/race/example'])(
    'prevents stale HTML after a deployment at %s',
    async (url) => {
      const response = await app.inject({ url });
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toContain('text/html');
      expect(response.headers['cache-control']).toBe('no-store');
    },
  );

  it('keeps fingerprinted build assets cacheable', async () => {
    const response = await app.inject({ url: '/assets/app-a1b2c3.js' });
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toContain('immutable');
    expect(response.headers['cache-control']).toContain('max-age=31536000');
  });

  it('returns a JSON error for unknown API paths instead of the application shell', async () => {
    const response = await app.inject({ url: '/api/missing-endpoint' });
    expect(response.statusCode).toBe(404);
    expect(response.headers['content-type']).toContain('application/json');
    expect(response.json()).toEqual({ error: 'not_found', message: 'This route does not exist' });
  });

  it('rejects an unrepresentable race identifier in a mutation URL before querying the database', async () => {
    const response = await app.inject({
      method: 'PATCH',
      url: '/api/races/%00',
      payload: { name: 'Safe name' },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error).toBe('validation_error');
  });
});
