// Private, synthetic PG17 rehearsal. The receiver only records opaque operation IDs and outcomes.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { URL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { Pool } from 'pg';
import { NodeAes256GcmKeyringFieldProtector } from '@parenting-assistant/db';
import { parsePaf2Keyring } from '@parenting-assistant/config';
import { PgBackgroundJobQueue } from '@parenting-assistant/db/background-jobs';
import { reportReminderHandler } from '../apps/worker/dist/report-review.js';
import { createMockApnsSender } from '../apps/worker/dist/mock-push.js';
import { PgPushAttemptStore } from '../apps/worker/dist/pg-push-dispatch.js';
import { deliverPrivatePush } from '../apps/worker/dist/private-push-delivery.js';
import { serveLocalReportReviewSocket } from '../apps/pilot-api/dist/local-report-prefill-socket.js';
import { seal } from './fixtures/confirmed-review-upload.mjs';

const kind = 'report_review_push';
export const mockEnvironment = { NODE_ENV: 'test', PA_REPORT_REVIEW_PUSH_MOCK: 'true' };
const channel = { environment: 'sandbox', topic: 'test.family.reminder' };
const hex = () => randomBytes(32).toString('hex');
const claim = (queue) => queue.claim([kind], 15_000, 30_000);

async function receiver(owner, protector, householdId, run) {
  const {
    rows: [binding],
  } = await owner.query(`SELECT HOST(inet_server_addr()) AS "databaseHost",
    inet_server_port() AS "databasePort", current_database() AS "databaseName", current_schema() AS "schemaName"`);
  const dir = await realpath(await mkdtemp('/tmp/pa-push-'));
  const socket = join(dir, 'review.sock');
  const observations = [];
  let response = () => 'accepted';
  let beforeAuthorization;
  const testProtector = {
    async revealString(...args) {
      const secret = await protector.revealString(...args);
      await beforeAuthorization?.();
      return secret;
    },
  };
  const sender = createMockApnsSender(
    mockEnvironment,
    (id) => response(id),
    (item) => observations.push(item),
  );
  const store = new PgPushAttemptStore(owner, householdId);
  let server;
  try {
    const pushCutoffFingerprint = 'a'.repeat(64);
    server = await serveLocalReportReviewSocket(
      socket,
      { ...binding, pushCutoffFingerprint, pushClaimScope: { householdId, ...channel } },
      async () => false,
      (request, signal) =>
        deliverPrivatePush({ store, protector: testProtector, sender, channel }, request, signal),
    );
    const target = new URL(
      'postgresql://' +
        binding.databaseHost +
        ':' +
        binding.databasePort +
        '/' +
        binding.databaseName,
    );
    await assert.rejects(
      reportReminderHandler(socket, target, binding.schemaName, 'b'.repeat(64)),
      /REPORT_REVIEW_BINDING_MISMATCH/u,
    );
    const handler = await reportReminderHandler(
      socket,
      target,
      binding.schemaName,
      pushCutoffFingerprint,
    );
    return await run({
      observations,
      reply(fn) {
        response = fn;
      },
      beforeAuthorize(fn) {
        beforeAuthorization = fn;
      },
      send(job, operationId, signal = globalThis.AbortSignal.timeout(10_000)) {
        return handler.execute({
          job,
          operationId,
          signal,
        });
      },
    });
  } finally {
    try {
      await server?.close();
    } finally {
      await rm(dir, { force: true, recursive: true });
    }
  }
}

async function attemptRow(db, job, attempt = job.attempt) {
  const { rows } = await db.query(
    `SELECT j.status,j.reason,j.result_ref,a.push_outcome,
    a.push_started_at IS NOT NULL AS started,a.evidence_ref,a.fenced_proof,a.operation_id
    FROM local_pilot_jobs j JOIN local_pilot_job_attempts a ON a.job_id=j.id AND a.attempt=$2 WHERE j.id=$1`,
    [job.id, attempt],
  );
  assert.equal(rows.length, 1);
  return rows[0];
}

