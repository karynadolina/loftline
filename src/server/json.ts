import type { FastifyBodyParser, FastifyInstance } from 'fastify';
import { raceRegistrationSchema } from './validation.js';

export function createProtocolJsonParser(
  app: Pick<FastifyInstance, 'getDefaultJsonParser'>,
): FastifyBodyParser<string> {
  const parse = app.getDefaultJsonParser('error', 'error');
  return (request, body, done) => {
    parse(request, body, (error, value: unknown) => {
      if (!error) {
        done(null, value);
        return;
      }
      let recovered: unknown;
      try {
        const input = JSON.parse(body) as unknown;
        if (
          input !== null &&
          typeof input === 'object' &&
          'type' in input &&
          input.type === 'race' &&
          'distances_m' in input &&
          input.distances_m !== null &&
          typeof input.distances_m === 'object' &&
          Object.hasOwn(input.distances_m, '__proto__')
        ) {
          const result = raceRegistrationSchema.safeParse(input);
          if (result.success) recovered = result.data;
        }
      } catch {}
      if (recovered !== undefined) done(null, recovered);
      else done(error);
    });
  };
}
