import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { URL } from 'node:url';

const rateLimit = '0036_local_pilot_web_rate_limit';
const dispatch = '0035_local_pilot_push_dispatch';
const subscriptions = '0034_local_pilot_push_subscriptions';

async function downBody(migration) {
  const sql = await readFile(
    new URL('../../packages/db/pilot-migrations/' + migration + '.down.sql', import.meta.url),
    'utf8',
  );
  return sql.replace(/^BEGIN;|COMMIT;\s*$/gu, '');
}

// Recreate a historical catalog and its ledger together inside a disposable fixture.
async function rewind(owner, migrations, keepTransactionOpen) {
  await owner.query('BEGIN');
  try {
    for (const migration of migrations) {
      await owner.query(await downBody(migration));
      const deleted = await owner.query('DELETE FROM schema_migrations WHERE name=$1', [
        migration + '.up.sql',
      ]);
      assert.equal(deleted.rowCount, 1);
    }
    if (!keepTransactionOpen) await owner.query('COMMIT');
  } catch (error) {
    await owner.query('ROLLBACK');
    throw error;
  }
}

export async function rewindPushSubscriptions(owner, { keepTransactionOpen = false } = {}) {
  await rewind(owner, [rateLimit, dispatch, subscriptions], keepTransactionOpen);
}

export async function rewindForDispatch(owner, schema) {
  await owner.query("SELECT set_config('app.local_pilot_schema',$1,false)", [schema]);
  await rewind(owner, [rateLimit, dispatch], false);
}

export async function assertDispatchDowngradeRefused(owner, schema) {
  await owner.query("SELECT set_config('app.local_pilot_schema',$1,false)", [schema]);
  const sql = await downBody(dispatch);
  await rewind(owner, [rateLimit], true);
  try {
    await assert.rejects(owner.query(sql), { code: '55000' });
  } finally {
    await owner.query('ROLLBACK');
  }
}
