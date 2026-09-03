import { randomBytes } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';

import { OpaqueIdSchema } from '@parenting-assistant/contracts';
import { HouseholdGovernanceRepositoryConflictError } from '@parenting-assistant/domain';
import { Client } from 'pg';
import { describe, expect, it } from 'vitest';

import {
  HOUSEHOLD_DELETION_IN_FLIGHT_CONFLICT_MESSAGE,
  NodeAes256GcmFieldProtector,
  OUTBOX_REPAIR_SYSTEM_PRINCIPAL,
  OutboxRepository,
  OutboxValidationError,
  PgOutboxMaintenanceRepository,
  PgOutboxRepairRepository,
  PgOutboundDeliveryRepository,
  requestHouseholdDeletionInTransaction,
  type HouseholdTransactionPort,
  type Queryable,
  type RequestHouseholdDeletionPersistenceInput,
  type TransactionPort,
} from './index.js';

const configuredDatabaseUrl = process.env['PA_DB_MIGRATION_TEST_URL']?.trim();
const liveDatabaseUrl = configuredDatabaseUrl === '' ? undefined : configuredDatabaseUrl;

describe.skipIf(liveDatabaseUrl === undefined)('household deletion stop-use on PostgreSQL', () => {
  it('commits fixed evidence, revokes every credential, blocks work, and cannot be reversed', async () => {
    if (liveDatabaseUrl === undefined) {
      throw new Error('PA_DB_MIGRATION_TEST_URL unexpectedly disappeared');
    }
    const client = new Client({ connectionString: liveDatabaseUrl });
    const schema = `pa_household_deletion_${randomBytes(8).toString('hex')}`;
    const quotedSchema = `"${schema}"`;
    const householdId = opaqueId('00000000-0000-7000-8000-000000000001');
    const actorId = opaqueId('00000000-0000-7000-8000-000000000002');
    const caregiverId = opaqueId('00000000-0000-7000-8000-000000000003');
    const requestId = opaqueId('00000000-0000-7000-8000-000000000004');
    const otherRequestId = opaqueId('00000000-0000-7000-8000-000000000005');
    const otherHouseholdId = opaqueId('00000000-0000-7000-8000-000000000006');
    const bindingId = opaqueId('00000000-0000-7000-8000-000000000011');
    const invitationId = opaqueId('00000000-0000-7000-8000-000000000012');
    const handoffId = opaqueId('00000000-0000-7000-8000-000000000013');
    const sessionId = opaqueId('00000000-0000-7000-8000-000000000014');
    const outboxId = opaqueId('00000000-0000-7000-8000-000000000015');
    const onboardingId = opaqueId('00000000-0000-7000-8000-000000000016');
    const input: RequestHouseholdDeletionPersistenceInput = {
      requestId,
      householdId,
      requestedByMemberId: actorId,
    };

    await client.connect();
    try {
      await client.query(`CREATE SCHEMA ${quotedSchema}`);
      await client.query(`SET search_path TO ${quotedSchema}`);
      await applyRepositoryMigrations(client);
      await seedAuthority(client, {
        householdId,
        otherHouseholdId,
        actorId,
        caregiverId,
        bindingId,
        invitationId,
        handoffId,
        sessionId,
      });

      const outbox = new OutboxRepository(client);
      await outbox.enqueue({
        id: outboxId,
        householdId,
        queueName: 'conversation',
        eventName: 'channel.message.received.v1',
        aggregateType: 'inbound_event',
        aggregateId: outboxId,
        idempotencyKey: 'household-deletion-live-event',
        payload: { inboundEventId: outboxId },
      });

      await seedSendingOnboarding(client, {
        onboardingId,
        channel: 'mock_wechat',
        addressFingerprint: 'a'.repeat(64),
      });
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.household_id', $1, true)`, [householdId]);
      await expect(requestHouseholdDeletionInTransaction(client, input)).rejects.toEqual(
        new HouseholdGovernanceRepositoryConflictError(
          HOUSEHOLD_DELETION_IN_FLIGHT_CONFLICT_MESSAGE,
        ),
      );
      await client.query('ROLLBACK');
      await expectActiveAfterRejectedStopUse(client, {
        householdId,
        requestId,
        onboardingId,
      });
      await markOnboardingTerminal(client, onboardingId);

      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.household_id', $1, true)`, [householdId]);
      const stopped = await requestHouseholdDeletionInTransaction(client, input);
      await client.query('COMMIT');
      expect(stopped).toMatchObject({
        ...input,
        status: 'stop_use_committed',
        stopUseEpoch: 1,
        replayed: false,
      });

      const household = await client.query<{
        status: string;
        stop_use_epoch: string;
      }>(
        `SELECT status, stop_use_epoch::text
         FROM households
         WHERE id = $1`,
        [householdId],
      );
      expect(household.rows).toEqual([{ status: 'deleting', stop_use_epoch: '1' }]);

      const request = await client.query<{
        request_id: string;
        household_id: string;
        requested_by_member_id: string;
        status: string;
        stop_use_epoch: string;
        stopped_at: Date;
      }>(
        `SELECT request_id, household_id, requested_by_member_id, status,
                stop_use_epoch::text, stopped_at
         FROM household_deletion_requests`,
      );
      expect(request.rows).toMatchObject([
        {
          request_id: requestId,
          household_id: householdId,
          requested_by_member_id: actorId,
          status: 'stop_use_committed',
          stop_use_epoch: '1',
        },
      ]);
      expect(request.rows[0]?.stopped_at).toEqual(stopped.stoppedAt);

      const audit = await client.query<{
        id: string;
        actor_user_id: string;
        action: string;
        object_type: string;
        object_id: string;
        result: string;
        safe_metadata: unknown;
        correlation_id: string;
        created_at: Date;
      }>(
        `SELECT id, actor_user_id, action, object_type, object_id, result,
                safe_metadata, correlation_id, created_at
         FROM audit_events
         WHERE id = $1`,
        [requestId],
      );
      expect(audit.rows).toEqual([
        {
          id: requestId,
          actor_user_id: actorId,
          action: 'household_deletion_requested',
          object_type: 'household_deletion_request',
          object_id: requestId,
          result: 'stop_use_committed',
          safe_metadata: {},
          correlation_id: requestId,
          created_at: stopped.stoppedAt,
        },
      ]);

      await expectStatuses(client, householdId, stopped.stoppedAt);
      await expect(
        outbox.claimBatch({
          householdId,
          queueName: 'conversation',
          workerId: 'household-deletion-live-worker',
        }),
      ).resolves.toEqual([]);

      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.household_id', $1, true)`, [householdId]);
      await expect(requestHouseholdDeletionInTransaction(client, input)).resolves.toMatchObject({
        ...input,
        replayed: true,
      });
      await client.query('COMMIT');

      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.household_id', $1, true)`, [householdId]);
      await expect(
        requestHouseholdDeletionInTransaction(client, { ...input, requestId: otherRequestId }),
      ).rejects.toBeInstanceOf(HouseholdGovernanceRepositoryConflictError);
      await client.query('ROLLBACK');

      const reversal = await captureDatabaseError(
        client.query(
          `UPDATE households
           SET status = 'active', stop_use_epoch = 0
           WHERE id = $1`,
          [householdId],
        ),
      );
      expect(reversal).toMatchObject({ code: '55000' });

      const incomplete = await commitInvalidTransition(client, otherHouseholdId);
      expect(incomplete).toMatchObject({ code: '23514' });

      const orphanAudit = await commitOrphanDeletionAudit(client, {
        auditId: otherRequestId,
        householdId,
        actorId,
      });
      expect(orphanAudit).toMatchObject({ code: '23514' });

      const requestMutation = await captureDatabaseError(
        client.query(
          `UPDATE household_deletion_requests
           SET stopped_at = stopped_at + interval '1 second'
           WHERE request_id = $1`,
          [requestId],
        ),
      );
      expect(requestMutation).toMatchObject({ code: '55000' });

      const auditMutation = await captureDatabaseError(
        client.query(`DELETE FROM audit_events WHERE id = $1`, [requestId]),
      );
      expect(auditMutation).toMatchObject({ code: '55000' });

      const down = await readFile(
        new URL('../migrations/0012_household_deletion_stop_use.down.sql', import.meta.url),
        'utf8',
      );
      const downgrade = await captureDatabaseError(client.query(down));
      expect(downgrade).toMatchObject({ code: '55000' });
      await client.query('ROLLBACK');
      await expect(
        client.query('SELECT request_id FROM household_deletion_requests WHERE request_id = $1', [
          requestId,
        ]),
      ).resolves.toMatchObject({ rowCount: 1 });
    } finally {
      await client.query('ROLLBACK').catch(() => undefined);
      await client.query('SET search_path TO public').catch(() => undefined);
      await client.query(`DROP SCHEMA IF EXISTS ${quotedSchema} CASCADE`).catch(() => undefined);
      await client.end();
    }
  });

  it('linearizes publisher and repair leases before stop-use and rejects all background work after it', async () => {
    if (liveDatabaseUrl === undefined) {
      throw new Error('PA_DB_MIGRATION_TEST_URL unexpectedly disappeared');
    }
    const publisher = new Client({ connectionString: liveDatabaseUrl });
    const deleter = new Client({ connectionString: liveDatabaseUrl });
    const observer = new Client({ connectionString: liveDatabaseUrl });
    const schema = `pa_household_deletion_background_${randomBytes(8).toString('hex')}`;
    const quotedSchema = `"${schema}"`;
    const householdId = opaqueId('00000000-0000-7000-8000-000000000031');
    const actorId = opaqueId('00000000-0000-7000-8000-000000000032');
    const caregiverId = opaqueId('00000000-0000-7000-8000-000000000033');
    const requestId = opaqueId('00000000-0000-7000-8000-000000000034');
    const otherHouseholdId = opaqueId('00000000-0000-7000-8000-000000000035');
    const bindingId = opaqueId('00000000-0000-7000-8000-000000000036');
    const invitationId = opaqueId('00000000-0000-7000-8000-000000000037');
    const handoffId = opaqueId('00000000-0000-7000-8000-000000000038');
    const sessionId = opaqueId('00000000-0000-7000-8000-000000000039');
    const publishingEventId = opaqueId('00000000-0000-7000-8000-000000000041');
    const repairEventId = opaqueId('00000000-0000-7000-8000-000000000042');
    const repairId = opaqueId('00000000-0000-7000-8000-000000000043');
    const repairRequestId = opaqueId('00000000-0000-7000-8000-000000000044');
    const laterRepairId = opaqueId('00000000-0000-7000-8000-000000000045');
    const laterRepairRequestId = opaqueId('00000000-0000-7000-8000-000000000046');
    const postStopUseEventId = opaqueId('00000000-0000-7000-8000-000000000047');
    const otherHouseholdEventId = opaqueId('00000000-0000-7000-8000-000000000048');
    const input: RequestHouseholdDeletionPersistenceInput = {
      requestId,
      householdId,
      requestedByMemberId: actorId,
    };
    let publisherTransaction = false;
    let deleterTransaction = false;

    await Promise.all([publisher.connect(), deleter.connect(), observer.connect()]);
    try {
      await publisher.query(`CREATE SCHEMA ${quotedSchema}`);
      await Promise.all([
        publisher.query(`SET search_path TO ${quotedSchema}`),
        deleter.query(`SET search_path TO ${quotedSchema}`),
        observer.query(`SET search_path TO ${quotedSchema}`),
      ]);
      await applyRepositoryMigrations(publisher);
      await seedAuthority(publisher, {
        householdId,
        otherHouseholdId,
        actorId,
        caregiverId,
        bindingId,
        invitationId,
        handoffId,
        sessionId,
      });
      const outbox = new OutboxRepository(publisher);
      for (const [id, key] of [
        [publishingEventId, 'publisher-linearization'],
        [repairEventId, 'repair-linearization'],
      ] as const) {
        await outbox.enqueue({
          id,
          householdId,
          queueName: 'conversation',
          eventName: 'channel.message.received.v1',
          aggregateType: 'inbound_event',
          aggregateId: id,
          idempotencyKey: key,
          payload: { inboundEventId: id },
        });
      }
      await publisher.query(
        `UPDATE outbox_events
         SET status = 'published',
             attempt_count = 1,
             published_at = statement_timestamp(),
             last_error_code = 'CONSUMER_RECEIPT_MISSING',
             last_error_summary = 'Published queue job exhausted receipt reconciliation',
             last_failed_at = statement_timestamp(),
             updated_at = statement_timestamp()
         WHERE household_id = $1 AND id = $2`,
        [householdId, repairEventId],
      );

      await publisher.query('BEGIN');
      publisherTransaction = true;
      await publisher.query(`SELECT set_config('app.household_id', $1, true)`, [householdId]);
      const leases = await new OutboxRepository(publisher).claimBatch({
        householdId,
        queueName: 'conversation',
        workerId: 'deletion-background-live-publisher',
        limit: 1,
        leaseMs: 60_000,
      });
      expect(leases).toHaveLength(1);
      expect(leases[0]?.eventId).toBe(publishingEventId);

      const deleterPid = await backendPid(deleter);
      await deleter.query('BEGIN');
      deleterTransaction = true;
      await deleter.query(`SELECT set_config('app.household_id', $1, true)`, [householdId]);
      const blockedDeletion = requestHouseholdDeletionInTransaction(deleter, input);
      void blockedDeletion.catch(() => undefined);
      await waitForDatabaseLock(observer, deleterPid);

      await publisher.query('COMMIT');
      publisherTransaction = false;
      await expect(blockedDeletion).rejects.toEqual(
        new HouseholdGovernanceRepositoryConflictError(
          HOUSEHOLD_DELETION_IN_FLIGHT_CONFLICT_MESSAGE,
        ),
      );
      await deleter.query('ROLLBACK');
      deleterTransaction = false;

      const lease = leases[0];
      if (lease === undefined) throw new Error('publisher lease unexpectedly disappeared');
      await expect(
        outbox.recordFailure(
          lease,
          {
            kind: 'permanent',
            errorCode: 'QUEUE_PUBLISH_STOPPED',
            operatorSafeSummary: 'Queue publication stopped before household deletion',
          },
          new Date(),
        ),
      ).resolves.toBe('failed_permanent');

      const repairInput = {
        repairId,
        requestId: repairRequestId,
        householdId,
        outboxEventId: repairEventId,
        queueName: 'conversation',
        eventName: 'channel.message.received.v1',
        consumerName: 'conversation.consumer.v1',
        actorKind: 'system' as const,
        actorReference: OUTBOX_REPAIR_SYSTEM_PRINCIPAL,
        repairOwner: OUTBOX_REPAIR_SYSTEM_PRINCIPAL,
        leaseMs: 10_000,
      };
      const repairs = new PgOutboxRepairRepository(new ClientTransactionPort(publisher));
      await expect(repairs.prepareRepair(repairInput)).resolves.toMatchObject({
        status: 'prepared',
      });

      await deleter.query('BEGIN');
      deleterTransaction = true;
      await deleter.query(`SELECT set_config('app.household_id', $1, true)`, [householdId]);
      await expect(requestHouseholdDeletionInTransaction(deleter, input)).rejects.toEqual(
        new HouseholdGovernanceRepositoryConflictError(
          HOUSEHOLD_DELETION_IN_FLIGHT_CONFLICT_MESSAGE,
        ),
      );
      await deleter.query('ROLLBACK');
      deleterTransaction = false;

      await publisher.query(
        `UPDATE outbox_operator_repairs
         SET status = 'manual_review',
             observed_queue_state = 'unknown',
             repair_expires_at = NULL,
             completed_at = statement_timestamp(),
             updated_at = statement_timestamp()
         WHERE id = $1 AND status = 'prepared'`,
        [repairId],
      );
      await outbox.enqueue({
        id: postStopUseEventId,
        householdId,
        queueName: 'conversation',
        eventName: 'channel.message.received.v1',
        aggregateType: 'inbound_event',
        aggregateId: postStopUseEventId,
        idempotencyKey: 'post-stop-use-claim',
        payload: { inboundEventId: postStopUseEventId },
      });
      await outbox.enqueue({
        id: otherHouseholdEventId,
        householdId: otherHouseholdId,
        queueName: 'conversation',
        eventName: 'channel.message.received.v1',
        aggregateType: 'inbound_event',
        aggregateId: otherHouseholdEventId,
        idempotencyKey: 'unlocked-household-progress',
        payload: { inboundEventId: otherHouseholdEventId },
      });

      await deleter.query('BEGIN');
      deleterTransaction = true;
      await deleter.query(`SELECT set_config('app.household_id', $1, true)`, [householdId]);
      await expect(requestHouseholdDeletionInTransaction(deleter, input)).resolves.toMatchObject({
        status: 'stop_use_committed',
      });
      const publisherPid = await backendPid(publisher);
      const claimAfterStopUse = outbox.claimBatch({
        householdId,
        queueName: 'conversation',
        workerId: 'post-stop-use-tenant-publisher',
      });
      void claimAfterStopUse.catch(() => undefined);
      await waitForDatabaseLock(observer, publisherPid);
      await expect(
        new PgOutboxMaintenanceRepository(observer).claimPublishable({
          queueName: 'conversation',
          workerId: 'concurrent-stop-use-service-publisher',
          limit: 1,
        }),
      ).resolves.toEqual([
        expect.objectContaining({
          householdId: otherHouseholdId,
          eventId: otherHouseholdEventId,
        }),
      ]);
      await deleter.query('COMMIT');
      deleterTransaction = false;
      await expect(claimAfterStopUse).resolves.toEqual([]);
      await expect(
        new PgOutboxMaintenanceRepository(publisher).claimPublishable({
          queueName: 'conversation',
          workerId: 'post-stop-use-service-publisher',
        }),
      ).resolves.toEqual([]);
      await expect(
        repairs.prepareRepair({
          ...repairInput,
          repairId: laterRepairId,
          requestId: laterRepairRequestId,
        }),
      ).rejects.toBeInstanceOf(OutboxValidationError);

      const deliveryRecovery = new PgOutboundDeliveryRepository({
        transactionPort: new ClientHouseholdTransactionPort(publisher),
        fieldProtector: new NodeAes256GcmFieldProtector(new Uint8Array(32).fill(7)),
      });
      await expect(deliveryRecovery.recoverExpiredLeases(householdId)).resolves.toEqual({
        retryWait: 0,
        failedPermanent: 0,
        sendUncertain: 0,
      });
      await expect(
        publisher.query(
          `SELECT count(*)::integer AS count
           FROM outbox_operator_repairs
           WHERE household_id = $1 AND status = 'prepared'`,
          [householdId],
        ),
      ).resolves.toMatchObject({ rows: [{ count: 0 }] });
    } finally {
      if (publisherTransaction) await publisher.query('ROLLBACK').catch(() => undefined);
      if (deleterTransaction) await deleter.query('ROLLBACK').catch(() => undefined);
      await Promise.all([
        publisher.query('SET search_path TO public').catch(() => undefined),
        deleter.query('SET search_path TO public').catch(() => undefined),
        observer.query('SET search_path TO public').catch(() => undefined),
      ]);
      await publisher.query(`DROP SCHEMA IF EXISTS ${quotedSchema} CASCADE`).catch(() => undefined);
      await Promise.all([publisher.end(), deleter.end(), observer.end()]);
    }
  }, 30_000);
});

