import { createHash } from 'node:crypto';

import type { QueryResult, QueryResultRow } from 'pg';
import { describe, expect, it, vi } from 'vitest';

import {
  GENERATION_CONSUMER,
  GENERATION_QUEUE,
  GENERATION_REQUESTED_EVENT,
  GenerationRunLeaseConflictError,
  GenerationRunPersistenceError,
  GenerationRunValidationError,
  MissingFieldProtectorError,
  PgGenerationRunRepository,
  type FieldProtectionContext,
  type FieldProtector,
  type GenerationRunFence,
  type HouseholdTransactionOptions,
  type HouseholdTransactionPort,
  type Queryable,
} from './index.js';

const HOUSEHOLD_ID = '00000000-0000-7000-8000-000000000001';
const MEMBER_ID = '00000000-0000-7000-8000-000000000011';
const BINDING_ID = '00000000-0000-7000-8000-000000000021';
const CONVERSATION_ID = '00000000-0000-7000-8000-000000000031';
const MESSAGE_ID = '00000000-0000-7000-8000-000000000041';
const INBOUND_EVENT_ID = '00000000-0000-7000-8000-000000000051';
const RUN_ID = '00000000-0000-7000-8000-000000000061';
const OUTBOX_EVENT_ID = '00000000-0000-7000-8000-000000000062';
const ATTEMPT_ID = '00000000-0000-7000-8000-000000000063';
const RESPONSE_OUTBOUND_ID = '00000000-0000-7000-8000-000000000071';
const LEASE_TOKEN = 'c'.repeat(64);
const REQUEST = 'synthetic family question';

