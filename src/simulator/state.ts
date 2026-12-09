import { randomUUID } from 'node:crypto';
import { mkdir, open, rename, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { ProtocolEvent, SimulationScenario } from '../shared/contracts.js';
import { identifierSchema, validateEvent } from '../server/validation.js';
import { isSimulationScenario } from './scenarios.js';
import { uniqueEvents } from '../domain/canonical.js';

export const MAX_STATE_BYTES = 16 * 1024 * 1024;

export type SimulatorBatch = {
  race_id: string;
  name: string;
  scenario: SimulationScenario;
  seed: number;
  events: ProtocolEvent[];
  cursor: number;
};

export type SimulatorState = {
  version: 1;
  run_id: string;
  race_counter: number;
  sent_events: number;
  bootstrapped: boolean;
  replacements_known: boolean;
  batch: SimulatorBatch | null;
};

export function freshState(): SimulatorState {
  return {
    version: 1,
    run_id: `demo-${randomUUID().slice(0, 8)}`,
    race_counter: 0,
    sent_events: 0,
    bootstrapped: false,
    replacements_known: false,
    batch: null,
  };
}

function validateState(value: unknown): SimulatorState {
  if (typeof value !== 'object' || value === null)
    throw new Error('Simulator state is not an object');
  const state = value as Partial<SimulatorState>;
  if (
    state.version !== 1 ||
    !identifierSchema.safeParse(state.run_id).success ||
    !Number.isSafeInteger(state.race_counter) ||
    state.race_counter! < 0 ||
    !Number.isSafeInteger(state.sent_events) ||
    state.sent_events! < 0 ||
    typeof state.bootstrapped !== 'boolean' ||
    typeof state.replacements_known !== 'boolean' ||
    state.batch === undefined ||
    Object.keys(state).some(
      (key) =>
        ![
          'version',
          'run_id',
          'race_counter',
          'sent_events',
          'bootstrapped',
          'replacements_known',
          'batch',
        ].includes(key),
    )
  ) {
    throw new Error('Simulator state is incompatible or corrupted');
  }
  if (state.batch !== null) {
    const batch = state.batch;
    if (
      typeof batch !== 'object' ||
      !identifierSchema.safeParse(batch.race_id).success ||
      typeof batch.name !== 'string' ||
      !batch.name.trim() ||
      batch.name.length > 120 ||
      !batch.name.isWellFormed() ||
      batch.name.includes('\u0000') ||
      !isSimulationScenario(batch.scenario) ||
      !Number.isSafeInteger(batch.seed) ||
      batch.seed < 0 ||
      batch.seed > 4294967295 ||
      !Array.isArray(batch.events) ||
      !Number.isSafeInteger(batch.cursor) ||
      batch.cursor < 0 ||
      batch.cursor > batch.events.length ||
      Object.keys(batch).some(
        (key) => !['race_id', 'name', 'scenario', 'seed', 'events', 'cursor'].includes(key),
      )
    ) {
      throw new Error('Simulator batch is incompatible or corrupted');
    }
    for (const event of batch.events) {
      validateEvent(event);
      if ('race_id' in event && event.race_id !== batch.race_id)
        throw new Error('Simulator batch contains an event for a different race');
    }
    uniqueEvents(batch.events);
  }
  return state as SimulatorState;
}

export async function loadState(path: string): Promise<SimulatorState> {
  try {
    const file = await open(path, 'r');
    try {
      const metadata = await file.stat();
      if (!metadata.isFile() || metadata.size > MAX_STATE_BYTES) {
        throw new Error('Simulator state must be a regular file within the size limit');
      }
      const chunks: Buffer[] = [];
      let length = 0;
      for await (const chunk of file.createReadStream({ highWaterMark: 65536, autoClose: false })) {
        const buffer = chunk as Buffer;
        length += buffer.byteLength;
        if (length > MAX_STATE_BYTES) throw new Error('Simulator state exceeds the size limit');
        chunks.push(buffer);
      }
      const content = new TextDecoder('utf-8', { fatal: true }).decode(
        Buffer.concat(chunks, length),
      );
      return validateState(JSON.parse(content) as unknown);
    } finally {
      await file.close();
    }
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return freshState();
    throw new Error(`Cannot read simulator state at ${path}`, { cause: error });
  }
}

export async function saveState(path: string, state: SimulatorState): Promise<void> {
  validateState(state);
  const content = `${JSON.stringify(state)}\n`;
  if (Buffer.byteLength(content, 'utf8') > MAX_STATE_BYTES)
    throw new Error('Simulator state exceeds the size limit');
  const directory = dirname(path);
  await mkdir(directory, { recursive: true });
  const temporaryPath = `${path}.${process.pid}.${randomUUID()}.tmp`;
  try {
    const file = await open(temporaryPath, 'wx', 0o600);
    try {
      await file.writeFile(content, 'utf8');
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temporaryPath, path);
    const directoryHandle = await open(directory, 'r');
    try {
      await directoryHandle.sync();
    } finally {
      await directoryHandle.close();
    }
  } finally {
    await rm(temporaryPath, { force: true });
  }
}