class ClientTransactionPort implements TransactionPort {
  constructor(private readonly client: Client) {}

  async withTransaction<Result>(
    operation: (client: Queryable) => Promise<Result>,
  ): Promise<Result> {
    await this.client.query('BEGIN');
    try {
      const result = await operation(this.client);
      await this.client.query('COMMIT');
      return result;
    } catch (error) {
      await this.client.query('ROLLBACK');
      throw error;
    }
  }
}

class ClientHouseholdTransactionPort implements HouseholdTransactionPort {
  constructor(private readonly client: Client) {}

  async withHouseholdTransaction<Result>(
    householdId: string,
    operation: (client: Queryable) => Promise<Result>,
  ): Promise<Result> {
    await this.client.query('BEGIN');
    try {
      await this.client.query(`SELECT set_config('app.household_id', $1, true)`, [householdId]);
      const result = await operation(this.client);
      await this.client.query('COMMIT');
      return result;
    } catch (error) {
      await this.client.query('ROLLBACK');
      throw error;
    }
  }
}

async function backendPid(client: Client): Promise<number> {
  const result = await client.query<{ pid: number }>('SELECT pg_backend_pid()::integer AS pid');
  const pid = result.rows[0]?.pid;
  if (pid === undefined) throw new Error('PostgreSQL did not return a backend pid');
  return pid;
}

