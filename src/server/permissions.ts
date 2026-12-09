import pg from 'pg';

export async function provisionRuntimeRole(
  pool: pg.Pool,
  options: { roleName: string; password: string; schema?: string },
): Promise<void> {
  const schemaName = options.schema ?? 'public';
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(options.roleName))
    throw new Error('The runtime database role must be a simple lowercase PostgreSQL identifier');
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(schemaName))
    throw new Error('The database schema must be a simple lowercase PostgreSQL identifier');
  if (
    options.password.length < 1 ||
    options.password.length > 200 ||
    !options.password.isWellFormed() ||
    options.password.includes('\u0000')
  )
    throw new Error('A valid runtime database password is required');
  const role = pg.escapeIdentifier(options.roleName);
  const schema = pg.escapeIdentifier(schemaName);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(641278952)');
    const existing = await client.query<{
      current_role: boolean;
      privileged: boolean;
      memberships: boolean;
    }>(
      'SELECT rolname = current_user AS current_role, rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls AS privileged, EXISTS (SELECT 1 FROM pg_auth_members WHERE member = pg_roles.oid) AS memberships FROM pg_roles WHERE rolname = $1',
      [options.roleName],
    );
    if (existing.rows.some((row) => row.current_role || row.privileged || row.memberships))
      throw new Error('The requested runtime role already has privileges outside this application');
    const owners = await client.query<{ owned: boolean }>(
      'SELECT EXISTS (SELECT 1 FROM pg_roles AS role WHERE role.rolname = $2 AND (EXISTS (SELECT 1 FROM pg_database WHERE datname = current_database() AND datdba = role.oid) OR EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = $1 AND nspowner = role.oid) OR EXISTS (SELECT 1 FROM pg_class JOIN pg_namespace ON pg_namespace.oid = pg_class.relnamespace WHERE pg_namespace.nspname = $1 AND pg_class.relowner = role.oid) OR EXISTS (SELECT 1 FROM pg_proc JOIN pg_namespace ON pg_namespace.oid = pg_proc.pronamespace WHERE pg_namespace.nspname = $1 AND pg_proc.proowner = role.oid))) AS owned',
      [schemaName, options.roleName],
    );
    if (owners.rows[0]?.owned)
      throw new Error('The runtime role must not own the application database, schema, or objects');
    const action = existing.rowCount ? 'ALTER' : 'CREATE';
    await client.query(
      `${action} ROLE ${role} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD ${pg.escapeLiteral(options.password)}`,
    );
    await client.query(`REVOKE CREATE ON SCHEMA ${schema} FROM PUBLIC`);
    await client.query(`REVOKE ALL PRIVILEGES ON SCHEMA ${schema} FROM ${role}`);
    await client.query(`GRANT USAGE ON SCHEMA ${schema} TO ${role}`);
    await client.query(
      `REVOKE ALL PRIVILEGES ON TABLE ${schema}.events, ${schema}.event_revision, ${schema}.race_settings, ${schema}.simulation_settings, ${schema}.schema_migrations FROM ${role}`,
    );
    await client.query(`REVOKE ALL PRIVILEGES ON SEQUENCE ${schema}.events_id_seq FROM ${role}`);
    await client.query(`GRANT SELECT, INSERT ON TABLE ${schema}.events TO ${role}`);
    await client.query(`GRANT USAGE ON SEQUENCE ${schema}.events_id_seq TO ${role}`);
    await client.query(
      `GRANT SELECT, UPDATE ON TABLE ${schema}.event_revision, ${schema}.simulation_settings TO ${role}`,
    );
    await client.query(`GRANT SELECT, INSERT, UPDATE ON TABLE ${schema}.race_settings TO ${role}`);
    await client.query(`GRANT SELECT ON TABLE ${schema}.schema_migrations TO ${role}`);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
