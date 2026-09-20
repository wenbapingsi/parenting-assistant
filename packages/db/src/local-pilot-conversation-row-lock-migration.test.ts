import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

const UP = new URL(
  '../pilot-migrations/0007_local_pilot_conversation_row_lock_privilege.up.sql',
  import.meta.url,
);
const DOWN = new URL(
  '../pilot-migrations/0007_local_pilot_conversation_row_lock_privilege.down.sql',
  import.meta.url,
);

describe('exact local-pilot conversation row-lock privilege migration', () => {
  it('advances only from the exact six-entry lifecycle contract', async () => {
    const sql = await readFile(UP, 'utf8');
    expect(sql).toContain("'0006_local_pilot_child_profile_lifecycle.up.sql'");
    expect(sql).not.toContain("'0007_local_pilot_conversation_row_lock_privilege.up.sql',");
    expect(sql).toContain('LOCK TABLE local_pilot_conversations IN ACCESS EXCLUSIVE MODE');
    expect(sql).toContain(
      "has_table_privilege(\n      runtime_role_name, conversation_relation, 'UPDATE'",
    );
    expect(sql).toContain(
      "has_column_privilege(\n          runtime_role_name, conversation_relation, attribute.attnum, 'UPDATE'",
    );
  });

  it('grants only the inert id-column privilege and self-scoped lock policy needed by reads', async () => {
    const sql = await readFile(UP, 'utf8');
    expect(sql).toContain("'GRANT UPDATE(id) ON TABLE %1$I.local_pilot_conversations TO %2$I'");
    expect(sql).not.toMatch(/GRANT UPDATE ON TABLE/iu);
    expect(sql).not.toMatch(/GRANT UPDATE\([^i]|GRANT UPDATE\(id,/iu);
    expect(sql).toContain('CREATE POLICY local_pilot_conversations_self_lock');
    expect(sql).toContain('FOR UPDATE TO %2$I');
    expect(sql).toContain('WITH CHECK (false)');
    expect(sql).toContain('member_id = %1$I.pa_local_pilot_current_member_id()');
  });

  it('down requires the exact narrow post-state and revokes only id UPDATE', async () => {
    const sql = await readFile(DOWN, 'utf8');
    expect(sql).toContain("'0007_local_pilot_conversation_row_lock_privilege.up.sql'");
    expect(sql).toContain("attribute.attname <> 'id'");
    expect(sql).toContain("'REVOKE UPDATE(id) ON TABLE %1$I.local_pilot_conversations FROM %2$I'");
    expect(sql).toContain('DROP POLICY local_pilot_conversations_self_lock');
    expect(sql).not.toMatch(/REVOKE UPDATE ON TABLE/iu);
    expect(sql).not.toMatch(/DROP TABLE|DROP COLUMN|CASCADE/iu);
  });

  it('moves the purge migration ledger forward and backward by exactly one entry', async () => {
    const [up, down] = await Promise.all([readFile(UP, 'utf8'), readFile(DOWN, 'utf8')]);
    expect(up).toContain("'SELECT count(*) = 6', 'SELECT count(*) = 7'");
    expect(up).toContain("'0007_local_pilot_conversation_row_lock_privilege.up.sql'");
    expect(down).toContain("'SELECT count(*) = 7', 'SELECT count(*) = 6'");
    expect(down).toContain("'0007_local_pilot_conversation_row_lock_privilege.up.sql'");
  });
});
