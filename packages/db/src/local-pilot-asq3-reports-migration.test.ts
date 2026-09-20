import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

const UP = new URL('../pilot-migrations/0008_local_pilot_asq3_reports.up.sql', import.meta.url);
const DOWN = new URL('../pilot-migrations/0008_local_pilot_asq3_reports.down.sql', import.meta.url);

describe('exact local-pilot ASQ-3 report migration', () => {
  it('advances only from the exact seven-entry contract and creates one independent table', async () => {
    const sql = await readFile(UP, 'utf8');
    expect(sql).toContain("'0007_local_pilot_conversation_row_lock_privilege.up.sql'");
    expect(sql).not.toContain("'0008_local_pilot_asq3_reports.up.sql',");
    expect(sql.match(/CREATE TABLE local_pilot_asq3_reports/gu)).toHaveLength(1);
    expect(sql).not.toMatch(/CREATE TABLE .*?(source|chunk|domain)/iu);
    expect(sql).toContain('PRIMARY KEY (household_id, id)');
    expect(sql).toContain('local_pilot_asq3_reports_household_created_idx');
    expect(sql).not.toMatch(/UNIQUE[^;]*(interval|stage|assessment)/iu);
  });

  it('bounds protected report and PASQ1 source storage without plaintext result columns', async () => {
    const sql = await readFile(UP, 'utf8');
    expect(sql).toContain('report_ciphertext bytea NOT NULL');
    expect(sql).toContain('source_ciphertext bytea NOT NULL');
    expect(sql).toContain('source_byte_size BETWEEN 1 AND 8388608');
    expect(sql).toContain('octet_length(source_ciphertext) BETWEEN 43 AND 12582912');
    expect(sql).toContain(
      "substring(source_ciphertext FROM 1 FOR 5) = decode('5041535131', 'hex')",
    );
    expect(sql).toContain('get_byte(source_ciphertext, 5) BETWEEN 1 AND 16');
    expect(sql).not.toMatch(/\b(score|zone|result|assessment_date|interval_months)\b/iu);
  });

  it('uses FORCE RLS, household policies, and narrow runtime column grants', async () => {
    const sql = await readFile(UP, 'utf8');
    expect(sql).toContain('ALTER TABLE local_pilot_asq3_reports FORCE ROW LEVEL SECURITY');
    expect(sql).toContain('CREATE POLICY local_pilot_asq3_reports_household_select');
    expect(sql).toContain('CREATE POLICY local_pilot_asq3_reports_household_insert');
    expect(sql).toContain('CREATE POLICY local_pilot_asq3_reports_draft_discard');
    expect(sql).toContain('CREATE POLICY local_pilot_asq3_reports_wife_lifecycle');
    expect(sql).toContain('CREATE POLICY local_pilot_asq3_reports_purge_function_select');
    expect(sql).toContain('CREATE POLICY local_pilot_asq3_reports_purge_function_delete');
    expect(sql).toContain('household_id = %1$I.pa_local_pilot_current_household_id()');
    expect(sql).toContain("member.relationship = 'wife'");
    expect(sql).toContain(
      'GRANT INSERT(household_id, id, version, status, report_ciphertext, source_media_type, source_byte_size, source_fingerprint, source_ciphertext, created_by_member_id)',
    );
    expect(sql).toContain(
      'GRANT UPDATE(version, status, confirmed_by_member_id, retirement_reason, retired_by_member_id, updated_at, confirmed_at, retired_at)',
    );
    expect(sql).not.toMatch(/GRANT (?:INSERT|UPDATE|DELETE) ON TABLE/iu);
  });

  it('makes payload and source immutable while admitting only the three lifecycle transitions', async () => {
    const sql = await readFile(UP, 'utf8');
    const trigger = sql.slice(
      sql.indexOf('CREATE FUNCTION pa_local_pilot_asq3_report_transition_guard()'),
      sql.indexOf('DO $asq3_policies$'),
    );
    expect(trigger).toContain('NEW.report_ciphertext IS DISTINCT FROM OLD.report_ciphertext');
    expect(trigger).toContain('NEW.source_ciphertext IS DISTINCT FROM OLD.source_ciphertext');
    expect(
      trigger.match(/NEW\.version::bigint IS DISTINCT FROM OLD\.version::bigint \+ 1/gu),
    ).toHaveLength(3);
    expect(trigger).toContain("OLD.status = 'draft' AND NEW.status = 'confirmed'");
    expect(trigger).toContain("OLD.status = 'draft' AND NEW.status = 'superseded'");
    expect(trigger).toContain("OLD.status = 'confirmed' AND NEW.status = 'superseded'");
    expect(trigger).toContain("NEW.retirement_reason IS DISTINCT FROM 'discarded_draft'");
    expect(trigger).toContain("NEW.retirement_reason IS DISTINCT FROM 'deactivated_confirmed'");
    expect(trigger.match(/actor_is_wife IS DISTINCT FROM true/gu)).toHaveLength(2);
    expect(trigger).toContain("RAISE EXCEPTION USING ERRCODE = '23514'");
  });

  it('extends and restores every exact purge boundary by one migration', async () => {
    const [up, down] = await Promise.all([readFile(UP, 'utf8'), readFile(DOWN, 'utf8')]);
    expect(up).toContain("'SELECT count(*) = 7', 'SELECT count(*) = 8'");
    expect(down).toContain("'SELECT count(*) = 8', 'SELECT count(*) = 7'");
    for (const sql of [up, down]) {
      expect(sql).toContain("'0008_local_pilot_asq3_reports.up.sql'");
      expect(sql.match(/local_pilot_asq3_reports AS asq3_report/gu)).toHaveLength(3);
      expect(sql).toContain('asq3_report.household_id <> p_household_id');
      expect(sql).toContain('asq3_report.household_id = p_household_id');
    }
  });

  it('refuses a lossy down migration before removing the ASQ-3 table', async () => {
    const sql = await readFile(DOWN, 'utf8');
    const noForce = sql.indexOf('ALTER TABLE local_pilot_asq3_reports NO FORCE ROW LEVEL SECURITY');
    const guard = sql.indexOf('DO $asq3_downgrade_guard$');
    const drop = sql.indexOf('DROP TABLE local_pilot_asq3_reports');
    expect(noForce).toBeGreaterThan(-1);
    expect(guard).toBeGreaterThan(noForce);
    expect(drop).toBeGreaterThan(guard);
    expect(sql).toContain('IF EXISTS (SELECT 1 FROM local_pilot_asq3_reports)');
    expect(sql).toContain('teardown refuses retained report data');
    expect(sql).not.toContain('CASCADE');
  });
});
