import { describe, expect, it, vi } from 'vitest';
import { createTransport, PermanentHttpError } from '../../src/simulator/transport.js';

describe('simulator HTTP delivery', () => {
  it('retries network errors and temporary server failures with identical serialized payloads', async () => {
    const body = { type: 'arrival', timer_id: 'timer', seq: 7, ring: 'first' };
    const sent: string[] = [];
    const waits: number[] = [];
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
      sent.push(String(init?.body));
      if (sent.length === 1) throw new TypeError('Connection reset');
      if (sent.length === 2) return new Response('Unavailable', { status: 503 });
      return new Response(JSON.stringify({ accepted: true, duplicate: true }), { status: 200 });
    });
    const request = createTransport({
      baseUrl: 'http://localhost:3000/',
      signal: new AbortController().signal,
      fetcher,
      sleep: async (ms) => {
        waits.push(ms);
        body.ring = 'changed';
      },
    });
    await expect(request('/events', body)).resolves.toEqual({ accepted: true, duplicate: true });
    expect(sent).toHaveLength(3);
    expect(new Set(sent).size).toBe(1);
    expect(JSON.parse(sent[0]!).ring).toBe('first');
    expect(waits).toEqual([500, 1000]);
  });

  it('stops on permanent conflicts instead of skipping or rewriting a rejected event', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('Conflicting event', { status: 409 }));
    const sleep = vi.fn(async () => undefined);
    const request = createTransport({
      baseUrl: 'http://localhost:3000',
      signal: new AbortController().signal,
      fetcher,
      sleep,
    });
    await expect(request('/events', { seq: 1 })).rejects.toBeInstanceOf(PermanentHttpError);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('honors shutdown without starting another delivery attempt', async () => {
    const shutdown = new AbortController();
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => {
      shutdown.abort(new Error('Stop requested'));
      throw new TypeError('Connection reset');
    });
    const sleep = vi.fn(async () => undefined);
    const request = createTransport({
      baseUrl: 'http://localhost:3000',
      signal: shutdown.signal,
      fetcher,
      sleep,
    });
    await expect(request('/events', { seq: 1 })).rejects.toThrow('Connection reset');
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('retries rate limiting and caps backoff', async () => {
    let attempts = 0;
    const waits: number[] = [];
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => {
      attempts += 1;
      return attempts < 9 ? new Response('Slow down', { status: 429 }) : new Response('{}');
    });
    const request = createTransport({
      baseUrl: 'http://localhost:3000',
      signal: new AbortController().signal,
      fetcher,
      sleep: async (ms) => {
        waits.push(ms);
      },
    });
    await request('/events', { seq: 1 });
    expect(waits).toEqual([500, 1000, 2000, 4000, 8000, 10000, 10000, 10000]);
  });
});
