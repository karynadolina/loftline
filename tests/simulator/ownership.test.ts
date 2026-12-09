import { spawn, type ChildProcess } from 'node:child_process';
import { link, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { acquireCheckpoint, type CheckpointOwnership } from '../../src/simulator/ownership.js';
import { runSimulator } from '../../src/simulator/runner.js';
import { freshState, loadState, saveState } from '../../src/simulator/state.js';

type ProcessResult = { code: number | null; signal: NodeJS.Signals | null; stderr: string };
type RunningProcess = { child: ChildProcess; result: Promise<ProcessResult> };

const directories: string[] = [];
const servers: Server[] = [];
const processes: RunningProcess[] = [];
const ownerships: CheckpointOwnership[] = [];
const projectPath = fileURLToPath(new URL('../../', import.meta.url));
const simulatorPath = fileURLToPath(new URL('../../src/simulator/main.ts', import.meta.url));

async function checkpointPath(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'loftline-checkpoint-ownership-'));
  directories.push(directory);
  return join(directory, 'state.json');
}

async function own(path: string): Promise<CheckpointOwnership> {
  const ownership = await acquireCheckpoint(path, new AbortController().signal);
  ownerships.push(ownership);
  return ownership;
}

async function deadline<T>(promise: Promise<T>): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(() => reject(new Error('Simulator ownership test timed out')), 6000);
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

