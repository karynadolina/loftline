import { z } from 'zod';
import { parseInstant } from '../domain/time.js';
import type { ProtocolEvent } from '../shared/contracts.js';
import { HttpError } from './errors.js';

const safeText = z
  .string()
  .refine(
    (value) => value.isWellFormed() && !value.includes('\u0000'),
    'Text must be well-formed Unicode without NUL characters',
  );
const identifier = safeText.min(1).max(200);
export const identifierSchema = identifier;
const timestamp = z
  .string()
  .max(35)
  .refine((value) => {
    try {
      parseInstant(value);
      return true;
    } catch {
      return false;
    }
  }, 'Expected a valid ISO 8601 UTC timestamp with at most nine fractional digits');
const timerFields = {
  timer_id: identifier,
  seq: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  clock: timestamp,
};
const distances = z
  .custom<Record<string, unknown>>(
    (value) =>
      value !== null &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      [null, Object.prototype].includes(Object.getPrototypeOf(value)),
    'Expected an object of loft distances',
  )
  .refine(
    (value) => Object.keys(value).length <= 10000,
    'A race may contain at most 10000 loft distances',
  )
  .transform((value) => Object.entries(value))
  .pipe(z.array(z.tuple([identifier, z.number().finite().positive().max(Number.MAX_SAFE_INTEGER)])))
  .transform((entries) => Object.fromEntries(entries));

export const raceRegistrationSchema = z
  .strictObject({
    type: z.literal('race'),
    race_id: identifier,
    release_at: timestamp,
    entries: z.array(z.strictObject({ ring: identifier, loft_id: identifier })).max(10000),
    distances_m: distances,
  })
  .superRefine((race, context) => {
    const rings = new Set<string>();
    for (const [index, entry] of race.entries.entries()) {
      if (rings.has(entry.ring))
        context.addIssue({
          code: 'custom',
          path: ['entries', index, 'ring'],
          message: 'A ring may only be registered once per race',
        });
      rings.add(entry.ring);
      if (!Object.hasOwn(race.distances_m, entry.loft_id))
        context.addIssue({
          code: 'custom',
          path: ['distances_m'],
          message: 'Every entered loft requires a positive distance',
        });
    }
  });

export const eventSchema = z.discriminatedUnion('type', [
  raceRegistrationSchema,
  z.strictObject({
    type: z.literal('arrival'),
    ...timerFields,
    race_id: identifier,
    ring: identifier,
  }),
  z.strictObject({ type: z.literal('power_on'), ...timerFields }),
  z.strictObject({ type: z.literal('clock_check'), ...timerFields, true_time: timestamp }),
  z
    .strictObject({ type: z.literal('ring_replaced'), old_ring: identifier, new_ring: identifier })
    .refine((event) => event.old_ring !== event.new_ring, 'Old and new rings must differ'),
]);

export const raceSettingsSchema = z
  .strictObject({
    name: safeText.trim().min(1).max(120).nullable().optional(),
    closed: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'At least one setting is required');
export const simulationPatchSchema = z
  .strictObject({
    paused: z.boolean().optional(),
    scenario: z
      .enum(['mixed', 'clean', 'power_cut', 'late_delivery', 'ring_change', 'unresolved'])
      .optional(),
    interval_ms: z.number().int().min(100).max(10000).optional(),
    seed: z.number().int().min(0).max(2147483647).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'At least one setting is required');
export const heartbeatSchema = z.strictObject({
  current_race_id: identifier.nullable(),
  sent_events: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
});
export const eventQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(500).default(100),
  before: z
    .string()
    .regex(/^[1-9]\d*$/)
    .max(19)
    .refine(
      (value) => /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n,
      'Cursor exceeds the database identifier range',
    )
    .optional(),
  type: z.enum(['race', 'arrival', 'power_on', 'clock_check', 'ring_replaced']).optional(),
  race_id: identifier.optional(),
  timer_id: identifier.optional(),
  ring: identifier.optional(),
});

export const raceQuerySchema = z.strictObject({ race_id: identifier });

const replacementFields = { old_ring: identifier, new_ring: identifier };
const previewToken = z.string().regex(/^[a-f0-9]{64}$/);
export const replacementPreviewSchema = z.strictObject(replacementFields);
export const replacementCommitSchema = z.strictObject({
  ...replacementFields,
  preview_token: previewToken,
});
export const clockPreviewSchema = z.strictObject({ ...timerFields, true_time: timestamp });
export const clockCommitSchema = z.strictObject({
  ...timerFields,
  true_time: timestamp,
  preview_token: previewToken,
});
export const powerOnPreviewSchema = z.strictObject(timerFields);
export const powerOnCommitSchema = z.strictObject({ ...timerFields, preview_token: previewToken });

export function validate<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success)
    throw new HttpError(
      400,
      'validation_error',
      'The request does not match the expected schema',
      result.error.issues.slice(0, 50).map(({ code, path, message }) => ({
        path: path.join('.').slice(0, 200),
        message:
          code === 'unrecognized_keys' ? 'Unknown fields are not allowed' : message.slice(0, 200),
      })),
    );
  return result.data;
}

export function validateEvent(input: unknown): ProtocolEvent {
  return validate(eventSchema, input);
}