export async function verifyUpgradeDispatch(owner, protector, householdId, queue, receipts) {
  return receiver(owner, protector, householdId, async ({ send, observations }) => {
    const lease = await claim(queue);
    assert.ok(receipts.includes(lease.sourceId));
    const op = await queue.intent(lease);
    await send(lease, op);
    assert.deepEqual(observations, [{ operationId: op, outcome: 'accepted' }]);
    assert.equal((await attemptRow(owner, lease)).status, 'succeeded');
    return lease.sourceId;
  });
}

export async function verifyPushDelivery({
  owner,
  inspect,
  worker,
  runtime,
  protector,
  service,
  installation,
  binding,
  reports,
  downgrade,
}) {
  const { queue, complete, as } = reports;
  let generation = binding.generation;
  const fresh = () => complete('asq3_report', 'no_fields', [generation]);
  await receiver(
    owner,
    protector,
    installation.householdId,
    async ({ send, reply, observations, beforeAuthorize }) => {
      const twoWorkers = await Promise.all([claim(queue), claim(queue)]);
      assert.equal(twoWorkers.filter(Boolean).length, 1);
      const job = twoWorkers.find(Boolean);
      await assert.rejects(send(job, null), /PUSH_INTENT_REQUIRED/u);
      const op = await queue.intent(job);
      const args = [job.id, job.attempt, job.leaseToken, op, job.sourceVersion, job.targetId];
      for (const role of [runtime, worker]) {
        for (const fn of ['pa_push_begin', 'pa_push_authorize_send', 'pa_push_settle']) {
          const settle = fn === 'pa_push_settle';
          await assert.rejects(
            role.query(
              'SELECT ' + fn + '($1,$2,$3,$4,$5,$6' + (settle ? ',$7' : '') + ')',
              settle ? [...args, 'accepted'] : args,
            ),
            { code: '42501' },
          );
        }
      }
      assert.equal(await queue.finish(job, randomUUID()), false);
      await send({ ...job, leaseToken: randomUUID() }, op);
      await send(job, randomUUID());
      assert.equal(observations.length, 0);
      await Promise.all([send(job, op), send(job, op)]);
      assert.deepEqual(observations, [{ operationId: op, outcome: 'accepted' }]);
      const accepted = await attemptRow(inspect, job);
      assert.deepEqual(
        [accepted.status, accepted.push_outcome, accepted.started],
        ['succeeded', 'accepted', true],
      );
      assert.ok(accepted.evidence_ref);
      assert.equal(accepted.result_ref, accepted.evidence_ref);
      await downgrade();

      await fresh();
      const retry = await claim(queue),
        prior = await queue.intent(retry);
      reply(() => 'not_performed');
      await send(retry, prior);
      const deferred = await attemptRow(inspect, retry);
      assert.deepEqual(
        [deferred.status, deferred.reason, deferred.push_outcome],
        ['queued', 'not_executed', 'not_performed'],
      );
      assert.ok(deferred.evidence_ref && deferred.fenced_proof);
      await inspect.query(
        'UPDATE local_pilot_jobs SET available_at=clock_timestamp() WHERE id=$1',
        [retry.id],
      );
      const next = await claim(queue),
        current = await queue.intent(next);
      assert.equal(next.id, retry.id);
      assert.equal(next.attempt, retry.attempt + 1);
      assert.notEqual(prior, current);
      reply(() => 'accepted');
      await send(next, current);
      assert.equal((await attemptRow(inspect, next)).status, 'succeeded');
      assert.deepEqual(observations.slice(1), [
        { operationId: prior, outcome: 'not_performed' },
        { operationId: current, outcome: 'accepted' },
      ]);

      for (const change of ['file', 'expire', 'cancel', 'rotate', 'withdraw']) {
        const receipt = await fresh();
        const stale = await claim(queue),
          id = await queue.intent(stale);
        assert.equal(stale.sourceId, receipt);
        if (change === 'file')
          await as((tx) =>
            tx.query('SELECT pa_review_file($1,2,true,$2,$3)', [receipt, hex(), seal('PAF2')]),
          );
        if (change === 'expire')
          await inspect.query(
            "UPDATE local_pilot_report_uploads SET review_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",
            [receipt],
          );
        if (change === 'cancel')
          await as((tx) => tx.query('SELECT pa_upload_cancel($1)', [receipt]));
        if (change === 'rotate')
          generation = (
            await service.register(installation, {
              consent: true,
              deviceToken: hex(),
              expectedGeneration: generation,
            })
          ).generation;
        if (change === 'withdraw')
          generation = (await service.withdraw(installation, generation)).generation;
        await send(stale, id);
        assert.equal((await attemptRow(inspect, stale)).started, false);
        assert.equal(observations.length, 3);
      }
      generation = (
        await service.register(installation, {
          consent: true,
          deviceToken: hex(),
          expectedGeneration: generation,
        })
      ).generation;
      await fresh();
      const invalid = await claim(queue),
        rejected = await queue.intent(invalid);
      reply(async () => {
        generation = (
          await service.register(installation, {
            consent: true,
            deviceToken: hex(),
            expectedGeneration: generation,
          })
        ).generation;
        return 'invalid_address';
      });
      await send(invalid, rejected);
      assert.equal((await attemptRow(inspect, invalid)).push_outcome, 'invalid_address');
      assert.deepEqual(await service.binding(installation), { active: true, generation });
      assert.equal(observations.length, 4);

      await fresh();
      const lost = await claim(queue),
        ambiguous = await queue.intent(lost);
      reply(() => 'receipt_lost');
      await send(lost, ambiguous);
      assert.deepEqual(observations.at(-1), { operationId: ambiguous, outcome: 'accepted' });
      const unknown = await attemptRow(inspect, lost);
      assert.deepEqual(
        [unknown.status, unknown.push_outcome, unknown.evidence_ref],
        ['uncertain', 'unknown', null],
      );
      assert.equal(
        await queue.reconcile({
          id: lost.id,
          attempt: lost.attempt,
          operationId: ambiguous,
          targetId: lost.targetId,
          outcome: 'succeeded',
          evidence: randomUUID(),
        }),
        false,
      );
      await queue.recover([kind]);
      await send(lost, ambiguous);
      assert.equal(await claim(queue), null);
      assert.equal(observations.length, 5);

      for (const boundary of ['expire', 'withdraw']) {
        const receipt = await fresh();
        const stale = await claim(queue),
          op = await queue.intent(stale);
        beforeAuthorize(async () => {
          assert.equal((await attemptRow(inspect, stale)).started, true);
          if (boundary === 'expire')
            await inspect.query(
              "UPDATE local_pilot_report_uploads SET review_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",
              [receipt],
            );
          else generation = (await service.withdraw(installation, generation)).generation;
        });
        await send(stale, op);
        beforeAuthorize(undefined);
        const row = await attemptRow(inspect, stale);
        assert.deepEqual(
          [row.started, row.status, row.push_outcome],
          [true, 'failed', 'not_performed'],
        );
        assert.equal(await claim(queue), null);
        assert.equal(observations.length, 5);
      }
      generation = (
        await service.register(installation, {
          consent: true,
          deviceToken: hex(),
          expectedGeneration: generation,
        })
      ).generation;
      await fresh();
      const late = await claim(queue),
        lateOp = await queue.intent(late);
      const started = Promise.withResolvers(),
        receipt = Promise.withResolvers();
      const caller = new globalThis.AbortController();
      reply(() => {
        started.resolve();
        return receipt.promise;
      });
      const disconnected = assert.rejects(
        send(
          late,
          lateOp,
          globalThis.AbortSignal.any([caller.signal, globalThis.AbortSignal.timeout(5000)]),
        ),
        {
          name: 'AbortError',
        },
      );
      await Promise.race([
        started.promise,
        disconnected.then(() => assert.fail('receiver did not start before disconnect')),
      ]);
      caller.abort();
      await disconnected;
      const waitForState = async (status) => {
        const signal = globalThis.AbortSignal.timeout(5000);
        while ((await attemptRow(inspect, late)).status !== status)
          await delay(20, undefined, { signal });
      };
      await waitForState('uncertain');
      const fake = await owner.query("SELECT pa_push_settle($1,$2,$3,$4,$5,$6,'accepted') AS ok", [
        late.id,
        late.attempt,
        late.leaseToken,
        randomUUID(),
        late.sourceVersion,
        late.targetId,
      ]);
      assert.equal(fake.rows[0].ok, false);
      receipt.resolve('accepted');
      await waitForState('succeeded');
      await send(late, lateOp);
      assert.deepEqual(observations.slice(5), [{ operationId: lateOp, outcome: 'accepted' }]);
      assert.equal((await attemptRow(inspect, lost)).status, 'uncertain');

      await fresh();
      const currentAddress = await claim(queue);
      const addressOp = await queue.intent(currentAddress);
      reply(() => 'invalid_address');
      await send(currentAddress, addressOp);
      const retired = await attemptRow(inspect, currentAddress);
      assert.deepEqual(
        [retired.status, retired.reason, retired.push_outcome],
        ['failed', 'permanent', 'invalid_address'],
      );
      assert.equal((await service.binding(installation)).active, false);
      await complete('child_health_exam', 'matched', []);
      assert.equal(await claim(queue), null);
      assert.equal(observations.length, 7);
    },
  );
}