function startSimulator(
  statePath: string,
  appUrl: string,
  environment: NodeJS.ProcessEnv = {},
): RunningProcess {
  const child = spawn(process.execPath, ['--import', 'tsx', simulatorPath], {
    cwd: projectPath,
    env: { ...process.env, APP_URL: appUrl, SIMULATOR_STATE_PATH: statePath, ...environment },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let stderr = '';
  child.stderr?.on('data', (chunk: Buffer) => {
    stderr += chunk.toString('utf8');
  });
  const result = new Promise<ProcessResult>((resolve) => {
    child.once('error', (error) => {
      stderr += error.message;
    });
    child.once('close', (code, signal) => resolve({ code, signal, stderr }));
  });
  const running = { child, result };
  processes.push(running);
  return running;
}

afterEach(async () => {
  await Promise.all(
    processes.splice(0).map(async ({ child, result }) => {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      await result;
    }),
  );
  await Promise.all(ownerships.splice(0).map((ownership) => ownership.release()));
  await Promise.all(
    servers.splice(0).map(async (server) => {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }),
  );
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe('exclusive simulator checkpoint ownership', () => {
  it('rejects a competing process before HTTP or state writes and replays the exact pending event after SIGKILL', async () => {
    const statePath = await checkpointPath();
    const state = freshState();
    await saveState(statePath, state);
    const pending = Promise.withResolvers<string>();
    const recovered = Promise.withResolvers<void>();
    const deliveries: string[] = [];
    let healthRequests = 0;
    const server = createServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      const body = Buffer.concat(chunks).toString('utf8');
      const url = new URL(request.url!, 'http://localhost');
      response.setHeader('Content-Type', 'application/json');
      if (url.pathname === '/health') healthRequests += 1;
      if (url.pathname === '/api/simulation') {
        response.end(
          JSON.stringify({ paused: false, scenario: 'clean', seed: 42, interval_ms: 100 }),
        );
      } else if (url.pathname === '/events') {
        deliveries.push(body);
        if (deliveries.length === 1) {
          pending.resolve(body);
        } else {
          response.writeHead(204);
          response.end();
        }
      } else {
        response.end('{}');
        if (
          url.pathname === '/api/simulation/heartbeat' &&
          (JSON.parse(body) as { sent_events: number }).sent_events > 0
        ) {
          recovered.resolve();
        }
      }
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const appUrl = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
    const owner = startSimulator(statePath, appUrl);
    const pendingEvent = await deadline(pending.promise);
    const checkpoint = await readFile(statePath, 'utf8');
    expect((await loadState(statePath)).batch?.cursor).toBe(0);
    const lockInode = (await stat(`${statePath}.lock`)).ino;
    const contender = startSimulator(statePath, appUrl);
    const rejected = await deadline(contender.result);
    expect(rejected.code).toBe(1);
    expect(rejected.stderr).toContain('already owned by another process');
    expect(healthRequests).toBe(1);
    expect(deliveries).toEqual([pendingEvent]);
    expect(await readFile(statePath, 'utf8')).toBe(checkpoint);
    owner.child.kill('SIGKILL');
    expect((await deadline(owner.result)).signal).toBe('SIGKILL');
    const restarted = startSimulator(statePath, appUrl);
    await deadline(recovered.promise);
    restarted.child.kill('SIGTERM');
    expect((await deadline(restarted.result)).code).toBe(0);
    expect(healthRequests).toBe(2);
    expect(deliveries[1]).toBe(pendingEvent);
    expect((await stat(`${statePath}.lock`)).ino).toBe(lockInode);
    const resumed = await loadState(statePath);
    expect(resumed.run_id).toBe(state.run_id);
    expect(resumed.batch?.cursor).toBeGreaterThanOrEqual(1);
    expect(resumed.sent_events).toBeGreaterThanOrEqual(1);
  });

  it.each(['normalized path', 'directory symlink', 'checkpoint symlink'] as const)(
    'identifies the same checkpoint through a %s without releasing its current owner',
    async (kind) => {
      const path = await checkpointPath();
      await saveState(path, freshState());
      const directory = dirname(path);
      let alias = join(directory, 'unused', '..', 'state.json');
      if (kind === 'directory symlink') {
        await symlink(directory, join(directory, 'alias'), 'dir');
        alias = join(directory, 'alias', 'state.json');
      } else if (kind === 'checkpoint symlink') {
        alias = join(directory, 'alias.json');
        await symlink(path, alias);
      }
      const owner = await own(path);
      const inode = (await stat(`${path}.lock`)).ino;
      await expect(own(alias)).rejects.toThrow('already owned by another process');
      await expect(own(path)).rejects.toThrow('already owned by another process');
      await owner.release();
      const next = await own(alias);
      expect(next.statePath).toBe(owner.statePath);
      expect((await stat(`${path}.lock`)).ino).toBe(inode);
    },
  );

  it('allows independent checkpoints to have different owners', async () => {
    const first = await checkpointPath();
    const second = await checkpointPath();
    const firstOwner = await own(first);
    const secondOwner = await own(second);
    expect(firstOwner.statePath).not.toBe(secondOwner.statePath);
    await expect(own(first)).rejects.toThrow('already owned by another process');
    await expect(own(second)).rejects.toThrow('already owned by another process');
  });

  it('releases ownership when startup encounters a corrupted checkpoint', async () => {
    const path = await checkpointPath();
    await writeFile(path, 'corrupted checkpoint');
    const fetcher = vi.fn<typeof fetch>();
    await expect(
      runSimulator({
        appUrl: 'http://localhost:3000',
        statePath: path,
        signal: new AbortController().signal,
        fetcher,
      }),
    ).rejects.toThrow('Cannot read simulator state');
    expect(fetcher).not.toHaveBeenCalled();
    await expect(own(path)).resolves.toMatchObject({ statePath: path });
    expect(await readFile(path, 'utf8')).toBe('corrupted checkpoint');
  });

  it('fails closed with an actionable prerequisite when flock is unavailable', async () => {
    const path = await checkpointPath();
    await writeFile(path, 'checkpoint must remain unread and unchanged');
    const running = startSimulator(path, 'http://127.0.0.1:1', { PATH: dirname(path) });
    const result = await deadline(running.result);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('util-linux flock is required');
    expect(result.stderr).not.toContain('Cannot read simulator state');
    expect(await readFile(path, 'utf8')).toBe('checkpoint must remain unread and unchanged');
  });

  it('does not create a checkpoint or lock when already aborted', async () => {
    const path = await checkpointPath();
    const shutdown = new AbortController();
    shutdown.abort(new Error('Startup cancelled'));
    await expect(acquireCheckpoint(path, shutdown.signal)).rejects.toThrow('Startup cancelled');
    await expect(stat(path)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(stat(`${path}.lock`)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('rejects hard-linked checkpoints whose different names could acquire separate locks', async () => {
    const path = await checkpointPath();
    const state = freshState();
    await saveState(path, state);
    const alias = join(dirname(path), 'hard-linked.json');
    await link(path, alias);
    await expect(own(path)).rejects.toThrow('without hard links');
    await expect(own(alias)).rejects.toThrow('without hard links');
    expect(await loadState(path)).toEqual(state);
    expect(await loadState(alias)).toEqual(state);
  });
});
