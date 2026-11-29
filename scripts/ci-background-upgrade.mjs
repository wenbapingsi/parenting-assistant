import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { URL } from 'node:url';
import { withPrincipalTransaction } from '@parenting-assistant/db';
import {
  enqueueBackgroundJob,
  PgBackgroundJobQueue,
} from '@parenting-assistant/db/background-jobs';

// The existing purge procedure accepts this fixed synthetic restore fixture.
const householdId = '00000000-0000-7000-8000-000000000041';
const husbandMemberId = '00000000-0000-7000-8000-000000000042';
const wifeMemberId = '00000000-0000-7000-8000-000000000043';
const sourceId = '00000000-0000-7000-8000-000000000732';
const name = '0031_local_pilot_background_jobs';

// Run only on the managed handoff's dedicated, disposable jobs database.
export async function verifyBackgroundUpgrade({ owner, pool, schema, roles, upgrade }) {
  const runtime = pool(roles.RUNTIME);
  const worker = pool(roles.WORKER);
  const maintenance = pool(roles.MAINTENANCE);
  const member = { householdId, memberId: wifeMemberId };
  const down = await readFile(
    new URL('../packages/db/pilot-migrations/' + name + '.down.sql', import.meta.url),
    'utf8',
  );
  const counts = async () =>
    (
      await owner.query(
        'SELECT (SELECT count(*)::int FROM local_pilot_jobs) AS jobs, (SELECT count(*)::int FROM local_pilot_job_attempts) AS attempts',
      )
    ).rows[0];
  try {
    await owner.query("SELECT set_config('app.local_pilot_schema',$1,false)", [schema]);
    await owner.query(down);
    assert.equal(
      (await owner.query('DELETE FROM schema_migrations WHERE name=$1', [name + '.up.sql']))
        .rowCount,
      1,
    );
    // Use 0030's original provisioning policies and runtime report permissions.
    await owner.query('INSERT INTO local_pilot_households(id) VALUES ($1)', [householdId]);
    await owner.query(
      "INSERT INTO local_pilot_members(id,household_id,relationship,role,system_admin) VALUES ($2,$1,'husband','co_guardian',true), ($3,$1,'wife','primary_guardian',false)",
      [householdId, husbandMemberId, wifeMemberId],
    );
    const encrypted = Buffer.alloc(43, 65);
    encrypted.write('PASQ1');
    encrypted[5] = 1;
    await withPrincipalTransaction(runtime, member, (tx) =>
      tx.query(
        'INSERT INTO local_pilot_asq3_reports(household_id,id,lineage_root_id,revision_number,is_current,version,status,report_ciphertext,source_media_type,source_byte_size,source_fingerprint,source_ciphertext,created_by_member_id) ' +
          "VALUES ($1,$2,$2,1,false,1,'draft',$3,'image/png',8,$4,$5,$6)",
        [
          householdId,
          sourceId,
          Buffer.from('synthetic report'),
          'c'.repeat(64),
          encrypted,
          wifeMemberId,
        ],
      ),
    );
    assert.equal((await upgrade()).applied, 1);
    assert.deepEqual(await counts(), { jobs: 0, attempts: 0 });
    const id = await withPrincipalTransaction(runtime, member, (tx) =>
      enqueueBackgroundJob(tx, {
        kind: 'synthetic_document',
        sourceId,
        sourceVersion: 1,
        targetId: randomUUID(),
        idempotencyKey: randomUUID(),
      }),
    );
    const queue = new PgBackgroundJobQueue(worker, schema);
    const leased = await queue.claim(['synthetic_document'], 10000, 30000);
    assert.equal(leased.id, id);
    assert.ok(await queue.intent(leased));
    assert.ok(await queue.fail(leased, true));
    assert.deepEqual(await counts(), { jobs: 1, attempts: 1 });
    await assert.rejects(owner.query(down), { code: '55000' });
    await owner.query('ROLLBACK');
    const purge = await maintenance.query(
      "SELECT result_status FROM pa_local_pilot_apply_purge_watermark($1,$2,$3,$4,1,1,2,date_trunc('milliseconds',statement_timestamp()),date_trunc('milliseconds',statement_timestamp()))",
      [
        '00000000-0000-7000-8000-000000000712',
        householdId,
        '00000000-0000-7000-8000-000000000711',
        husbandMemberId,
      ],
    );
    assert.equal(purge.rows[0]?.result_status, 'active_payload_purged');
    assert.deepEqual(await counts(), { jobs: 0, attempts: 0 });
    assert.equal(await queue.finish(leased, randomUUID()), false);
  } finally {
    await Promise.all([runtime.end(), worker.end(), maintenance.end()]);
  }
}