async function waitForDatabaseLock(observer: Client, pid: number): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const result = await observer.query<{ waiting: boolean }>(
      `SELECT EXISTS (
         SELECT 1
         FROM pg_stat_activity
         WHERE pid = $1 AND wait_event_type = 'Lock'
       ) AS waiting`,
      [pid],
    );
    if (result.rows[0]?.waiting === true) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('Timed out waiting for household stop-use row lock');
}

async function applyRepositoryMigrations(client: Client): Promise<void> {
  const directory = new URL('../migrations/', import.meta.url);
  const filenames = (await readdir(directory))
    .filter((filename) => /^\d{4}_[a-z0-9_]+\.up\.sql$/u.test(filename))
    .toSorted();
  expect(filenames.at(-1)).toBe('0012_household_deletion_stop_use.up.sql');
  for (const filename of filenames) {
    await client.query(await readFile(new URL(filename, directory), 'utf8'));
  }
}

async function seedAuthority(
  client: Client,
  input: Readonly<{
    householdId: string;
    otherHouseholdId: string;
    actorId: string;
    caregiverId: string;
    bindingId: string;
    invitationId: string;
    handoffId: string;
    sessionId: string;
  }>,
): Promise<void> {
  await client.query(`INSERT INTO households (id) VALUES ($1), ($2)`, [
    input.householdId,
    input.otherHouseholdId,
  ]);
  await client.query(`INSERT INTO users (id) VALUES ($1), ($2)`, [
    input.actorId,
    input.caregiverId,
  ]);
  await client.query(
    `INSERT INTO household_memberships
      (id, household_id, user_id, roles, status, relationship, version)
     VALUES
      ('00000000-0000-7000-8000-000000000021', $1, $2,
       ARRAY['system_admin'], 'active', 'father', 1),
      ('00000000-0000-7000-8000-000000000022', $1, $3,
       ARRAY['caregiver'], 'active', 'grandparent', 1)`,
    [input.householdId, input.actorId, input.caregiverId],
  );
  await client.query(
    `INSERT INTO channel_identities
      (id, household_id, user_id, channel, account_id_ciphertext,
       external_user_id_ciphertext, address_fingerprint, status, version, bound_at)
     VALUES ($1, $2, $3, 'mock_wechat', decode('01', 'hex'), decode('02', 'hex'),
             $4, 'active', 1, statement_timestamp())`,
    [input.bindingId, input.householdId, input.actorId, 'a'.repeat(64)],
  );
  await client.query(
    `INSERT INTO household_invitations
      (id, household_id, token_hash, expected_roles, relationship, status,
       expires_at, max_uses, use_count, created_by, version, created_at)
     VALUES ($1, $2, $3, ARRAY['caregiver'], 'relative', 'active',
             statement_timestamp() + interval '1 hour', 1, 0, $4, 1,
             statement_timestamp())`,
    [input.invitationId, input.householdId, 'b'.repeat(64), input.actorId],
  );
  await client.query(
    `INSERT INTO login_handoffs
      (id, household_id, member_id, binding_id, token_hash, membership_version,
       status, expires_at, created_at)
     VALUES ($1, $2, $3, $4, $5, 1, 'active',
             statement_timestamp() + interval '1 hour', statement_timestamp())`,
    [input.handoffId, input.householdId, input.actorId, input.bindingId, 'c'.repeat(64)],
  );
  await client.query(
    `INSERT INTO management_sessions
      (id, household_id, member_id, binding_id, token_hash, csrf_token_hash,
       membership_version, status, expires_at, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, 1, 'active',
             statement_timestamp() + interval '1 hour', statement_timestamp())`,
    [
      input.sessionId,
      input.householdId,
      input.actorId,
      input.bindingId,
      'd'.repeat(64),
      'e'.repeat(64),
    ],
  );
}

