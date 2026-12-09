import { createApp } from './app.js';
import { createPool, migrate, verifyMigrations } from './database.js';

const databaseUrl =
  process.env.DATABASE_URL ?? 'postgres://loftline:loftline@127.0.0.1:5432/loftline';
const pool = createPool(databaseUrl);
pool.on('error', (error) =>
  process.stderr.write(
    JSON.stringify({
      level: 'error',
      message: 'Idle database connection failed',
      error: error.message,
    }) + '\n',
  ),
);

try {
  const migrateOnStart = process.env.MIGRATE_ON_START ?? 'true';
  if (!['true', 'false'].includes(migrateOnStart))
    throw new Error('MIGRATE_ON_START must be true or false');
  if (migrateOnStart === 'true') await migrate(pool);
  else await verifyMigrations(pool);
  const app = await createApp({
    pool,
    logger: process.env.LOG_LEVEL !== 'silent',
    allowedHosts: process.env.ALLOWED_HOSTS?.split(',').map((host) => host.trim()),
  });
  const port = Number(process.env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error('PORT must be an integer between 1 and 65535');
  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    await app.close();
    await pool.end();
  };
  process.once('SIGTERM', () => void shutdown());
  process.once('SIGINT', () => void shutdown());
  await app.listen({ host: process.env.HOST ?? '127.0.0.1', port });
} catch (error) {
  process.stderr.write(
    JSON.stringify({
      level: 'error',
      message: 'Application startup failed',
      error: error instanceof Error ? error.message : String(error),
    }) + '\n',
  );
  await pool.end();
  process.exitCode = 1;
}
