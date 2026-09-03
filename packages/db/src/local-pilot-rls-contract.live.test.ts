import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { Client } from 'pg';
import { describe, expect, it } from 'vitest';

const configuredLiveDatabaseUrl = process.env['PA_DB_MIGRATION_TEST_URL']?.trim();
const liveDatabaseUrl = configuredLiveDatabaseUrl === '' ? undefined : configuredLiveDatabaseUrl;

const up = await readFile(
  new URL('../pilot-migrations/0001_local_pilot_rls_contract.up.sql', import.meta.url),
  'utf8',
);
const down = await readFile(
  new URL('../pilot-migrations/0001_local_pilot_rls_contract.down.sql', import.meta.url),
  'utf8',
);

const HOUSEHOLD_A = '00000000-0000-7000-8000-000000000001';
const HOUSEHOLD_B = '00000000-0000-7000-8000-000000000002';
const HUSBAND_A = '00000000-0000-7000-8000-000000000011';
const WIFE_A = '00000000-0000-7000-8000-000000000012';
const HUSBAND_B = '00000000-0000-7000-8000-000000000013';
const TURN_A = '00000000-0000-7000-8000-000000000101';
const TURN_WIFE = '00000000-0000-7000-8000-000000000102';
const TURN_B = '00000000-0000-7000-8000-000000000103';
const TURN_NEW = '00000000-0000-7000-8000-000000000104';

describe.skipIf(liveDatabaseUrl === undefined)(
  'standalone local-pilot RLS contract on PostgreSQL',
  () => {
    it('enforces exact non-owner household and member-private boundaries in a dedicated database', async () => {
      if (liveDatabaseUrl === undefined) {
        throw new Error('PA_DB_MIGRATION_TEST_URL unexpectedly disappeared');
      }

      const suffix = randomBytes(8).toString('hex');
      const databaseName = `pa_pilot_${suffix}`;
      const schemaName = `pilot_${suffix}`;
      const migratorRole = `pilot_migrator_${suffix}`;
      const issuerRole = `pilot_issuer_${suffix}`;
      const runtimeRole = `pilot_runtime_${suffix}`;
      const admin = new Client({ connectionString: liveDatabaseUrl });
      let databaseCreated = false;
      let migratorCreated = false;
      let issuerCreated = false;
      let runtimeCreated = false;
      let pilot: Client | undefined;

      await admin.connect();
      try {
        await admin.query(
          `CREATE ROLE ${migratorRole}
             LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION`,
        );
        migratorCreated = true;
        await admin.query(
          `CREATE ROLE ${issuerRole}
             LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION`,
        );
        issuerCreated = true;
        await admin.query(
          `CREATE ROLE ${runtimeRole}
             LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION`,
        );
        runtimeCreated = true;
        await admin.query(`CREATE DATABASE ${databaseName} OWNER ${migratorRole}`);
        databaseCreated = true;
        await admin.query(`REVOKE CONNECT, TEMP ON DATABASE ${databaseName} FROM PUBLIC`);
        await admin.query(
          `GRANT CONNECT ON DATABASE ${databaseName} TO ${migratorRole}, ${issuerRole}, ${runtimeRole}`,
        );

        pilot = new Client({ connectionString: databaseUrl(liveDatabaseUrl, databaseName) });
        await pilot.connect();
        await pilot.query(`CREATE SCHEMA ${schemaName} AUTHORIZATION ${migratorRole}`);

        await installAsMigrator(pilot, { issuerRole, migratorRole, runtimeRole, schemaName });
        await seedAsAdministrator(pilot, schemaName);
        await expectCatalogContract(pilot, { issuerRole, migratorRole, runtimeRole, schemaName });
        await expectRuntimeIsolation(pilot, { runtimeRole, schemaName });
        await expectInactiveAuthorityDenial(pilot, { runtimeRole, schemaName });
        await expectFailClosedTeardown(pilot, {
          issuerRole,
          migratorRole,
          runtimeRole,
          schemaName,
        });
      } finally {
        if (pilot !== undefined) {
          await pilot.query('ROLLBACK').catch(() => undefined);
          await pilot.query('RESET SESSION AUTHORIZATION').catch(() => undefined);
          await pilot.end().catch(() => undefined);
        }
        if (databaseCreated) {
          await admin.query(`DROP DATABASE ${databaseName} WITH (FORCE)`).catch(() => undefined);
        }
        if (runtimeCreated) {
          await admin.query(`DROP ROLE ${runtimeRole}`).catch(() => undefined);
        }
        if (issuerCreated) {
          await admin.query(`DROP ROLE ${issuerRole}`).catch(() => undefined);
        }
        if (migratorCreated) {
          await admin.query(`DROP ROLE ${migratorRole}`).catch(() => undefined);
        }
        await admin.end();
      }
    }, 120_000);
  },
);

