import { randomBytes } from 'node:crypto';

import { Client, type QueryResult } from 'pg';
import { describe, expect, it } from 'vitest';

import { renderTestOnlyRlsEnforcementCheckpoint } from './rls-enforcement-checkpoint.js';

const configuredLiveDatabaseUrl = process.env['PA_DB_MIGRATION_TEST_URL']?.trim();
const liveDatabaseUrl = configuredLiveDatabaseUrl === '' ? undefined : configuredLiveDatabaseUrl;

const HOUSEHOLD_A = '00000000-0000-7000-8000-000000000001';
const HOUSEHOLD_B = '00000000-0000-7000-8000-000000000002';
const RECORD_A = '00000000-0000-7000-8000-000000000101';
const RECORD_B = '00000000-0000-7000-8000-000000000102';
const RECORD_SAME_HOUSEHOLD = '00000000-0000-7000-8000-000000000103';
const UUID_V7_PATTERN = '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';

describe.skipIf(liveDatabaseUrl === undefined)(
  'FORCE-RLS enforcement checkpoint on PostgreSQL',
  () => {
    it('denies missing and cross-household CRUD to an exact temporary runtime duty role', async () => {
      if (liveDatabaseUrl === undefined) {
        throw new Error('PA_DB_MIGRATION_TEST_URL unexpectedly disappeared');
      }

      const suffix = randomBytes(8).toString('hex');
      const schemaName = `pa_rls_proof_${suffix}`;
      const tableName = 'tenant_records';
      const helperName = 'pa_test_household_id';
      const policyName = 'pa_test_household_scope';
      const runtimeRole = `pa_rls_runtime_${suffix}`;
      const relation = `${schemaName}.${tableName}`;
      const helper = `${schemaName}.${helperName}`;
      const client = new Client({ connectionString: liveDatabaseUrl });
      let roleCreated = false;
      let sessionAuthorizationChanged = false;

      await client.connect();
      try {
        await client.query(`CREATE SCHEMA ${schemaName}`);
        await client.query(
          `CREATE FUNCTION ${helper}()
         RETURNS uuid
         LANGUAGE sql
         STABLE
         PARALLEL SAFE
         SET search_path = pg_catalog
         AS $function$
           SELECT CASE
             WHEN configured.scope ~ '${UUID_V7_PATTERN}' THEN configured.scope::uuid
             ELSE NULL
           END
           FROM (
             SELECT pg_catalog.current_setting('app.household_id', true) AS scope
           ) AS configured
         $function$`,
        );
        await client.query(
          `CREATE TABLE ${relation} (
           id uuid PRIMARY KEY,
           household_id uuid NOT NULL,
           safe_value text NOT NULL
         )`,
        );
        await client.query(
          `INSERT INTO ${relation} (id, household_id, safe_value)
         VALUES ($1, $2, 'household-a'), ($3, $4, 'household-b')`,
          [RECORD_A, HOUSEHOLD_A, RECORD_B, HOUSEHOLD_B],
        );

        const checkpoint = renderTestOnlyRlsEnforcementCheckpoint({
          helperName,
          policyName,
          runtimeRole,
          schemaName,
          tableName,
        });
        for (const statement of checkpoint) {
          await client.query(statement);
          if (statement.startsWith('CREATE ROLE ')) roleCreated = true;
        }
        await client.query(`SET SESSION AUTHORIZATION ${runtimeRole}`);
        sessionAuthorizationChanged = true;

        await expectRuntimeContract(client, schemaName, relation, helper, runtimeRole);
        await expectNoContextDenial(client, relation, helper);
        await expectCrossHouseholdDenial(client, relation);
        await expectSameHouseholdCrud(client, relation);

        await client.query('RESET SESSION AUTHORIZATION');
        sessionAuthorizationChanged = false;
        const ownerRows = await client.query<{ id: string; safe_value: string }>(
          `SELECT id::text, safe_value FROM ${relation} ORDER BY id`,
        );
        expect(ownerRows.rows).toEqual([
          { id: RECORD_A, safe_value: 'household-a' },
          { id: RECORD_B, safe_value: 'household-b' },
        ]);
      } finally {
        await client.query('ROLLBACK');
        if (sessionAuthorizationChanged) await client.query('RESET SESSION AUTHORIZATION');
        await client.query(`DROP SCHEMA IF EXISTS ${schemaName} CASCADE`);
        if (roleCreated) await client.query(`DROP ROLE ${runtimeRole}`);
        await client.end();
      }
    });
  },
);

