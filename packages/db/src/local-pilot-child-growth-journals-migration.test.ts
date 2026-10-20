import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

const UP = new URL(
  '../pilot-migrations/0016_local_pilot_child_growth_journals.up.sql',
  import.meta.url,
);
const DOWN = new URL(
  '../pilot-migrations/0016_local_pilot_child_growth_journals.down.sql',
  import.meta.url,
);

describe('exact local-pilot child growth-journal migration', () => {
  it('pins the reviewed assets and advances only from the exact 0015 contract', async () => {
    const [up, down] = await Promise.all([readFile(UP, 'utf8'), readFile(DOWN, 'utf8')]);

    expect(createHash('sha256').update(up, 'utf8').digest('hex')).toBe(
      'd1ad4210d051db9d0f7469b67397f358617969ef6ec9cd2003dca939d5f521c3',
    );
    expect(createHash('sha256').update(down, 'utf8').digest('hex')).toBe(
      '4be4fa65174af4aceeb3010ba1e304fee4257fce5b8f802dbca3ef612ac7fdf4',
    );
    expect(up).toContain("'0015_local_pilot_presentation_failure_code.up.sql'");
    expect(up).not.toContain("'0016_local_pilot_child_growth_journals.up.sql',");
    expect(down).toContain("'0016_local_pilot_child_growth_journals.up.sql'");
    expect(up).toContain(
      "MESSAGE = 'local pilot child growth-journal migration requires the exact prior contract'",
    );
  });

  it('creates a bounded encrypted timeline record with stable identity and pagination order', async () => {
    const up = await readFile(UP, 'utf8');
    const table = up.slice(
      up.indexOf('CREATE TABLE local_pilot_child_growth_journals'),
      up.indexOf('CREATE FUNCTION pa_local_pilot_child_growth_journal_transition_guard()'),
    );

    for (const column of [
      'household_id',
      'id',
      'observed_on',
      'version',
      'status',
      'payload_ciphertext',
      'idempotency_key',
      'created_by_member_id',
      'created_at',
      'updated_at',
      'archived_at',
    ]) {
      expect(table).toMatch(new RegExp(`\\b${column}\\b`, 'u'));
    }
    expect(table).toContain("substring(id::text FROM 15 FOR 1) = '7'");
    expect(table).toContain(
      "substring(payload_ciphertext FROM 1 FOR 4) = decode('50414632', 'hex')",
    );
    expect(table).toContain('octet_length(payload_ciphertext) BETWEEN 43 AND 65536');
    expect(table).toContain("CHECK (status IN ('active', 'archived'))");
    expect(table).toContain('UNIQUE (household_id, created_by_member_id, idempotency_key)');
    expect(table).toContain('household_id, observed_on DESC, created_at DESC, id DESC');
  });

  it('guards CAS updates and permits only edit, archive, and restore transitions', async () => {
    const up = await readFile(UP, 'utf8');
    const trigger = up.slice(
      up.indexOf('CREATE FUNCTION pa_local_pilot_child_growth_journal_transition_guard()'),
      up.indexOf('DO $child_growth_journal_policies$'),
    );

    expect(trigger).toContain('NEW.version IS DISTINCT FROM OLD.version + 1');
    expect(trigger).toContain('NEW.household_id IS DISTINCT FROM OLD.household_id');
    expect(trigger).toContain('NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key');
    expect(trigger).toContain('NEW.updated_at IS DISTINCT FROM statement_timestamp()');
    expect(trigger).toContain("OLD.status = 'active' AND NEW.status = 'active'");
    expect(trigger).toContain("OLD.status = 'active' AND NEW.status = 'archived'");
    expect(trigger).toContain("OLD.status = 'archived' AND NEW.status = 'active'");
    expect(trigger).toContain('NEW.observed_on IS DISTINCT FROM OLD.observed_on');
    expect(trigger).toContain('NEW.payload_ciphertext IS DISTINCT FROM OLD.payload_ciphertext');
    expect(trigger).toContain('NEW.archived_at IS DISTINCT FROM NEW.updated_at');
    expect(trigger).toContain("ERRCODE = '23514'");
    expect(trigger).not.toContain("OLD.status = 'archived' AND NEW.status = 'archived'");
  });

  it('provides household-scoped shared CRUD with exact runtime and purge-owner grants', async () => {
    const up = await readFile(UP, 'utf8');
    for (const operation of ['select', 'insert', 'update', 'delete']) {
      expect(up).toContain(`CREATE POLICY local_pilot_child_growth_journals_runtime_${operation}`);
    }
    expect(up).toContain('household_id = %1$I.pa_local_pilot_current_household_id()');
    expect(up).toContain('member.id = %1$I.pa_local_pilot_current_member_id()');
    expect(up).toContain("household.status = 'active' AND household.stop_use_epoch = 0");
    expect(up).toContain("version = 1 AND status = 'active' AND archived_at IS NULL");
    expect(up).toContain(
      'GRANT INSERT(household_id,id,observed_on,version,status,payload_ciphertext,idempotency_key,created_by_member_id), UPDATE(observed_on,version,status,payload_ciphertext,updated_at,archived_at)',
    );
    expect(up).toContain('CREATE POLICY local_pilot_child_growth_journals_purge_function_select');
    expect(up).toContain('CREATE POLICY local_pilot_child_growth_journals_purge_function_delete');
    expect(up).toContain('current_user = %2$L AND session_user = %3$L');
    expect(up).toContain(
      "'GRANT UPDATE(id) ON TABLE %1$I.local_pilot_child_growth_journals TO %2$I'",
    );
    expect(up).toContain('ALTER TABLE local_pilot_child_growth_journals FORCE ROW LEVEL SECURITY');
  });

  it('extends and restores every purge invariant by exactly the growth-journal relation', async () => {
    const [up, down] = await Promise.all([readFile(UP, 'utf8'), readFile(DOWN, 'utf8')]);

    expect(up).toContain("'SELECT count(*) = 15', 'SELECT count(*) = 16'");
    expect(down).toContain("'SELECT count(*) = 16', 'SELECT count(*) = 15'");
    for (const sql of [up, down]) {
      expect(sql).toContain("'0015_local_pilot_presentation_failure_code.up.sql'");
      expect(sql).toContain("'0016_local_pilot_child_growth_journals.up.sql'");
      expect(sql).toContain('growth_journal.household_id <> p_household_id');
      expect(sql).toContain('DELETE FROM %1$I.local_pilot_child_growth_journals AS growth_journal');
      expect(sql).toContain('growth_journal.household_id = p_household_id');
      expect(sql).toContain("MESSAGE = 'local pilot purge coordinate source drift'");
      expect(sql).toContain("MESSAGE = 'local pilot purge delete source drift'");
      expect(sql).toContain("MESSAGE = 'local pilot purge completion source drift'");
    }
  });

  it('refuses a lossy downgrade after an unfiltered FORCE-RLS evidence check', async () => {
    const down = await readFile(DOWN, 'utf8');
    const lock = down.indexOf(
      'LOCK TABLE local_pilot_child_growth_journals IN ACCESS EXCLUSIVE MODE',
    );
    const noForce = down.indexOf(
      'ALTER TABLE local_pilot_child_growth_journals NO FORCE ROW LEVEL SECURITY',
    );
    const guard = down.indexOf('DO $child_growth_journals_empty$');
    const restore = down.indexOf('DO $restore_child_growth_journal_purge$');
    const dropTrigger = down.indexOf(
      'DROP TRIGGER local_pilot_child_growth_journal_transition_guard',
    );
    const dropFunction = down.indexOf(
      'DROP FUNCTION pa_local_pilot_child_growth_journal_transition_guard()',
    );
    const dropTable = down.indexOf('DROP TABLE local_pilot_child_growth_journals');

    expect(lock).toBeGreaterThan(-1);
    expect(noForce).toBeGreaterThan(lock);
    expect(guard).toBeGreaterThan(noForce);
    expect(restore).toBeGreaterThan(guard);
    expect(dropTrigger).toBeGreaterThan(restore);
    expect(dropFunction).toBeGreaterThan(dropTrigger);
    expect(dropTable).toBeGreaterThan(dropFunction);
    expect(down).toContain('IF EXISTS (SELECT 1 FROM local_pilot_child_growth_journals)');
    expect(down).toContain('local pilot child growth-journal teardown refuses retained data');
    expect(down).not.toContain('CASCADE');
  });
});