async function expectStatuses(client: Client, householdId: string, stoppedAt: Date): Promise<void> {
  const memberships = await client.query<{
    status: string;
    version: number;
    revoked_at: Date;
  }>(
    `SELECT status, version, revoked_at
     FROM household_memberships
     WHERE household_id = $1
     ORDER BY user_id`,
    [householdId],
  );
  expect(memberships.rows).toEqual([
    { status: 'revoked', version: 2, revoked_at: stoppedAt },
    { status: 'revoked', version: 2, revoked_at: stoppedAt },
  ]);
  for (const table of ['channel_identities', 'login_handoffs', 'management_sessions'] as const) {
    const credentials = await client.query<{
      status: string;
      revoked_at: Date;
    }>(`SELECT status, revoked_at FROM ${table} WHERE household_id = $1`, [householdId]);
    expect(credentials.rows).toEqual([{ status: 'revoked', revoked_at: stoppedAt }]);
  }
  const invitations = await client.query<{
    status: string;
    version: number;
    revoked_at: Date;
  }>(
    `SELECT status, version, revoked_at
     FROM household_invitations
     WHERE household_id = $1`,
    [householdId],
  );
  expect(invitations.rows).toEqual([{ status: 'revoked', version: 2, revoked_at: stoppedAt }]);
}

