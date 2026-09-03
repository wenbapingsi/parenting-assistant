import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { Client } from 'pg';
import { describe, expect, it } from 'vitest';

import {
  INBOUND_MESSAGE_BODY_PROTECTION_PURPOSE,
  INBOUND_MESSAGE_NORMALIZED_BODY_PROTECTION_PURPOSE,
  IdempotentOutboxConsumer,
  NodeAes256GcmFieldProtector,
  PgDeterministicReplyWriter,
  PgGenerationRunRepository,
  type ClaimGenerationRunResult,
  type HouseholdTransactionOptions,
  type HouseholdTransactionPort,
  type Queryable,
} from './index.js';

const configuredLiveDatabaseUrl = process.env['PA_DB_MIGRATION_TEST_URL']?.trim();
const liveDatabaseUrl = configuredLiveDatabaseUrl === '' ? undefined : configuredLiveDatabaseUrl;
const migrationNames = Object.freeze([
  '0001_trusted_text_foundation.up.sql',
  '0002_transactional_outbox.up.sql',
  '0003_household_governance.up.sql',
  '0004_channel_ingress.up.sql',
  '0005_outbox_delivery_reconciliation.up.sql',
  '0006_outbox_consumer_failures.up.sql',
  '0007_durable_outbound_delivery.up.sql',
  '0008_runtime_recovery_and_operator_repairs.up.sql',
  '0009_channel_webhook_security_events.up.sql',
  '0010_runtime_roles_and_rls_expand.up.sql',
  '0011_durable_generation.up.sql',
]);
const migrations = await Promise.all(migrationNames.map(migration));
const generationDown = await migration('0011_durable_generation.down.sql');

const HOUSEHOLD_ID = '00000000-0000-7000-8000-000000000001';
const MEMBER_ID = '00000000-0000-7000-8000-000000000011';
const MEMBERSHIP_ID = '00000000-0000-7000-8000-000000000012';
const BINDING_ID = '00000000-0000-7000-8000-000000000021';
const CONVERSATION_ID = '00000000-0000-7000-8000-000000000031';
const MESSAGE_ID = '00000000-0000-7000-8000-000000000041';
const INBOUND_EVENT_ID = '00000000-0000-7000-8000-000000000051';
const RUN_ID = '00000000-0000-7000-8000-000000000061';
const OUTBOX_EVENT_ID = '00000000-0000-7000-8000-000000000062';
const ATTEMPT_ID = '00000000-0000-7000-8000-000000000063';
const RESPONSE_MESSAGE_ID = '00000000-0000-7000-8000-000000000071';
const RESPONSE_OUTBOUND_ID = '00000000-0000-7000-8000-000000000072';
const DELIVERY_OUTBOX_ID = '00000000-0000-7000-8000-000000000073';

