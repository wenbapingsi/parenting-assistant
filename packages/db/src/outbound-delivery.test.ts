import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import type { ChannelIdentityBinding, HouseholdRecord } from '@parenting-assistant/domain';
import { Client, type QueryResult, type QueryResultRow } from 'pg';
import { describe, expect, it } from 'vitest';

import {
  INBOUND_MESSAGE_BODY_PROTECTION_PURPOSE,
  INBOUND_MESSAGE_NORMALIZED_BODY_PROTECTION_PURPOSE,
  CHANNEL_IDENTITY_ADDRESS_FINGERPRINT_PURPOSE,
  NodeAes256GcmFieldProtector,
  ONBOARDING_ACCOUNT_PROTECTION_PURPOSE,
  ONBOARDING_EXTERNAL_USER_PROTECTION_PURPOSE,
  OUTBOUND_REPLY_BODY_PROTECTION_PURPOSE,
  OUTBOUND_TARGET_ACCOUNT_PROTECTION_PURPOSE,
  OUTBOUND_TARGET_EXTERNAL_USER_PROTECTION_PURPOSE,
  OutboundDeliveryBusinessConflictError,
  OutboundDeliveryValidationError,
  PgDeterministicReplyWriter,
  PgHouseholdGovernanceRepository,
  PgOnboardingDeliveryRepository,
  PgOutboundDeliveryRepository,
  type FieldProtectionContext,
  type HouseholdTransactionOptions,
  type HouseholdTransactionPort,
  type OutboundDeliveryLease,
  type OutboundDeliveryLocator,
  type Queryable,
  type TransactionPort,
  canonicalizeChannelIdentityAddress,
} from './index.js';

const NOW = new Date('2026-08-14T08:00:00.000Z');
const HOUSEHOLD_ID = '00000000-0000-7000-8000-000000000001';
const OTHER_HOUSEHOLD_ID = '00000000-0000-7000-8000-000000000021';
const MEMBER_ID = '00000000-0000-7000-8000-000000000002';
const BINDING_ID = '00000000-0000-7000-8000-000000000003';
const CONVERSATION_ID = '00000000-0000-7000-8000-000000000004';
const INBOUND_MESSAGE_ID = '00000000-0000-7000-8000-000000000005';
const INBOUND_EVENT_ID = '00000000-0000-7000-8000-000000000006';
const RESPONSE_MESSAGE_ID = '00000000-0000-7000-8000-000000000011';
const OUTBOUND_MESSAGE_ID = '00000000-0000-7000-8000-000000000012';
const DELIVERY_OUTBOX_ID = '00000000-0000-7000-8000-000000000013';
const ATTEMPT_ID = '00000000-0000-7000-8000-000000000014';
const NEXT_OUTBOX_ID = '00000000-0000-7000-8000-000000000015';
const ONBOARDING_ID = '00000000-0000-7000-8000-000000000016';
const LEASE_TOKEN = 'a'.repeat(64);
const CONSUMER = 'outbound-delivery';

describe('durable deterministic reply writer', () => {
  it('locks authority and writes response, ledger, and ID-only delivery outbox together', async () => {
    const protector = protectorForTest();
    const source = await sourceRows(protector);
    const db = new SequenceQueryable([
      step('FROM inbound_events', [source.event]),
      step('FROM messages', [source.message]),
      step('FROM household_memberships AS membership', [source.membership]),
      step('FROM channel_identities', [source.binding]),
      step('pg_advisory_xact_lock', [{}]),
      step('FROM outbound_messages', []),
      step('INSERT INTO messages'),
      step('INSERT INTO outbox_events'),
      step('INSERT INTO outbound_messages'),
      step('UPDATE inbound_events'),
    ]);
    const transactions = new DirectHouseholdTransactionPort(db);
    const writer = replyWriter(
      db,
      protector,
      [RESPONSE_MESSAGE_ID, OUTBOUND_MESSAGE_ID, DELIVERY_OUTBOX_ID],
      transactions,
    );

    await expect(
      writer.writeReply({
        householdId: HOUSEHOLD_ID,
        inboundEventId: INBOUND_EVENT_ID,
        body: '这是合成回复',
        purpose: 'conversation_reply',
      }),
    ).resolves.toEqual({
      deduplicated: false,
      inboundEventId: INBOUND_EVENT_ID,
      responseMessageId: RESPONSE_MESSAGE_ID,
      outboundMessageId: OUTBOUND_MESSAGE_ID,
      deliveryOutboxEventId: DELIVERY_OUTBOX_ID,
      status: 'pending',
    });

    expect(transactions.scopes).toEqual([HOUSEHOLD_ID]);
    expect(transactions.transactionEvents[0]?.slice(0, 2)).toEqual([
      `scope:${HOUSEHOLD_ID}`,
      'query',
    ]);

    const responseWrite = db.requiredCall('INSERT INTO messages');
    expect(responseWrite.values[5]).toBeInstanceOf(Uint8Array);
    expect(JSON.stringify(responseWrite.values)).not.toContain('这是合成回复');

    const outboxWrite = db.requiredCall('INSERT INTO outbox_events');
    expect(outboxWrite.values[2]).toBe('delivery');
    expect(outboxWrite.values[3]).toBe('outbound.message.requested.v1');
    expect(JSON.parse(String(outboxWrite.values[7]))).toEqual({
      outboundMessageId: OUTBOUND_MESSAGE_ID,
    });

    const ledgerWrite = db.requiredCall('INSERT INTO outbound_messages');
    expect(ledgerWrite.text).not.toContain('payload_ciphertext');
    expect(ledgerWrite.values[7]).toBe(DELIVERY_OUTBOX_ID);
    expect(ledgerWrite.values[9]).toBe('mock_wechat');
    expect(ledgerWrite.values[10]).toBe('1');
    expect(ledgerWrite.values[16]).toBeInstanceOf(Uint8Array);
    expect(ledgerWrite.values[17]).toBeInstanceOf(Uint8Array);
  });

  it('rejects the same deterministic business key with changed reply content', async () => {
    const protector = protectorForTest();
    const source = await sourceRows(protector);
    const expectedBusiness = await protector.keyedFingerprint(
      JSON.stringify([HOUSEHOLD_ID, INBOUND_EVENT_ID, BINDING_ID, 'conversation_reply', 'text']),
      'outbound-delivery-business-key:v1',
    );
    const differentContent = await protector.keyedFingerprint(
      JSON.stringify(['text', '以前的回复']),
      'outbound-delivery-content:v1',
    );
    const db = new SequenceQueryable([
      step('FROM inbound_events', [source.event]),
      step('FROM messages', [source.message]),
      step('FROM household_memberships AS membership', [source.membership]),
      step('FROM channel_identities', [source.binding]),
      step('pg_advisory_xact_lock', [{}]),
      step('FROM outbound_messages', [
        {
          id: OUTBOUND_MESSAGE_ID,
          household_id: HOUSEHOLD_ID,
          member_id: MEMBER_ID,
          binding_id: BINDING_ID,
          source_inbound_event_id: INBOUND_EVENT_ID,
          response_message_id: RESPONSE_MESSAGE_ID,
          initial_delivery_outbox_event_id: DELIVERY_OUTBOX_ID,
          purpose: 'conversation_reply',
          kind: 'text',
          business_fingerprint: expectedBusiness,
          content_fingerprint: differentContent,
          status: 'pending',
        },
      ]),
    ]);
    const writer = replyWriter(db, protector, []);

    await expect(
      writer.writeReply({
        householdId: HOUSEHOLD_ID,
        inboundEventId: INBOUND_EVENT_ID,
        body: '新的不同回复',
        purpose: 'conversation_reply',
      }),
    ).rejects.toBeInstanceOf(OutboundDeliveryBusinessConflictError);
    expect(db.calls.some((call) => call.text.includes('INSERT INTO messages'))).toBe(false);
  });

  it('fails closed when inbound ciphertext is substituted across AAD coordinates', async () => {
    const protector = protectorForTest();
    const source = await sourceRows(protector);
    const wrongBody = await protector.protectString('被替换', {
      purpose: INBOUND_MESSAGE_BODY_PROTECTION_PURPOSE,
      recordId: INBOUND_MESSAGE_ID,
      householdId: HOUSEHOLD_ID,
      memberId: '00000000-0000-7000-8000-000000000099',
      channel: 'mock',
      fieldName: 'body',
    });
    const db = new SequenceQueryable([
      step('FROM inbound_events', [source.event]),
      step('FROM messages', [{ ...source.message, body_ciphertext: wrongBody }]),
      step('FROM household_memberships AS membership', [source.membership]),
      step('FROM channel_identities', [source.binding]),
    ]);
    const writer = replyWriter(db, protector, []);
    await expect(
      writer.loadAuthorizedInboundInTransaction(db, {
        householdId: HOUSEHOLD_ID,
        inboundEventId: INBOUND_EVENT_ID,
      }),
    ).rejects.toMatchObject({ code: 'FIELD_PROTECTION_INTEGRITY_FAILED' });
  });
});

