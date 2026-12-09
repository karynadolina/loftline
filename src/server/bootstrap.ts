import { createPool, migrate } from './database.js';
import { provisionRuntimeRole } from './permissions.js';

const pool = createPool(
  process.env.DATABASE_URL ?? 'postgres://loftline:loftline@127.0.0.1:5432/loftline',
);

try {
  await migrate(pool);
  await provisionRuntimeRole(pool, {
    roleName: process.env.RUNTIME_DATABASE_USER ?? 'loftline_runtime',
    password: process.env.RUNTIME_DATABASE_PASSWORD ?? 'loftline-runtime',
  });
  process.stdout.write(
    JSON.stringify({ level: 'info', message: 'Database initialization completed' }) + '\n',
  );
} catch (error) {
  process.stderr.write(
    JSON.stringify({
      level: 'error',
      message: 'Database initialization failed',
      error: error instanceof Error ? error.message : String(error),
    }) + '\n',
  );
  process.exitCode = 1;
} finally {
  await pool.end();
}
