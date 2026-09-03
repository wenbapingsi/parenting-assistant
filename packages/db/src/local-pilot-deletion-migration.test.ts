import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

const UP = new URL(
  '../pilot-migrations/0002_local_pilot_deletion_stop_use.up.sql',
  import.meta.url,
);
const DOWN = new URL(
  '../pilot-migrations/0002_local_pilot_deletion_stop_use.down.sql',
  import.meta.url,
);
const MIGRATION_RUNNER = new URL('./sql-migrations.ts', import.meta.url);

describe('exact local-pilot deletion stop-use migration', () => {
  it('installs one body-free immutable receipt and one narrow definer entrypoint', async () => {
    const sql = await readFile(UP, 'utf8');
    expect(sql).toContain('CREATE TABLE local_pilot_deletion_requests');
    expect(sql).toContain('local_pilot_deletion_requests_household_unique UNIQUE (household_id)');
    expect(sql).toContain('local_pilot_deletion_requests_immutable');
    expect(sql).toContain('BEFORE UPDATE OR DELETE ON local_pilot_deletion_requests');
    expect(sql).toContain(
      'CREATE FUNCTION %1$I.pa_local_pilot_request_household_deletion(p_request_id uuid)',
    );
    expect(sql).toContain('SECURITY DEFINER');
    expect(sql).toContain("pg_catalog.current_setting('role') <> 'none'");
    expect(sql).toContain('stopped_at_value := clock_timestamp()');
    expect(sql).toContain('GET DIAGNOSTICS affected_rows = ROW_COUNT');
    expect(sql).toContain('IF affected_rows <> 1 THEN');
    expect(sql).toContain('transitioned_epoch := 1');
    expect(sql).not.toContain('RETURNING household.stop_use_epoch');
    expect(sql.indexOf('FOR UPDATE\n        ) AS locked')).toBeLessThan(
      sql.indexOf('stopped_at_value := clock_timestamp()'),
    );
    expect(sql).not.toMatch(/\b(reason|request_body|metadata|prompt|credential|token)\s+text\b/iu);
  });

  it('grants runtime only EXECUTE on the deletion routine and keeps tables opaque', async () => {
    const sql = await readFile(UP, 'utf8');
    expect(sql).toContain(
      "'GRANT EXECUTE ON FUNCTION %1$I.pa_local_pilot_request_household_deletion(uuid) TO %2$I'",
    );
    expect(sql).toContain(
      "'REVOKE ALL ON TABLE %1$I.local_pilot_deletion_requests FROM %2$I, %3$I'",
    );
    expect(sql).toContain('CREATE POLICY local_pilot_households_deletion_function_select');
    expect(sql).toContain('CREATE POLICY local_pilot_members_deletion_function_select');
    expect(sql).toContain("AND status = 'deleting'");
    expect(sql).toContain("AND status = 'revoked'");
    expect(sql).toContain('AND revoked_at IS NOT NULL');
    expect(sql).not.toMatch(
      /GRANT\s+(?:SELECT|INSERT|UPDATE|DELETE)[^;]*local_pilot_deletion_requests/iu,
    );
    expect(sql).not.toMatch(/GRANT\s+(?:UPDATE|DELETE)[^;]*local_pilot_(?:households|members)/iu);
  });

  it('refuses a destructive down under exclusive locks after bypassing owner FORCE RLS', async () => {
    const sql = await readFile(DOWN, 'utf8');
    const lock = sql.indexOf('IN ACCESS EXCLUSIVE MODE');
    const noForce = sql.indexOf(
      'ALTER TABLE local_pilot_deletion_requests NO FORCE ROW LEVEL SECURITY',
    );
    const receiptCheck = sql.indexOf(
      'IF EXISTS (SELECT 1 FROM local_pilot_deletion_requests LIMIT 1)',
    );
    const drop = sql.indexOf('DROP TABLE local_pilot_deletion_requests');
    expect(lock).toBeGreaterThan(-1);
    expect(noForce).toBeGreaterThan(lock);
    expect(receiptCheck).toBeGreaterThan(noForce);
    expect(drop).toBeGreaterThan(receiptCheck);
    expect(sql).toContain('local pilot deletion teardown refuses committed stop-use state');
    expect(sql).not.toMatch(/DELETE\s+FROM|UPDATE\s+local_pilot_(?:households|members)/iu);
    expect(sql).not.toContain('CASCADE');
    expect(sql.match(/pg_catalog\.strpos\(/gu)).toHaveLength(4);
    expect(sql).not.toContain('pg_catalog.position(');
  });

  it('joins the exact migration advisory-lock domain before every downgrade attestation', async () => {
    const [sql, runner] = await Promise.all([
      readFile(DOWN, 'utf8'),
      readFile(MIGRATION_RUNNER, 'utf8'),
    ]);
    const namespace = /const LOCK_NAMESPACE = '([^']+)';/u.exec(runner)?.[1];
    expect(namespace).toBe('parenting-assistant.sql-migrations.v1');
    expect(runner).toContain('pg_advisory_lock(hashtext($1), hashtext(current_schema()))');
    expect(runner).toContain('[LOCK_NAMESPACE]');
    const advisoryLock = `SELECT pg_catalog.pg_advisory_xact_lock(
  pg_catalog.hashtext('${namespace ?? ''}'),
  pg_catalog.hashtext(pg_catalog.current_schema())
);`;
    const lock = sql.indexOf(advisoryLock);
    expect(lock).toBeGreaterThan(sql.indexOf('BEGIN;'));
    expect(lock).toBeLessThan(sql.indexOf('DO $deletion_teardown_identity$'));
    expect(lock).toBeLessThan(sql.indexOf('LOCK TABLE'));
    expect(sql.match(/pg_catalog\.pg_advisory_xact_lock\(/gu)).toHaveLength(1);
  });

  it('pins critical V2 catalog shape before the first NO FORCE or DROP', async () => {
    const sql = await readFile(DOWN, 'utf8');
    const attestation = sql.indexOf('DO $deletion_teardown_contract$');
    const noForce = sql.indexOf('NO FORCE ROW LEVEL SECURITY');
    for (const exactToken of [
      'local_pilot_deletion_requests_actor_fk',
      'local_pilot_deletion_requests_status_check',
      'local_pilot_deletion_requests_household_unique',
      'pg_catalog.pg_get_constraintdef',
      'pg_catalog.pg_get_indexdef',
      'pg_catalog.pg_get_function_result',
      '68ad81415f8ff0e409513bd81020fef4',
      '820318b6c58af7ea87a9ab68ae76df80',
      '866a112dc208c3c93ecafe5b28f96260',
      'local_pilot_deletion_requests_function_select',
      'local_pilot_households_deletion_function_select',
      'local_pilot_households_deletion_function_update',
      'local_pilot_members_deletion_function_select',
      'trigger.tgattr::text',
      'privilege.grantee = runtime_role_oid',
    ]) {
      const pinned = sql.indexOf(exactToken, attestation);
      expect(pinned, exactToken).toBeGreaterThan(attestation);
      expect(pinned, exactToken).toBeLessThan(noForce);
    }
    expect(sql.indexOf('IN ACCESS EXCLUSIVE MODE')).toBeLessThan(attestation);
  });
});