async function seedSendingOnboarding(
  client: Client,
  input: Readonly<{
    onboardingId: string;
    channel: string;
    addressFingerprint: string;
  }>,
): Promise<void> {
  await client.query(
    `INSERT INTO onboarding_outbound_messages
      (id, channel, address_fingerprint, account_id_ciphertext,
       target_external_user_id_ciphertext, idempotency_key, status, version,
       attempt_count, available_at, lease_expires_at, created_at, adapter_id,
       adapter_version, max_attempts, lease_owner, lease_token,
       sending_started_at, updated_at)
     VALUES ($1, $2, $3, decode('03', 'hex'), decode('04', 'hex'), $4,
             'sending', 2, 1, statement_timestamp(),
             statement_timestamp() + interval '1 hour', statement_timestamp(),
             'mock_wechat', '1', 5, 'deletion-live-sender', $5,
             statement_timestamp(), statement_timestamp())`,
    [
      input.onboardingId,
      input.channel,
      input.addressFingerprint,
      'household-deletion-onboarding-live',
      'f'.repeat(64),
    ],
  );
}

async function expectActiveAfterRejectedStopUse(
  client: Client,
  input: Readonly<{ householdId: string; requestId: string; onboardingId: string }>,
): Promise<void> {
  const household = await client.query<{ status: string; stop_use_epoch: string }>(
    `SELECT status, stop_use_epoch::text
     FROM households
     WHERE id = $1`,
    [input.householdId],
  );
  expect(household.rows).toEqual([{ status: 'active', stop_use_epoch: '0' }]);
  const memberships = await client.query<{ status: string; version: number }>(
    `SELECT status, version
     FROM household_memberships
     WHERE household_id = $1
     ORDER BY user_id`,
    [input.householdId],
  );
  expect(memberships.rows).toEqual([
    { status: 'active', version: 1 },
    { status: 'active', version: 1 },
  ]);
  for (const table of ['channel_identities', 'household_invitations'] as const) {
    const rows = await client.query<{ status: string; version: number }>(
      `SELECT status, version FROM ${table} WHERE household_id = $1`,
      [input.householdId],
    );
    expect(rows.rows).toEqual([{ status: 'active', version: 1 }]);
  }
  for (const table of ['login_handoffs', 'management_sessions'] as const) {
    const rows = await client.query<{ status: string }>(
      `SELECT status FROM ${table} WHERE household_id = $1`,
      [input.householdId],
    );
    expect(rows.rows).toEqual([{ status: 'active' }]);
  }
  await expect(
    client.query(`SELECT request_id FROM household_deletion_requests WHERE request_id = $1`, [
      input.requestId,
    ]),
  ).resolves.toMatchObject({ rowCount: 0 });
  await expect(
    client.query(`SELECT id FROM audit_events WHERE id = $1`, [input.requestId]),
  ).resolves.toMatchObject({ rowCount: 0 });
  await expect(
    client.query(`SELECT status FROM onboarding_outbound_messages WHERE id = $1`, [
      input.onboardingId,
    ]),
  ).resolves.toMatchObject({ rows: [{ status: 'sending' }] });
}