async function expectRuntimeContract(
  client: Client,
  schemaName: string,
  relation: string,
  helper: string,
  runtimeRole: string,
): Promise<void> {
  const role = await client.query<{
    current_role: string;
    is_bypassrls: boolean;
    is_createdb: boolean;
    is_createrole: boolean;
    is_inherit: boolean;
    is_login: boolean;
    is_replication: boolean;
    is_superuser: boolean;
    session_role: string;
  }>(
    `SELECT current_user AS current_role,
            session_user AS session_role,
            role.rolsuper AS is_superuser,
            role.rolbypassrls AS is_bypassrls,
            role.rolcreatedb AS is_createdb,
            role.rolcreaterole AS is_createrole,
            role.rolinherit AS is_inherit,
            role.rolcanlogin AS is_login,
            role.rolreplication AS is_replication
     FROM pg_catalog.pg_roles AS role
     WHERE role.rolname = current_user`,
  );
  expect(role.rows).toEqual([
    {
      current_role: runtimeRole,
      is_bypassrls: false,
      is_createdb: false,
      is_createrole: false,
      is_inherit: false,
      is_login: false,
      is_replication: false,
      is_superuser: false,
      session_role: runtimeRole,
    },
  ]);

  const privileges = await client.query<{
    can_create_schema_objects: boolean;
    can_delete: boolean;
    can_execute_helper: boolean;
    can_insert: boolean;
    can_references: boolean;
    can_select: boolean;
    can_trigger: boolean;
    can_truncate: boolean;
    can_update: boolean;
    can_use_schema: boolean;
  }>(
    `SELECT
       pg_catalog.has_schema_privilege(current_user, $1, 'USAGE') AS can_use_schema,
       pg_catalog.has_schema_privilege(current_user, $1, 'CREATE') AS can_create_schema_objects,
       pg_catalog.has_table_privilege(current_user, $2, 'SELECT') AS can_select,
       pg_catalog.has_table_privilege(current_user, $2, 'INSERT') AS can_insert,
       pg_catalog.has_table_privilege(current_user, $2, 'UPDATE') AS can_update,
       pg_catalog.has_table_privilege(current_user, $2, 'DELETE') AS can_delete,
       pg_catalog.has_table_privilege(current_user, $2, 'TRUNCATE') AS can_truncate,
       pg_catalog.has_table_privilege(current_user, $2, 'REFERENCES') AS can_references,
       pg_catalog.has_table_privilege(current_user, $2, 'TRIGGER') AS can_trigger,
       pg_catalog.has_function_privilege(current_user, $3, 'EXECUTE') AS can_execute_helper`,
    [schemaName, relation, `${helper}()`],
  );
  expect(privileges.rows).toEqual([
    {
      can_create_schema_objects: false,
      can_delete: true,
      can_execute_helper: true,
      can_insert: true,
      can_references: false,
      can_select: true,
      can_trigger: false,
      can_truncate: false,
      can_update: true,
      can_use_schema: true,
    },
  ]);

  const relationSecurity = await client.query<{
    forced: boolean;
    owner_is_runtime: boolean;
    rls_enabled: boolean;
  }>(
    `SELECT relation.relrowsecurity AS rls_enabled,
            relation.relforcerowsecurity AS forced,
            relation.relowner = current_user::pg_catalog.regrole AS owner_is_runtime
     FROM pg_catalog.pg_class AS relation
     JOIN pg_catalog.pg_namespace AS namespace
       ON namespace.oid = relation.relnamespace
     WHERE namespace.nspname = $1 AND relation.relname = $2`,
    [schemaName, 'tenant_records'],
  );
  expect(relationSecurity.rows).toEqual([
    { forced: true, owner_is_runtime: false, rls_enabled: true },
  ]);
}

