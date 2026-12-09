import { setTimeout as delay } from 'node:timers/promises';

export const MAX_RESPONSE_BYTES = 1024 * 1024;

class ResponseLimitError extends Error {
  constructor() {
    super(`The simulator response exceeds ${MAX_RESPONSE_BYTES} bytes`);
    this.name = 'ResponseLimitError';
  }
}

function validatedBaseUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('APP_URL must be an absolute HTTP or HTTPS URL');
  }
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.href.includes('?') ||
    url.href.includes('#')
  ) {
    throw new Error('APP_URL must use HTTP or HTTPS without credentials, a query, or a fragment');
  }
  return url.href.replace(/\/+$/, '');
}

async function readResponse(response: Response): Promise<string> {
  if (!response.body) return '';
  const contentLength = response.headers.get('content-length');
  if (contentLength !== null && Number(contentLength) > MAX_RESPONSE_BYTES) {
    await response.body.cancel().catch(() => undefined);
    throw new ResponseLimitError();
  }
  const reader = response.body.getReader();
  let buffer = new Uint8Array(16384);
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const nextLength = length + value.byteLength;
      if (nextLength > MAX_RESPONSE_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new ResponseLimitError();
      }
      if (nextLength > buffer.byteLength) {
        const expanded = new Uint8Array(
          Math.min(MAX_RESPONSE_BYTES, Math.max(nextLength, buffer.byteLength * 2)),
        );
        expanded.set(buffer.subarray(0, length));
        buffer = expanded;
      }
      buffer.set(value, length);
      length = nextLength;
    }
    return new TextDecoder().decode(buffer.subarray(0, length));
  } finally {
    reader.releaseLock();
  }
}

export class PermanentHttpError extends Error {
  constructor(
    readonly status: number,
    readonly path: string,
    detail: string,
  ) {
    super(`Simulator request ${path} was rejected with ${status}: ${detail}`);
    this.name = 'PermanentHttpError';
  }
}

export type TransportOptions = {
  baseUrl: string;
  signal: AbortSignal;
  fetcher?: typeof fetch;
  sleep?: (milliseconds: number, signal: AbortSignal) => Promise<void>;
  onRetry?: (message: string) => void;
};

export function createTransport(options: TransportOptions) {
  const fetcher = options.fetcher ?? fetch;
  const sleep = options.sleep ?? ((ms, signal) => delay(ms, undefined, { signal }));
  const baseUrl = validatedBaseUrl(options.baseUrl);

  return async function request<T>(
    path: string,
    body?: unknown,
    method?: string,
    responseMode: 'json' | 'ack' = 'json',
  ): Promise<T> {
    const requestBody = body === undefined ? undefined : JSON.stringify(body);
    let attempts = 0;
    while (true) {
      options.signal.throwIfAborted();
      try {
        const response = await fetcher(`${baseUrl}${path}`, {
          method: method ?? (body === undefined ? 'GET' : 'POST'),
          redirect: 'manual',
          body: requestBody,
          headers: {
            accept: 'application/json',
            ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          },
          signal: AbortSignal.any([options.signal, AbortSignal.timeout(8000)]),
        });
        if (response.ok) {
          if (responseMode === 'ack') {
            await response.body?.cancel().catch(() => undefined);
            return undefined as T;
          }
          const content = await readResponse(response);
          return (content ? JSON.parse(content) : undefined) as T;
        }
        const detail = (await readResponse(response)).slice(0, 500);
        if (
          response.status !== 408 &&
          response.status !== 425 &&
          response.status !== 429 &&
          response.status < 500
        ) {
          throw new PermanentHttpError(response.status, path, detail);
        }
        throw new Error(`HTTP ${response.status} from ${path}: ${detail}`);
      } catch (error) {
        if (
          error instanceof PermanentHttpError ||
          error instanceof ResponseLimitError ||
          options.signal.aborted
        )
          throw error;
        attempts += 1;
        const wait = Math.min(500 * 2 ** Math.min(attempts - 1, 5), 10000);
        const message = error instanceof Error ? error.message : String(error);
        options.onRetry?.(`${message}; retrying the same request in ${wait} ms`);
        await sleep(wait, options.signal);
      }
    }
  };
}