async function installAsMigrator(
  client: Client,
  input: Readonly<{
    issuerRole: string;
    migratorRole: string;
    runtimeRole: string;
    schemaName: string;
  }>,
): Promise<void> {
  await client.query(`SET SESSION AUTHORIZATION ${input.migratorRole}`);
  try {
    const identity = await client.query<{ current_role: string; session_role: string }>(
      `SELECT current_user AS current_role, session_user AS session_role`,
    );
    expect(identity.rows).toEqual([
      { current_role: input.migratorRole, session_role: input.migratorRole },
    ]);
    await bindMigrationCoordinates(client, input.schemaName, input.runtimeRole, input.issuerRole);
    await client.query(up);
  } finally {
    await client.query('RESET SESSION AUTHORIZATION');
  }
}

async function seedAsAdministrator(client: Client, schemaName: string): Promise<void> {
  await client.query(`SET search_path TO ${schemaName}`);
  await client.query(
    `INSERT INTO local_pilot_households (id)
     VALUES ($1), ($2)`,
    [HOUSEHOLD_A, HOUSEHOLD_B],
  );
  await client.query(
    `INSERT INTO local_pilot_members (id, household_id, relationship)
     VALUES
       ($1, $2, 'husband'),
       ($3, $2, 'wife'),
       ($4, $5, 'husband')`,
    [HUSBAND_A, HOUSEHOLD_A, WIFE_A, HUSBAND_B, HOUSEHOLD_B],
  );
  await client.query(
    `INSERT INTO local_pilot_turns
       (id, household_id, member_id, request_fingerprint, request_ciphertext, reply_ciphertext)
     VALUES
       ($1, $2, $3, $4, $5, $6),
       ($7, $2, $8, $9, $10, $11),
       ($12, $13, $14, $15, $16, $17)`,
    [
      TURN_A,
      HOUSEHOLD_A,
      HUSBAND_A,
      'a'.repeat(64),
      Buffer.from('synthetic-a-request'),
      Buffer.from('synthetic-a-reply'),
      TURN_WIFE,
      WIFE_A,
      'b'.repeat(64),
      Buffer.from('synthetic-wife-request'),
      Buffer.from('synthetic-wife-reply'),
      TURN_B,
      HOUSEHOLD_B,
      HUSBAND_B,
      'c'.repeat(64),
      Buffer.from('synthetic-b-request'),
      Buffer.from('synthetic-b-reply'),
    ],
  );
}

async function expectCatalogContract(
  client: Client,
  input: Readonly<{
    issuerRole: string;
    migratorRole: string;
    runtimeRole: string;
    schemaName: string;
  }>,
): Promise<void> {
  const roles = await client.query<{
    role_name: string;
    can_login: boolean;
    is_bypassrls: boolean;
    is_createdb: boolean;
    is_createrole: boolean;
    is_inherit: boolean;
    is_replication: boolean;
    is_superuser: boolean;
  }>(
    `SELECT rolname AS role_name,
            rolcanlogin AS can_login,
            rolbypassrls AS is_bypassrls,
            rolcreatedb AS is_createdb,
            rolcreaterole AS is_createrole,
            rolinherit AS is_inherit,
            rolreplication AS is_replication,
            rolsuper AS is_superuser
     FROM pg_catalog.pg_roles
     WHERE rolname = ANY($1::text[])
     ORDER BY rolname`,
    [[input.issuerRole, input.migratorRole, input.runtimeRole]],
  );
  expect(roles.rows).toHaveLength(3);
  for (const role of roles.rows) {
    expect(role).toMatchObject({
      can_login: true,
      is_bypassrls: false,
      is_createdb: false,
      is_createrole: false,
      is_inherit: false,
      is_replication: false,
      is_superuser: false,
    });
  }

  const relations = await client.query<{
    forced: boolean;
    owner_name: string;
    relation_name: string;
    rls_enabled: boolean;
  }>(
    `SELECT relation.relname AS relation_name,
            owner.rolname AS owner_name,
            relation.relrowsecurity AS rls_enabled,
            relation.relforcerowsecurity AS forced
     FROM pg_catalog.pg_class AS relation
     JOIN pg_catalog.pg_namespace AS namespace ON namespace.oid = relation.relnamespace
     JOIN pg_catalog.pg_roles AS owner ON owner.oid = relation.relowner
     WHERE namespace.nspname = $1
       AND relation.relname = ANY($2::text[])
     ORDER BY relation.relname`,
    [
      input.schemaName,
      [
        'local_pilot_households',
        'local_pilot_login_proofs',
        'local_pilot_members',
        'local_pilot_turns',
      ],
    ],
  );
  expect(relations.rows).toEqual([
    {
      forced: true,
      owner_name: input.migratorRole,
      relation_name: 'local_pilot_households',
      rls_enabled: true,
    },
    {
      forced: true,
      owner_name: input.migratorRole,
      relation_name: 'local_pilot_login_proofs',
      rls_enabled: true,
    },
    {
      forced: true,
      owner_name: input.migratorRole,
      relation_name: 'local_pilot_members',
      rls_enabled: true,
    },
    {
      forced: true,
      owner_name: input.migratorRole,
      relation_name: 'local_pilot_turns',
      rls_enabled: true,
    },
  ]);

  const policyCount = await client.query<{ policy_count: string }>(
    `SELECT count(*)::text AS policy_count
     FROM pg_catalog.pg_policies
     WHERE schemaname = $1`,
    [input.schemaName],
  );
  expect(policyCount.rows).toEqual([{ policy_count: '15' }]);
}

