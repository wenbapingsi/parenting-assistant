import assert from 'node:assert/strict';
import { rewindPushSubscriptions } from './fixtures/rewind-push-subscriptions.mjs';
import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { URL } from 'node:url';
import {
  cancelReportUpload,
  confirmReportUpload,
  getReportUpload,
  issueReportUpload,
  planReportUpload,
} from '@parenting-assistant/db/report-uploads';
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
    const reviewDown = await readFile(
      new URL(
        '../packages/db/pilot-migrations/0033_local_pilot_report_review.down.sql',
        import.meta.url,
      ),
      'utf8',
    );
    await rewindPushSubscriptions(owner);
    await owner.query(reviewDown);
    await owner.query(
      "DELETE FROM schema_migrations WHERE name='0033_local_pilot_report_review.up.sql'",
    );
    const intakeDown = await readFile(
      new URL(
        '../packages/db/pilot-migrations/0032_local_pilot_report_uploads.down.sql',
        import.meta.url,
      ),
      'utf8',
    );
    await owner.query(intakeDown);
    await owner.query(
      "DELETE FROM schema_migrations WHERE name='0032_local_pilot_report_uploads.up.sql'",
    );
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
    assert.equal((await upgrade()).applied, 6);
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
    await rewindPushSubscriptions(owner, { keepTransactionOpen: true });
    await owner.query(reviewDown.replace(/^BEGIN;|COMMIT;\s*$/gu, ''));
    await owner.query(
      "DELETE FROM schema_migrations WHERE name='0033_local_pilot_report_review.up.sql'",
    );
    await owner.query(intakeDown.replace(/^BEGIN;|COMMIT;\s*$/gu, ''));
    await owner.query(
      "DELETE FROM schema_migrations WHERE name='0032_local_pilot_report_uploads.up.sql'",
    );
    await assert.rejects(owner.query(down.replace(/^BEGIN;/u, '')), { code: '55000' });
    await owner.query('ROLLBACK');
    // The synthetic household is already populated. Keep its old report during the upgrade,
    // then exercise scoped receipt ownership and the storage-owner attestation boundary.
    const as = (memberId, op) => withPrincipalTransaction(runtime, { householdId, memberId }, op);
    const makeTicket = (reportId) => ({
      id: randomUUID(),
      reportId,
      operationId: randomUUID(),
      documentType: 'asq3_report',
      mediaType: 'image/png',
      plainLength: 8,
      cipherSha256: 'a'.repeat(64),
      inputFingerprint: 'b'.repeat(64),
      wrappedKey: Buffer.concat([Buffer.from('PAF2'), Buffer.alloc(64)]),
      iv: 'i'.repeat(16),
      backendId: 'ci_upload',
      namespaceId: randomUUID(),
    });
    await as(husbandMemberId, async (tx) => {
      await tx.query('SAVEPOINT stop_use');
      const own = await issueReportUpload(tx, makeTicket('00000000-0000-7000-8000-000000000735'));
      const stopped = await tx.query(
        'SELECT * FROM pa_local_pilot_request_household_deletion($1)',
        ['00000000-0000-7000-8000-000000000736'],
      );
      assert.equal(stopped.rowCount, 1);
      assert.equal(await getReportUpload(tx, own.id), null);
      assert.equal(await cancelReportUpload(tx, own.id), null);
      await tx.query('ROLLBACK TO stop_use');
    });
    const ticket = makeTicket('00000000-0000-7000-8000-000000000733');
    const open = await as(wifeMemberId, (tx) => issueReportUpload(tx, ticket));
    assert.equal(await as(husbandMemberId, (tx) => getReportUpload(tx, open.id)), null);
    assert.equal(await as(husbandMemberId, (tx) => cancelReportUpload(tx, open.id)), null);
    const prepared = await as(wifeMemberId, (tx) =>
      planReportUpload(tx, open.id, {
        stageVersion: 'stage-1',
        sourceFingerprint: 's'.repeat(32),
        ciphertext: encrypted,
      }),
    );
    assert.equal(prepared.plannedCiphertext, null);
    assert.equal(prepared.wrappedKey, null);
    assert.equal(
      (await as(wifeMemberId, (tx) => getReportUpload(tx, open.id))).plannedCiphertext,
      null,
    );
    const final = {
      backendId: ticket.backendId,
      namespaceId: ticket.namespaceId,
      key: prepared.finalKey,
      format: 'PASQ1',
      version: 'final-1',
      byteLength: prepared.finalLength,
      sha256: prepared.finalSha256,
    };
    await assert.rejects(
      as(wifeMemberId, (tx) => confirmReportUpload(tx, open.id, final)),
      { code: '55000' },
    );
    await assert.rejects(
      runtime.query('SELECT pa_upload_published($1,$2)', [open.id, final.version]),
      { code: '42501' },
    );
    await owner.query('BEGIN');
    const publishable = (await owner.query('SELECT pa_upload_publishable($1) AS u', [open.id]))
      .rows[0].u;
    assert.equal(publishable.plannedCiphertext, encrypted.toString('hex'));
    assert.equal(publishable.wrappedKey, null);
    assert.equal(
      (await owner.query('SELECT pa_upload_published($1,$2) AS ok', [open.id, final.version]))
        .rows[0].ok,
      true,
    );
    await owner.query('COMMIT');
    const confirmed = await as(wifeMemberId, (tx) => confirmReportUpload(tx, open.id, final));
    const parse = await queue.claim(['report_upload_parse'], 10000, 30000);
    assert.equal(parse.id, confirmed.jobId);
    assert.equal(await queue.intent(parse), null); // local processing only
    const second = await as(wifeMemberId, (tx) =>
      issueReportUpload(tx, makeTicket('00000000-0000-7000-8000-000000000734')),
    );
    assert.equal(
      (await as(wifeMemberId, (tx) => cancelReportUpload(tx, second.id))).status,
      'cancelled',
    );
    assert.equal((await as(wifeMemberId, (tx) => getReportUpload(tx, second.id))).wrappedKey, null);
    const claimCleanup = (ns, size) =>
      maintenance.query('SELECT * FROM pa_upload_cleanup_due($1,$2,$3)', [
        ticket.backendId,
        ns,
        size,
      ]);
    assert.equal((await claimCleanup(ticket.namespaceId, 64)).rowCount, 0);
    await assert.rejects(owner.query(intakeDown), { code: '55000' });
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
    assert.equal(
      (await owner.query('SELECT count(*)::int AS n FROM local_pilot_report_uploads')).rows[0].n,
      0,
    );
    assert.equal(await queue.finish(parse, randomUUID()), false);
    const retired = (await claimCleanup(ticket.namespaceId, 1)).rows;
    assert.deepEqual(
      retired.map((r) => [r.scope, r.object_key, r.object_version]),
      [['final', final.key, final.version]],
    );
    assert.equal(
      (
        await maintenance.query('SELECT pa_upload_cleanup_done($1,$2) AS ok', [
          final.key,
          'mismatch',
        ])
      ).rows[0].ok,
      false,
    );
    // Simulate both staging tickets reaching expiry. An earlier unresolved final object
    // cannot consume every slot; only the chosen binding's next eligible key is claimed.
    await owner.query(
      "UPDATE local_pilot_report_upload_cleanup SET due_at=statement_timestamp()-interval '2 minutes' WHERE scope='stage'",
    );
    assert.deepEqual(
      (await claimCleanup(ticket.namespaceId, 1)).rows.map((r) => r.object_key),
      [open.stageKey],
    );
    assert.equal((await claimCleanup(ticket.namespaceId, 1)).rowCount, 0);
    assert.deepEqual(
      (await claimCleanup(second.namespaceId, 1)).rows.map((r) => r.object_key),
      [second.stageKey],
    );
    await owner.query(
      'UPDATE local_pilot_report_upload_cleanup SET retry_after=statement_timestamp() WHERE object_key=$1',
      [final.key],
    );
    assert.equal((await claimCleanup(ticket.namespaceId, 1)).rows[0].object_key, final.key);
    assert.equal(
      (
        await maintenance.query('SELECT pa_upload_cleanup_done($1,$2) AS ok', [
          final.key,
          final.version,
        ])
      ).rows[0].ok,
      true,
    );
    // Even with all receipts gone the two unsettled staging grants still require cleanup.
    await assert.rejects(owner.query(intakeDown), { code: '55000' });
    await owner.query('ROLLBACK');
    assert.equal(await queue.finish(leased, randomUUID()), false);
  } finally {
    await Promise.all([runtime.end(), worker.end(), maintenance.end()]);
  }
}
