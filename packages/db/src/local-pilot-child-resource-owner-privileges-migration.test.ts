import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

const UP = new URL(
  '../pilot-migrations/0013_local_pilot_child_resource_owner_privileges.up.sql',
  import.meta.url,
);
const DOWN = new URL(
  '../pilot-migrations/0013_local_pilot_child_resource_owner_privileges.down.sql',
  import.meta.url,
);

const RESOURCE_TABLES = [
  'local_pilot_child_toys',
  'local_pilot_child_toy_ability_links',
  'local_pilot_child_toy_challenges',
  'local_pilot_child_toy_play_events',
  'local_pilot_child_books',
  'local_pilot_child_book_goals',
  'local_pilot_child_book_reading_events',
] as const;

describe('exact local-pilot child-resource owner-privilege migration', () => {
  it('pins the reviewed assets and advances only from the exact 0012 contract', async () => {
    const [up, down] = await Promise.all([readFile(UP, 'utf8'), readFile(DOWN, 'utf8')]);
    expect(createHash('sha256').update(up, 'utf8').digest('hex')).toBe(
      'f6fecf11c5cb64a776cc239904be295b89e791b3087fb97975a28e6ce0714242',
    );
    expect(createHash('sha256').update(down, 'utf8').digest('hex')).toBe(
      'ea171099aa2fe9f871b8b8c676cbe636b457640c1660a9541f3c4917a533cfa6',
    );
    expect(up).toContain("'0012_local_pilot_child_toys_and_books.up.sql'");
    expect(up).not.toContain("'0013_local_pilot_child_resource_owner_privileges.up.sql',");
    expect(down).toContain("'0013_local_pilot_child_resource_owner_privileges.up.sql'");
  });

  it('locks and restores exactly the seven owner ACLs required by RI and purge work', async () => {
    const up = await readFile(UP, 'utf8');
    for (const table of RESOURCE_TABLES) expect(up).toContain(`'${table}'`);
    expect(up).toContain('IN ACCESS EXCLUSIVE MODE');
    expect(up).toContain("'GRANT SELECT, DELETE ON TABLE %1$I.%2$I TO %3$I'");
    expect(up).toContain("'GRANT UPDATE(id) ON TABLE %1$I.%2$I TO %3$I'");
    expect(up).toContain('migration_role_name text := current_user');
    expect(up).toContain('privilege.grantee = current_user::pg_catalog.regrole');
    expect(up.indexOf('DO $grant_child_resource_owner_privileges$')).toBeLessThan(
      up.indexOf('LOCK TABLE'),
    );
    expect(up).not.toMatch(/GRANT[^;]*\bINSERT\b/iu);
    expect(up).not.toMatch(/GRANT\s+UPDATE\s+ON\s+TABLE/iu);
    expect(up).not.toMatch(/runtime_role_name|CREATE TRIGGER|CREATE POLICY/iu);
  });

  it('requires the exact post-state and revokes only the three restored owner privileges', async () => {
    const down = await readFile(DOWN, 'utf8');
    expect(down).toContain("ARRAY['DELETE', 'SELECT']::text[]");
    expect(down).toContain("ARRAY['UPDATE']::text[]");
    expect(down).toContain("pg_catalog.has_table_privilege(current_user, relation_oid, 'UPDATE')");
    expect(down).toContain(
      "pg_catalog.has_column_privilege(current_user, relation_oid, 'id', 'UPDATE')",
    );
    expect(down).toContain("pg_catalog.has_table_privilege(current_user, relation_oid, 'INSERT')");
    expect(down).toContain("'REVOKE SELECT, DELETE ON TABLE %1$I.%2$I FROM %3$I'");
    expect(down).toContain("'REVOKE UPDATE(id) ON TABLE %1$I.%2$I FROM %3$I'");
    expect(down).not.toMatch(/REVOKE[^;]*\bINSERT\b/iu);
    expect(down).not.toMatch(/REVOKE\s+UPDATE\s+ON\s+TABLE/iu);
    expect(down).not.toMatch(/runtime_role_name|DROP TRIGGER|DROP POLICY/iu);
    expect(down).not.toMatch(/DELETE FROM|DROP TABLE|DROP COLUMN|CASCADE/iu);
  });

  it('moves the purge migration ledger forward and backward by exactly one entry', async () => {
    const [up, down] = await Promise.all([readFile(UP, 'utf8'), readFile(DOWN, 'utf8')]);
    expect(up).toContain("'SELECT count(*) = 12', 'SELECT count(*) = 13'");
    expect(down).toContain("'SELECT count(*) = 13', 'SELECT count(*) = 12'");
    for (const sql of [up, down]) {
      expect(sql).toContain("'0012_local_pilot_child_toys_and_books.up.sql'");
      expect(sql).toContain("'0013_local_pilot_child_resource_owner_privileges.up.sql'");
    }
  });
});