describe('fenced bound outbound delivery repository', () => {
  it('binds acquisition to an unconsumed trigger then authorizes and decrypts only after CAS', async () => {
    const protector = protectorForTest();
    const outbound = await outboundRow(protector, 'pending');
    const bodyCiphertext = await sendingBodyCiphertext(protector);
    const leased = {
      ...outbound,
      status: 'leased',
      attempt_count: 1,
      version: 2,
      lease_outbox_event_id: DELIVERY_OUTBOX_ID,
      lease_consumer_name: CONSUMER,
      lease_owner: 'worker-1',
      lease_token: LEASE_TOKEN,
      lease_expires_at: '2026-08-14T08:01:00.000Z',
    };
    const sending = {
      ...leased,
      status: 'sending',
      version: 3,
      sending_started_at: NOW,
    };
    const db = new SequenceQueryable([
      outboxTriggerStep(),
      step('SELECT EXISTS', [{ exists: false }]),
      step('FROM outbound_messages', [locatorRow()]),
      outboxTriggerStep(),
      step('SELECT EXISTS', [{ exists: false }]),
      step('FROM household_memberships AS membership', [activeDeliveryMembership()]),
      step('FROM channel_identities', [activeDeliveryBinding()]),
      step('FROM outbound_messages', [outbound]),
      step('UPDATE outbound_messages', [leased]),
      step('FROM household_memberships AS membership', [activeDeliveryMembership()]),
      step('FROM channel_identities', [activeDeliveryBinding()]),
      step('FROM outbound_messages', [leased]),
      step('FROM inbound_events', [sourceRoute()]),
      step('UPDATE outbound_messages', [sending]),
      step('FROM messages', [{ body_ciphertext: bodyCiphertext }]),
    ]);
    const transactions = new DirectHouseholdTransactionPort(db);
    const repository = outboundRepository(db, protector, [], transactions);
    const found = await repository.findLocator({
      householdId: HOUSEHOLD_ID,
      outboxEventId: DELIVERY_OUTBOX_ID,
      consumerName: CONSUMER,
    });
    expect(found.kind).toBe('ready');
    if (found.kind !== 'ready') throw new Error('locator unavailable');
    const lease = await repository.acquireLease({
      locator: found.locator,
      workerId: 'worker-1',
    });
    expect(lease).toMatchObject({ attemptNumber: 1, leaseToken: LEASE_TOKEN });
    if (lease === undefined) throw new Error('lease unavailable');
    const authorized = await repository.authorizeAndStartSend(lease);
    expect(authorized).toMatchObject({
      kind: 'authorized',
      delivery: {
        attemptNumber: 1,
        leaseOwner: 'worker-1',
        leaseToken: LEASE_TOKEN,
        leaseExpiresAt: '2026-08-14T08:01:00.000Z',
        idempotencyKey: outbound['business_fingerprint'],
        adapterId: 'mock_wechat',
        adapterVersion: '1',
        body: '这是合成回复',
        targetAccountId: 'account-1',
        targetExternalUserId: 'external-user-1',
        sourceReceivedAt: '2026-08-14T07:59:00.000Z',
      },
    });
    expect(transactions.scopes).toEqual([HOUSEHOLD_ID, HOUSEHOLD_ID, HOUSEHOLD_ID]);
    for (const events of transactions.transactionEvents) {
      expect(events.slice(0, 2)).toEqual([`scope:${HOUSEHOLD_ID}`, 'query']);
    }
    expect(db.requiredCall('UPDATE outbound_messages').values[8]).toBe(60_000);
    expect(db.requiredCall('FROM messages').text).toContain("direction = 'outbound'");
  });

  it('blocks a stale membership version before reading or decrypting response content', async () => {
    const protector = protectorForTest();
    const leased = await outboundRow(protector, 'leased');
    Object.assign(leased, {
      attempt_count: 1,
      version: 2,
      lease_outbox_event_id: DELIVERY_OUTBOX_ID,
      lease_consumer_name: CONSUMER,
      lease_owner: 'worker-1',
      lease_token: LEASE_TOKEN,
      lease_expires_at: '2026-08-14T08:01:00.000Z',
    });
    const blocked = {
      ...leased,
      status: 'blocked',
      lease_outbox_event_id: null,
      lease_consumer_name: null,
      lease_owner: null,
      lease_token: null,
      lease_expires_at: null,
      last_error_code: 'DELIVERY_MEMBERSHIP_VERSION_CHANGED',
      last_error_summary: 'Delivery membership version no longer matches its snapshot',
      updated_at: NOW,
    };
    const db = new SequenceQueryable([
      step('FROM household_memberships AS membership', [
        { ...activeDeliveryMembership(), version: 2 },
      ]),
      step('FROM channel_identities', [activeDeliveryBinding()]),
      step('FROM outbound_messages', [leased]),
      step('FROM inbound_events', [sourceRoute()]),
      step("SET status = 'blocked'"),
      step('INSERT INTO delivery_attempts'),
      step('FROM outbound_messages', [blocked]),
    ]);
    const repository = outboundRepository(db, protector, [ATTEMPT_ID]);
    const result = await repository.authorizeAndStartSend(leaseFromRow(leased));
    expect(result).toMatchObject({ kind: 'blocked', terminal: { status: 'blocked' } });
    expect(db.calls.some((call) => call.text.includes('SELECT body_ciphertext'))).toBe(false);
  });

  it('uses token CAS and writes retry outbox plus attempt in the caller transaction', async () => {
    const protector = protectorForTest();
    const sending = await outboundRow(protector, 'sending');
    Object.assign(sending, {
      attempt_count: 1,
      version: 3,
      lease_outbox_event_id: DELIVERY_OUTBOX_ID,
      lease_consumer_name: CONSUMER,
      lease_owner: 'worker-1',
      lease_token: LEASE_TOKEN,
      lease_expires_at: '2026-08-14T08:01:00.000Z',
      sending_started_at: NOW,
    });
    const db = new SequenceQueryable([
      step('FROM outbound_messages', [sending]),
      step('INSERT INTO outbox_events'),
      step('UPDATE outbound_messages'),
      step('INSERT INTO delivery_attempts'),
    ]);
    const repository = outboundRepository(db, protector, [ATTEMPT_ID, NEXT_OUTBOX_ID]);
    const result = await repository.recordRetryableFailureInTransaction(db, {
      ...fencing(sending),
      errorCode: 'CHANNEL_RETRYABLE_FAILURE',
      operatorSafeSummary: 'The channel returned an explicit retryable result',
      retryAt: new Date('2026-08-14T08:00:10.000Z'),
    });
    expect(result).toEqual({
      status: 'retry_wait',
      terminal: false,
      nextOutboxEventId: NEXT_OUTBOX_ID,
    });
    const next = db.requiredCall('INSERT INTO outbox_events');
    expect(JSON.parse(String(next.values[7]))).toEqual({ outboundMessageId: OUTBOUND_MESSAGE_ID });
    expect(next.values[0]).toBe(NEXT_OUTBOX_ID);
    const attempt = db.requiredCall('INSERT INTO delivery_attempts');
    expect(attempt.values[3]).toBe(DELIVERY_OUTBOX_ID);
    expect(attempt.values[6]).toBe(LEASE_TOKEN);
  });

  it('rejects stale bound finalization under the PostgreSQL clock without any write or attempt', async () => {
    const protector = protectorForTest();
    const sending = await outboundRow(protector, 'sending');
    Object.assign(sending, {
      attempt_count: 1,
      max_attempts: 5,
      lease_outbox_event_id: DELIVERY_OUTBOX_ID,
      lease_consumer_name: CONSUMER,
      lease_owner: 'worker-1',
      lease_token: LEASE_TOKEN,
      lease_expires_at: '2026-08-14T07:59:59.000Z',
    });
    const db = new SequenceQueryable([step('FROM outbound_messages', [])]);
    const repository = outboundRepository(db, protector, [ATTEMPT_ID]);

    await expect(
      repository.recordDeliveredInTransaction(db, {
        ...fencing(sending),
        channelMessageId: 'channel-message-stale',
      }),
    ).resolves.toBeUndefined();

    expect(db.calls).toHaveLength(1);
    expect(db.calls[0]?.text).toContain('lease_expires_at > clock_timestamp()');
    expect(db.calls.some((call) => call.text.includes('UPDATE outbound_messages'))).toBe(false);
    expect(db.calls.some((call) => call.text.includes('INSERT INTO delivery_attempts'))).toBe(
      false,
    );
  });

  it('rejects unapproved or provider-derived failure metadata before any database write', async () => {
    const protector = protectorForTest();
    const sending = await outboundRow(protector, 'sending');
    Object.assign(sending, {
      attempt_count: 1,
      lease_outbox_event_id: DELIVERY_OUTBOX_ID,
      lease_consumer_name: CONSUMER,
      lease_owner: 'worker-1',
      lease_token: LEASE_TOKEN,
    });
    const db = new SequenceQueryable([]);
    const repository = outboundRepository(db, protector, []);

    await expect(
      repository.recordPermanentFailureInTransaction(db, {
        ...fencing(sending),
        errorCode: 'CHANNEL_PERMANENT_FAILURE',
        operatorSafeSummary: '宝宝真实对话正文不得写入错误字段',
      }),
    ).rejects.toBeInstanceOf(OutboundDeliveryValidationError);
    await expect(
      repository.recordPermanentFailureInTransaction(db, {
        ...fencing(sending),
        errorCode: 'CHANNEL_PERMANENT_FAILURE',
        operatorSafeSummary: 'The channel returned an explicit permanent result',
        providerCode: 'PRIVATE_CHILD_DIAGNOSIS',
      }),
    ).rejects.toBeInstanceOf(OutboundDeliveryValidationError);
    expect(db.calls).toHaveLength(0);
  });

  it('turns an expired sending lease into send_uncertain without another outbox', async () => {
    const protector = protectorForTest();
    const sending = await outboundRow(protector, 'sending');
    Object.assign(sending, {
      attempt_count: 1,
      version: 3,
      lease_outbox_event_id: DELIVERY_OUTBOX_ID,
      lease_consumer_name: CONSUMER,
      lease_owner: 'worker-1',
      lease_token: LEASE_TOKEN,
      lease_expires_at: '2026-08-14T07:59:59.000Z',
      sending_started_at: '2026-08-14T07:59:30.000Z',
      created_at: '2026-08-14T07:58:00.000Z',
    });
    const db = new SequenceQueryable([
      step('FROM households AS household', [{ id: HOUSEHOLD_ID }]),
      step('FROM outbound_messages', [sending]),
      outboxTriggerStep(),
      step('SELECT EXISTS', [{ exists: false }]),
      step('FROM household_memberships AS membership', [activeDeliveryMembership()]),
      step('FROM channel_identities', [activeDeliveryBinding()]),
      step('FROM outbound_messages', [sending]),
      step('INSERT INTO outbox_consumptions'),
      step('DELETE FROM outbox_consumer_failures'),
      step('UPDATE outbox_events'),
      step("SET status = 'send_uncertain'"),
      step('INSERT INTO delivery_attempts'),
    ]);
    const repository = outboundRepository(db, protector, [ATTEMPT_ID]);
    await expect(repository.recoverExpiredLeases(HOUSEHOLD_ID)).resolves.toEqual({
      retryWait: 0,
      failedPermanent: 0,
      sendUncertain: 1,
    });
    expect(db.calls.some((call) => call.text.includes('INSERT INTO outbox_events'))).toBe(false);
    const householdLock = db.requiredCall('FROM households AS household');
    expect(householdLock.text).toContain("household.status = 'active'");
    expect(householdLock.text).toContain('FOR UPDATE OF household');
    expect(db.requiredCall('DELETE FROM outbox_consumer_failures').values).toEqual([
      HOUSEHOLD_ID,
      DELIVERY_OUTBOX_ID,
      CONSUMER,
    ]);
    expect(db.requiredCall('UPDATE outbox_events').text).toContain(
      'reconciliation_attempt_count = 0',
    );
    const outboxLock = db.calls.findIndex((call) => call.text.includes('FROM outbox_events'));
    const membershipLock = db.calls.findIndex((call) =>
      call.text.includes('FROM household_memberships AS membership'),
    );
    const bindingLock = db.calls.findIndex((call) => call.text.includes('FROM channel_identities'));
    const outboundLock = db.calls.findIndex(
      (call, index) => index > bindingLock && call.text.includes('FROM outbound_messages'),
    );
    const householdLockIndex = db.calls.findIndex((call) =>
      call.text.includes('FROM households AS household'),
    );
    expect(householdLockIndex).toBe(0);
    expect(householdLockIndex).toBeLessThan(outboxLock);
    expect(outboxLock).toBeGreaterThan(0);
    expect(outboxLock).toBeLessThan(membershipLock);
    expect(membershipLock).toBeLessThan(bindingLock);
    expect(bindingLock).toBeLessThan(outboundLock);
  });

  it('returns no recovery work for a non-active household before reading deliveries or writing retry outbox', async () => {
    const db = new SequenceQueryable([step('FROM households AS household', [], 0)]);
    const repository = outboundRepository(db, protectorForTest(), [ATTEMPT_ID, NEXT_OUTBOX_ID]);

    await expect(repository.recoverExpiredLeases(HOUSEHOLD_ID)).resolves.toEqual({
      retryWait: 0,
      failedPermanent: 0,
      sendUncertain: 0,
    });

    expect(db.calls).toHaveLength(1);
    expect(db.calls[0]?.text).toContain("household.status = 'active'");
    expect(db.calls[0]?.text).toContain('FOR UPDATE OF household');
    expect(db.calls[0]?.text).not.toMatch(/outbound_messages|outbox_events/iu);
  });

  it('uses the exact household per call and rejects invalid scopes before opening a transaction', async () => {
    const transactions = new CapturingHouseholdTransactionPort(undefined);
    const repository = new PgOutboundDeliveryRepository({
      transactionPort: transactions,
      fieldProtector: protectorForTest(),
    });

    await repository.findLocator({
      householdId: HOUSEHOLD_ID,
      outboxEventId: DELIVERY_OUTBOX_ID,
      consumerName: CONSUMER,
    });
    await repository.findLocator({
      householdId: OTHER_HOUSEHOLD_ID,
      outboxEventId: DELIVERY_OUTBOX_ID,
      consumerName: CONSUMER,
    });
    expect(transactions.scopes).toEqual([HOUSEHOLD_ID, OTHER_HOUSEHOLD_ID]);

    const invalidLocator = { ...locator(), householdId: 'not-a-household' };
    const invalidFence = {
      locator: invalidLocator,
      triggerOutboxEventId: DELIVERY_OUTBOX_ID,
      attemptNumber: 1,
      leaseOwner: 'worker-1',
      leaseToken: LEASE_TOKEN,
    } as const;
    const invalidLease = {
      ...invalidFence,
      maxAttempts: 5,
      leasedUntil: '2099-08-14T08:01:00.000Z',
      rowVersion: 2,
    } as const;
    const invalidOperations: ReadonlyArray<() => Promise<unknown>> = [
      async () =>
        await repository.findLocator({
          householdId: 'not-a-household',
          outboxEventId: DELIVERY_OUTBOX_ID,
          consumerName: CONSUMER,
        }),
      async () => await repository.acquireLease({ locator: invalidLocator, workerId: 'worker-1' }),
      async () => await repository.authorizeAndStartSend(invalidLease),
      async () =>
        await repository.recordDelivered({
          ...invalidFence,
          channelMessageId: 'channel-message-invalid-scope',
        }),
      async () =>
        await repository.recordRetryableFailure({
          ...invalidFence,
          errorCode: 'CHANNEL_RETRYABLE_FAILURE',
          operatorSafeSummary: 'The channel returned an explicit retryable result',
          retryAt: new Date('2099-08-14T08:02:00.000Z'),
        }),
      async () =>
        await repository.recordPermanentFailure({
          ...invalidFence,
          errorCode: 'CHANNEL_PERMANENT_FAILURE',
          operatorSafeSummary: 'The channel returned an explicit permanent result',
        }),
      async () =>
        await repository.recordSendUncertain({
          ...invalidFence,
          errorCode: 'CHANNEL_SEND_UNCERTAIN',
          operatorSafeSummary: 'The channel send outcome could not be proven',
        }),
      async () => await repository.findTerminalState(invalidLocator),
      async () => await repository.recoverExpiredLeases('not-a-household'),
    ];
    for (const operation of invalidOperations) {
      await expect(operation()).rejects.toBeInstanceOf(OutboundDeliveryValidationError);
    }

    const writer = new PgDeterministicReplyWriter({
      transactionPort: transactions,
      fieldProtector: protectorForTest(),
    });
    await expect(
      writer.writeReply({
        householdId: 'not-a-household',
        inboundEventId: INBOUND_EVENT_ID,
        body: 'invalid scope',
        purpose: 'conversation_reply',
      }),
    ).rejects.toBeInstanceOf(OutboundDeliveryValidationError);
    expect(transactions.scopes).toEqual([HOUSEHOLD_ID, OTHER_HOUSEHOLD_ID]);
  });
});

