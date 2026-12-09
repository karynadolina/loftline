import { createServer, type Server } from 'node:http';
import { mkdtemp, open, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_RESPONSE_BYTES,
  PermanentHttpError,
  createTransport,
} from '../../src/simulator/transport.js';
import { MAX_STATE_BYTES, freshState, loadState, saveState } from '../../src/simulator/state.js';
import type { ProtocolEvent } from '../../src/shared/contracts.js';

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
}

async function close(server: Server): Promise<void> {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
}

async function checkpointPath(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'loftline-security-checkpoint-'));
  directories.push(directory);
  return join(directory, 'state.json');
}

describe('simulator transport security boundaries', () => {
  it.each([
    'file:///etc/passwd',
    'ftp://localhost/state',
    'http://user:example@localhost',
    'http://localhost?target=other',
    'http://localhost/#fragment',
    'http://localhost/?',
    'http://localhost/#',
    'not a URL',
  ])('rejects an unsafe or ambiguous application URL %s before sending requests', (baseUrl) => {
    const fetcher = vi.fn<typeof fetch>();
    expect(() =>
      createTransport({ baseUrl, signal: new AbortController().signal, fetcher }),
    ).toThrow('APP_URL');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('rejects a cross-origin redirect without forwarding the event body to its target', async () => {
    const received: string[] = [];
    const target = createServer(async (request, response) => {
      const body: Buffer[] = [];
      for await (const chunk of request) body.push(chunk as Buffer);
      received.push(Buffer.concat(body).toString('utf8'));
      response.setHeader('Content-Type', 'application/json');
      response.end('{"accepted":true}');
    });
    const targetUrl = await listen(target);
    const redirector = createServer((_request, response) => {
      response.writeHead(307, { Location: targetUrl + '/unexpected' });
      response.end();
    });
    const sourceUrl = await listen(redirector);
    try {
      const request = createTransport({ baseUrl: sourceUrl, signal: new AbortController().signal });
      await expect(
        request('/events', { type: 'arrival', ring: 'private-event' }),
      ).rejects.toBeInstanceOf(PermanentHttpError);
      expect(received).toEqual([]);
    } finally {
      await Promise.all([close(target), close(redirector)]);
    }
  });

  it.each([200, 503])(
    'cancels an oversized streamed HTTP %i response without retrying it',
    async (status) => {
      const cancel = vi.fn();
      const sleep = vi.fn(async () => undefined);
      let produced = 0;
      const chunkSize = 65536;
      const fetcher = vi.fn<typeof fetch>().mockImplementation(
        async () =>
          new Response(
            new ReadableStream<Uint8Array>({
              pull(controller) {
                produced += chunkSize;
                controller.enqueue(new Uint8Array(chunkSize).fill(120));
              },
              cancel,
            }),
            { status },
          ),
      );
      const request = createTransport({
        baseUrl: 'http://localhost:3000',
        signal: new AbortController().signal,
        fetcher,
        sleep,
      });
      await expect(request('/health')).rejects.toThrow('response exceeds');
      expect(cancel).toHaveBeenCalledOnce();
      expect(produced).toBeLessThanOrEqual(MAX_RESPONSE_BYTES + chunkSize * 2);
      expect(fetcher).toHaveBeenCalledOnce();
      expect(sleep).not.toHaveBeenCalled();
    },
  );

  it('accepts a JSON response at the byte limit without truncating it', async () => {
    const value = 'x'.repeat(MAX_RESPONSE_BYTES - 2);
    const request = createTransport({
      baseUrl: 'http://localhost:3000/',
      signal: new AbortController().signal,
      fetcher: vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(value))),
    });
    await expect(request('/health')).resolves.toBe(value);
  });
});

describe('simulator checkpoint security boundaries', () => {
  it('rejects incomplete event payloads without replacing a valid checkpoint', async () => {
    const path = await checkpointPath();
    const state = freshState();
    await saveState(path, state);
    const previous = await readFile(path, 'utf8');
    state.batch = {
      race_id: 'security-incomplete',
      name: 'Incomplete checkpoint',
      scenario: 'clean',
      seed: 1,
      cursor: 0,
      events: [{ type: 'arrival' } as ProtocolEvent],
    };
    await expect(saveState(path, state)).rejects.toThrow('expected schema');
    expect(await readFile(path, 'utf8')).toBe(previous);
    await writeFile(path, JSON.stringify(state), 'utf8');
    await expect(loadState(path)).rejects.toThrow('Cannot read simulator state');
  });

  it('rejects an oversized checkpoint before parsing or replacing it', async () => {
    const path = await checkpointPath();
    const file = await open(path, 'w');
    try {
      await file.truncate(MAX_STATE_BYTES + 1);
    } finally {
      await file.close();
    }
    await expect(loadState(path)).rejects.toThrow('Cannot read simulator state');
    expect((await stat(path)).size).toBe(MAX_STATE_BYTES + 1);
  });

  it('rejects invalid UTF-8 and unknown checkpoint fields without silently restarting', async () => {
    const path = await checkpointPath();
    await writeFile(path, Buffer.from([0x7b, 0xff, 0x7d]));
    await expect(loadState(path)).rejects.toThrow('Cannot read simulator state');
    await writeFile(path, JSON.stringify({ ...freshState(), unexpected: true }));
    await expect(loadState(path)).rejects.toThrow('Cannot read simulator state');
  });

  it('preserves private atomic checkpoint writes and leaves no temporary files', async () => {
    const path = await checkpointPath();
    const state = freshState();
    await saveState(path, state);
    state.sent_events = 1;
    await saveState(path, state);
    expect(await loadState(path)).toEqual(state);
    if (process.platform !== 'win32') expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect(await readdir(join(path, '..'))).toEqual(['state.json']);
  });
});
