import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import helmet from '@fastify/helmet';
import type pg from 'pg';
import { projectEvents } from '../domain/project.js';
import type {
  ClockCheckEvent,
  PowerOnEvent,
  Projection,
  RingReplacedEvent,
  StoredEvent,
} from '../shared/contracts.js';
import { HttpError } from './errors.js';
import { createProtocolJsonParser } from './json.js';
import { Repository } from './repository.js';
import { buildReview, reviewWithSettings, type ReviewModel } from './review.js';
import {
  previewReviewAction,
  verifyRaceRegistration,
  verifyReviewAction,
} from './review-actions.js';
import { createRequestGuard } from './security.js';
import { exportCsv, overview, summarizeRace } from './views.js';
import {
  eventQuerySchema,
  clockCommitSchema,
  clockPreviewSchema,
  heartbeatSchema,
  identifierSchema,
  powerOnCommitSchema,
  powerOnPreviewSchema,
  raceQuerySchema,
  raceRegistrationSchema,
  raceSettingsSchema,
  replacementCommitSchema,
  replacementPreviewSchema,
  simulationPatchSchema,
  validate,
  validateEvent,
} from './validation.js';

export async function createApp(options: {
  pool: pg.Pool;
  logger?: boolean;
  staticDirectory?: string | false;
  allowedHosts?: readonly string[];
}) {
  const app = Fastify({
    logger: options.logger ?? false,
    bodyLimit: 2 * 1024 * 1024,
    requestTimeout: 30000,
    connectionTimeout: 30000,
    keepAliveTimeout: 5000,
    onProtoPoisoning: 'error',
    onConstructorPoisoning: 'error',
    trustProxy: false,
    routerOptions: { maxParamLength: 1000 },
  });
  const repository = new Repository(options.pool);
  const guardRequest = createRequestGuard(options.allowedHosts);
  app.addContentTypeParser(
    'application/json',
    { parseAs: 'string' },
    createProtocolJsonParser(app),
  );
  let cachedProjection:
    | { revision: string; value: Projection; events: StoredEvent[]; review?: ReviewModel }
    | undefined;

  async function readProjection() {
    const previous = cachedProjection;
    const snapshot = await repository.snapshot(previous?.revision);
    const events = snapshot.events ?? previous?.events;
    if (!events) throw new Error('The event snapshot is missing');
    let current = previous;
    if (!current || snapshot.revision !== current.revision) {
      const raw = events.map((row) => row.event);
      const value = projectEvents(raw);
      current = { revision: snapshot.revision, value, events };
    }
    if (!cachedProjection || BigInt(current.revision) >= BigInt(cachedProjection.revision))
      cachedProjection = current;
    return { snapshot: { ...snapshot, events }, projection: current.value, cache: current };
  }

  async function readModel() {
    const { cache, ...model } = await readProjection();
    cache.review ??= buildReview(
      cache.value,
      cache.events.map((row) => row.event),
    );
    return { ...model, review: cache.review };
  }

  async function findRace(raceId: string) {
    validate(identifierSchema, raceId);
    const { snapshot, projection } = await readProjection();
    const race = projection.races.find((item) => item.race.race_id === raceId);
    if (!race) throw new HttpError(404, 'race_not_found', 'The race has not been registered');
    return { snapshot, projection, race };
  }

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        fontSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'none'"],
        frameAncestors: ["'none'"],
        formAction: ["'self'"],
        scriptSrcAttr: ["'none'"],
        upgradeInsecureRequests: null,
      },
    },
    crossOriginEmbedderPolicy: false,
  });

  app.addHook('onRequest', async (request, reply) => {
    if (!request.url.startsWith('/assets/')) reply.header('Cache-Control', 'no-store');
    guardRequest(request);
  });

  app.addHook('onSend', async (request, reply, payload) => {
    if (!request.url.startsWith('/assets/')) reply.header('Cache-Control', 'no-store');
    return payload;
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof HttpError)
      return reply.code(error.statusCode).send({
        error: error.code,
        message: error.message,
        ...(error.details ? { details: error.details } : {}),
      });
    const statusCode =
      typeof error === 'object' &&
      error !== null &&
      'statusCode' in error &&
      typeof error.statusCode === 'number'
        ? error.statusCode
        : 500;
    if (statusCode >= 500) {
      request.log.error({ err: error }, 'Request failed');
      return reply.code(503).send({
        error: 'service_unavailable',
        message:
          'The request could not be completed. Retry with the same event after the service recovers.',
      });
    }
    return reply.code(statusCode).send({
      error: 'invalid_request',
      message: error instanceof Error ? error.message : 'The request is invalid',
    });
  });

  app.get('/health', async () => {
    await options.pool.query('SELECT 1');
    return { status: 'ok', database: 'ready' };
  });

  app.post('/events', async (request, reply) => {
    const result = await repository.accept(validateEvent(request.body));
    return reply.code(result.duplicate ? 200 : 201).send(result);
  });

  app.post('/api/race-registrations', async (request, reply) => {
    const event = validate(raceRegistrationSchema, request.body);
    const result = await repository.accept(event, ({ events }) =>
      verifyRaceRegistration(events, event),
    );
    return reply.code(result.duplicate ? 200 : 201).send(result);
  });

  app.get<{ Params: { race_id: string } }>('/races/:race_id/results', async (request) => {
    const { race } = await findRace(request.params.race_id);
    return race.results.map(({ ring, speed_m_per_min }) => ({ ring, speed_m_per_min }));
  });

  app.get('/api/overview', async () => {
    const { snapshot, projection, review } = await readModel();
    return overview(projection, snapshot, review);
  });

  app.get('/api/review', async () => {
    const { snapshot, review } = await readModel();
    return { revision: snapshot.revision, ...reviewWithSettings(review, snapshot.settings) };
  });

  app.get<{ Params: { race_id: string } }>('/api/races/:race_id', async (request) => {
    const { race, snapshot } = await findRace(request.params.race_id);
    return {
      ...race,
      summary: summarizeRace(
        race,
        snapshot.settings.find((setting) => setting.race_id === race.race.race_id),
      ),
    };
  });

  app.get('/api/race', async (request) => {
    const { race_id } = validate(raceQuerySchema, request.query);
    const { race, snapshot } = await findRace(race_id);
    return {
      ...race,
      summary: summarizeRace(
        race,
        snapshot.settings.find((setting) => setting.race_id === race.race.race_id),
      ),
    };
  });

  app.patch<{ Params: { race_id: string } }>('/api/races/:race_id', async (request) =>
    repository.updateRace(
      validate(identifierSchema, request.params.race_id),
      validate(raceSettingsSchema, request.body),
    ),
  );

  app.patch('/api/race', async (request) => {
    const { race_id } = validate(raceQuerySchema, request.query);
    return repository.updateRace(race_id, validate(raceSettingsSchema, request.body));
  });

  app.get<{ Params: { race_id: string } }>(
    '/api/races/:race_id/export.csv',
    async (request, reply) => {
      const { race } = await findRace(request.params.race_id);
      return reply
        .type('text/csv; charset=utf-8')
        .header('Content-Disposition', 'attachment; filename="race-results.csv"')
        .send(exportCsv(race));
    },
  );

  app.get('/api/race/export.csv', async (request, reply) => {
    const { race_id } = validate(raceQuerySchema, request.query);
    const { race } = await findRace(race_id);
    return reply
      .type('text/csv; charset=utf-8')
      .header('Content-Disposition', 'attachment; filename="race-results.csv"')
      .send(exportCsv(race));
  });

  app.get('/api/events', async (request) =>
    repository.eventPage(validate(eventQuerySchema, request.query)),
  );
  app.get('/api/simulation', async () => repository.getSimulation());
  app.patch('/api/simulation', async (request) =>
    repository.updateSimulation(validate(simulationPatchSchema, request.body)),
  );
  app.post('/api/simulation/heartbeat', async (request) => {
    await repository.heartbeat(validate(heartbeatSchema, request.body));
    return { accepted: true };
  });
  app.post('/api/ring-replacements/preview', async (request) => {
    const event = validateEvent({
      ...validate(replacementPreviewSchema, request.body),
      type: 'ring_replaced',
    }) as RingReplacedEvent;
    const { snapshot } = await readModel();
    return previewReviewAction(
      snapshot.events.map((row) => row.event),
      snapshot.revision,
      event,
    );
  });
  app.post('/api/ring-replacements', async (request, reply) => {
    const { preview_token, ...input } = validate(replacementCommitSchema, request.body);
    const event = validateEvent({ ...input, type: 'ring_replaced' }) as RingReplacedEvent;
    const result = await repository.accept(event, ({ events, revision }) =>
      verifyReviewAction(previewReviewAction(events, revision, event), preview_token),
    );
    return reply.code(result.duplicate ? 200 : 201).send(result);
  });
  app.post('/api/clock-checks/preview', async (request) => {
    const event: ClockCheckEvent = {
      ...validate(clockPreviewSchema, request.body),
      type: 'clock_check',
    };
    const { snapshot } = await readModel();
    return previewReviewAction(
      snapshot.events.map((row) => row.event),
      snapshot.revision,
      event,
    );
  });
  app.post('/api/clock-checks', async (request, reply) => {
    const { preview_token, ...input } = validate(clockCommitSchema, request.body);
    const event: ClockCheckEvent = { ...input, type: 'clock_check' };
    const result = await repository.accept(event, ({ events, revision }) =>
      verifyReviewAction(previewReviewAction(events, revision, event), preview_token),
    );
    return reply.code(result.duplicate ? 200 : 201).send(result);
  });
  app.post('/api/power-ons/preview', async (request) => {
    const event: PowerOnEvent = {
      ...validate(powerOnPreviewSchema, request.body),
      type: 'power_on',
    };
    const { snapshot } = await readModel();
    return previewReviewAction(
      snapshot.events.map((row) => row.event),
      snapshot.revision,
      event,
    );
  });
  app.post('/api/power-ons', async (request, reply) => {
    const { preview_token, ...input } = validate(powerOnCommitSchema, request.body);
    const event: PowerOnEvent = { ...input, type: 'power_on' };
    const result = await repository.accept(event, ({ events, revision }) =>
      verifyReviewAction(previewReviewAction(events, revision, event), preview_token),
    );
    return reply.code(result.duplicate ? 200 : 201).send(result);
  });

  const staticDirectory =
    options.staticDirectory === false
      ? undefined
      : (options.staticDirectory ?? resolve('web-dist'));
  if (staticDirectory && existsSync(resolve(staticDirectory, 'index.html'))) {
    await app.register(fastifyStatic, { root: staticDirectory, maxAge: '1y', immutable: true });
    app.setNotFoundHandler((request, reply) => {
      const path = request.url.split('?')[0] ?? '';
      const spaPath =
        path === '/' ||
        path === '/race' ||
        ['/birds', '/timers', '/activity', '/simulator', '/review'].includes(path) ||
        path.startsWith('/race/');
      if (request.method === 'GET' && spaPath)
        return reply.header('Cache-Control', 'no-store').type('text/html').sendFile('index.html');
      return reply.code(404).send({ error: 'not_found', message: 'This route does not exist' });
    });
  } else
    app.setNotFoundHandler((_request, reply) =>
      reply.code(404).send({ error: 'not_found', message: 'This route does not exist' }),
    );

  return app;
}
