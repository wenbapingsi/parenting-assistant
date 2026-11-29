import { readFile } from 'node:fs/promises';
import type { Client } from 'pg';

export async function rollbackMemberAuthority(client: Client): Promise<void> {
  const sql = await readFile(
    new URL('../pilot-migrations/0019_local_pilot_member_authority.down.sql', import.meta.url),
    'utf8',
  );
  await client.query(sql);
  const ledger = await client.query(
    "DELETE FROM schema_migrations WHERE name = '0019_local_pilot_member_authority.up.sql'",
  );
  if (ledger.rowCount !== 1) throw new Error('member authority test ledger drift');
}

export async function rollbackReportAuthority(client: Client): Promise<void> {
  const sql = await readFile(
    new URL('../pilot-migrations/0020_local_pilot_report_authority.down.sql', import.meta.url),
    'utf8',
  );
  await client.query(sql);
  const ledger = await client.query(
    "DELETE FROM schema_migrations WHERE name = '0020_local_pilot_report_authority.up.sql'",
  );
  if (ledger.rowCount !== 1) throw new Error('report authority test ledger drift');
}

export async function rollbackGrowthAuthority(client: Client): Promise<void> {
  const sql = await readFile(
    new URL('../pilot-migrations/0021_local_pilot_growth_authority.down.sql', import.meta.url),
    'utf8',
  );
  await client.query(sql);
  const ledger = await client.query(
    "DELETE FROM schema_migrations WHERE name = '0021_local_pilot_growth_authority.up.sql'",
  );
  if (ledger.rowCount !== 1) throw new Error('growth authority test ledger drift');
}

export async function rollbackMemberGovernance(client: Client): Promise<void> {
  const sql = await readFile(
    new URL('../pilot-migrations/0022_local_pilot_member_governance.down.sql', import.meta.url),
    'utf8',
  );
  await client.query(sql);
  const ledger = await client.query(
    "DELETE FROM schema_migrations WHERE name = '0022_local_pilot_member_governance.up.sql'",
  );
  if (ledger.rowCount !== 1) throw new Error('member governance test ledger drift');
}

// Earlier migration suites build historical fixtures from populated, disposable test databases.
// An original 0022 fixture has members and conversations but no durable account identifiers.
export async function restorePreAccountTestFixture(client: Client): Promise<void> {
  await client.query(
    await readFile(
      new URL('../pilot-migrations/0036_local_pilot_web_rate_limit.down.sql', import.meta.url),
      'utf8',
    ),
  );
  await client.query(
    "DELETE FROM schema_migrations WHERE name = '0036_local_pilot_web_rate_limit.up.sql'",
  );
  await client.query(
    await readFile(
      new URL('../pilot-migrations/0035_local_pilot_push_dispatch.down.sql', import.meta.url),
      'utf8',
    ),
  );
  await client.query(
    "DELETE FROM schema_migrations WHERE name = '0035_local_pilot_push_dispatch.up.sql'",
  );
  await client.query(
    await readFile(
      new URL('../pilot-migrations/0034_local_pilot_push_subscriptions.down.sql', import.meta.url),
      'utf8',
    ),
  );
  await client.query(
    "DELETE FROM schema_migrations WHERE name = '0034_local_pilot_push_subscriptions.up.sql'",
  );
  await client.query(
    await readFile(
      new URL('../pilot-migrations/0033_local_pilot_report_review.down.sql', import.meta.url),
      'utf8',
    ),
  );
  await client.query(
    "DELETE FROM schema_migrations WHERE name = '0033_local_pilot_report_review.up.sql'",
  );
  await client.query(
    await readFile(
      new URL('../pilot-migrations/0032_local_pilot_report_uploads.down.sql', import.meta.url),
      'utf8',
    ),
  );
  await client.query(
    "DELETE FROM schema_migrations WHERE name = '0032_local_pilot_report_uploads.up.sql'",
  );
  await client.query(
    await readFile(
      new URL('../pilot-migrations/0031_local_pilot_background_jobs.down.sql', import.meta.url),
      'utf8',
    ),
  );
  await client.query(
    "DELETE FROM schema_migrations WHERE name = '0031_local_pilot_background_jobs.up.sql'",
  );
  await client.query(
    await readFile(
      new URL('../pilot-migrations/0030_local_pilot_knowledge_catalog.down.sql', import.meta.url),
      'utf8',
    ),
  );
  await client.query(
    "DELETE FROM schema_migrations WHERE name = '0030_local_pilot_knowledge_catalog.up.sql'",
  );
  await client.query(
    await readFile(
      new URL(
        '../pilot-migrations/0029_local_pilot_report_object_writes.down.sql',
        import.meta.url,
      ),
      'utf8',
    ),
  );
  await client.query(
    "DELETE FROM schema_migrations WHERE name = '0029_local_pilot_report_object_writes.up.sql'",
  );
  await client.query(
    await readFile(
      new URL(
        '../pilot-migrations/0028_local_pilot_report_source_locations.down.sql',
        import.meta.url,
      ),
      'utf8',
    ),
  );
  await client.query(
    "DELETE FROM schema_migrations WHERE name = '0028_local_pilot_report_source_locations.up.sql'",
  );
  await client.query(
    await readFile(
      new URL(
        '../pilot-migrations/0027_local_pilot_web_account_recovery.down.sql',
        import.meta.url,
      ),
      'utf8',
    ),
  );
  await client.query(
    "DELETE FROM schema_migrations WHERE name = '0027_local_pilot_web_account_recovery.up.sql'",
  );
  await client.query(
    await readFile(
      new URL(
        '../pilot-migrations/0026_local_pilot_admin_conversation_review.down.sql',
        import.meta.url,
      ),
      'utf8',
    ),
  );
  await client.query(
    "DELETE FROM schema_migrations WHERE name = '0026_local_pilot_admin_conversation_review.up.sql'",
  );
  await client.query(
    await readFile(
      new URL('../pilot-migrations/0025_local_pilot_web_passkeys.down.sql', import.meta.url),
      'utf8',
    ),
  );
  await client.query(
    "DELETE FROM schema_migrations WHERE name = '0025_local_pilot_web_passkeys.up.sql'",
  );
  await client.query(
    await readFile(
      new URL('../pilot-migrations/0024_local_pilot_account_claims.down.sql', import.meta.url),
      'utf8',
    ),
  );
  await client.query(
    "DELETE FROM schema_migrations WHERE name = '0024_local_pilot_account_claims.up.sql'",
  );
  const sql = await readFile(
    new URL('../pilot-migrations/0023_local_pilot_member_accounts.down.sql', import.meta.url),
    'utf8',
  );
  await client.query('BEGIN');
  try {
    await client.query('LOCK TABLE local_pilot_accounts IN ACCESS EXCLUSIVE MODE');
    await client.query('ALTER TABLE local_pilot_accounts NO FORCE ROW LEVEL SECURITY');
    await client.query('DELETE FROM local_pilot_accounts');
    await client.query('ALTER TABLE local_pilot_accounts FORCE ROW LEVEL SECURITY');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
  await client.query(sql);
  const ledger = await client.query(
    "DELETE FROM schema_migrations WHERE name = '0023_local_pilot_member_accounts.up.sql'",
  );
  if (ledger.rowCount !== 1) throw new Error('member accounts test ledger drift');
}
