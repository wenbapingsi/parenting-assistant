import assert from 'node:assert/strict';
import { rewindPushSubscriptions } from './fixtures/rewind-push-subscriptions.mjs';
import { Buffer } from 'node:buffer';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { URL } from 'node:url';
import { withPrincipalTransaction } from '@parenting-assistant/db';
import { PgBackgroundJobQueue } from '@parenting-assistant/db/background-jobs';
import { makeConfirmedUpload, version7, one, seal } from './fixtures/confirmed-review-upload.mjs';

// The managed handoff supplies a disposable database. Start from its real predecessor
// with a live, confirmed upload, then exercise both document types as the actual logins.
export async function verifyReportReviewUpgrade({ owner, pool, schema, roles, upgrade }) {
  const runtime = pool(roles.RUNTIME);
  const worker = pool(roles.WORKER);
  const maintenance = pool(roles.MAINTENANCE);
  const householdId = version7();
  const primary = version7();
  const other = version7();
  const as = (memberId, fn) => withPrincipalTransaction(runtime, { householdId, memberId }, fn);
  const queue = new PgBackgroundJobQueue(worker, schema);
  const down = await readFile(
    new URL(
      '../packages/db/pilot-migrations/0033_local_pilot_report_review.down.sql',
      import.meta.url,
    ),
    'utf8',
  );
  const assertReviewDowngradeRefused = async () => {
    await rewindPushSubscriptions(owner, { keepTransactionOpen: true });
    await assert.rejects(owner.query(down.replace(/^BEGIN;/u, '')), { code: '55000' });
    await owner.query('ROLLBACK');
  };
  const read = (member, id) =>
    as(member, (tx) => one(tx, 'SELECT pa_review_read($1) AS value', [id]));
  const make = (documentType, fingerprint, member = primary) =>
    makeConfirmedUpload(owner, (op) => as(member, op), documentType, fingerprint);
  const claim = async (ticket) => {
    const lease = await queue.claim(['report_upload_parse'], 60000, 90000);
    assert.equal(lease?.id, ticket.confirmed.jobId);
    return [lease.id, lease.attempt, lease.leaseToken, lease.sourceVersion];
  };
  const source = (binding) => one(owner, 'SELECT pa_review_source($1,$2,$3,$4) AS value', binding);
  const complete = (binding, version, outcome, encrypted) =>
    one(owner, 'SELECT pa_review_complete($1,$2,$3,$4,$5,$6,$7) AS value', [
      ...binding,
      version,
      outcome,
      encrypted,
    ]);
  const save = (member, id, version, fp, reviewed = true) =>
    as(member, (tx) =>
      one(tx, 'SELECT pa_review_file($1,$2,$3,$4,$5) AS value', [
        id,
        version,
        reviewed,
        fp,
        seal('PAF2'),
      ]),
    );
  try {
    await owner.query("SELECT set_config('app.local_pilot_schema',$1,false)", [schema]);
    await rewindPushSubscriptions(owner);
    await owner.query(down);
    await owner.query(
      "DELETE FROM schema_migrations WHERE name='0033_local_pilot_report_review.up.sql'",
    );
    await owner.query('INSERT INTO local_pilot_households(id) VALUES ($1)', [householdId]);
    await owner.query(
      "INSERT INTO local_pilot_members(id,household_id,relationship,role,system_admin) VALUES($2,$1,'wife','primary_guardian',true),($3,$1,'husband','caregiver',false)",
      [householdId, primary, other],
    );
    const legacy = await make('asq3_report');
    assert.equal((await upgrade()).applied, 2);
    for (const ticket of [legacy, await make('child_health_exam')]) {
      const lease = await claim(ticket);
      const exact = await source(lease);
      assert.equal(exact.id, ticket.id);
      assert.equal(exact.finalKey, ticket.confirmed.finalKey);
      assert.equal(exact.finalSha256, ticket.confirmed.finalSha256);
      assert.equal(exact.finalVersion, 'final-1');
      assert.equal(await source([lease[0], lease[1], randomUUID(), 1]), null);
      assert.equal(await source([...lease.slice(0, 3), 2]), null);
      await assert.rejects(one(worker, 'SELECT pa_review_source($1,$2,$3,$4) AS value', lease), {
        code: '42501',
      });
      assert.equal(
        await one(worker, 'SELECT pa_job_finish($1,$2,$3,$4) AS value', [
          ...lease.slice(0, 3),
          randomUUID(),
        ]),
        false,
      );
      assert.equal(await complete(lease, 2, 'matched', seal('PAF2')), false);
      await assert.rejects(complete(lease, 1, 'matched', Buffer.from('plaintext')), {
        code: '23514',
      });
      assert.ok(await source(lease));
      const encrypted = ticket === legacy ? seal('PAF2') : null;
      const outcome = encrypted ? 'matched' : 'type_mismatch';
      assert.equal(await complete(lease, 1, outcome, encrypted), true);
      assert.equal(await complete(lease, 1, outcome, encrypted), false);
      assert.equal(await read(other, ticket.id), null);
      const review = await read(primary, ticket.id);
      assert.equal(review.outcome, outcome);
      assert.equal(review.reviewVersion, 2);
      assert.equal(review.jobStatus, 'succeeded');
      assert.equal(review.candidateCiphertext, encrypted?.toString('hex') ?? null);
      await assertReviewDowngradeRefused();
      const fp = randomBytes(32).toString('hex');
      await assert.rejects(save(primary, ticket.id, 1, fp), { code: '55000' });
      await assert.rejects(save(primary, ticket.id, 2, fp, false), { code: '22023' });
      assert.equal(await save(other, ticket.id, 2, fp), null);
      const receipts = await Promise.all([
        save(primary, ticket.id, 2, fp),
        save(primary, ticket.id, 2, fp),
      ]);
      assert.deepEqual(receipts[0], receipts[1]);
      assert.equal(receipts[0].reportId, ticket.reportId);
      assert.equal(receipts[0].status, 'filed');
      assert.equal(receipts[0].candidateCiphertext, null);
      await assert.rejects(save(primary, ticket.id, 2, 'd'.repeat(64)), { code: '23505' });
      const original = await one(
        owner,
        'SELECT object_key AS value FROM local_pilot_report_blob_sources WHERE report_id=$1',
        [ticket.reportId],
      );
      assert.equal(original, exact.finalKey);
      assert.equal(
        await one(
          owner,
          'SELECT slot IS NULL AND candidate_ciphertext IS NULL AS value FROM local_pilot_report_uploads WHERE id=$1',
          [ticket.id],
        ),
        true,
      );
      await assert.rejects(
        owner.query('DELETE FROM local_pilot_report_blob_sources WHERE report_id=$1', [
          ticket.reportId,
        ]),
        { code: '55000' },
      );
      const duplicate = await make(ticket.documentType, ticket.fingerprint);
      await assert.rejects(save(primary, duplicate.id, 1, fp), { code: '23505' });
      await as(primary, (tx) => tx.query('SELECT pa_upload_cancel($1)', [duplicate.id]));
      await as(primary, (tx) =>
        tx.query('DELETE FROM local_pilot_asq3_reports WHERE household_id=$1 AND id=$2', [
          householdId,
          ticket.reportId,
        ]),
      );
      assert.equal(await read(primary, ticket.id), null);
      assert.equal(await save(primary, ticket.id, 2, fp), null);
      assert.equal(
        await one(
          owner,
          'SELECT object_version AS value FROM local_pilot_report_object_cleanup WHERE object_key=$1',
          [original],
        ),
        'final-1',
      );
      assert.equal(
        await one(
          owner,
          'SELECT EXISTS (SELECT FROM local_pilot_report_upload_cleanup WHERE object_key=$1) AS value',
          [original],
        ),
        false,
      );
    }
    const revoked = await make('asq3_report', undefined, other);
    const revokedLease = await claim(revoked);
    assert.ok(await source(revokedLease));
    await as(primary, (tx) =>
      tx.query("SELECT pa_local_pilot_apply_member_governance('revoke',$1,0)", [other]),
    );
    assert.equal(await source(revokedLease), null);
    assert.equal(await complete(revokedLease, 1, 'matched', seal('PAF2')), false);
    assert.equal(await read(other, revoked.id), null);

    const cancelled = await make('asq3_report');
    const cancelledLease = await claim(cancelled);
    assert.equal(await complete(cancelledLease, 1, 'matched', seal('PAF2')), true);
    await as(primary, (tx) => tx.query('SELECT pa_upload_cancel($1)', [cancelled.id]));
    assert.equal((await read(primary, cancelled.id)).candidateCiphertext, null);
    assert.equal(
      await one(
        owner,
        'SELECT candidate_ciphertext IS NULL AS value FROM local_pilot_report_uploads WHERE id=$1',
        [cancelled.id],
      ),
      true,
    );

    const overdue = await make('asq3_report');
    const leased = await claim(overdue);
    await owner.query(
      "UPDATE local_pilot_report_uploads SET review_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",
      [overdue.id],
    );
    assert.equal(await source(leased), null);
    assert.equal(await complete(leased, 1, 'no_fields', null), false);
    assert.equal((await read(primary, overdue.id)).status, 'expired');
    await maintenance.query('SELECT pa_upload_expire(128)');
    assert.equal(
      await one(
        owner,
        'SELECT scope AS value FROM local_pilot_report_upload_cleanup WHERE object_key=$1',
        [overdue.confirmed.finalKey],
      ),
      'final',
    );
    await assertReviewDowngradeRefused();
  } finally {
    await Promise.all([runtime.end(), worker.end(), maintenance.end()]);
  }
}