async function markOnboardingTerminal(client: Client, onboardingId: string): Promise<void> {
  await expect(
    client.query(
      `UPDATE onboarding_outbound_messages
       SET status = 'send_uncertain',
           lease_owner = NULL,
           lease_token = NULL,
           lease_expires_at = NULL,
           last_error_code = 'ONBOARDING_CALL_OUTCOME_UNKNOWN',
           last_error_summary = 'Onboarding call outcome is no longer in flight',
           last_failed_at = statement_timestamp(),
           uncertain_at = statement_timestamp(),
           version = version + 1,
           updated_at = statement_timestamp()
       WHERE id = $1
         AND status = 'sending'`,
      [onboardingId],
    ),
  ).resolves.toMatchObject({ rowCount: 1 });
}

async function commitInvalidTransition(client: Client, householdId: string): Promise<unknown> {
  await client.query('BEGIN');
  try {
    await client.query(
      `UPDATE households
       SET status = 'deleting', stop_use_epoch = 1
       WHERE id = $1`,
      [householdId],
    );
    return await captureDatabaseError(client.query('COMMIT'));
  } finally {
    await client.query('ROLLBACK').catch(() => undefined);
  }
}

async function commitOrphanDeletionAudit(
  client: Client,
  input: Readonly<{ auditId: string; householdId: string; actorId: string }>,
): Promise<unknown> {
  await client.query('BEGIN');
  try {
    await client.query(
      `INSERT INTO audit_events
        (id, household_id, actor_user_id, action, object_type, object_id,
         result, safe_metadata, correlation_id, created_at)
       VALUES ($1, $2, $3, 'household_deletion_requested',
               'household_deletion_request', $1, 'stop_use_committed',
               '{}'::jsonb, $1, statement_timestamp())`,
      [input.auditId, input.householdId, input.actorId],
    );
    return await captureDatabaseError(client.query('COMMIT'));
  } finally {
    await client.query('ROLLBACK').catch(() => undefined);
  }
}

async function captureDatabaseError(operation: Promise<unknown>): Promise<unknown> {
  try {
    await operation;
  } catch (error) {
    return error;
  }
  throw new Error('Expected PostgreSQL operation to fail');
}

function opaqueId(value: string) {
  return OpaqueIdSchema.parse(value);
}
