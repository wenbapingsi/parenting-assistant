// Only imported by the private two-cluster fixture. All identifiers and receipts are synthetic.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { Pool } from 'pg';
import { LOCAL_REAL_TEXT_ALPHA_PRINCIPALS as family } from '@parenting-assistant/config';
import { withPrincipalTransaction } from '@parenting-assistant/db';
import {
  enqueueBackgroundJob,
  getBackgroundJob,
  PgBackgroundJobQueue,
  verifyWorkerLogin,
} from '@parenting-assistant/db/background-jobs';

const kind = 'synthetic_document';
const supported = [kind];
const wife = { householdId: family.householdId, memberId: family.wifeMemberId };
const husband = { ...wife, memberId: family.husbandMemberId };

async function exercise(host, test) {
  const pool = (connectionString) =>
    new Pool({ connectionString, options: '-c search_path=' + host.schema });
  const runtime = pool(host.runtimeUrl),
    workers = pool(host.workerUrl),
    admin = pool(host.adminUrl);
  const queue = new PgBackgroundJobQueue(workers, host.schema);
  const submit = (input, member = wife) =>
    withPrincipalTransaction(runtime, member, (db) => enqueueBackgroundJob(db, input));
  const read = (id, member = wife) =>
    withPrincipalTransaction(runtime, member, (db) => getBackgroundJob(db, id));
  try {
    return await test({ runtime, workers, admin, queue, submit, read });
  } finally {
    await Promise.all([runtime.end(), workers.end(), admin.end()]);
  }
}

function request(report, type = kind) {
  return {
    kind: type,
    sourceId: report.id,
    sourceVersion: report.version,
    targetId: randomUUID(),
    idempotencyKey: randomUUID(),
  };
}

export function prepareSourceJobs(host, [report]) {
  return exercise(host, async ({ runtime, workers, admin, queue, submit, read }) => {
    const {
      rows: [binding],
    } = await workers.query('SELECT current_database() AS database, current_user AS role');
    binding.schema = host.schema;
    assert.equal(await verifyWorkerLogin(workers, binding), true);
    // Hardcoded relation and fixture role belong only to this disposable cluster.
    await admin.query('GRANT SELECT ON local_pilot_asq3_reports TO ci_worker');
    assert.equal(await verifyWorkerLogin(workers, binding), false);
    await admin.query('REVOKE SELECT ON local_pilot_asq3_reports FROM ci_worker');
    assert.equal(await verifyWorkerLogin(workers, binding), true);
    const first = request(report);
    let rolledBack;
    await assert.rejects(
      withPrincipalTransaction(runtime, wife, async (db) => {
        rolledBack = await enqueueBackgroundJob(db, first);
        throw new Error('fixture rollback');
      }),
      /fixture rollback/u,
    );
    assert.equal(await read(rolledBack), null);
    const completed = await submit(first);
    assert.equal(await submit(first), completed);
    await assert.rejects(submit({ ...first, targetId: randomUUID() }));
    await assert.rejects(submit({ ...first, sourceVersion: first.sourceVersion + 1 }));
    assert.equal(await read(completed, husband), null);
    assert.equal(
      await read(completed, { ...wife, householdId: '00000000-0000-7000-8000-000000000009' }),
      null,
    );
    for (const sql of ['SELECT * FROM local_pilot_jobs', 'SELECT * FROM local_pilot_asq3_reports'])
      await assert.rejects(workers.query(sql), { code: '42501' });
    await assert.rejects(runtime.query('SELECT pa_job_claim($1,5000,10000)', [supported]), {
      code: '42501',
    });

    const locked = await workers.connect();
    const result = randomUUID();
    try {
      await locked.query('BEGIN');
      const owner = new PgBackgroundJobQueue(locked);
      const claimed = await owner.claim(supported, 5000, 10000);
      assert.equal(claimed.id, completed);
      // The other physical connection must return before the lock-holder commits.
      assert.equal(await queue.claim(supported, 5000, 10000), null);
      await locked.query('COMMIT');
      assert.equal(await queue.finish(claimed, result), true);
      assert.equal(await queue.finish(claimed, randomUUID()), false);
    } finally {
      locked.release(true);
    }

    // Crash before publishing a local result, then exhaust the finite retry budget.
    const retry = await submit(request(report));
    for (let n = 1; n <= 3; n++) {
      const leased = await queue.claim(supported, n === 1 ? 20 : 5000, 10000);
      assert.equal(leased.id, retry);
      assert.equal(leased.attempt, n);
      const before = (await admin.query('SELECT clock_timestamp()::text AS t')).rows[0].t;
      if (n === 1) {
        await delay(30);
        assert.equal(await queue.renew(leased, 100), false);
        assert.equal(await queue.finish(leased, randomUUID()), false);
        await queue.recover(supported);
      } else assert.equal(await queue.fail(leased, true), true);
      if (n < 3) {
        const next = await admin.query(
          'SELECT available_at > $2::timestamptz AS delayed FROM local_pilot_jobs WHERE id=$1',
          [retry, before],
        );
        assert.equal(next.rows[0].delayed, true);
        // Advance the private fixture to the scheduled instant without a long wall-clock wait.
        await admin.query(
          'UPDATE local_pilot_jobs SET available_at=clock_timestamp() WHERE id=$1',
          [retry],
        );
      }
    }
    assert.equal((await read(retry)).status, 'failed');

    // Crash after recording intent, but before the simulated recipient has seen a request.
    const beforeSend = await submit(request(report));
    const unsent = await queue.claim(supported, 200, 10000);
    assert.equal(unsent.id, beforeSend);
    const op = await queue.intent(unsent);
    assert.ok(op);
    await delay(220);
    await queue.recover(supported);
    assert.equal((await read(beforeSend)).status, 'uncertain');
    const evidence = {
      id: beforeSend,
      attempt: unsent.attempt,
      operationId: op,
      targetId: unsent.targetId,
      outcome: 'not_executed',
      evidence: randomUUID(),
      fencedProof: null,
    };
    assert.equal(await queue.reconcile(evidence), false);
    assert.equal(await queue.reconcile({ ...evidence, fencedProof: randomUUID() }), true);
    await admin.query('UPDATE local_pilot_jobs SET available_at=clock_timestamp() WHERE id=$1', [
      beforeSend,
    ]);
    const again = await queue.claim(supported, 5000, 10000);
    assert.equal(again.id, beforeSend);
    assert.equal(await queue.fail(again, false), true);

    // The older dump will show this external task as still queued.
    const ambiguous = await submit(request(report));
    return { completed, result, ambiguous, report };
  });
}