describe.skipIf(liveDatabaseUrl === undefined)('durable generation on PostgreSQL', () => {
  it('executes the state machine and refuses a non-empty downgrade', async () => {
    if (liveDatabaseUrl === undefined) {
      throw new Error('PA_DB_MIGRATION_TEST_URL unexpectedly disappeared');
    }
    const client = new Client({ connectionString: liveDatabaseUrl });
    const schema = `pa_generation_${randomBytes(8).toString('hex')}`;
    const quotedSchema = `"${schema}"`;
    await client.connect();
    try {
      await client.query(`CREATE SCHEMA ${quotedSchema}`);
      await client.query(`SET search_path TO ${quotedSchema}`);
      for (const sql of migrations) await client.query(sql);

      const policies = await client.query<{ policyname: string }>(
        `SELECT policyname
         FROM pg_catalog.pg_policies
         WHERE schemaname = $1 AND tablename LIKE 'generation_%'
         ORDER BY policyname`,
        [schema],
      );
      expect(policies.rows.map(({ policyname }) => policyname)).toEqual([
        'pa_generation_attempts_household_scope',
        'pa_generation_run_sources_household_scope',
        'pa_generation_runs_household_scope',
      ]);
      const inactive = await client.query<{ inactive_count: string }>(
        `SELECT count(*)::text AS inactive_count
         FROM pg_catalog.pg_class AS relation
         JOIN pg_catalog.pg_namespace AS namespace ON namespace.oid = relation.relnamespace
         WHERE namespace.nspname = $1
           AND relation.relname = ANY($2::text[])
           AND NOT relation.relrowsecurity
           AND NOT relation.relforcerowsecurity`,
        [schema, ['generation_runs', 'generation_attempts', 'generation_run_sources']],
      );
      expect(inactive.rows[0]?.inactive_count).toBe('3');

      const protector = new NodeAes256GcmFieldProtector(Buffer.alloc(32, 11));
      await seedAuthorizedInbound(client, protector);
      const ids = [RUN_ID, OUTBOX_EVENT_ID, ATTEMPT_ID];
      const repository = new PgGenerationRunRepository({
        transactionPort: new ClientHouseholdTransactionPort(client),
        fieldProtector: protector,
        idGenerator: () => ids.shift() ?? ATTEMPT_ID,
      });
      const prepared = await repository.prepareRun({
        householdId: HOUSEHOLD_ID,
        inboundEventId: INBOUND_EVENT_ID,
        request: 'synthetic provider request',
        purpose: 'conversation_reply',
      });
      expect(prepared).toMatchObject({
        deduplicated: false,
        runId: RUN_ID,
        requestedOutboxEventId: OUTBOX_EVENT_ID,
        status: 'queued',
      });
      await expect(
        repository.prepareRun({
          householdId: HOUSEHOLD_ID,
          inboundEventId: INBOUND_EVENT_ID,
          request: 'synthetic provider request',
          purpose: 'conversation_reply',
        }),
      ).resolves.toMatchObject({ deduplicated: true, runId: RUN_ID });

      await client.query(
        `UPDATE outbox_events
         SET status = 'published', attempt_count = 1,
             published_at = clock_timestamp(), updated_at = clock_timestamp()
         WHERE household_id = $1 AND id = $2`,
        [HOUSEHOLD_ID, OUTBOX_EVENT_ID],
      );
      const claimant = new Client({ connectionString: liveDatabaseUrl });
      await claimant.connect();
      let claimed: ClaimGenerationRunResult | undefined;
      try {
        await claimant.query(`SET search_path TO ${quotedSchema}`);
        await Promise.all([
          client.query(`SET lock_timeout = '5s'`),
          claimant.query(`SET lock_timeout = '5s'`),
        ]);
        const claimantRepository = new PgGenerationRunRepository({
          transactionPort: new ClientHouseholdTransactionPort(claimant),
          fieldProtector: protector,
          idGenerator: () => ATTEMPT_ID,
        });
        const [deduplicated, concurrentClaim] = await Promise.all([
          repository.prepareRun({
            householdId: HOUSEHOLD_ID,
            inboundEventId: INBOUND_EVENT_ID,
            request: 'synthetic provider request',
            purpose: 'conversation_reply',
          }),
          claimantRepository.claimForCall({
            householdId: HOUSEHOLD_ID,
            outboxEventId: OUTBOX_EVENT_ID,
            workerId: 'generation.live-1',
            provider: {
              provider: 'openai-responses',
              model: 'gpt-5-mini',
              modelVersion: '2026-08-01',
              region: 'us-east-1',
              retentionMode: 'zero_data_retention',
            },
          }),
        ]);
        expect(deduplicated).toMatchObject({ deduplicated: true, runId: RUN_ID });
        claimed = concurrentClaim;
      } finally {
        await claimant.end();
      }
      expect(claimed?.kind).toBe('claimed');
      if (claimed?.kind !== 'claimed') throw new Error('Generation run was not claimed');
      expect(claimed.lease.request).toMatchObject({
        text: 'synthetic provider request',
        inboundEventId: INBOUND_EVENT_ID,
        sourceMessageId: MESSAGE_ID,
      });

      const transactionPort = new ClientHouseholdTransactionPort(client);
      const replyIds = [RESPONSE_MESSAGE_ID, RESPONSE_OUTBOUND_ID, DELIVERY_OUTBOX_ID];
      const replyWriter = new PgDeterministicReplyWriter({
        transactionPort,
        fieldProtector: protector,
        idGenerator: () => replyIds.shift() ?? DELIVERY_OUTBOX_ID,
      });
      let finalizedStatus: string | undefined;
      await expect(
        new IdempotentOutboxConsumer(transactionPort).consumeOnce(
          {
            householdId: HOUSEHOLD_ID,
            outboxEventId: OUTBOX_EVENT_ID,
            queueName: 'generation',
            eventName: 'agent.generation.requested.v1',
            consumerName: 'agent.generator.v1',
          },
          async (_event, transaction) => {
            const reply = await replyWriter.writeReplyInTransaction(transaction, {
              householdId: HOUSEHOLD_ID,
              inboundEventId: INBOUND_EVENT_ID,
              body: 'synthetic generated response',
              purpose: 'agent_generated',
            });
            const finalized = await repository.finalizeSucceededInTransaction(transaction, {
              fence: claimed.lease,
              response: 'synthetic generated response',
              responseOutboundMessageId: reply.outboundMessageId,
              metrics: {
                providerRequestId: 'req_live-1',
                inputTokens: 10,
                outputTokens: 5,
                cachedInputTokens: 0,
                latencyMs: 25,
                estimatedCostMicrounits: 1,
                costCurrency: 'USD',
              },
            });
            finalizedStatus = finalized.status;
          },
        ),
      ).resolves.toBe('processed');
      expect(finalizedStatus).toBe('succeeded');

      const stored = await client.query<{
        status: string;
        request_ciphertext: Buffer;
        response_ciphertext: Buffer;
        response_outbound_message_id: string;
        provider_name: string;
        provider_request_id: string;
        input_tokens: number;
        output_tokens: number;
      }>(
        `SELECT run.status, run.request_ciphertext, run.response_ciphertext,
                run.response_outbound_message_id,
                attempt.provider_name, attempt.provider_request_id,
                attempt.input_tokens, attempt.output_tokens
         FROM generation_runs AS run
         JOIN generation_attempts AS attempt
           ON attempt.household_id = run.household_id
          AND attempt.generation_run_id = run.id
         WHERE run.household_id = $1 AND run.id = $2`,
        [HOUSEHOLD_ID, RUN_ID],
      );
      expect(stored.rows[0]).toMatchObject({
        status: 'succeeded',
        provider_name: 'openai-responses',
        provider_request_id: 'req_live-1',
        response_outbound_message_id: RESPONSE_OUTBOUND_ID,
        input_tokens: 10,
        output_tokens: 5,
      });
      expect(
        stored.rows[0]?.request_ciphertext.includes(Buffer.from('synthetic provider request')),
      ).toBe(false);
      expect(
        stored.rows[0]?.response_ciphertext.includes(Buffer.from('synthetic generated response')),
      ).toBe(false);

      const downgradeFailure = await captureDatabaseError(client.query(generationDown));
      expect(downgradeFailure).toMatchObject({ code: '55000' });
      await client.query('ROLLBACK');
      await client.query('TRUNCATE generation_run_sources, generation_attempts, generation_runs');
      await client.query('ALTER TABLE generation_runs ENABLE ROW LEVEL SECURITY');
      const activeRlsDowngradeFailure = await captureDatabaseError(client.query(generationDown));
      expect(activeRlsDowngradeFailure).toMatchObject({ code: '55000' });
      await client.query('ROLLBACK');
      await client.query('ALTER TABLE generation_runs DISABLE ROW LEVEL SECURITY');
      await client.query(generationDown);
    } finally {
      await client.query('ROLLBACK');
      await client.query('SET search_path TO public');
      await client.query(`DROP SCHEMA IF EXISTS ${quotedSchema} CASCADE`);
      await client.end();
    }
  });
});