describe('fenced onboarding delivery repository', () => {
  it('persists route version and reveals targets only after the known-address EXISTS check', async () => {
    const protector = protectorForTest();
    const row = await onboardingRow(protector, 'pending');
    const leased = {
      ...row,
      status: 'leased',
      attempt_count: 1,
      version: 2,
      lease_owner: 'worker-1',
      lease_token: LEASE_TOKEN,
      lease_expires_at: '2026-08-14T08:01:00.000Z',
    };
    const sending = { ...leased, status: 'sending', version: 3, sending_started_at: NOW };
    const db = new SequenceQueryable([
      step('SELECT id', [{ id: ONBOARDING_ID }]),
      step('UPDATE onboarding_outbound_messages', [leased]),
      step('FROM onboarding_outbound_messages', [leased]),
      step('pg_advisory_xact_lock', [{}]),
      step('SELECT EXISTS', [{ exists: false }]),
      step('UPDATE onboarding_outbound_messages', [sending]),
    ]);
    const repository = new PgOnboardingDeliveryRepository({
      transactionPort: new DirectTransactionPort(db),
      fieldProtector: protector,
    });
    const leases = await repository.claimReady({
      adapterId: 'mock_wechat',
      adapterVersion: '1',
      workerId: 'worker-1',
    });
    expect(leases).toHaveLength(1);
    const lease = leases[0];
    if (lease === undefined) throw new Error('lease unavailable');
    const result = await repository.authorizeAndStartSend(lease);
    expect(result).toMatchObject({
      kind: 'authorized',
      delivery: {
        locator: { adapterId: 'mock_wechat', adapterVersion: '1' },
        idempotencyKey: 'onboarding.v1.synthetic',
        targetAccountId: 'account-unbound',
        targetExternalUserId: 'external-unbound',
        templateKey: 'identity-binding-onboarding',
        templateVersion: 1,
        leaseExpiresAt: '2026-08-14T08:01:00.000Z',
      },
    });
    expect(db.requiredCall('UPDATE onboarding_outbound_messages').values[3]).toBe(60_000);
    const addressLock = db.requiredCall('pg_advisory_xact_lock');
    const knownBindingCheck = db.requiredCall('SELECT EXISTS');
    expect(addressLock.values[0]).toBe(
      `channel-identity-address:mock:${row['address_fingerprint'] as string}`,
    );
    expect(knownBindingCheck.text).toContain('FROM channel_identities AS identity');
    expect(knownBindingCheck.text).not.toContain('household_memberships');
    expect(knownBindingCheck.text).not.toContain('household.status');
    expect(knownBindingCheck.text).not.toContain('identity.status');
    expect(db.calls.indexOf(addressLock)).toBeLessThan(db.calls.indexOf(knownBindingCheck));
  });

  it('blocks onboarding for a known address even after its household authority is revoked', async () => {
    const protector = protectorForTest();
    const leased = {
      ...(await onboardingRow(protector, 'leased')),
      attempt_count: 1,
      version: 2,
      lease_owner: 'worker-1',
      lease_token: LEASE_TOKEN,
      lease_expires_at: '2026-08-14T08:01:00.000Z',
    };
    const blocked = {
      ...leased,
      status: 'blocked',
      version: 3,
      lease_owner: null,
      lease_token: null,
      lease_expires_at: null,
      last_error_code: 'ONBOARDING_IDENTITY_ALREADY_KNOWN',
      last_error_summary: 'Onboarding suppressed because the identity is already known',
      blocked_at: NOW,
      last_failed_at: NOW,
    };
    const db = new SequenceQueryable([
      step('FROM onboarding_outbound_messages', [leased]),
      step('pg_advisory_xact_lock', [{}]),
      step('SELECT EXISTS', [{ exists: true }]),
      step('UPDATE onboarding_outbound_messages', [blocked]),
    ]);
    const repository = new PgOnboardingDeliveryRepository({
      transactionPort: new DirectTransactionPort(db),
      fieldProtector: protector,
    });

    await expect(
      repository.authorizeAndStartSend({
        locator: {
          onboardingOutboundMessageId: ONBOARDING_ID,
          adapterId: 'mock_wechat',
          adapterVersion: '1',
          channel: 'mock',
        },
        attemptNumber: 1,
        maxAttempts: 5,
        leaseOwner: 'worker-1',
        leaseToken: LEASE_TOKEN,
        leasedUntil: '2026-08-14T08:01:00.000Z',
        rowVersion: 2,
      }),
    ).resolves.toMatchObject({
      kind: 'blocked',
      terminal: {
        status: 'blocked',
        errorCode: 'ONBOARDING_IDENTITY_ALREADY_KNOWN',
      },
    });
    const knownBindingCheck = db.requiredCall('SELECT EXISTS');
    expect(knownBindingCheck.text).not.toContain("identity.status = 'active'");
    expect(db.calls.some((call) => call.text.includes('body_ciphertext'))).toBe(false);
  });

  it('rejects arbitrary onboarding summaries before service-only state access', async () => {
    const db = new SequenceQueryable([]);
    const repository = new PgOnboardingDeliveryRepository({
      transactionPort: new DirectTransactionPort(db),
      fieldProtector: protectorForTest(),
    });
    await expect(
      repository.recordPermanentFailure({
        locator: {
          onboardingOutboundMessageId: ONBOARDING_ID,
          adapterId: 'mock_wechat',
          adapterVersion: '1',
          channel: 'mock',
        },
        attemptNumber: 1,
        leaseOwner: 'worker-1',
        leaseToken: LEASE_TOKEN,
        errorCode: 'ONBOARDING_PERMANENT_FAILURE',
        operatorSafeSummary: 'external-user-raw-identity',
      }),
    ).rejects.toBeInstanceOf(OutboundDeliveryValidationError);
    expect(db.calls).toHaveLength(0);
  });

  it('rejects stale onboarding finalization under the PostgreSQL clock without any update', async () => {
    const db = new SequenceQueryable([step('FROM onboarding_outbound_messages', [])]);
    const repository = new PgOnboardingDeliveryRepository({
      transactionPort: new DirectTransactionPort(db),
      fieldProtector: protectorForTest(),
    });

    await expect(
      repository.recordDelivered({
        locator: {
          onboardingOutboundMessageId: ONBOARDING_ID,
          adapterId: 'mock_wechat',
          adapterVersion: '1',
          channel: 'mock',
        },
        attemptNumber: 1,
        leaseOwner: 'worker-1',
        leaseToken: LEASE_TOKEN,
        channelMessageId: 'onboarding-channel-stale',
      }),
    ).resolves.toBeUndefined();

    expect(db.calls).toHaveLength(1);
    expect(db.calls[0]?.text).toContain('lease_expires_at > clock_timestamp()');
    expect(db.calls.some((call) => call.text.includes('UPDATE onboarding_outbound_messages'))).toBe(
      false,
    );
  });
});