async function expectRuntimeIsolation(
  client: Client,
  input: Readonly<{ runtimeRole: string; schemaName: string }>,
): Promise<void> {
  await client.query(`SET SESSION AUTHORIZATION ${input.runtimeRole}`);
  try {
    await client.query(`SET search_path TO ${input.schemaName}`);
    const identity = await client.query<{ current_role: string; session_role: string }>(
      `SELECT current_user AS current_role, session_user AS session_role`,
    );
    expect(identity.rows).toEqual([
      { current_role: input.runtimeRole, session_role: input.runtimeRole },
    ]);
    await expectExactRuntimePrivileges(client, input.schemaName);

    expect((await client.query(`SELECT id FROM local_pilot_households`)).rows).toEqual([]);
    expect((await client.query(`SELECT id FROM local_pilot_members`)).rows).toEqual([]);
    expect((await client.query(`SELECT id FROM local_pilot_turns`)).rows).toEqual([]);
    expect(
      await captureDatabaseError(
        client.query(
          `INSERT INTO local_pilot_turns
             (id, household_id, member_id, request_fingerprint,
              request_ciphertext, reply_ciphertext)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            TURN_NEW,
            HOUSEHOLD_A,
            HUSBAND_A,
            'd'.repeat(64),
            Buffer.from('denied'),
            Buffer.from('denied'),
          ],
        ),
      ),
    ).toMatchObject({ code: '42501' });

    await withPrincipalScope(client, HOUSEHOLD_A, HUSBAND_A, async () => {
      const ownRows = await client.query<{ id: string }>(
        `SELECT id::text FROM local_pilot_turns ORDER BY id`,
      );
      expect(ownRows.rows).toEqual([{ id: TURN_A }]);
      const authority = await client.query<{ household_id: string; member_id: string }>(
        `SELECT household.id::text AS household_id, member.id::text AS member_id
         FROM local_pilot_households AS household
         JOIN local_pilot_members AS member ON member.household_id = household.id
         WHERE household.id = $1 AND member.id = $2
         FOR SHARE OF household, member`,
        [HOUSEHOLD_A, HUSBAND_A],
      );
      expect(authority.rows).toEqual([{ household_id: HOUSEHOLD_A, member_id: HUSBAND_A }]);

      const inserted = await client.query(
        `INSERT INTO local_pilot_turns
           (id, household_id, member_id, request_fingerprint,
            request_ciphertext, reply_ciphertext)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          TURN_NEW,
          HOUSEHOLD_A,
          HUSBAND_A,
          'd'.repeat(64),
          Buffer.from('synthetic-new-request'),
          Buffer.from('synthetic-new-reply'),
        ],
      );
      expect(inserted.rowCount).toBe(1);
    });

    await expectPrincipalStatementFailure(client, HOUSEHOLD_A, HUSBAND_A, () =>
      client.query(`UPDATE local_pilot_households SET id = id WHERE id = $1`, [HOUSEHOLD_A]),
    );
    await expectPrincipalStatementFailure(client, HOUSEHOLD_A, HUSBAND_A, () =>
      client.query(`UPDATE local_pilot_members SET id = id WHERE id = $1`, [HUSBAND_A]),
    );
    await expectPrincipalStatementFailure(client, HOUSEHOLD_A, HUSBAND_A, () =>
      client.query(`DELETE FROM local_pilot_turns WHERE id = $1`, [TURN_A]),
    );
    await expectPrincipalStatementFailure(client, HOUSEHOLD_A, HUSBAND_A, () =>
      client.query(`TRUNCATE TABLE local_pilot_turns`),
    );
    await expectPrincipalStatementFailure(client, HOUSEHOLD_A, HUSBAND_A, () =>
      client.query(
        `INSERT INTO local_pilot_turns
           (id, household_id, member_id, request_fingerprint,
            request_ciphertext, reply_ciphertext)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          '00000000-0000-7000-8000-000000000105',
          HOUSEHOLD_A,
          WIFE_A,
          'e'.repeat(64),
          Buffer.from('cross-member'),
          Buffer.from('cross-member'),
        ],
      ),
    );

    await withPrincipalScope(client, HOUSEHOLD_A, WIFE_A, async () => {
      const rows = await client.query<{ id: string }>(
        `SELECT id::text FROM local_pilot_turns ORDER BY id`,
      );
      expect(rows.rows).toEqual([{ id: TURN_WIFE }]);
    });

    await withPrincipalScope(client, HOUSEHOLD_A, HUSBAND_B, async () => {
      expect((await client.query(`SELECT id FROM local_pilot_households`)).rows).toEqual([]);
      expect((await client.query(`SELECT id FROM local_pilot_members`)).rows).toEqual([]);
      expect((await client.query(`SELECT id FROM local_pilot_turns`)).rows).toEqual([]);
    });

    await withPrincipalScope(client, HOUSEHOLD_B, HUSBAND_A, async () => {
      expect((await client.query(`SELECT id FROM local_pilot_turns`)).rows).toEqual([]);
    });

    await client.query('BEGIN');
    try {
      await client.query(`SELECT set_config('app.household_id', 'malformed', true)`);
      await client.query(`SELECT set_config('app.member_id', 'malformed', true)`);
      expect((await client.query(`SELECT id FROM local_pilot_turns`)).rows).toEqual([]);
    } finally {
      await client.query('ROLLBACK');
    }
  } finally {
    await client.query('RESET SESSION AUTHORIZATION');
  }
}

async function expectExactRuntimePrivileges(client: Client, schemaName: string): Promise<void> {
  const privileges = await client.query<{
    can_create_schema: boolean;
    can_delete_turn: boolean;
    can_insert_created_at: boolean;
    can_insert_request: boolean;
    can_insert_turn_table: boolean;
    can_reference_turn: boolean;
    can_select_household: boolean;
    can_select_member: boolean;
    can_select_turn: boolean;
    can_temp: boolean;
    can_trigger_turn: boolean;
    can_truncate_turn: boolean;
    can_update_household_id: boolean;
    can_update_household_table: boolean;
    can_use_schema: boolean;
  }>(
    `SELECT
       pg_catalog.has_schema_privilege(current_user, $1, 'USAGE') AS can_use_schema,
       pg_catalog.has_schema_privilege(current_user, $1, 'CREATE') AS can_create_schema,
       pg_catalog.has_database_privilege(current_user, pg_catalog.current_database(), 'TEMP') AS can_temp,
       pg_catalog.has_table_privilege(current_user, $2, 'SELECT') AS can_select_household,
       pg_catalog.has_table_privilege(current_user, $2, 'UPDATE') AS can_update_household_table,
       pg_catalog.has_column_privilege(current_user, $2, 'id', 'UPDATE') AS can_update_household_id,
       pg_catalog.has_table_privilege(current_user, $3, 'SELECT') AS can_select_member,
       pg_catalog.has_table_privilege(current_user, $4, 'SELECT') AS can_select_turn,
       pg_catalog.has_table_privilege(current_user, $4, 'INSERT') AS can_insert_turn_table,
       pg_catalog.has_column_privilege(current_user, $4, 'request_ciphertext', 'INSERT') AS can_insert_request,
       pg_catalog.has_column_privilege(current_user, $4, 'created_at', 'INSERT') AS can_insert_created_at,
       pg_catalog.has_table_privilege(current_user, $4, 'DELETE') AS can_delete_turn,
       pg_catalog.has_table_privilege(current_user, $4, 'TRUNCATE') AS can_truncate_turn,
       pg_catalog.has_table_privilege(current_user, $4, 'REFERENCES') AS can_reference_turn,
       pg_catalog.has_table_privilege(current_user, $4, 'TRIGGER') AS can_trigger_turn`,
    [
      schemaName,
      `${schemaName}.local_pilot_households`,
      `${schemaName}.local_pilot_members`,
      `${schemaName}.local_pilot_turns`,
    ],
  );
  expect(privileges.rows).toEqual([
    {
      can_create_schema: false,
      can_delete_turn: false,
      can_insert_created_at: false,
      can_insert_request: true,
      can_insert_turn_table: false,
      can_reference_turn: false,
      can_select_household: true,
      can_select_member: true,
      can_select_turn: true,
      can_temp: false,
      can_trigger_turn: false,
      can_truncate_turn: false,
      can_update_household_id: true,
      can_update_household_table: false,
      can_use_schema: true,
    },
  ]);
}

async function expectInactiveAuthorityDenial(
  client: Client,
  input: Readonly<{ runtimeRole: string; schemaName: string }>,
): Promise<void> {
  await client.query(`SET search_path TO ${input.schemaName}`);
  await client.query(
    `UPDATE local_pilot_households
     SET status = 'deleting', stop_use_epoch = 1, updated_at = statement_timestamp()
     WHERE id = $1`,
    [HOUSEHOLD_B],
  );
  await client.query(
    `UPDATE local_pilot_members
     SET status = 'revoked', version = version + 1,
         revoked_at = statement_timestamp(), updated_at = statement_timestamp()
     WHERE id = $1`,
    [WIFE_A],
  );

  await client.query(`SET SESSION AUTHORIZATION ${input.runtimeRole}`);
  try {
    await client.query(`SET search_path TO ${input.schemaName}`);
    await withPrincipalScope(client, HOUSEHOLD_B, HUSBAND_B, async () => {
      expect((await client.query(`SELECT id FROM local_pilot_households`)).rows).toEqual([]);
      expect((await client.query(`SELECT id FROM local_pilot_turns`)).rows).toEqual([]);
    });
    await expectPrincipalStatementFailure(client, HOUSEHOLD_B, HUSBAND_B, () =>
      client.query(
        `INSERT INTO local_pilot_turns
           (id, household_id, member_id, request_fingerprint,
            request_ciphertext, reply_ciphertext)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          '00000000-0000-7000-8000-000000000106',
          HOUSEHOLD_B,
          HUSBAND_B,
          'f'.repeat(64),
          Buffer.from('deleting'),
          Buffer.from('deleting'),
        ],
      ),
    );
    await withPrincipalScope(client, HOUSEHOLD_A, WIFE_A, async () => {
      expect((await client.query(`SELECT id FROM local_pilot_members`)).rows).toEqual([]);
      expect((await client.query(`SELECT id FROM local_pilot_turns`)).rows).toEqual([]);
    });
  } finally {
    await client.query('RESET SESSION AUTHORIZATION');
  }
}