export function stopSourceAfterAcceptance(host, state, receipts) {
  return exercise(host, async ({ queue, submit }) => {
    const sender = await queue.claim(supported, 5000, 10000);
    assert.equal(sender.id, state.ambiguous);
    const operationId = await queue.intent(sender);
    assert.ok(operationId);
    assert.equal(await queue.intent(sender), null);
    receipts.push({ operationId, targetId: sender.targetId, reference: randomUUID() });
    // A stops before writing the receipt to PostgreSQL. The remaining task has never been claimed.
    const queued = await submit(request(state.report));
    return { ...state, sender, operationId, queued };
  });
}

export function checkTransferredJobs(host, state) {
  return exercise(host, async ({ admin, queue, read, submit }) => {
    assert.equal((await read(state.completed)).resultRef, state.result);
    assert.equal((await read(state.queued)).status, 'queued');
    assert.equal((await read(state.ambiguous)).operationId, state.operationId);
    // Old lease deadlines transfer with the job. Wait for the database clock (not host wall clocks).
    const remaining = await admin.query(
      'SELECT greatest(0,extract(epoch FROM lease_until-clock_timestamp())*1000)::int AS ms FROM local_pilot_jobs WHERE id=$1',
      [state.ambiguous],
    );
    await delay(remaining.rows[0].ms + 10);
    assert.equal(await queue.renew(state.sender, 5000), false);
    assert.equal(await queue.finish(state.sender, randomUUID()), false);
    await queue.recover(supported);
    assert.equal((await read(state.ambiguous)).status, 'uncertain');
    const created = await submit(request(state.report));
    return created;
  });
}

export function verifyDestinationResults(host, state, created, receipts) {
  return exercise(host, async ({ queue, read }) => {
    for (const id of [state.queued, created]) {
      const job = await read(id);
      assert.equal(job.status, 'succeeded');
      assert.equal(job.attempt, 1);
    }
    assert.equal((await read(state.completed)).attempt, 1);
    assert.equal(await queue.claim(supported, 5000, 10000), null);
    const [accepted] = receipts;
    const receipt = {
      id: state.ambiguous,
      attempt: state.sender.attempt,
      operationId: accepted.operationId,
      targetId: accepted.targetId,
      evidence: accepted.reference,
      fencedProof: null,
      outcome: 'succeeded',
    };
    assert.equal(await queue.reconcile({ ...receipt, targetId: randomUUID() }), false);
    assert.equal(await queue.reconcile({ ...receipt, operationId: randomUUID() }), false);
    assert.equal((await read(state.ambiguous)).status, 'uncertain');
    assert.equal(await queue.reconcile(receipt), true);
    assert.equal((await read(state.ambiguous)).resultRef, accepted.reference);
    await queue.reconcile(receipt);
    assert.equal((await read(state.ambiguous)).attempt, state.sender.attempt);
    assert.equal(receipts.length, 1);
  });
}

export function checkDeletedSource(host, report, removeSource) {
  return exercise(host, async ({ queue, read, submit }) => {
    const job = await submit(request(report, 'synthetic_health'));
    const lease = await queue.claim(['synthetic_health'], 5000, 10000);
    assert.equal(lease.id, job);
    await removeSource();
    assert.equal(await queue.finish(lease, randomUUID()), false);
    assert.equal(await read(job), null);
  });
}

export function checkRevokedMember(host, report) {
  return exercise(host, async ({ queue, read, admin, submit }) => {
    const revoked = await submit(request(report), husband);
    const revokedLease = await queue.claim(supported, 5000, 10000);
    assert.equal(revokedLease.id, revoked);
    await admin.query(
      "UPDATE local_pilot_members SET status='revoked', revoked_at=clock_timestamp() WHERE id=$1",
      [husband.memberId],
    );
    assert.equal(await read(revoked, husband), null);
    assert.equal(await queue.intent(revokedLease), null);
    assert.equal(await queue.finish(revokedLease, randomUUID()), false);
  });
}