describe('delivery transaction cancellation propagation', () => {
  it('passes caller signals through bound and onboarding transaction entry points', async () => {
    const signal = new AbortController().signal;
    const replyTransactions = new CapturingHouseholdTransactionPort(undefined);
    const writer = new PgDeterministicReplyWriter({
      transactionPort: replyTransactions,
      fieldProtector: protectorForTest(),
    });
    await writer.writeReply(
      {
        householdId: HOUSEHOLD_ID,
        inboundEventId: INBOUND_EVENT_ID,
        body: 'signal propagation',
        purpose: 'conversation_reply',
      },
      signal,
    );
    expect(replyTransactions.scopes).toEqual([HOUSEHOLD_ID]);
    expect(replyTransactions.signals).toEqual([signal]);

    const boundTransactions = new CapturingHouseholdTransactionPort(undefined);
    const bound = new PgOutboundDeliveryRepository({
      transactionPort: boundTransactions,
      fieldProtector: protectorForTest(),
    });
    const boundLocator = locator();
    const boundLease: OutboundDeliveryLease = {
      locator: boundLocator,
      triggerOutboxEventId: DELIVERY_OUTBOX_ID,
      attemptNumber: 1,
      maxAttempts: 5,
      leaseOwner: 'worker-1',
      leaseToken: LEASE_TOKEN,
      leasedUntil: '2099-08-14T08:01:00.000Z',
      rowVersion: 2,
    };
    await bound.findLocator(
      { householdId: HOUSEHOLD_ID, outboxEventId: DELIVERY_OUTBOX_ID, consumerName: CONSUMER },
      signal,
    );
    await bound.acquireLease({ locator: boundLocator, workerId: 'worker-1' }, signal);
    await bound.authorizeAndStartSend(boundLease, signal);
    await bound.findTerminalState(boundLocator, signal);
    const boundFence = {
      locator: boundLocator,
      triggerOutboxEventId: DELIVERY_OUTBOX_ID,
      attemptNumber: 1,
      leaseOwner: 'worker-1',
      leaseToken: LEASE_TOKEN,
    } as const;
    await bound.recordDelivered(
      { ...boundFence, channelMessageId: 'bound-channel-message' },
      signal,
    );
    await bound.recordRetryableFailure(
      {
        ...boundFence,
        errorCode: 'CHANNEL_RETRYABLE_FAILURE',
        operatorSafeSummary: 'The channel returned an explicit retryable result',
        retryAt: new Date('2099-08-14T08:02:00.000Z'),
      },
      signal,
    );
    await bound.recordPermanentFailure(
      {
        ...boundFence,
        errorCode: 'CHANNEL_PERMANENT_FAILURE',
        operatorSafeSummary: 'The channel returned an explicit permanent result',
      },
      signal,
    );
    await bound.recordSendUncertain(
      {
        ...boundFence,
        errorCode: 'CHANNEL_SEND_UNCERTAIN',
        operatorSafeSummary: 'The channel send outcome could not be proven',
      },
      signal,
    );
    await bound.recoverExpiredLeases(HOUSEHOLD_ID, 25, signal);
    expect(boundTransactions.scopes).toEqual(Array.from({ length: 9 }, () => HOUSEHOLD_ID));
    expect(boundTransactions.signals).toEqual(Array.from({ length: 9 }, () => signal));

    const claimTransactions = new CapturingTransactionPort([]);
    const claimRepository = new PgOnboardingDeliveryRepository({
      transactionPort: claimTransactions,
      fieldProtector: protectorForTest(),
    });
    await claimRepository.claimReady(
      { adapterId: 'mock_wechat', adapterVersion: '1', workerId: 'worker-1' },
      signal,
    );
    expect(claimTransactions.signals).toEqual([signal]);

    const onboardingTransactions = new CapturingTransactionPort(undefined);
    const onboarding = new PgOnboardingDeliveryRepository({
      transactionPort: onboardingTransactions,
      fieldProtector: protectorForTest(),
    });
    const onboardingLocator = {
      onboardingOutboundMessageId: ONBOARDING_ID,
      adapterId: 'mock_wechat',
      adapterVersion: '1',
      channel: 'mock',
    } as const;
    const fence = {
      locator: onboardingLocator,
      attemptNumber: 1,
      leaseOwner: 'worker-1',
      leaseToken: LEASE_TOKEN,
    } as const;
    await onboarding.authorizeAndStartSend(
      { ...fence, maxAttempts: 5, leasedUntil: '2099-08-14T08:01:00.000Z', rowVersion: 2 },
      signal,
    );
    await onboarding.recordDelivered(
      { ...fence, channelMessageId: 'onboarding-channel-message' },
      signal,
    );
    await onboarding.recordRetryableFailure(
      {
        ...fence,
        errorCode: 'ONBOARDING_RETRYABLE_FAILURE',
        operatorSafeSummary: 'The channel returned an explicit retryable onboarding result',
        retryAt: new Date('2099-08-14T08:02:00.000Z'),
      },
      signal,
    );
    await onboarding.recordPermanentFailure(
      {
        ...fence,
        errorCode: 'ONBOARDING_PERMANENT_FAILURE',
        operatorSafeSummary: 'The channel returned an explicit permanent onboarding result',
      },
      signal,
    );
    await onboarding.recordSendUncertain(
      {
        ...fence,
        errorCode: 'ONBOARDING_SEND_UNCERTAIN',
        operatorSafeSummary: 'The onboarding send outcome could not be proven',
      },
      signal,
    );
    expect(onboardingTransactions.signals).toEqual([signal, signal, signal, signal, signal]);
  });
});

