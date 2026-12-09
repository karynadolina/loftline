import { runSimulator } from './runner.js';

const shutdown = new AbortController();
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => shutdown.abort(new Error(`Received ${signal}`)));
}

try {
  await runSimulator({
    appUrl: process.env.APP_URL ?? 'http://127.0.0.1:3000',
    statePath: process.env.SIMULATOR_STATE_PATH ?? '.local/simulator-state.json',
    signal: shutdown.signal,
    log: (message) => console.log(JSON.stringify({ service: 'simulator', message })),
  });
} catch (error) {
  if (!shutdown.signal.aborted) {
    console.error(
      JSON.stringify({
        service: 'simulator',
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    process.exitCode = 1;
  }
}
