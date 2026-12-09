import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '../../src/server/database.js';
import { provisionRuntimeRole } from '../../src/server/permissions.js';
import { Repository } from '../../src/server/repository.js';
import type { RaceEvent } from '../../src/shared/contracts.js';

const connectionString = process.env.TEST_DATABASE_URL;

describe.skipIf(!connectionString)('database runtime privileges', () => {
  const identifier = randomUUID().replaceAll('-', '');
  const schema = 'permissions_' + identifier;
  const roleName = 'runtime_' + identifier;
  const privilegedRole = 'privileged_' + identifier;
  const membershipRole = 'membership_' + identifier;
  const parentRole = 'parent_' + identifier;
  const forbiddenRole = 'forbidden_' + identifier;
  const forbiddenSchema = 'forbidden_' + identifier;
  const ownerRole = 'owner_' + identifier;
  const ownedSchema = 'owned_' + identifier;
  const databaseOwnerRole = 'db_owner_' + identifier;
  const ownedDatabase = 'owned_' + identifier;
  const password = randomUUID() + randomUUID();
  const race: RaceEvent = {
    type: 'race',
    race_id: 'privilege-check',
    release_at: '2026-06-01T07:00:00Z',
    entries: [{ ring: 'bird', loft_id: 'loft' }],
    distances_m: { loft: 60000 },
  };
  let admin: pg.Pool;
  let owner: pg.Pool;
  let runtime: pg.Pool;

  beforeAll(async () => {
    admin = new pg.Pool({ connectionString });
    await admin.query('CREATE SCHEMA "' + schema + '"');
    owner = new pg.Pool({ connectionString, options: '-c search_path=' + schema });
    await migrate(owner);
    await provisionRuntimeRole(owner, { roleName, password, schema });
    const runtimeUrl = new URL(connectionString!);
    runtimeUrl.username = roleName;
    runtimeUrl.password = password;
    runtime = new pg.Pool({
      connectionString: runtimeUrl.toString(),
      options: '-c search_path=' + schema,
    });
  });

  afterAll(async () => {
    await runtime?.end();
    await owner?.end();
    if (admin) {
      await admin.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE');
      await admin.query('DROP SCHEMA IF EXISTS "' + forbiddenSchema + '" CASCADE');
      await admin.query('DROP SCHEMA IF EXISTS "' + ownedSchema + '" CASCADE');
      await admin.query('DROP DATABASE IF EXISTS "' + ownedDatabase + '"');
      for (const role of [
        roleName,
        privilegedRole,
        membershipRole,
        parentRole,
        forbiddenRole,
        ownerRole,
        databaseOwnerRole,
      ]) {
        const exists = await admin.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role]);
        if (!exists.rowCount) continue;
        await admin.query('DROP OWNED BY "' + role + '"');
        await admin.query('DROP ROLE "' + role + '"');
      }
      await admin.end();
    }
  });

  it('performs ingestion, coherent snapshots and organizer controls with the runtime login', async () => {
    const repository = new Repository(runtime);
    expect(await repository.accept(race)).toEqual({ accepted: true, duplicate: false });
    expect(await repository.accept(race)).toEqual({ accepted: true, duplicate: true });
    await repository.accept({
      type: 'arrival',
      timer_id: 'timer',
      seq: 1,
      race_id: race.race_id,
      ring: 'bird',
      clock: '2026-06-01T08:00:00Z',
    });
    await repository.updateRace(race.race_id, { name: 'Restricted runtime', closed: true });
    await repository.updateRace(race.race_id, { name: 'Updated by organizer' });
    await repository.updateSimulation({ paused: true, seed: 7, scenario: 'clean' });
    await repository.heartbeat({ current_race_id: race.race_id, sent_events: 2 });
    const snapshot = await repository.snapshot();
    expect(snapshot.events).toHaveLength(2);
    expect(snapshot.settings[0]?.name).toBe('Updated by organizer');
    expect(snapshot.settings[0]?.closed_at).not.toBeNull();
    expect(snapshot.simulation).toMatchObject({ paused: true, seed: 7, sent_events: 2 });
    expect((await repository.snapshot(snapshot.revision)).events).toBeUndefined();
    expect((await runtime.query('SELECT current_user AS username')).rows[0].username).toBe(
      roleName,
    );
  });

  it.each([
    'UPDATE events SET payload = payload WHERE FALSE',
    'DELETE FROM events WHERE FALSE',
    'TRUNCATE events',
  ])('cannot modify or remove accepted events: %s', async (sql) => {
    await expect(runtime.query(sql)).rejects.toMatchObject({ code: '42501' });
  });

  it('cannot change the application schema or create privileged roles', async () => {
    for (const sql of [
      'CREATE TABLE runtime_owned (id INTEGER)',
      'ALTER TABLE events ADD COLUMN untrusted TEXT',
      'DROP TABLE events',
      'CREATE SCHEMA "' + forbiddenSchema + '"',
      'CREATE ROLE "' + forbiddenRole + '"',
      'ALTER ROLE "' + roleName + '" SUPERUSER',
    ])
      await expect(runtime.query(sql)).rejects.toMatchObject({ code: '42501' });
  });

  it('preserves an unprivileged login across repeated bootstrap runs', async () => {
    await provisionRuntimeRole(owner, { roleName, password, schema });
    const attributes = await admin.query(
      'SELECT rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls, rolcanlogin FROM pg_roles WHERE rolname = $1',
      [roleName],
    );
    expect(attributes.rows[0]).toEqual({
      rolsuper: false,
      rolcreatedb: false,
      rolcreaterole: false,
      rolreplication: false,
      rolbypassrls: false,
      rolcanlogin: true,
    });
    expect((await runtime.query('SELECT current_user AS username')).rows[0].username).toBe(
      roleName,
    );
  });

  it('refuses to repurpose an existing role with administrative privileges', async () => {
    await admin.query('CREATE ROLE "' + privilegedRole + '" CREATEDB');
    await expect(
      provisionRuntimeRole(owner, { roleName: privilegedRole, password, schema }),
    ).rejects.toThrow();
    const existing = await admin.query('SELECT rolcreatedb FROM pg_roles WHERE rolname = $1', [
      privilegedRole,
    ]);
    expect(existing.rows[0].rolcreatedb).toBe(true);
  });

  it('refuses an existing role that can inherit another role', async () => {
    await admin.query('CREATE ROLE "' + parentRole + '"');
    await admin.query('CREATE ROLE "' + membershipRole + '"');
    await admin.query('GRANT "' + parentRole + '" TO "' + membershipRole + '"');
    await expect(
      provisionRuntimeRole(owner, { roleName: membershipRole, password, schema }),
    ).rejects.toThrow();
  });

  it('refuses an existing schema owner whose implicit DDL powers cannot be revoked', async () => {
    await admin.query('CREATE ROLE "' + ownerRole + '"');
    await admin.query('CREATE SCHEMA "' + ownedSchema + '" AUTHORIZATION "' + ownerRole + '"');
    const isolatedOwner = new pg.Pool({
      connectionString,
      options: '-c search_path=' + ownedSchema,
    });
    try {
      await migrate(isolatedOwner);
      await expect(
        provisionRuntimeRole(isolatedOwner, { roleName: ownerRole, password, schema: ownedSchema }),
      ).rejects.toThrow();
      const existing = await admin.query(
        'SELECT pg_get_userbyid(nspowner) AS owner FROM pg_namespace WHERE nspname = $1',
        [ownedSchema],
      );
      expect(existing.rows[0].owner).toBe(ownerRole);
    } finally {
      await isolatedOwner.end();
    }
  });

  it('refuses the owner of a separately created database without changing shared database ownership', async () => {
    await admin.query('CREATE ROLE "' + databaseOwnerRole + '"');
    await admin.query('CREATE DATABASE "' + ownedDatabase + '" OWNER "' + databaseOwnerRole + '"');
    const isolatedUrl = new URL(connectionString!);
    isolatedUrl.pathname = '/' + ownedDatabase;
    const isolatedOwner = new pg.Pool({ connectionString: isolatedUrl.toString() });
    try {
      await migrate(isolatedOwner);
      await expect(
        provisionRuntimeRole(isolatedOwner, { roleName: databaseOwnerRole, password }),
      ).rejects.toThrow();
      const existing = await isolatedOwner.query(
        'SELECT pg_get_userbyid(datdba) AS owner FROM pg_database WHERE datname = current_database()',
      );
      expect(existing.rows[0].owner).toBe(databaseOwnerRole);
    } finally {
      await isolatedOwner.end();
      await admin.query('DROP DATABASE IF EXISTS "' + ownedDatabase + '"');
    }
  });
});