const liveDatabaseUrl = process.env['PA_DB_MIGRATION_TEST_URL'];

describe.skipIf(liveDatabaseUrl === undefined)(
  'channel binding and onboarding authorization linearization on PostgreSQL',
  () => {
    it('orders both commit directions on the shared canonical-address lock', async () => {
      if (liveDatabaseUrl === undefined) throw new Error('database URL disappeared');
      const firstClient = new Client({ connectionString: liveDatabaseUrl });
      const secondClient = new Client({ connectionString: liveDatabaseUrl });
      const schema = `pa_onboarding_address_race_${randomBytes(8).toString('hex')}`;
      const quotedSchema = `"${schema}"`;
      let firstManualTransaction = false;
      let secondManualTransaction = false;
      let pendingAuthorization: Promise<unknown> | undefined;
      let pendingBinding: Promise<unknown> | undefined;
      await Promise.all([firstClient.connect(), secondClient.connect()]);
      try {
        const [firstBackend, secondBackend] = await Promise.all([
          firstClient.query<{ pid: number }>('SELECT pg_backend_pid() AS pid'),
          secondClient.query<{ pid: number }>('SELECT pg_backend_pid() AS pid'),
        ]);
        const firstPid = firstBackend.rows[0]?.pid;
        const secondPid = secondBackend.rows[0]?.pid;
        if (firstPid === undefined || secondPid === undefined) {
          throw new Error('database backend identity unavailable');
        }
        await firstClient.query(`CREATE SCHEMA ${quotedSchema}`);
        await Promise.all([
          firstClient.query(`SET search_path TO ${quotedSchema}`),
          secondClient.query(`SET search_path TO ${quotedSchema}`),
        ]);
        for (const filename of [
          '0001_trusted_text_foundation.up.sql',
          '0002_transactional_outbox.up.sql',
          '0003_household_governance.up.sql',
          '0004_channel_ingress.up.sql',
          '0005_outbox_delivery_reconciliation.up.sql',
          '0006_outbox_consumer_failures.up.sql',
          '0007_durable_outbound_delivery.up.sql',
        ]) {
          await firstClient.query(
            await readFile(new URL(`../migrations/${filename}`, import.meta.url), 'utf8'),
          );
        }
        await seedLiveHouseholdAuthority(firstClient);

        const protector = protectorForTest();
        const firstAddress = {
          channel: 'mock',
          accountId: 'live-account-first',
          externalUserId: 'live-external-first',
        };
        await seedLiveOnboarding(firstClient, protector, ONBOARDING_ID, firstAddress);
        const transactionalOnboarding = new PgOnboardingDeliveryRepository({
          transactionPort: new ClientTransactionPort(secondClient),
          fieldProtector: protector,
        });
        const firstLease = (
          await transactionalOnboarding.claimReady({
            adapterId: 'mock_wechat',
            adapterVersion: '1',
            workerId: 'live-worker-first',
          })
        )[0];
        if (firstLease === undefined) throw new Error('first onboarding lease unavailable');

        await firstClient.query('BEGIN');
        firstManualTransaction = true;
        const manualGovernance = new PgHouseholdGovernanceRepository({
          transactionPort: new DirectTransactionPort(firstClient),
          fieldProtector: protector,
        });
        await manualGovernance.transaction((transaction) =>
          transaction.insertBinding(liveBinding(BINDING_ID, firstAddress)),
        );
        pendingAuthorization = transactionalOnboarding.authorizeAndStartSend(firstLease);
        await waitForAdvisoryWait(firstClient, secondPid);
        await firstClient.query('COMMIT');
        firstManualTransaction = false;
        await expect(pendingAuthorization).resolves.toMatchObject({
          kind: 'blocked',
          terminal: { status: 'blocked' },
        });
        pendingAuthorization = undefined;

        const secondOnboardingId = '00000000-0000-7000-8000-000000000018';
        const secondBindingId = '00000000-0000-7000-8000-000000000019';
        const secondAddress = {
          channel: 'mock',
          accountId: 'live-account-second',
          externalUserId: 'live-external-second',
        };
        await seedLiveOnboarding(firstClient, protector, secondOnboardingId, secondAddress);
        const secondLease = (
          await transactionalOnboarding.claimReady({
            adapterId: 'mock_wechat',
            adapterVersion: '1',
            workerId: 'live-worker-second',
          })
        )[0];
        if (secondLease === undefined) throw new Error('second onboarding lease unavailable');

        await secondClient.query('BEGIN');
        secondManualTransaction = true;
        const manualOnboarding = new PgOnboardingDeliveryRepository({
          transactionPort: new DirectTransactionPort(secondClient),
          fieldProtector: protector,
        });
        await expect(manualOnboarding.authorizeAndStartSend(secondLease)).resolves.toMatchObject({
          kind: 'authorized',
          delivery: { locator: { onboardingOutboundMessageId: secondOnboardingId } },
        });
        const transactionalGovernance = new PgHouseholdGovernanceRepository({
          transactionPort: new ClientTransactionPort(firstClient),
          fieldProtector: protector,
        });
        pendingBinding = transactionalGovernance.transaction((transaction) =>
          transaction.insertBinding(liveBinding(secondBindingId, secondAddress)),
        );
        await waitForAdvisoryWait(secondClient, firstPid);
        await secondClient.query('COMMIT');
        secondManualTransaction = false;
        await pendingBinding;
        pendingBinding = undefined;

        const inFlight = await firstClient.query<{ status: string }>(
          `SELECT status FROM onboarding_outbound_messages WHERE id = $1`,
          [secondOnboardingId],
        );
        expect(inFlight.rows[0]?.status).toBe('sending');
      } finally {
        if (firstManualTransaction) await firstClient.query('ROLLBACK').catch(() => undefined);
        if (secondManualTransaction) await secondClient.query('ROLLBACK').catch(() => undefined);
        await Promise.allSettled(
          [pendingAuthorization, pendingBinding].filter(
            (value): value is Promise<unknown> => value !== undefined,
          ),
        );
        await Promise.allSettled([
          firstClient.query('SET search_path TO public'),
          secondClient.query('SET search_path TO public'),
        ]);
        await firstClient.query(`DROP SCHEMA IF EXISTS ${quotedSchema} CASCADE`);
        await Promise.all([firstClient.end(), secondClient.end()]);
      }
    });
  },
);