async function expectFailClosedTeardown(
  client: Client,
  input: Readonly<{
    issuerRole: string;
    migratorRole: string;
    runtimeRole: string;
    schemaName: string;
  }>,
): Promise<void> {
  await client.query(`SET SESSION AUTHORIZATION ${input.migratorRole}`);
  try {
    await bindMigrationCoordinates(client, input.schemaName, input.runtimeRole, input.issuerRole);
    const failure = await captureDatabaseError(client.query(down));
    expect(failure).toMatchObject({ code: '55000' });
    await client.query('ROLLBACK');
  } finally {
    await client.query('RESET SESSION AUTHORIZATION');
  }

  await client.query(`SET search_path TO ${input.schemaName}`);
  expect(
    (await client.query(`SELECT count(*)::integer AS count FROM local_pilot_turns`)).rows,
  ).toEqual([{ count: 4 }]);
  const forced = await client.query<{ forced_count: string }>(
    `SELECT count(*)::text AS forced_count
     FROM pg_catalog.pg_class AS relation
     JOIN pg_catalog.pg_namespace AS namespace ON namespace.oid = relation.relnamespace
     WHERE namespace.nspname = $1
       AND relation.relname = ANY($2::text[])
       AND relation.relrowsecurity
       AND relation.relforcerowsecurity`,
    [
      input.schemaName,
      [
        'local_pilot_households',
        'local_pilot_login_proofs',
        'local_pilot_members',
        'local_pilot_turns',
      ],
    ],
  );
  expect(forced.rows).toEqual([{ forced_count: '4' }]);

  await client.query(`DELETE FROM local_pilot_turns`);
  await client.query(`DELETE FROM local_pilot_login_proofs`);
  await client.query(`DELETE FROM local_pilot_members`);
  await client.query(`DELETE FROM local_pilot_households`);

  const proofPolicy = await client.query<{ using_expression: string }>(
    `SELECT pg_catalog.pg_get_expr(policy.polqual, policy.polrelid) AS using_expression
     FROM pg_catalog.pg_policy AS policy
     JOIN pg_catalog.pg_class AS relation ON relation.oid = policy.polrelid
     WHERE relation.relnamespace = $1::pg_catalog.regnamespace
       AND policy.polname = 'local_pilot_login_proofs_consume_select'`,
    [input.schemaName],
  );
  await client.query(
    `ALTER POLICY local_pilot_login_proofs_consume_select
     ON local_pilot_login_proofs USING (false)`,
  );
  await client.query(`SET SESSION AUTHORIZATION ${input.migratorRole}`);
  try {
    await bindMigrationCoordinates(client, input.schemaName, input.runtimeRole, input.issuerRole);
    expect(await captureDatabaseError(client.query(down))).toMatchObject({ code: '55000' });
    await client.query('ROLLBACK');
  } finally {
    await client.query('RESET SESSION AUTHORIZATION');
  }
  await client.query(
    `ALTER POLICY local_pilot_login_proofs_consume_select
     ON local_pilot_login_proofs USING (${proofPolicy.rows[0]!.using_expression})`,
  );

  await client.query(`SET SESSION AUTHORIZATION ${input.migratorRole}`);
  try {
    await bindMigrationCoordinates(client, input.schemaName, input.runtimeRole, input.issuerRole);
    await client.query(down);
  } finally {
    await client.query('RESET SESSION AUTHORIZATION');
  }

  const remaining = await client.query<{ relation_count: string }>(
    `SELECT count(*)::text AS relation_count
     FROM pg_catalog.pg_class AS relation
     JOIN pg_catalog.pg_namespace AS namespace ON namespace.oid = relation.relnamespace
     WHERE namespace.nspname = $1
       AND relation.relname LIKE 'local_pilot_%'`,
    [input.schemaName],
  );
  expect(remaining.rows).toEqual([{ relation_count: '0' }]);
  const roles = await client.query<{ role_count: string }>(
    `SELECT count(*)::text AS role_count
     FROM pg_catalog.pg_roles
     WHERE rolname = ANY($1::text[])`,
    [[input.issuerRole, input.migratorRole, input.runtimeRole]],
  );
  expect(roles.rows).toEqual([{ role_count: '3' }]);
}