// The source process terminates between calls. Replay the old lease against a fresh service
// and a fresh mock receiver so receiver-side deduplication cannot hide a duplicate dispatch.
async function transferPhase(mode, directory, householdId, schema) {
  const pool = (role) =>
    new Pool({
      connectionString: process.env['PA_TEST_PUSH_' + role],
      options: '-c search_path=' + schema,
    });
  const owner = pool('OWNER'),
    worker = pool('WORKER');
  const protector = new NodeAes256GcmKeyringFieldProtector(
    parsePaf2Keyring(await readFile(join(directory, 'keys', 'paf2-keyring.json'))),
  );
  const path = join(directory, 'mock-push-test-coordinates.json');
  try {
    const rows = await receiver(
      owner,
      protector,
      householdId,
      async ({ send, reply, observations }) => {
        const queue = new PgBackgroundJobQueue(worker, schema, { householdId, ...channel });
        const operations = mode === '--restart' ? JSON.parse(await readFile(path, 'utf8')) : [];
        if (mode === '--source') {
          for (const response of ['accepted', 'receipt_lost']) {
            const job = await claim(queue),
              op = await queue.intent(job);
            operations.push({ job, op });
            reply(() => response);
            await send(job, op);
          }
          assert.deepEqual(
            observations,
            operations.map(({ op }) => ({ operationId: op, outcome: 'accepted' })),
          );
          await writeFile(path, JSON.stringify(operations), { mode: 0o600, flag: 'wx' });
        } else {
          await queue.recover([kind]);
          for (const { job, op } of operations) await send(job, op);
          assert.deepEqual(observations, []);
        }
        return Promise.all(
          operations.map(async ({ job }) => ({ id: job.id, ...(await attemptRow(owner, job)) })),
        );
      },
    );
    assert.deepEqual(
      rows.map((r) => [r.status, r.push_outcome]),
      [
        ['succeeded', 'accepted'],
        ['uncertain', 'unknown'],
      ],
    );
    process.stdout.write(JSON.stringify(rows));
  } finally {
    protector.dispose();
    await Promise.all([owner.end(), worker.end()]);
  }
}

if (['--source', '--restart'].includes(process.argv[2]))
  await transferPhase(...process.argv.slice(2));