class DirectTransactionPort implements TransactionPort {
  constructor(private readonly db: Queryable) {}

  async withTransaction<Result>(
    operation: (client: Queryable) => Promise<Result>,
  ): Promise<Result> {
    return operation(this.db);
  }
}

class DirectHouseholdTransactionPort implements HouseholdTransactionPort {
  readonly scopes: string[] = [];
  readonly signals: Array<AbortSignal | undefined> = [];
  readonly transactionEvents: string[][] = [];

  constructor(private readonly db: Queryable) {}

  async withHouseholdTransaction<Result>(
    householdId: string,
    operation: (client: Queryable) => Promise<Result>,
    options: HouseholdTransactionOptions = {},
  ): Promise<Result> {
    const events = [`scope:${householdId}`];
    this.scopes.push(householdId);
    this.signals.push(options.signal);
    this.transactionEvents.push(events);
    const scoped: Queryable = {
      query: async <Row extends QueryResultRow = QueryResultRow>(
        text: string,
        values: readonly unknown[] = [],
      ): Promise<QueryResult<Row>> => {
        events.push('query');
        return this.db.query<Row>(text, values);
      },
    };
    return operation(scoped);
  }
}

class CapturingHouseholdTransactionPort implements HouseholdTransactionPort {
  readonly scopes: string[] = [];
  readonly signals: Array<AbortSignal | undefined> = [];

