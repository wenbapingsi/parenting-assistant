import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

const UP = new URL('../pilot-migrations/0003_local_pilot_purge_restore.up.sql', import.meta.url);
const DOWN = new URL(
  '../pilot-migrations/0003_local_pilot_purge_restore.down.sql',
  import.meta.url,
);
const MIGRATION_RUNNER = new URL('./sql-migrations.ts', import.meta.url);

describe('exact local-pilot payload purge and restore migration', () => {
  it('installs only the immutable exact ten-field receipt', async () => {
    const sql = await readFile(UP, 'utf8');
    const table = sql.slice(
      sql.indexOf('CREATE TABLE local_pilot_purge_receipts'),
      sql.indexOf('COMMENT ON TABLE local_pilot_purge_receipts'),
    );
    const fields = [
      'purge_request_id uuid',
      'household_id uuid',
      'deletion_request_id uuid',
      'requested_by_member_id uuid',
      'stop_use_epoch bigint',
      'purge_epoch bigint',
      'watermark_sequence bigint',
      'status text',
      'stopped_at timestamptz',
      'purged_at timestamptz',
    ] as const;
    for (const [index, field] of fields.entries()) {
      expect(table.indexOf(field), field).toBeGreaterThan(-1);
      if (index > 0) {
        expect(table.indexOf(field)).toBeGreaterThan(table.indexOf(fields[index - 1] ?? ''));
      }
    }
    expect(table).toContain('local_pilot_purge_receipts_household_unique UNIQUE (household_id)');
    expect(table).toContain('local_pilot_purge_receipts_actor_fk');
    expect(table).toContain('local_pilot_purge_receipts_deletion_request_fk');
    expect(table).toContain("CHECK (status = 'active_payload_purged')");
    expect(table).toContain('CHECK (purge_epoch = 1)');
    expect(table).toContain('CHECK (watermark_sequence = 2)');
    expect(table).not.toMatch(
      /restored|replayed|body|ciphertext|fingerprint|credential|archive|reason|provider|client_timestamp/iu,
    );
    expect(sql).toContain('local_pilot_purge_receipts_immutable_truncate');
    expect(sql).toContain('BEFORE TRUNCATE ON local_pilot_purge_receipts');
    expect(sql).toContain('local_pilot_deletion_requests_immutable_truncate');
    expect(sql).toContain('BEFORE TRUNCATE ON local_pilot_deletion_requests');
  });

  it('binds the exact nine-field watermark and returns only the receipt projection', async () => {
    const sql = await readFile(UP, 'utf8');
    expect(sql).toContain(
      'pa_local_pilot_apply_purge_watermark(\n        p_purge_request_id uuid,\n        p_household_id uuid,\n        p_deletion_request_id uuid,\n        p_requested_by_member_id uuid,\n        p_stop_use_epoch bigint,\n        p_purge_epoch bigint,\n        p_watermark_sequence bigint,\n        p_stopped_at timestamptz,\n        p_purged_at timestamptz',
    );
    expect(sql).toContain('result_purge_request_id uuid');
    expect(sql).toContain('result_deletion_request_id uuid');
    expect(sql).toContain('result_watermark_sequence bigint');
    expect(sql).not.toContain('result_replayed');
    expect(sql).not.toContain('result_restored_stop_use');
    expect(sql).toContain("'active_payload_purged'::text");
    expect(sql).toContain("p_purged_at <> pg_catalog.date_trunc('milliseconds', p_purged_at)");
    expect(sql).toContain('p_purged_at < p_stopped_at');
    expect(sql).toContain(
      "p_purged_at > pg_catalog.date_trunc('milliseconds', statement_timestamp())",
    );
    expect(sql).toContain('OR existing_purge.purged_at <> p_purged_at');
    expect(sql).not.toContain('purged_at_value');
  });

  it('hard-binds the singleton public fixture and rejects unexpected coordinates', async () => {
    const sql = await readFile(UP, 'utf8');
    for (const id of [
      '00000000-0000-7000-8000-000000000041',
      '00000000-0000-7000-8000-000000000042',
      '00000000-0000-7000-8000-000000000043',
    ]) {
      expect(sql).toContain(id);
    }
    expect(sql).toContain('(SELECT count(*) FROM %1$I.local_pilot_households) <> 1');
    expect(sql).toContain('(SELECT count(*) FROM %1$I.local_pilot_members) <> 2');
    expect(sql).toContain('local pilot purge refuses unexpected payload coordinates');
    expect(sql).toContain(
      '(SELECT count(*) FROM %1$I.local_pilot_deletion_requests)\n             <> deletion_coordinate_count',
    );
    expect(sql).toContain(
      '(SELECT count(*) FROM %1$I.local_pilot_purge_receipts)\n             <> purge_coordinate_count',
    );
  });

  it('takes the fixed root-to-leaf lock order before physically deleting payload', async () => {
    const sql = await readFile(UP, 'utf8');
    const household = sql.indexOf('SELECT household.* INTO household_state');
    const members = sql.indexOf('ORDER BY member.id\n          FOR UPDATE', household);
    const deletion = sql.indexOf('AS locked_deletion', members);
    const purge = sql.indexOf('AS locked_purge', deletion);
    const proofs = sql.indexOf('DELETE FROM %1$I.local_pilot_login_proofs', purge);
    const turns = sql.indexOf('DELETE FROM %1$I.local_pilot_turns', proofs);
    const deleted = sql.indexOf("SET status = 'deleted'", turns);
    const receipt = sql.indexOf('INSERT INTO %1$I.local_pilot_purge_receipts', deleted);
    expect(household).toBeGreaterThan(-1);
    expect(members).toBeGreaterThan(household);
    expect(deletion).toBeGreaterThan(members);
    expect(purge).toBeGreaterThan(deletion);
    expect(proofs).toBeGreaterThan(purge);
    expect(turns).toBeGreaterThan(proofs);
    expect(deleted).toBeGreaterThan(turns);
    expect(receipt).toBeGreaterThan(deleted);
    expect(
      sql.indexOf('IF purge_found THEN\n          RETURN QUERY SELECT existing_purge.*'),
    ).toBeGreaterThan(turns);
    expect(sql).toContain(
      "pg_catalog.date_trunc('milliseconds', locked.revoked_at) = p_stopped_at",
    );
  });

  it('gives the direct maintenance role only schema usage and one routine execute', async () => {
    const sql = await readFile(UP, 'utf8');
    expect(sql).toContain('maintenance_role.rolcanlogin');
    expect(sql).toContain('maintenance_role.rolinherit');
    expect(sql).toContain('pg_catalog.pg_auth_members');
    expect(sql).toContain('pg_catalog.pg_default_acl');
    expect(sql).toContain('privilege.grantee NOT IN');
    expect(sql).toContain(
      'GRANT EXECUTE ON FUNCTION %1$I.pa_local_pilot_apply_purge_watermark(uuid,uuid,uuid,uuid,bigint,bigint,bigint,timestamptz,timestamptz) TO %2$I',
    );
    expect(sql).not.toMatch(
      /GRANT\s+(?:SELECT|INSERT|UPDATE|DELETE|TRUNCATE|REFERENCES|TRIGGER)[^;]*local_pilot/iu,
    );
    expect(sql).toContain('local_pilot_purge_receipts_function_lock');
    expect(sql).toContain('local_pilot_deletion_requests_purge_function_lock');
    expect(sql.match(/WITH CHECK \(false\)/gu)).toHaveLength(2);
  });

  it('refuses down after evidence under the migration lock and never acts as restore', async () => {
    const [sql, runner] = await Promise.all([
      readFile(DOWN, 'utf8'),
      readFile(MIGRATION_RUNNER, 'utf8'),
    ]);
    const namespace = /const LOCK_NAMESPACE = '([^']+)';/u.exec(runner)?.[1];
    expect(namespace).toBe('parenting-assistant.sql-migrations.v1');
    const advisory = sql.indexOf(`pg_catalog.hashtext('${namespace ?? ''}')`);
    const tableLock = sql.indexOf('IN ACCESS EXCLUSIVE MODE');
    const noForce = sql.indexOf(
      'ALTER TABLE local_pilot_purge_receipts NO FORCE ROW LEVEL SECURITY',
    );
    const evidence = sql.indexOf('IF EXISTS (SELECT 1 FROM local_pilot_purge_receipts LIMIT 1)');
    const drop = sql.indexOf('DROP TABLE local_pilot_purge_receipts');
    expect(advisory).toBeGreaterThan(-1);
    expect(tableLock).toBeGreaterThan(advisory);
    expect(noForce).toBeGreaterThan(tableLock);
    expect(evidence).toBeGreaterThan(noForce);
    expect(drop).toBeGreaterThan(evidence);
    expect(sql).toContain("WHERE status = 'deleted'");
    expect(sql).toContain('local pilot purge evidence forbids schema downgrade');
    expect(sql).toContain('local_pilot_purge_receipts_immutable_truncate');
    expect(sql).toContain('local_pilot_deletion_requests_immutable_truncate');
    expect(sql).not.toMatch(/DELETE\s+FROM|UPDATE\s+local_pilot/iu);
    expect(sql).not.toContain('CASCADE');
  });
});