async function withPrincipalScope(
  client: Client,
  householdId: string,
  memberId: string,
  operation: () => Promise<void>,
): Promise<void> {
  await client.query('BEGIN');
  try {
    await client.query(`SELECT set_config('app.household_id', $1, true)`, [householdId]);
    await client.query(`SELECT set_config('app.member_id', $1, true)`, [memberId]);
    await operation();
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

async function expectPrincipalStatementFailure(
  client: Client,
  householdId: string,
  memberId: string,
  operation: () => Promise<unknown>,
): Promise<void> {
  await client.query('BEGIN');
  try {
    await client.query(`SELECT set_config('app.household_id', $1, true)`, [householdId]);
    await client.query(`SELECT set_config('app.member_id', $1, true)`, [memberId]);
    expect(await captureDatabaseError(operation())).toMatchObject({ code: '42501' });
  } finally {
    await client.query('ROLLBACK');
  }
}

async function bindMigrationCoordinates(
  client: Client,
  schemaName: string,
  runtimeRole: string,
  issuerRole: string,
): Promise<void> {
  await client.query(`SET search_path TO ${schemaName}`);
  await client.query(`SET app.local_pilot_schema = '${schemaName}'`);
  await client.query(`SET app.local_pilot_runtime_role = '${runtimeRole}'`);
  await client.query(`SET app.local_pilot_issuer_role = '${issuerRole}'`);
}

function databaseUrl(connectionString: string, databaseName: string): string {
  const url = new URL(connectionString);
  url.pathname = `/${databaseName}`;
  url.search = '';
  return url.toString();
}

async function captureDatabaseError(operation: Promise<unknown>): Promise<unknown> {
  try {
    await operation;
    return undefined;
  } catch (error) {
    return error;
  }
}
