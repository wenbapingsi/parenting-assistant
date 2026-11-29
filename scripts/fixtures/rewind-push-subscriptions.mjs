import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { URL } from 'node:url';

// Only for replaying historical migrations inside a disposable PostgreSQL fixture.
export async function rewindPushSubscriptions(owner, { keepTransactionOpen = false } = {}) {
  const migration = '0034_local_pilot_push_subscriptions';
  const sql = await readFile(
    new URL('../../packages/db/pilot-migrations/' + migration + '.down.sql', import.meta.url),
    'utf8',
  );
  await owner.query(sql.replace(/COMMIT;\s*$/u, ''));
  assert.equal(
    (await owner.query('DELETE FROM schema_migrations WHERE name=$1', [migration + '.up.sql']))
      .rowCount,
    1,
  );
  if (!keepTransactionOpen) await owner.query('COMMIT');
}