class ClientHouseholdTransactionPort implements HouseholdTransactionPort {
  constructor(private readonly client: Client) {}

  async withHouseholdTransaction<T>(
    householdId: string,
    operation: (client: Queryable) => Promise<T>,
    options: HouseholdTransactionOptions = {},
  ): Promise<T> {
    options.signal?.throwIfAborted();
    await this.client.query('BEGIN');
    try {
      await this.client.query(`SELECT set_config('app.household_id', $1, true)`, [householdId]);
      const result = await operation(this.client);
      options.signal?.throwIfAborted();
      await this.client.query('COMMIT');
      return result;
    } catch (error) {
      await this.client.query('ROLLBACK');
      throw error;
    }
  }
}

async function seedAuthorizedInbound(
  client: Client,
  protector: NodeAes256GcmFieldProtector,
): Promise<void> {
  await client.query(`INSERT INTO households (id) VALUES ($1)`, [HOUSEHOLD_ID]);
  await client.query(`INSERT INTO users (id) VALUES ($1)`, [MEMBER_ID]);
  await client.query(
    `INSERT INTO household_memberships
       (id, household_id, user_id, roles, status, relationship)
     VALUES ($1, $2, $3, ARRAY['family_steward'], 'active', 'father')`,
    [MEMBERSHIP_ID, HOUSEHOLD_ID, MEMBER_ID],
  );
  const accountCiphertext = await protector.protectString('synthetic-account', {
    purpose: 'channel-identity-account-id:v1',
    recordId: BINDING_ID,
    householdId: HOUSEHOLD_ID,
    memberId: MEMBER_ID,
    channel: 'mock_wechat',
    fieldName: 'accountId',
  });
  const externalUserCiphertext = await protector.protectString('synthetic-user', {
    purpose: 'channel-identity-external-user-id:v1',
    recordId: BINDING_ID,
    householdId: HOUSEHOLD_ID,
    memberId: MEMBER_ID,
    channel: 'mock_wechat',
    fieldName: 'externalUserId',
  });
  await client.query(
    `INSERT INTO channel_identities
       (id, household_id, user_id, channel, external_user_id_ciphertext,
        status, account_id_ciphertext, address_fingerprint)
     VALUES ($1, $2, $3, 'mock_wechat', $4, 'active', $5, $6)`,
    [
      BINDING_ID,
      HOUSEHOLD_ID,
      MEMBER_ID,
      Buffer.from(externalUserCiphertext),
      Buffer.from(accountCiphertext),
      'a'.repeat(64),
    ],
  );
  await client.query(
    `INSERT INTO conversations (id, household_id, member_id, channel, visibility)
     VALUES ($1, $2, $3, 'mock_wechat', 'member_private')`,
    [CONVERSATION_ID, HOUSEHOLD_ID, MEMBER_ID],
  );
  const bodyCiphertext = await protector.protectString('synthetic provider request', {
    purpose: INBOUND_MESSAGE_BODY_PROTECTION_PURPOSE,
    recordId: MESSAGE_ID,
    householdId: HOUSEHOLD_ID,
    memberId: MEMBER_ID,
    channel: 'mock_wechat',
    fieldName: 'body',
  });
  const normalizedCiphertext = await protector.protectString('synthetic provider request', {
    purpose: INBOUND_MESSAGE_NORMALIZED_BODY_PROTECTION_PURPOSE,
    recordId: MESSAGE_ID,
    householdId: HOUSEHOLD_ID,
    memberId: MEMBER_ID,
    channel: 'mock_wechat',
    fieldName: 'normalizedBody',
  });
  await client.query(
    `INSERT INTO messages
       (id, household_id, conversation_id, member_id, direction, kind,
        visibility, channel_identity_id, body_ciphertext, normalized_body_ciphertext)
     VALUES ($1, $2, $3, $4, 'inbound', 'text', 'member_private', $5, $6, $7)`,
    [
      MESSAGE_ID,
      HOUSEHOLD_ID,
      CONVERSATION_ID,
      MEMBER_ID,
      BINDING_ID,
      Buffer.from(bodyCiphertext),
      Buffer.from(normalizedCiphertext),
    ],
  );
  await client.query(
    `INSERT INTO inbound_events
       (id, household_id, message_id, channel, account_id, external_event_id,
        payload_hash, received_at, processing_status, adapter_id, adapter_version)
     VALUES ($1, $2, $3, 'mock_wechat', $4, $5, $6,
             clock_timestamp(), 'processing', 'mock_wechat', '1')`,
    [INBOUND_EVENT_ID, HOUSEHOLD_ID, MESSAGE_ID, 'b'.repeat(64), 'c'.repeat(64), 'd'.repeat(64)],
  );
}

async function migration(filename: string): Promise<string> {
  return readFile(new URL(`../migrations/${filename}`, import.meta.url), 'utf8');
}

async function captureDatabaseError(operation: Promise<unknown>): Promise<unknown> {
  try {
    await operation;
    return undefined;
  } catch (error) {
    return error;
  }
}
