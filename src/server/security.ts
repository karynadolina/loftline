import type { FastifyRequest } from 'fastify';
import { HttpError } from './errors.js';

export const defaultAllowedHosts = ['localhost', '127.0.0.1', '[::1]', 'app'] as const;

function authority(value: string) {
  const match =
    /^(\[[0-9a-fA-F:.]+\]|[a-zA-Z0-9](?:[a-zA-Z0-9.-]*[a-zA-Z0-9])?)(?::([0-9]{1,5}))?$/.exec(
      value,
    );
  if (!match?.[1] || value.length > 260) return undefined;
  const port = match[2] === undefined ? undefined : Number(match[2]);
  if (port !== undefined && (port < 1 || port > 65535)) return undefined;
  try {
    new URL(`http://${value}`);
    return { hostname: match[1].toLowerCase(), port };
  } catch {
    return undefined;
  }
}

export function createRequestGuard(allowedHosts: readonly string[] = defaultAllowedHosts) {
  if (allowedHosts.length === 0) throw new Error('At least one allowed hostname is required');
  const hosts = new Set(
    allowedHosts.map((host) => {
      const parsed = authority(host);
      if (!parsed || parsed.port !== undefined)
        throw new Error('Allowed hosts must be exact hostnames without ports or wildcards');
      return parsed.hostname;
    }),
  );

  return (request: FastifyRequest) => {
    const host = request.headers.host;
    const parsedHost = typeof host === 'string' ? authority(host) : undefined;
    if (!parsedHost || !hosts.has(parsedHost.hostname))
      throw new HttpError(403, 'untrusted_host', 'The request hostname is not allowed');

    const origin = request.headers.origin;
    if (origin !== undefined) {
      let allowed = false;
      if (typeof origin === 'string') {
        try {
          const parsedOrigin = new URL(origin);
          allowed =
            parsedOrigin.origin === origin &&
            parsedOrigin.origin === new URL(`${request.protocol}://${host}`).origin;
        } catch {
          allowed = false;
        }
      }
      if (!allowed)
        throw new HttpError(403, 'untrusted_origin', 'The request must use the same origin');
    }

    if (
      !['GET', 'HEAD', 'OPTIONS'].includes(request.method) &&
      ['cross-site', 'same-site'].includes(String(request.headers['sec-fetch-site']))
    )
      throw new HttpError(403, 'cross_site_request', 'Cross-site mutations are not allowed');
  };
}