describe('PgGenerationRunRepository', () => {
  it('fails construction closed without field protection', () => {
    expect(
      () =>
        new PgGenerationRunRepository({
          transactionPort: new CapturingTransactionPort({ query: vi.fn() }),
        }),
    ).toThrow(MissingFieldProtectorError);
  });

  it('prepares the protected request, source manifest, and ID-only outbox atomically', async () => {
    const ids = [RUN_ID, OUTBOX_EVENT_ID];
    const protector = new FakeProtector();
    const queries: QueryCall[] = [];
    const transaction = scriptedQueryable(queries, (sql, values) => {
      if (sql.includes('FROM inbound_events') && sql.includes('FOR UPDATE')) {
        return rows([
          {
            id: INBOUND_EVENT_ID,
            household_id: HOUSEHOLD_ID,
            message_id: MESSAGE_ID,
            channel: 'mock_wechat',
            adapter_id: 'mock_wechat',
            adapter_version: '1',
            processing_status: 'processing',
          },
        ]);
      }
      if (sql.includes('FROM messages') && sql.includes('FOR UPDATE')) {
        return rows([
          {
            id: MESSAGE_ID,
            household_id: HOUSEHOLD_ID,
            conversation_id: CONVERSATION_ID,
            member_id: MEMBER_ID,
            channel_identity_id: BINDING_ID,
            direction: 'inbound',
            kind: 'text',
            visibility: 'member_private',
          },
        ]);
      }
      if (sql.includes('FROM household_memberships AS membership')) {
        return rows([{ status: 'active', version: 4, household_status: 'active' }]);
      }
      if (sql.includes('FROM channel_identities')) {
        return rows([{ status: 'active', version: 7, channel: 'mock_wechat' }]);
      }
      if (sql.includes('pg_advisory_xact_lock')) return rows([{}]);
      if (sql.includes('FROM generation_runs') && sql.includes('business_fingerprint')) {
        return rows([]);
      }
      if (sql.includes('INSERT INTO outbox_events')) {
        const payload = String(values[8]);
        expect(JSON.parse(payload)).toEqual({ generationRunId: RUN_ID });
        expect(values[9]).toBe(5);
        return rows([
          {
            id: values[0],
            household_id: values[1],
            queue_name: values[2],
            event_name: values[3],
            aggregate_type: values[4],
            aggregate_id: values[5],
            idempotency_key: values[6],
            payload_fingerprint: values[7],
            status: 'pending',
            attempt_count: 0,
            max_attempts: values[9],
            available_at: values[10],
            created_at: new Date('2026-08-24T00:00:00.000Z'),
          },
        ]);
      }
      if (sql.includes('INSERT INTO generation_runs')) {
        expect(values[16]).toEqual(Buffer.from('protected:synthetic family question'));
        return rows([
          {
            id: RUN_ID,
            household_id: HOUSEHOLD_ID,
            source_inbound_event_id: INBOUND_EVENT_ID,
            source_message_id: MESSAGE_ID,
            conversation_id: CONVERSATION_ID,
            member_id: MEMBER_ID,
            binding_id: BINDING_ID,
            requested_outbox_event_id: OUTBOX_EVENT_ID,
            membership_version: 4,
            binding_version: 7,
            purpose: 'conversation_reply',
            business_fingerprint: 'a'.repeat(64),
            request_fingerprint: 'b'.repeat(64),
            status: 'queued',
            max_attempts: 1,
          },
        ]);
      }
      if (sql.includes('INSERT INTO generation_run_sources')) return affected(1);
      throw new Error(`Unexpected SQL: ${sql}`);
    });
    const repository = new PgGenerationRunRepository({
      transactionPort: new CapturingTransactionPort(transaction),
      fieldProtector: protector,
      idGenerator: () => ids.shift() ?? ATTEMPT_ID,
    });

    await expect(
      repository.prepareRunInTransaction(transaction, {
        householdId: HOUSEHOLD_ID,
        inboundEventId: INBOUND_EVENT_ID,
        request: REQUEST,
        purpose: 'conversation_reply',
        maxAttempts: 1,
      }),
    ).resolves.toEqual({
      deduplicated: false,
      householdId: HOUSEHOLD_ID,
      runId: RUN_ID,
      requestedOutboxEventId: OUTBOX_EVENT_ID,
      status: 'queued',
    });

    const outboxCall = queries.find(({ sql }) => sql.includes('INSERT INTO outbox_events'));
    expect(outboxCall?.values.slice(1, 6)).toEqual([
      HOUSEHOLD_ID,
      GENERATION_QUEUE,
      GENERATION_REQUESTED_EVENT,
      'generation_run',
      RUN_ID,
    ]);
    expect(queries.findIndex(({ sql }) => sql.includes('INSERT INTO outbox_events'))).toBeLessThan(
      queries.findIndex(({ sql }) => sql.includes('INSERT INTO generation_runs')),
    );
    expect(protector.protected[0]?.context).toMatchObject({
      purpose: 'generation-request:v1',
      recordId: RUN_ID,
      householdId: HOUSEHOLD_ID,
      memberId: MEMBER_ID,
      fieldName: 'request',
    });
  });

  it('deduplicates with the claim-compatible outbox-run-membership-binding lock order', async () => {
    const queries: QueryCall[] = [];
    const transaction = scriptedQueryable(queries, (sql) => {
      if (sql.includes('pg_advisory_xact_lock')) return rows([{}]);
      if (
        sql.includes('FROM generation_runs') &&
        sql.includes('business_fingerprint') &&
        !sql.includes('is_ready')
      ) {
        return rows([runRow()]);
      }
      if (sql.includes('FROM outbox_events') && sql.includes('FOR UPDATE')) {
        return rows([outboxRow()]);
      }
      if (sql.includes('FROM generation_runs') && sql.includes('is_ready')) {
        return rows([runRow()]);
      }
      if (sql.includes('FROM household_memberships AS membership')) {
        return rows([{ status: 'active', version: 4, household_status: 'active' }]);
      }
      if (sql.includes('FROM channel_identities')) {
        return rows([{ status: 'active', version: 7, channel: 'mock_wechat' }]);
      }
      if (sql.includes('FROM inbound_events') || sql.includes('FROM messages')) {
        throw new Error('Existing generation dedupe must not invert source/run lock order');
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    });
    const idGenerator = vi.fn();
    const repository = new PgGenerationRunRepository({
      transactionPort: new CapturingTransactionPort(transaction),
      fieldProtector: new FakeProtector(),
      idGenerator,
    });

    await expect(
      repository.prepareRunInTransaction(transaction, {
        householdId: HOUSEHOLD_ID,
        inboundEventId: INBOUND_EVENT_ID,
        request: REQUEST,
        purpose: 'conversation_reply',
      }),
    ).resolves.toMatchObject({ deduplicated: true, runId: RUN_ID });

    expect(idGenerator).not.toHaveBeenCalled();
    expect(
      queries
        .filter(({ sql }) => sql.includes('FOR UPDATE'))
        .map(({ sql }) => {
          if (sql.includes('outbox_events')) return 'outbox';
          if (sql.includes('generation_runs')) return 'run';
          if (sql.includes('household_memberships')) return 'membership';
          if (sql.includes('channel_identities')) return 'binding';
          return 'unknown';
        }),
    ).toEqual(['outbox', 'run', 'membership', 'binding']);
  });

  it('claims from the exact PostgreSQL outbox route and locks outbox before run and authority', async () => {
    const protector = new FakeProtector();
    const queries: QueryCall[] = [];
    const transaction = scriptedQueryable(queries, (sql) => {
      if (sql.includes('FROM outbox_events') && sql.includes('FOR UPDATE')) {
        return rows([outboxRow()]);
      }
      if (sql.includes('FROM generation_runs') && sql.includes('is_ready')) {
        return rows([runRow({ status: 'queued', is_ready: true })]);
      }
      if (sql.includes('FROM outbox_consumptions')) {
        return rows([{ exists: false }]);
      }
      if (sql.includes('FROM household_memberships AS membership')) {
        return rows([{ status: 'active', version: 4, household_status: 'active' }]);
      }
      if (sql.includes('FROM channel_identities')) {
        return rows([{ status: 'active', version: 7, channel: 'mock_wechat' }]);
      }
      if (sql.includes('UPDATE generation_runs')) {
        return rows([
          {
            attempt_count: 1,
            max_attempts: 3,
            version: 2,
            lease_owner: 'generation.worker-1',
            lease_token: LEASE_TOKEN,
            lease_expires_at: new Date('2026-08-24T00:01:00.000Z'),
          },
        ]);
      }
      if (sql.includes('INSERT INTO generation_attempts')) {
        return rows([{ id: ATTEMPT_ID, started_at: new Date('2026-08-24T00:00:00.000Z') }]);
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    });
    const transactions = new CapturingTransactionPort(transaction);
    const repository = new PgGenerationRunRepository({
      transactionPort: transactions,
      fieldProtector: protector,
      idGenerator: () => ATTEMPT_ID,
    });

    const result = await repository.claimForCall({
      householdId: HOUSEHOLD_ID,
      outboxEventId: OUTBOX_EVENT_ID,
      workerId: 'generation.worker-1',
      provider: {
        provider: 'openai-responses',
        model: 'gpt-5-mini',
        modelVersion: '2026-08-01',
        region: 'us-east-1',
        retentionMode: 'zero_data_retention',
      },
    });

    expect(result).toEqual({
      kind: 'claimed',
      lease: {
        householdId: HOUSEHOLD_ID,
        runId: RUN_ID,
        outboxEventId: OUTBOX_EVENT_ID,
        attemptId: ATTEMPT_ID,
        attemptNumber: 1,
        rowVersion: 2,
        leaseOwner: 'generation.worker-1',
        leaseToken: LEASE_TOKEN,
        request: {
          text: REQUEST,
          purpose: 'conversation_reply',
          inboundEventId: INBOUND_EVENT_ID,
          sourceMessageId: MESSAGE_ID,
          conversationId: CONVERSATION_ID,
          memberId: MEMBER_ID,
          bindingId: BINDING_ID,
          membershipVersion: 4,
          bindingVersion: 7,
          channel: 'mock_wechat',
        },
        provider: {
          provider: 'openai-responses',
          model: 'gpt-5-mini',
          modelVersion: '2026-08-01',
          region: 'us-east-1',
          retentionMode: 'zero_data_retention',
        },
        maxAttempts: 3,
        leasedUntil: '2026-08-24T00:01:00.000Z',
      },
    });
    const lockOrder = queries
      .filter(({ sql }) => sql.includes('FOR UPDATE'))
      .map(({ sql }) => {
        if (sql.includes('outbox_events')) return 'outbox';
        if (sql.includes('generation_runs')) return 'run';
        if (sql.includes('household_memberships')) return 'membership';
        if (sql.includes('channel_identities')) return 'binding';
        return 'unknown';
      });
    expect(lockOrder).toEqual(['outbox', 'run', 'membership', 'binding']);
    expect(queries.find(({ sql }) => sql.includes('FROM outbox_consumptions'))?.values[2]).toBe(
      GENERATION_CONSUMER,
    );
    const attemptInsert = queries.find(({ sql }) =>
      sql.includes('INSERT INTO generation_attempts'),
    );
    expect(attemptInsert?.values.slice(4)).toEqual([
      'openai-responses',
      'gpt-5-mini',
      '2026-08-01',
      'us-east-1',
      'zero_data_retention',
    ]);
    expect(protector.revealed[0]?.context.relatedRecordIds).toEqual([
      INBOUND_EVENT_ID,
      MESSAGE_ID,
      CONVERSATION_ID,
      BINDING_ID,
    ]);
  });

  it('turns an exact expired calling lease into call_uncertain during redelivery claim', async () => {
    const queries: QueryCall[] = [];
    const transaction = scriptedQueryable(queries, (sql) => {
      if (sql.includes('FROM outbox_events') && sql.includes('FOR UPDATE')) {
        return rows([outboxRow()]);
      }
      if (sql.includes('FROM generation_runs') && sql.includes('lease_expired')) {
        return rows([
          runRow({
            status: 'calling',
            attempt_count: 1,
            version: 2,
            lease_owner: 'generation.dead-worker',
            lease_token: LEASE_TOKEN,
            lease_expires_at: new Date('2026-08-23T23:59:00.000Z'),
            lease_expired: true,
          }),
        ]);
      }
      if (sql.includes('FROM outbox_consumptions')) return rows([{ exists: false }]);
      if (sql.includes('UPDATE generation_attempts')) return rows([{ id: ATTEMPT_ID }]);
      if (sql.includes('UPDATE generation_runs')) {
        return rows([{ status: 'call_uncertain', attempt_count: 1, version: 3 }]);
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    });
    const repository = new PgGenerationRunRepository({
      transactionPort: new CapturingTransactionPort(transaction),
      fieldProtector: new FakeProtector(),
    });

    await expect(
      repository.claimForCall({
        householdId: HOUSEHOLD_ID,
        outboxEventId: OUTBOX_EVENT_ID,
        workerId: 'generation.worker-2',
        provider: {
          provider: 'openai-responses',
          model: 'gpt-5.4-mini-2026-03-17',
          modelVersion: 'gpt-5.4-mini-2026-03-17',
          region: 'openai-default',
          retentionMode: 'provider_default',
        },
      }),
    ).resolves.toEqual({
      kind: 'terminal',
      householdId: HOUSEHOLD_ID,
      runId: RUN_ID,
      outboxEventId: OUTBOX_EVENT_ID,
      inboundEventId: INBOUND_EVENT_ID,
      rowVersion: 3,
      status: 'call_uncertain',
    });

    expect(queries.some(({ sql }) => sql.includes('FROM household_memberships'))).toBe(false);
    expect(queries.some(({ sql }) => sql.includes('INSERT INTO generation_attempts'))).toBe(false);
    expect(queries.find(({ sql }) => sql.includes('UPDATE generation_attempts'))?.sql).toContain(
      "error_code = 'GENERATION_CALL_OUTCOME_UNKNOWN'",
    );
  });

  it('keeps an unexpired calling lease fenced from a redelivery claimant', async () => {
    const queries: QueryCall[] = [];
    const transaction = scriptedQueryable(queries, (sql) => {
      if (sql.includes('FROM outbox_events') && sql.includes('FOR UPDATE')) {
        return rows([outboxRow()]);
      }
      if (sql.includes('FROM generation_runs') && sql.includes('lease_expired')) {
        return rows([
          runRow({
            status: 'calling',
            attempt_count: 1,
            version: 2,
            lease_owner: 'generation.active-worker',
            lease_token: LEASE_TOKEN,
            lease_expires_at: new Date('2026-08-24T00:05:00.000Z'),
            lease_expired: false,
          }),
        ]);
      }
      if (sql.includes('FROM outbox_consumptions')) return rows([{ exists: false }]);
      throw new Error(`Unexpected SQL: ${sql}`);
    });
    const repository = new PgGenerationRunRepository({
      transactionPort: new CapturingTransactionPort(transaction),
      fieldProtector: new FakeProtector(),
    });

    await expect(
      repository.claimForCall({
        householdId: HOUSEHOLD_ID,
        outboxEventId: OUTBOX_EVENT_ID,
        workerId: 'generation.worker-2',
        provider: {
          provider: 'openai-responses',
          model: 'gpt-5.4-mini-2026-03-17',
          modelVersion: 'gpt-5.4-mini-2026-03-17',
          region: 'openai-default',
          retentionMode: 'provider_default',
        },
      }),
    ).rejects.toBeInstanceOf(GenerationRunLeaseConflictError);
    expect(queries.some(({ sql }) => sql.includes('UPDATE generation_attempts'))).toBe(false);
  });

  it('finalizes a local fallback with encrypted output, fixed reason, metrics, and full CAS fence', async () => {
    const protector = new FakeProtector();
    const queries: QueryCall[] = [];
    const transaction = scriptedQueryable(queries, (sql, values) => {
      if (sql.includes('FROM outbox_events') && sql.includes('FOR UPDATE')) {
        return rows([outboxRow()]);
      }
      if (sql.includes('FROM generation_runs') && sql.includes('lease_valid')) {
        return rows([
          runRow({
            status: 'calling',
            attempt_count: 1,
            version: 2,
            lease_owner: 'generation.worker-1',
            lease_token: LEASE_TOKEN,
            lease_expires_at: new Date('2026-08-24T00:01:00.000Z'),
            lease_valid: true,
          }),
        ]);
      }
      if (sql.includes('FROM household_memberships AS membership')) {
        return rows([{ status: 'active', version: 4, household_status: 'active' }]);
      }
      if (sql.includes('FROM channel_identities')) {
        return rows([{ status: 'active', version: 7, channel: 'mock_wechat' }]);
      }
      if (sql.includes('FROM outbox_consumptions')) return rows([{ exists: true }]);
      if (sql.includes('FROM outbound_messages')) {
        return rows([responseOutboundRow()]);
      }
      if (sql.includes('FROM generation_attempts')) {
        return rows([{ id: ATTEMPT_ID, attempt_number: 1, status: 'calling' }]);
      }
      if (sql.includes('UPDATE generation_attempts')) {
        expect(values.slice(1)).toEqual([
          'permanent_failure',
          'req_synthetic-1',
          20,
          6,
          2,
          450,
          15,
          'USD',
          'GENERATION_OUTPUT_INVALID',
          1,
        ]);
        return affected(1);
      }
      if (sql.includes('UPDATE generation_runs')) {
        expect(values.slice(0, 8)).toEqual([
          HOUSEHOLD_ID,
          RUN_ID,
          OUTBOX_EVENT_ID,
          2,
          1,
          'generation.worker-1',
          LEASE_TOKEN,
          'fallback_completed',
        ]);
        expect(values[8]).toEqual(Buffer.from('protected:local unavailable reply'));
        expect(values[9]).toBe(RESPONSE_OUTBOUND_ID);
        expect(values[11]).toBe('GENERATION_OUTPUT_INVALID');
        return rows([{ status: 'fallback_completed', attempt_count: 1, version: 3 }]);
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    });
    const repository = new PgGenerationRunRepository({
      transactionPort: new CapturingTransactionPort(transaction),
      fieldProtector: protector,
    });

    await expect(
      repository.finalizeSucceededInTransaction(transaction, {
        fence: fence(),
        response: 'local unavailable reply',
        responseOutboundMessageId: RESPONSE_OUTBOUND_ID,
        completionKind: 'fallback',
        fallbackReasonCode: 'GENERATION_OUTPUT_INVALID',
        metrics: {
          providerRequestId: 'req_synthetic-1',
          inputTokens: 20,
          outputTokens: 6,
          cachedInputTokens: 2,
          latencyMs: 450,
          estimatedCostMicrounits: 15,
          costCurrency: 'USD',
        },
      }),
    ).resolves.toEqual({
      runId: RUN_ID,
      status: 'fallback_completed',
      attemptNumber: 1,
      rowVersion: 3,
    });

    const allValues = queries.flatMap(({ values }) => values);
    expect(allValues).not.toContain('local unavailable reply');
    const runUpdate = queries.find(({ sql }) => sql.includes('UPDATE generation_runs'));
    expect(runUpdate?.sql).toContain('version = $4');
    expect(runUpdate?.sql).toContain('attempt_count = $5');
    expect(runUpdate?.sql).toContain('lease_owner = $6');
    expect(runUpdate?.sql).toContain('lease_token = $7');
    expect(runUpdate?.sql).toContain('lease_expires_at > clock_timestamp()');
  });

  it('never retries an expired in-flight provider outcome and forwards AbortSignal', async () => {
    const signal = new AbortController().signal;
    const queries: QueryCall[] = [];
    const transaction = scriptedQueryable(queries, (sql) => {
      expect(sql).toContain("SET status = 'call_uncertain'");
      expect(sql).toContain('lease_expires_at <= clock_timestamp()');
      expect(sql).toContain("error_code = 'GENERATION_CALL_OUTCOME_UNKNOWN'");
      expect(sql).not.toContain("SET status = 'retry_wait'");
      return rows([{ recovered_count: '2' }]);
    });
    const transactions = new CapturingTransactionPort(transaction);
    const repository = new PgGenerationRunRepository({
      transactionPort: transactions,
      fieldProtector: new FakeProtector(),
    });

    await expect(repository.recoverExpiredCalling(HOUSEHOLD_ID, 20, signal)).resolves.toEqual({
      callUncertain: 2,
    });
    expect(transactions.households).toEqual([HOUSEHOLD_ID]);
    expect(transactions.signals).toEqual([signal]);
  });

  it('atomically attaches an exact outbound fallback to an already-terminal replay', async () => {
    const queries: QueryCall[] = [];
    const transaction = scriptedQueryable(queries, (sql, values) => {
      if (sql.includes('FROM outbox_events')) return rows([outboxRow()]);
      if (sql.includes('FROM generation_runs') && sql.includes('is_ready')) {
        return rows([
          runRow({
            status: 'call_uncertain',
            attempt_count: 1,
            version: 3,
            response_outbound_message_id: null,
          }),
        ]);
      }
      if (sql.includes('FROM outbox_consumptions')) return rows([{ exists: true }]);
      if (sql.includes('FROM household_memberships')) {
        return rows([{ status: 'active', version: 4, household_status: 'active' }]);
      }
      if (sql.includes('FROM channel_identities')) {
        return rows([{ status: 'active', version: 7, channel: 'mock_wechat' }]);
      }
      if (sql.includes('FROM outbound_messages')) return rows([responseOutboundRow()]);
      if (sql.includes('UPDATE generation_runs')) {
        expect(values).toEqual([
          HOUSEHOLD_ID,
          RUN_ID,
          OUTBOX_EVENT_ID,
          3,
          RESPONSE_OUTBOUND_ID,
          'call_uncertain',
        ]);
        return rows([{ status: 'call_uncertain', attempt_count: 1, version: 4 }]);
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    });
    const repository = new PgGenerationRunRepository({
      transactionPort: new CapturingTransactionPort(transaction),
      fieldProtector: new FakeProtector(),
    });

    await expect(
      repository.attachTerminalFallbackInTransaction(transaction, {
        householdId: HOUSEHOLD_ID,
        runId: RUN_ID,
        outboxEventId: OUTBOX_EVENT_ID,
        inboundEventId: INBOUND_EVENT_ID,
        expectedStatus: 'call_uncertain',
        fallbackResponse: 'local unavailable reply',
        responseOutboundMessageId: RESPONSE_OUTBOUND_ID,
      }),
    ).resolves.toEqual({
      runId: RUN_ID,
      status: 'call_uncertain',
      attemptNumber: 1,
      rowVersion: 4,
    });
    const outboundLock = queries.find(({ sql }) => sql.includes('FROM outbound_messages'));
    expect(outboundLock?.sql).toContain('FOR UPDATE');
    expect(outboundLock?.values).toEqual([HOUSEHOLD_ID, RESPONSE_OUTBOUND_ID]);
  });

  it('rejects non-descriptor provider names and stale fences before SQL', async () => {
    const query = vi.fn();
    const repository = new PgGenerationRunRepository({
      transactionPort: new CapturingTransactionPort({ query }),
      fieldProtector: new FakeProtector(),
    });
    await expect(
      repository.claimForCall({
        householdId: HOUSEHOLD_ID,
        outboxEventId: OUTBOX_EVENT_ID,
        workerId: 'generation.worker-1',
        provider: {
          provider: 'openai' as 'openai-responses',
          model: 'gpt-5-mini',
          modelVersion: '2026-08-01',
          region: 'us-east-1',
          retentionMode: 'zero_data_retention',
        },
      }),
    ).rejects.toBeInstanceOf(GenerationRunValidationError);

    await expect(
      repository.recordCallUncertainInTransaction(
        { query },
        {
          fence: { ...fence(), leaseToken: 'stale' },
          errorCode: 'GENERATION_CALL_OUTCOME_UNKNOWN',
          fallbackResponse: 'local unavailable reply',
          responseOutboundMessageId: RESPONSE_OUTBOUND_ID,
          metrics: {},
        },
      ),
    ).rejects.toBeInstanceOf(GenerationRunValidationError);
    expect(query).not.toHaveBeenCalled();
  });

  it('returns a fixed lease conflict when the ready row loses its CAS update', async () => {
    const transaction = scriptedQueryable([], (sql) => {
      if (sql.includes('FROM outbox_events')) return rows([outboxRow()]);
      if (sql.includes('FROM generation_runs')) return rows([runRow({ is_ready: true })]);
      if (sql.includes('FROM outbox_consumptions')) return rows([{ exists: false }]);
      if (sql.includes('FROM household_memberships')) {
        return rows([{ status: 'active', version: 4, household_status: 'active' }]);
      }
      if (sql.includes('FROM channel_identities')) {
        return rows([{ status: 'active', version: 7, channel: 'mock_wechat' }]);
      }
      if (sql.includes('UPDATE generation_runs')) return rows([]);
      throw new Error(`Unexpected SQL: ${sql}`);
    });
    const repository = new PgGenerationRunRepository({
      transactionPort: new CapturingTransactionPort(transaction),
      fieldProtector: new FakeProtector(),
      idGenerator: () => ATTEMPT_ID,
    });

    await expect(
      repository.claimForCall({
        householdId: HOUSEHOLD_ID,
        outboxEventId: OUTBOX_EVENT_ID,
        workerId: 'generation.worker-1',
        provider: {
          provider: 'mock',
          model: 'deterministic',
          modelVersion: '1',
          region: 'local',
          retentionMode: 'provider_default',
        },
      }),
    ).rejects.toBeInstanceOf(GenerationRunLeaseConflictError);
  });

  it('rejects a completed run whose outbound response and receipt were not atomic', async () => {
    const transaction = scriptedQueryable([], (sql) => {
      if (sql.includes('FROM outbox_events')) return rows([outboxRow()]);
      if (sql.includes('FROM generation_runs')) {
        return rows([
          runRow({
            status: 'succeeded',
            attempt_count: 1,
            version: 3,
            response_outbound_message_id: RESPONSE_OUTBOUND_ID,
          }),
        ]);
      }
      if (sql.includes('FROM outbox_consumptions')) return rows([{ exists: false }]);
      throw new Error(`Unexpected SQL: ${sql}`);
    });
    const repository = new PgGenerationRunRepository({
      transactionPort: new CapturingTransactionPort(transaction),
      fieldProtector: new FakeProtector(),
    });

    await expect(
      repository.claimForCall({
        householdId: HOUSEHOLD_ID,
        outboxEventId: OUTBOX_EVENT_ID,
        workerId: 'generation.worker-1',
        provider: {
          provider: 'mock',
          model: 'deterministic',
          modelVersion: '1',
          region: 'local',
          retentionMode: 'provider_default',
        },
      }),
    ).rejects.toBeInstanceOf(GenerationRunPersistenceError);
  });
});

interface QueryCall {
  readonly sql: string;
  readonly values: readonly unknown[];
}

function scriptedQueryable(
  calls: QueryCall[],
  execute: (sql: string, values: readonly unknown[]) => QueryResult<QueryResultRow>,
): Queryable {
  return {
    async query<R extends QueryResultRow = QueryResultRow>(
      sql: string,
      values: readonly unknown[] = [],
    ): Promise<QueryResult<R>> {
      calls.push({ sql, values });
      return execute(sql, values) as QueryResult<R>;
    },
  };
}

class CapturingTransactionPort implements HouseholdTransactionPort {
  readonly households: string[] = [];
  readonly signals: (AbortSignal | undefined)[] = [];

  constructor(private readonly transaction: Queryable) {}

  async withHouseholdTransaction<T>(
    householdId: string,
    operation: (client: Queryable) => Promise<T>,
    options: HouseholdTransactionOptions = {},
  ): Promise<T> {
    this.households.push(householdId);
    this.signals.push(options.signal);
    options.signal?.throwIfAborted();
    return operation(this.transaction);
  }
}

class FakeProtector implements FieldProtector {
  readonly protected: { plaintext: string; context: FieldProtectionContext }[] = [];
  readonly revealed: { ciphertext: Uint8Array; context: FieldProtectionContext }[] = [];

  async protectString(plaintext: string, context: FieldProtectionContext): Promise<Uint8Array> {
    this.protected.push({ plaintext, context });
    return Buffer.from(`protected:${plaintext}`);
  }

  async revealString(ciphertext: Uint8Array, context: FieldProtectionContext): Promise<string> {
    this.revealed.push({ ciphertext, context });
    return REQUEST;
  }

  async keyedFingerprint(_plaintext: string, purpose: string): Promise<string> {
    return purpose.includes('business') ? 'a'.repeat(64) : 'b'.repeat(64);
  }
}

function outboxRow(): QueryResultRow {
  const payload = { generationRunId: RUN_ID };
  return {
    id: OUTBOX_EVENT_ID,
    household_id: HOUSEHOLD_ID,
    queue_name: GENERATION_QUEUE,
    event_name: GENERATION_REQUESTED_EVENT,
    aggregate_type: 'generation_run',
    aggregate_id: RUN_ID,
    payload,
    payload_fingerprint: createHash('sha256').update(JSON.stringify(payload)).digest('hex'),
    status: 'published',
  };
}

function runRow(overrides: QueryResultRow = {}): QueryResultRow {
  return {
    id: RUN_ID,
    household_id: HOUSEHOLD_ID,
    source_inbound_event_id: INBOUND_EVENT_ID,
    source_message_id: MESSAGE_ID,
    conversation_id: CONVERSATION_ID,
    member_id: MEMBER_ID,
    binding_id: BINDING_ID,
    requested_outbox_event_id: OUTBOX_EVENT_ID,
    channel: 'mock_wechat',
    adapter_id: 'mock_wechat',
    adapter_version: '1',
    membership_version: 4,
    binding_version: 7,
    purpose: 'conversation_reply',
    business_fingerprint: 'a'.repeat(64),
    request_fingerprint: 'b'.repeat(64),
    request_ciphertext: Buffer.from('protected:synthetic family question'),
    status: 'queued',
    attempt_count: 0,
    max_attempts: 3,
    version: 1,
    is_ready: false,
    lease_owner: null,
    lease_token: null,
    lease_expires_at: null,
    response_outbound_message_id: null,
    ...overrides,
  };
}

function responseOutboundRow(): QueryResultRow {
  return {
    id: RESPONSE_OUTBOUND_ID,
    source_inbound_event_id: INBOUND_EVENT_ID,
    source_inbound_message_id: MESSAGE_ID,
    member_id: MEMBER_ID,
    binding_id: BINDING_ID,
    channel: 'mock_wechat',
    adapter_id: 'mock_wechat',
    adapter_version: '1',
    content_fingerprint: 'b'.repeat(64),
    status: 'pending',
  };
}

function fence(): GenerationRunFence {
  return Object.freeze({
    householdId: HOUSEHOLD_ID,
    runId: RUN_ID,
    outboxEventId: OUTBOX_EVENT_ID,
    attemptId: ATTEMPT_ID,
    attemptNumber: 1,
    rowVersion: 2,
    leaseOwner: 'generation.worker-1',
    leaseToken: LEASE_TOKEN,
  });
}

function rows<R extends QueryResultRow>(values: R[]): QueryResult<R> {
  return {
    command: 'SELECT',
    rowCount: values.length,
    oid: 0,
    fields: [],
    rows: values,
  };
}

function affected(rowCount: number): QueryResult<QueryResultRow> {
  return {
    command: 'UPDATE',
    rowCount,
    oid: 0,
    fields: [],
    rows: [],
  };
}
