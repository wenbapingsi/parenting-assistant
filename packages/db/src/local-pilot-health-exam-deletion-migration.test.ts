import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

const upMigrationUrl = new URL(
  '../pilot-migrations/0014_local_pilot_health_exam_deletion.up.sql',
  import.meta.url,
);
const downMigrationUrl = new URL(
  '../pilot-migrations/0014_local_pilot_health_exam_deletion.down.sql',
  import.meta.url,
);

describe('local pilot health-exam deletion migration', () => {
  it('adds a wife-only DELETE policy scoped to the health-exam discriminator', async () => {
    const sql = await readFile(upMigrationUrl, 'utf8');

    expect(sql).toContain("'0013_local_pilot_child_resource_owner_privileges.up.sql'");
    expect(sql).not.toContain("'0014_local_pilot_health_exam_deletion.up.sql',");
    expect(sql).toContain('CREATE POLICY local_pilot_health_exams_wife_delete');
    expect(sql).toContain("document_type = 'child_health_exam'");
    expect(sql).toContain("schema_id = 'child-health-exam/v1'");
    expect(sql).toContain("member.relationship = 'wife'");
    expect(sql).toContain("function_definition, 'SELECT count(*) = 13', 'SELECT count(*) = 14'");
    expect(sql).toContain("'0014_local_pilot_health_exam_deletion.up.sql'");
    expect(sql).not.toContain('GRANT DELETE ON TABLE');
  });

  it('removes only the health-exam policy and restores the 0013 ledger contract', async () => {
    const sql = await readFile(downMigrationUrl, 'utf8');

    expect(sql).toContain("'0014_local_pilot_health_exam_deletion.up.sql'");
    expect(sql).toContain("function_definition, 'SELECT count(*) = 14', 'SELECT count(*) = 13'");
    expect(sql).toContain(
      'DROP POLICY local_pilot_health_exams_wife_delete ON %I.local_pilot_asq3_reports',
    );
    expect(sql).not.toContain('DROP POLICY local_pilot_asq3_reports_wife_delete');
    expect(sql).not.toContain('REVOKE DELETE ON TABLE');
  });

  it('keeps both directions transactional and fail-closed', async () => {
    for (const url of [upMigrationUrl, downMigrationUrl]) {
      const sql = await readFile(url, 'utf8');
      expect(sql.startsWith('BEGIN;')).toBe(true);
      expect(sql.trimEnd().endsWith('COMMIT;')).toBe(true);
      expect(sql).toContain("ERRCODE = '55000'");
      expect(sql).toContain('LOCK TABLE local_pilot_asq3_reports IN ACCESS EXCLUSIVE MODE');
      expect(sql).toContain("pg_catalog.current_setting('role') <> 'none'");
    }
  });
});