  constructor(private readonly result: unknown) {}

  async withHouseholdTransaction<Result>(
    householdId: string,
    _operation: (client: Queryable) => Promise<Result>,
    options: HouseholdTransactionOptions = {},
  ): Promise<Result> {
    this.scopes.push(householdId);
    this.signals.push(options.signal);
    return this.result as Result;
  }
}

class CapturingTransactionPort implements TransactionPort {
  readonly signals: Array<AbortSignal | undefined> = [];

  constructor(private readonly result: unknown) {}

  async withTransaction<Result>(
    _operation: (client: Queryable) => Promise<Result>,
    signal?: AbortSignal,
  ): Promise<Result> {
    this.signals.push(signal);
    return this.result as Result;
  }
}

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

interface QueryStep {
  readonly fragment: string;
  readonly rows: readonly Record<string, unknown>[];
  readonly rowCount: number;
}

class SequenceQueryable implements Queryable {
  readonly calls: Array<{ readonly text: string; readonly values: readonly unknown[] }> = [];

  constructor(private readonly steps: QueryStep[]) {}

  async query<Row extends QueryResultRow = QueryResultRow>(
    text: string,
    values: readonly unknown[] = [],
  ): Promise<QueryResult<Row>> {
    this.calls.push({ text, values });
    const next = this.steps.shift();
    if (next === undefined) throw new Error(`Unexpected SQL: ${text}`);
    if (!text.includes(next.fragment)) {
      throw new Error(`Expected SQL containing ${next.fragment}, received ${text}`);
    }
    return queryResult(next.rows as Row[], next.rowCount);
  }

  requiredCall(fragment: string): { readonly text: string; readonly values: readonly unknown[] } {
    const call = this.calls.find((candidate) => candidate.text.includes(fragment));
    if (call === undefined) throw new Error(`Missing SQL call: ${fragment}`);
    return call;
  }
}

function step(
  fragment: string,
  rows: readonly Record<string, unknown>[] = [],
  rowCount = 1,
): QueryStep {
  return { fragment, rows, rowCount };
}

function queryResult<Row extends QueryResultRow>(rows: Row[], rowCount: number): QueryResult<Row> {
  return {
    command: '',
    rowCount,
    oid: 0,
    fields: [],
    rows,
  };
}

function protectorForTest(): NodeAes256GcmFieldProtector {
  return new NodeAes256GcmFieldProtector(new Uint8Array(32).fill(7));
}

async function seedLiveHouseholdAuthority(client: Client): Promise<void> {
  await client.query(
    `INSERT INTO households (id, status, created_at, updated_at)
     VALUES ($1, 'active', $2, $2)`,
    [HOUSEHOLD_ID, NOW],
  );
  await client.query(`INSERT INTO users (id, created_at) VALUES ($1, $2)`, [MEMBER_ID, NOW]);
  await client.query(
    `INSERT INTO household_memberships
       (id, household_id, user_id, roles, status, relationship, version,
        created_at, updated_at)
     VALUES ($2, $1, $2, ARRAY['caregiver']::text[], 'active', 'grandparent', 1,
             $3, $3)`,
    [HOUSEHOLD_ID, MEMBER_ID, NOW],
  );
}

type LiveAddress = Readonly<{
  channel: string;
  accountId: string;
  externalUserId: string;
}>;

async function seedLiveOnboarding(
  client: Client,
  protector: NodeAes256GcmFieldProtector,
  onboardingId: string,
  address: LiveAddress,
): Promise<void> {
  const addressFingerprint = await protector.keyedFingerprint(
    canonicalizeChannelIdentityAddress(address),
    CHANNEL_IDENTITY_ADDRESS_FINGERPRINT_PURPOSE,
  );
  const accountCiphertext = await protector.protectString(address.accountId, {
    purpose: ONBOARDING_ACCOUNT_PROTECTION_PURPOSE,
    recordId: onboardingId,
    channel: address.channel,
    fieldName: 'accountId',
  });
  const externalUserCiphertext = await protector.protectString(address.externalUserId, {
    purpose: ONBOARDING_EXTERNAL_USER_PROTECTION_PURPOSE,
    recordId: onboardingId,
    channel: address.channel,
    fieldName: 'externalUserId',
  });
  await client.query(
    `INSERT INTO onboarding_outbound_messages
      (id, channel, address_fingerprint, account_id_ciphertext,
       target_external_user_id_ciphertext, template_key, template_version,
       idempotency_key, status, version, attempt_count, max_attempts,
       adapter_id, adapter_version, available_at, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, 'identity-binding-onboarding', 1,
             $6, 'pending', 1, 0, 5, 'mock_wechat', '1', $7, $7, $7)`,
    [
      onboardingId,
      address.channel,
      addressFingerprint,
      Buffer.from(accountCiphertext),
      Buffer.from(externalUserCiphertext),
      `onboarding.live.${onboardingId.replaceAll('-', '')}`,
      NOW,
    ],
  );
}

function liveBinding(bindingId: string, address: LiveAddress): ChannelIdentityBinding {
  return {
    id: bindingId as ChannelIdentityBinding['id'],
    householdId: HOUSEHOLD_ID as HouseholdRecord['id'],
    memberId: MEMBER_ID as ChannelIdentityBinding['memberId'],
    address,
    status: 'active',
    version: 1,
    createdAt: NOW,
  };
}