async function expectNoContextDenial(
  client: Client,
  relation: string,
  helper: string,
): Promise<void> {
  const absentScope = await client.query<{ household_id: string | null }>(
    `SELECT ${helper}()::text AS household_id`,
  );
  expect(absentScope.rows).toEqual([{ household_id: null }]);

  const selected = await client.query(`SELECT id FROM ${relation}`);
  expect(selected.rows).toEqual([]);
  expect((await client.query(`UPDATE ${relation} SET safe_value = 'denied'`)).rowCount).toBe(0);
  expect((await client.query(`DELETE FROM ${relation}`)).rowCount).toBe(0);

  const insertFailure = await captureDatabaseError(
    client.query(
      `INSERT INTO ${relation} (id, household_id, safe_value) VALUES ($1, $2, 'denied')`,
      [RECORD_SAME_HOUSEHOLD, HOUSEHOLD_A],
    ),
  );
  expect(insertFailure).toMatchObject({ code: '42501' });
}

async function expectCrossHouseholdDenial(client: Client, relation: string): Promise<void> {
  await client.query('BEGIN');
  try {
    await setHouseholdScope(client, HOUSEHOLD_A);
    const selected = await client.query<{ id: string }>(
      `SELECT id::text FROM ${relation} ORDER BY id`,
    );
    expect(selected.rows).toEqual([{ id: RECORD_A }]);
    expect(
      (
        await client.query(`UPDATE ${relation} SET safe_value = 'cross-update' WHERE id = $1`, [
          RECORD_B,
        ])
      ).rowCount,
    ).toBe(0);
    expect((await client.query(`DELETE FROM ${relation} WHERE id = $1`, [RECORD_B])).rowCount).toBe(
      0,
    );
  } finally {
    await client.query('ROLLBACK');
  }

  await client.query('BEGIN');
  try {
    await setHouseholdScope(client, HOUSEHOLD_A);
    const insertFailure = await captureDatabaseError(
      client.query(
        `INSERT INTO ${relation} (id, household_id, safe_value) VALUES ($1, $2, 'cross-insert')`,
        [RECORD_SAME_HOUSEHOLD, HOUSEHOLD_B],
      ),
    );
    expect(insertFailure).toMatchObject({ code: '42501' });
  } finally {
    await client.query('ROLLBACK');
  }

  await client.query('BEGIN');
  try {
    await setHouseholdScope(client, HOUSEHOLD_A);
    const updateFailure = await captureDatabaseError(
      client.query(`UPDATE ${relation} SET household_id = $1 WHERE id = $2`, [
        HOUSEHOLD_B,
        RECORD_A,
      ]),
    );
    expect(updateFailure).toMatchObject({ code: '42501' });
  } finally {
    await client.query('ROLLBACK');
  }
}

async function expectSameHouseholdCrud(client: Client, relation: string): Promise<void> {
  await client.query('BEGIN');
  try {
    await setHouseholdScope(client, HOUSEHOLD_A);
    const selected = await client.query<{ id: string }>(
      `SELECT id::text FROM ${relation} WHERE id = $1`,
      [RECORD_A],
    );
    expect(selected.rows).toEqual([{ id: RECORD_A }]);

    const inserted = await client.query(
      `INSERT INTO ${relation} (id, household_id, safe_value) VALUES ($1, $2, 'same-insert')`,
      [RECORD_SAME_HOUSEHOLD, HOUSEHOLD_A],
    );
    expect(inserted.rowCount).toBe(1);

    const updated = await client.query(
      `UPDATE ${relation} SET safe_value = 'same-update' WHERE id = $1`,
      [RECORD_SAME_HOUSEHOLD],
    );
    expect(updated.rowCount).toBe(1);

    const deleted = await client.query(`DELETE FROM ${relation} WHERE id = $1`, [
      RECORD_SAME_HOUSEHOLD,
    ]);
    expect(deleted.rowCount).toBe(1);
  } finally {
    await client.query('ROLLBACK');
  }
}

async function setHouseholdScope(client: Client, householdId: string): Promise<void> {
  const result = await client.query<{ household_id: string }>(
    `SELECT pg_catalog.set_config('app.household_id', $1, true) AS household_id`,
    [householdId],
  );
  expect(result.rows).toEqual([{ household_id: householdId }]);
}

async function captureDatabaseError(operation: Promise<QueryResult>): Promise<unknown> {
  try {
    await operation;
    return undefined;
  } catch (error) {
    return error;
  }
}
