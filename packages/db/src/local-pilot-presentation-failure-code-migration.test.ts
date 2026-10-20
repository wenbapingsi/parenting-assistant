import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

const UP = new URL(
  '../pilot-migrations/0015_local_pilot_presentation_failure_code.up.sql',
  import.meta.url,
);
const DOWN = new URL(
  '../pilot-migrations/0015_local_pilot_presentation_failure_code.down.sql',
  import.meta.url,
);

describe('local pilot presentation failure-code migration', () => {
  it('extends only the closed provider failure-code constraint', async () => {
    const up = await readFile(UP, 'utf8');

    expect(up).toContain("'0014_local_pilot_health_exam_deletion.up.sql'");
    expect(up).not.toContain("'0015_local_pilot_presentation_failure_code.up.sql',");
    expect(up).toContain('LOCK TABLE local_pilot_turns IN ACCESS EXCLUSIVE MODE');
    expect(up).toContain('DROP CONSTRAINT local_pilot_turns_provider_failure_code_check');
    expect(up).toContain("'presentation_limit_exceeded'");
    expect(up).toContain("function_definition, 'SELECT count(*) = 14', 'SELECT count(*) = 15'");
    expect(up).toContain("'0015_local_pilot_presentation_failure_code.up.sql'");
  });

  it('refuses a lossy downgrade and restores the exact prior constraint', async () => {
    const down = await readFile(DOWN, 'utf8');

    expect(down).toContain("'0015_local_pilot_presentation_failure_code.up.sql'");
    expect(down).toContain("turn.provider_failure_code = 'presentation_limit_exceeded'");
    expect(down).toContain(
      'local pilot presentation failure-code downgrade refuses existing evidence',
    );
    const lockIndex = down.indexOf('LOCK TABLE local_pilot_turns IN ACCESS EXCLUSIVE MODE');
    const noForceIndex = down.indexOf('ALTER TABLE local_pilot_turns NO FORCE ROW LEVEL SECURITY');
    const evidenceIndex = down.indexOf(
      "turn.provider_failure_code = 'presentation_limit_exceeded'",
    );
    const forceIndex = down.indexOf('ALTER TABLE local_pilot_turns FORCE ROW LEVEL SECURITY');
    expect(lockIndex).toBeGreaterThanOrEqual(0);
    expect(noForceIndex).toBeGreaterThan(lockIndex);
    expect(evidenceIndex).toBeGreaterThan(noForceIndex);
    expect(forceIndex).toBeGreaterThan(evidenceIndex);
    expect(down).toContain("function_definition, 'SELECT count(*) = 15', 'SELECT count(*) = 14'");
    expect(down.match(/'presentation_limit_exceeded'/gu)).toHaveLength(2);
  });

  it('keeps both directions transactional and fail-closed', async () => {
    for (const url of [UP, DOWN]) {
      const sql = await readFile(url, 'utf8');
      expect(sql.startsWith('BEGIN;')).toBe(true);
      expect(sql.trimEnd().endsWith('COMMIT;')).toBe(true);
      expect(sql).toContain("ERRCODE = '55000'");
      expect(sql).toContain("pg_catalog.current_setting('role') <> 'none'");
    }
  });
});