async function waitForAdvisoryWait(observer: Client, waiterPid: number): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const result = await observer.query<{ waiting: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM pg_locks
         WHERE pid = $1 AND locktype = 'advisory' AND NOT granted
       ) AS waiting`,
      [waiterPid],
    );
    if (result.rows[0]?.waiting === true) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('Timed out waiting for the competing advisory lock');
}

async function sourceRows(protector: NodeAes256GcmFieldProtector) {
  const bodyContext: FieldProtectionContext = {
    purpose: INBOUND_MESSAGE_BODY_PROTECTION_PURPOSE,
    recordId: INBOUND_MESSAGE_ID,
    householdId: HOUSEHOLD_ID,
    memberId: MEMBER_ID,
    channel: 'mock',
    fieldName: 'body',
  };
  const normalizedContext: FieldProtectionContext = {
    ...bodyContext,
    purpose: INBOUND_MESSAGE_NORMALIZED_BODY_PROTECTION_PURPOSE,
    fieldName: 'normalizedBody',
  };
  const bindingBase = {
    recordId: BINDING_ID,
    householdId: HOUSEHOLD_ID,
    memberId: MEMBER_ID,
    channel: 'mock',
  };
  return {
    event: {
      id: INBOUND_EVENT_ID,
      household_id: HOUSEHOLD_ID,
      message_id: INBOUND_MESSAGE_ID,
      channel: 'mock',
      adapter_id: 'mock_wechat',
      adapter_version: '1',
      received_at: '2026-08-14T07:59:00.000Z',
      processing_status: 'accepted',
    },
    message: {
      id: INBOUND_MESSAGE_ID,
      household_id: HOUSEHOLD_ID,
      conversation_id: CONVERSATION_ID,
      member_id: MEMBER_ID,
      channel_identity_id: BINDING_ID,
      direction: 'inbound',
      kind: 'text',
      body_ciphertext: await protector.protectString('合成输入', bodyContext),
      normalized_body_ciphertext: await protector.protectString('合成输入', normalizedContext),
      visibility: 'member_private',
    },
    membership: {
      user_id: MEMBER_ID,
      status: 'active',
      version: 1,
      household_status: 'active',
    },
    binding: {
      id: BINDING_ID,
      user_id: MEMBER_ID,
      channel: 'mock',
      status: 'active',
      version: 1,
      account_id_ciphertext: await protector.protectString('account-1', {
        ...bindingBase,
        purpose: 'channel-identity-account-id:v1',
        fieldName: 'accountId',
      }),
      external_user_id_ciphertext: await protector.protectString('external-user-1', {
        ...bindingBase,
        purpose: 'channel-identity-external-user-id:v1',
        fieldName: 'externalUserId',
      }),
    },
  };
}

function replyWriter(
  db: Queryable,
  protector: NodeAes256GcmFieldProtector,
  ids: readonly string[],
  transactions: HouseholdTransactionPort = new DirectHouseholdTransactionPort(db),
): PgDeterministicReplyWriter {
  let index = 0;
  return new PgDeterministicReplyWriter({
    transactionPort: transactions,
    fieldProtector: protector,
    now: () => new Date(NOW),
    idGenerator: () => ids[index++] ?? '00000000-0000-7000-8000-000000000099',
  });
}

async function outboundRow(
  protector: NodeAes256GcmFieldProtector,
  status: string,
): Promise<Record<string, unknown>> {
  const targetBase = {
    recordId: OUTBOUND_MESSAGE_ID,
    householdId: HOUSEHOLD_ID,
    memberId: MEMBER_ID,
    channel: 'mock',
    relatedRecordIds: [BINDING_ID, INBOUND_EVENT_ID],
  };
  return {
    id: OUTBOUND_MESSAGE_ID,
    household_id: HOUSEHOLD_ID,
    member_id: MEMBER_ID,
    binding_id: BINDING_ID,
    source_inbound_event_id: INBOUND_EVENT_ID,
    source_inbound_message_id: INBOUND_MESSAGE_ID,
    response_message_id: RESPONSE_MESSAGE_ID,
    expected_delivery_outbox_event_id: DELIVERY_OUTBOX_ID,
    channel: 'mock',
    adapter_id: 'mock_wechat',
    adapter_version: '1',
    membership_version: 1,
    binding_version: 1,
    kind: 'text',
    business_fingerprint: 'b'.repeat(64),
    target_account_id_ciphertext: await protector.protectString('account-1', {
      ...targetBase,
      purpose: OUTBOUND_TARGET_ACCOUNT_PROTECTION_PURPOSE,
      fieldName: 'accountId',
    }),
    target_external_user_id_ciphertext: await protector.protectString('external-user-1', {
      ...targetBase,
      purpose: OUTBOUND_TARGET_EXTERNAL_USER_PROTECTION_PURPOSE,
      fieldName: 'externalUserId',
    }),
    status,
    attempt_count: 0,
    max_attempts: 5,
    version: 1,
    available_at: NOW,
    lease_outbox_event_id: null,
    lease_consumer_name: null,
    lease_owner: null,
    lease_token: null,
    lease_expires_at: null,
    sending_started_at: null,
    channel_message_id: null,
    delivery_confirmed: null,
    last_error_code: null,
    last_error_summary: null,
    updated_at: NOW,
  };
}

function sendingBodyCiphertext(protector: NodeAes256GcmFieldProtector): Promise<Uint8Array> {
  return protector.protectString('这是合成回复', {
    purpose: OUTBOUND_REPLY_BODY_PROTECTION_PURPOSE,
    recordId: RESPONSE_MESSAGE_ID,
    householdId: HOUSEHOLD_ID,
    memberId: MEMBER_ID,
    channel: 'mock',
    fieldName: 'body',
    relatedRecordIds: [OUTBOUND_MESSAGE_ID, INBOUND_EVENT_ID, BINDING_ID],
  });
}

function outboxTriggerStep(): QueryStep {
  const payload = { outboundMessageId: OUTBOUND_MESSAGE_ID };
  return step('FROM outbox_events', [
    {
      id: DELIVERY_OUTBOX_ID,
      household_id: HOUSEHOLD_ID,
      queue_name: 'delivery',
      event_name: 'outbound.message.requested.v1',
      aggregate_type: 'outbound_message',
      aggregate_id: OUTBOUND_MESSAGE_ID,
      payload,
      payload_fingerprint: createHash('sha256').update(JSON.stringify(payload)).digest('hex'),
      status: 'published',
    },
  ]);
}

function locatorRow() {
  return {
    id: OUTBOUND_MESSAGE_ID,
    household_id: HOUSEHOLD_ID,
    member_id: MEMBER_ID,
    binding_id: BINDING_ID,
  };
}

function activeDeliveryMembership() {
  return { status: 'active', version: 1, household_status: 'active' };
}

function activeDeliveryBinding() {
  return { status: 'active', version: 1, channel: 'mock' };
}

function sourceRoute() {
  return {
    channel: 'mock',
    adapter_id: 'mock_wechat',
    adapter_version: '1',
    received_at: '2026-08-14T07:59:00.000Z',
  };
}

function outboundRepository(
  db: Queryable,
  protector: NodeAes256GcmFieldProtector,
  ids: readonly string[],
  transactions: HouseholdTransactionPort = new DirectHouseholdTransactionPort(db),
): PgOutboundDeliveryRepository {
  let index = 0;
  return new PgOutboundDeliveryRepository({
    transactionPort: transactions,
    fieldProtector: protector,
    now: () => new Date(NOW),
    idGenerator: () => ids[index++] ?? '00000000-0000-7000-8000-000000000099',
  });
}

function locator(): OutboundDeliveryLocator {
  return {
    householdId: HOUSEHOLD_ID,
    outboundMessageId: OUTBOUND_MESSAGE_ID,
    memberId: MEMBER_ID,
    bindingId: BINDING_ID,
    triggerOutboxEventId: DELIVERY_OUTBOX_ID,
    consumerName: CONSUMER,
  };
}

function leaseFromRow(row: Record<string, unknown>): OutboundDeliveryLease {
  return {
    locator: locator(),
    triggerOutboxEventId: DELIVERY_OUTBOX_ID,
    attemptNumber: Number(row['attempt_count']),
    maxAttempts: Number(row['max_attempts']),
    leaseOwner: String(row['lease_owner']),
    leaseToken: String(row['lease_token']),
    leasedUntil: String(row['lease_expires_at']),
    rowVersion: Number(row['version']),
  };
}

function fencing(row: Record<string, unknown>) {
  return {
    locator: locator(),
    triggerOutboxEventId: DELIVERY_OUTBOX_ID,
    attemptNumber: Number(row['attempt_count']),
    leaseOwner: String(row['lease_owner']),
    leaseToken: String(row['lease_token']),
  };
}

async function onboardingRow(
  protector: NodeAes256GcmFieldProtector,
  status: string,
): Promise<Record<string, unknown>> {
  return {
    id: ONBOARDING_ID,
    channel: 'mock',
    adapter_id: 'mock_wechat',
    adapter_version: '1',
    address_fingerprint: 'c'.repeat(64),
    account_id_ciphertext: await protector.protectString('account-unbound', {
      purpose: 'onboarding-target-account-id:v1',
      recordId: ONBOARDING_ID,
      channel: 'mock',
      fieldName: 'accountId',
    }),
    target_external_user_id_ciphertext: await protector.protectString('external-unbound', {
      purpose: 'onboarding-target-external-user-id:v1',
      recordId: ONBOARDING_ID,
      channel: 'mock',
      fieldName: 'externalUserId',
    }),
    template_key: 'identity-binding-onboarding',
    template_version: 1,
    idempotency_key: 'onboarding.v1.synthetic',
    status,
    version: 1,
    attempt_count: 0,
    max_attempts: 5,
    available_at: NOW,
    lease_owner: null,
    lease_token: null,
    lease_expires_at: null,
    sending_started_at: null,
    channel_message_id: null,
    delivery_confirmed: null,
    last_error_code: null,
    last_error_summary: null,
    created_at: NOW,
    updated_at: NOW,
  };
}
