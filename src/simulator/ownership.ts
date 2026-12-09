import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, type FileHandle } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';

export type CheckpointOwnership = {
  statePath: string;
  release: () => Promise<void>;
};

async function canonicalStatePath(path: string): Promise<string> {
  const requested = resolve(path);
  await mkdir(dirname(requested), { recursive: true });
  const directory = await realpath(dirname(requested));
  const candidate = join(directory, basename(requested));
  let metadata;
  try {
    metadata = await lstat(candidate);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return candidate;
    throw error;
  }
  const canonical = metadata.isSymbolicLink() ? await realpath(candidate) : candidate;
  if (metadata.isSymbolicLink()) metadata = await lstat(canonical);
  if (!metadata.isFile() || metadata.nlink !== 1) {
    throw new Error('Simulator checkpoint must be a regular file without hard links');
  }
  return canonical;
}

async function lockDescriptor(file: FileHandle, statePath: string, signal: AbortSignal) {
  signal.throwIfAborted();
  await new Promise<void>((resolveLock, reject) => {
    const child = spawn('flock', ['--exclusive', '--nonblock', '--conflict-exit-code', '73', '3'], {
      stdio: ['ignore', 'ignore', 'pipe', file.fd],
      signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
      killSignal: 'SIGKILL',
    });
    let failure: Error | undefined;
    let diagnostic = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      diagnostic = (diagnostic + chunk.toString('utf8')).slice(0, 1000);
    });
    child.once('error', (error) => {
      failure = error;
    });
    child.once('close', (code) => {
      if (failure) {
        reject(
          new Error(
            'Cannot acquire simulator checkpoint ownership; Linux with util-linux flock is required. Use Docker Compose or install util-linux.',
            { cause: failure },
          ),
        );
      } else if (code === 73) {
        reject(new Error(`Simulator checkpoint is already owned by another process: ${statePath}`));
      } else if (code !== 0) {
        reject(
          new Error(`Cannot acquire simulator checkpoint ownership: ${diagnostic.trim() || code}`),
        );
      } else {
        resolveLock();
      }
    });
  });
}

export async function acquireCheckpoint(
  path: string,
  signal: AbortSignal,
): Promise<CheckpointOwnership> {
  signal.throwIfAborted();
  if (process.platform !== 'linux') {
    throw new Error(
      'Simulator checkpoint locking requires Linux with util-linux flock. Use Docker Compose or WSL2 for native execution.',
    );
  }
  const statePath = await canonicalStatePath(path);
  const file = await open(
    `${statePath}.lock`,
    constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW,
    0o600,
  );
  try {
    const metadata = await file.stat();
    if (!metadata.isFile() || metadata.nlink !== 1) {
      throw new Error('Simulator checkpoint lock must be a regular file without hard links');
    }
    await lockDescriptor(file, statePath, signal);
    signal.throwIfAborted();
    return { statePath, release: () => file.close() };
  } catch (error) {
    await file.close();
    throw error;
  }
}
