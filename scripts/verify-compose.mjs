import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, cp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, basename } from 'node:path';
import { randomUUID } from 'node:crypto';

const directory = await mkdtemp(resolve(tmpdir(), 'loftline-verify-'));
const project = 'loftline-check-' + randomUUID().slice(0, 8);
const port = Number(process.env.VERIFY_PORT ?? 33073);
const excluded = new Set([
  'node_modules',
  '.git',
  '.env',
  '.local',
  'dist',
  'web-dist',
  'test-results',
  'playwright-report',
  'coverage',
]);
await cp(process.cwd(), directory, {
  recursive: true,
  filter: (path) => {
    const name = basename(path);
    return !excluded.has(name) && (!name.startsWith('.env') || name === '.env.example');
  },
});

function compose(args) {
  const result = spawnSync('docker', ['compose', '-p', project, ...args], {
    cwd: directory,
    env: { ...process.env, APP_PORT: String(port) },
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, 'Docker Compose command failed: ' + args.join(' '));
}

async function request(path, payload) {
  const response = await fetch(
    'http://127.0.0.1:' + port + path,
    payload
      ? {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        }
      : undefined,
  );
  assert.ok(response.ok, 'HTTP ' + response.status + ' for ' + path);
  return response.json();
}

let verified = false;
try {
  compose(['config', '--quiet']);
  compose(['up', '--build', '-d', '--wait']);
  const release = '2026-06-01T06:00:00Z';
  await request('/events', {
    type: 'race',
    race_id: project,
    release_at: release,
    entries: [{ ring: project + '-bird', loft_id: project + '-loft' }],
    distances_m: { [project + '-loft']: 60000 },
  });
  await request('/events', {
    type: 'arrival',
    timer_id: project + '-timer',
    seq: 1,
    race_id: project,
    ring: project + '-bird',
    clock: '2026-06-01T07:00:00Z',
  });
  const before = await request('/races/' + project + '/results');
  assert.deepEqual(before, [{ ring: project + '-bird', speed_m_per_min: 1000 }]);
  compose(['down']);
  compose(['up', '-d', '--wait']);
  assert.deepEqual(await request('/races/' + project + '/results'), before);
  compose(['--profile', 'test', 'run', '--rm', 'tests']);
  verified = true;
  console.log(
    'Verified clean-directory build, all default services, protocol results, down/up persistence, and automated tests.',
  );
} finally {
  if (verified) {
    compose(['down', '--volumes', '--remove-orphans']);
    await rm(directory, { recursive: true, force: true });
  } else {
    console.error('Verification files preserved at ' + directory);
    console.error('Only verification resources belong to Compose project ' + project + '.');
    console.error(
      'Inspect its logs, then remove it with docker compose -p ' +
        project +
        ' down --volumes from that directory.',
    );
  }
}
